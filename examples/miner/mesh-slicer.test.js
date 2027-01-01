'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const StarSlicer=require('./mesh-slicer.js');
const axes=[0,1,2];
const near=(a,b)=>Math.abs(a-b)<1e-8;

function cube(origin) {
  const points=Array.from({length:8}, (_,n)=>origin.map((x,i)=>x+((n>>i)&1)));
  return [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]]
    .flatMap(([a,b,c,d])=>[[a,b,c],[a,c,d]])
    .map(face=>face.map(i=>points[i]));
}
function normal([a,b,c]) {
  const u=b.map((x,i)=>x-a[i]), v=c.map((x,i)=>x-a[i]);
  return axes.map(i=>{
    const j=(i+1)%3, k=(i+2)%3;
    return u[j]*v[k]-u[k]*v[j];
  });
}

test('browser script without module agrees with CommonJS',()=>{
  const ctx={};
  vm.runInNewContext(fs.readFileSync(require.resolve('./mesh-slicer.js'),'utf8'),ctx);
  const input=cube([1,2,3]);
  assert.equal(globalThis.StarSlicer,StarSlicer);
  assert.equal(JSON.stringify(ctx.StarSlicer.slice(input)),JSON.stringify(StarSlicer.slice(input)));
});

for (const origin of [[0,0,0],[12.25,-78,9.5]]) test(`world cube at ${origin}`,()=>{
  const input=cube(origin), pieces=StarSlicer.slice(input);
  assert.deepEqual(input,cube(origin));
  assert.equal(pieces.length,8);
  const planes=origin.map((x,i)=>x+[.47,.56,.51][i]);
  const octants=new Set();
  let exterior=0, caps=0, volume=0, newPoint=false;
  for (const {center,triangles,caps:cut} of pieces) {
    assert.ok(triangles.length && cut.length);
    assert.equal(center.length,3);
    assert.ok(center.every(Number.isFinite));
    const side=center.map((x,i)=>Math.sign(x-planes[i]));
    octants.add(side.join(','));
    const perAxis=[0,0,0];
    let pieceVolume=0;
    for (const face of triangles.concat(cut)) {
      assert.equal(face.length,3);
      for (const p of face) {
        assert.equal(p.length,3);
        for (const i of axes) {
          assert.ok(Number.isFinite(p[i]) && p[i]>=origin[i] && p[i]<=origin[i]+1);
          assert.ok((p[i]-planes[i])*side[i]>=-1e-10,'earlier surfaces must also be clipped');
        }
      }
      const n=normal(face), area=Math.hypot(...n)/2;
      assert.ok(area>0 && Number.isFinite(area));
      // Signed tetrahedra about the fragment center catch reversed exterior
      // faces and missing caps even when total unsigned area looks right.
      const sixVolume=n.reduce((sum,x,i)=>sum+x*(face[0][i]-center[i]),0);
      assert.ok(sixVolume>0,'outward face on a convex fragment');
      pieceVolume+=sixVolume/6;
      if (cut.includes(face)) {
        const axis=axes.find(i=>face.every(p=>near(p[i],planes[i])));
        assert.notEqual(axis,undefined,'planar interior cap');
        assert.ok(n[axis]*side[axis]<0,'opposing outward winding');
        perAxis[axis]+=area;
        caps+=area;
      } else {
        assert.ok(axes.some(i=>[0,1].some(k=>face.every(p=>near(p[i],origin[i]+k)))));
        if (face.some(p=>axes.some(i=>near(p[i],planes[i])))) newPoint=true;
        exterior+=area;
      }
    }
    const widths=axes.map(i=>side[i]<0 ? planes[i]-origin[i] : origin[i]+1-planes[i]);
    assert.ok(near(pieceVolume,widths[0]*widths[1]*widths[2]),'closed fragment volume');
    volume+=pieceVolume;
    for (const i of axes) assert.ok(near(perAxis[i],widths[(i+1)%3]*widths[(i+2)%3]));
  }
  assert.equal(octants.size,8);
  assert.ok(near(volume,1),'cuts preserve solid volume');
  assert.ok(newPoint && near(exterior,6) && near(caps,6));
});

test('malformed, nonfinite and zero-area faces cannot pollute bounds',()=>{
  const bad=[null,{},[],new Array(3),[[0,0,0],[1,1,1],[2,2,2]],
    ...[Infinity,NaN,'1'].map(x=>[[x,0,0],[0,2,0],[0,0,2]])];
  for (const value of [null,{},[],bad]) assert.deepEqual(StarSlicer.slice(value),[]);
  const valid=cube([4,5,6]);
  assert.deepEqual(StarSlicer.slice(bad.concat(valid)),StarSlicer.slice(valid));
});