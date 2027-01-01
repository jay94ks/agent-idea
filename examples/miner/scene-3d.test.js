'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const Minefield = require('./game');
const { Scene3D, camera, pickFace, rgb, top, bandGain } = require('./scene-3d');
const { Rover, mesh } = require('./rover-3d');

function triangles(pose) {
  const out = [];
  mesh((...face) => out.push(face), pose);
  return out;
}

test('flat lighting preserves the three palette bands including both edges', () => {
  assert.deepEqual([-1, 0, .14, .14001, .7, .70001, 1].map(bandGain), [.54, .54, .54, .79, .79, 1, 1]);
});

test('perspective foreshortens distant edges; picking uses nearest interpolated depth', () => {
  const project = camera(360, 320, [0, 0, 0], 0, .5, 14);
  const edge = z => Math.abs(project([1, 0, z]).x - project([-1, 0, z]).x);
  assert.ok(edge(3) > edge(-3));
  const triangle = (id, depths) => ({ id, p: [[0, 0], [6, 0], [0, 6]].map(([x, y], i) => ({ x, y, z: depths[i] })) });
  const faces = [triangle(1, [8, 8, 8]), triangle(2, [3, 20, 20])];
  assert.equal(pickFace(faces, 1, 1), 2);
  assert.equal(pickFace(faces, 5, .5), 1);
  assert.equal(pickFace(faces, 6, 6), -1);
});

test('Luna defeat mesh samples one localized blast, collapse, static reduced motion, and reset', () => {
  const state = new Minefield(3, 3, 1, () => 0);
  state.reveal(0);
  state.reveal(1);
  assert.equal(state.status, 'lost');
  const effectColors = [0xff663c, 0xffbc51, 0xfff0b6, 0x955967].map(hex => rgb(hex).join(','));
  const isEffect = face => effectColors.includes(face[3].join(','));
  const highest = faces => Math.max(...faces.flatMap(face => face.slice(0, 3).map(v => v[1])));
  const pose = {state, x: 2, z: 2, yaw: .42, y: top(state.cells[8]), ground: top(state.cells[8]),
    stride: 0, age: 0, steps: [], cheer: false, reduced: false};
  const sample = (elapsedMs, reducedMotion = false, extra = {}) => triangles({...pose, ...extra,
    defeat: {roundId: 1, avatarId: 'luna', tileIndex: 1, elapsedMs, reducedMotion}});
  const impact = sample(120);
  const sparks = impact.filter(isEffect);
  assert.ok(sparks.length > 32);
  assert.deepEqual(impact, sample(120)); // Repainting the same event doesn't emit a second effect.
  for (const face of sparks) for (const [x,,z] of face.slice(0, 3)) {
    assert.ok(Math.hypot(x - 1, z) < 1, 'blast must be centered on the strike, not the supplied avatar position');
  }
  assert.ok(sample(619).some(isEffect));
  assert.ok(sample(620).every(face => !isEffect(face)));
  const final = sample(660);
  assert.ok(highest(final) < .60);
  assert.ok(highest(impact.filter(face => !isEffect(face))) > 1);
  assert.notDeepEqual(sample(350).filter(face => !isEffect(face)), final);
  assert.deepEqual(sample(60_000, false, {stride: 1, cheer: true, age: 450, steps: [{x: 2, z: 2}]}), final);
  const still = sample(0, true);
  assert.ok(still.some(isEffect));
  assert.deepEqual(still, sample(219, true));
  assert.deepEqual(still.filter(face => !isEffect(face)), final);
  assert.deepEqual(sample(220, true), final);
  const reset = triangles({...pose, state: new Minefield(3, 3, 1), x: 0, z: 0, defeat: null});
  assert.ok(highest(reset) > 1);
  assert.ok(reset.every(face => !isEffect(face)));
});

test('software rasterizes faces far to near; tile picking survives orbit, zoom, follow and resize', () => {
  let rect = { left: 18, top: 84, width: 360, height: 320 };
  const noop = () => {};
  const points = []; let drawn;
  const ctx = new Proxy({ clearRect() { points.length = 0; }, beginPath() { drawn = []; },
    moveTo(x, y) { drawn.push([x,y]); }, lineTo(x,y) { drawn.push([x,y]); },
    fill() { points.push({path:drawn, color:this.fillStyle}); }
  }, { get: (obj, key) => obj[key] ?? noop });
  const scene = new Scene3D({ addEventListener: noop, getContext() { assert.fail('forced fallback probed WebGL'); } },
    { getContext: () => ctx, dataset: {}, getBoundingClientRect: () => rect }, true);
  for (const [rows, cols, mines] of [[9,9,10], [16,16,40], [16,30,99]]) {
    const state = new Minefield(rows,cols,mines,() => 0);
    const draw = () => scene.draw(state,0,{ x: 3, z: 2 },noop);
    const assertPicks = (visibleOnly = false) => {
      let tested = 0;
      state.cells.forEach((_,i) => {
        const {x,y} = scene.anchor(i);
        if (visibleOnly && (x<0 || x>rect.width || y<0 || y>rect.height)) return;
        assert.equal(scene.pick(rect.left+x,rect.top+y),i,`tile ${i} on ${rows}×${cols}`);
        tested++;
      });
      assert.ok(tested > 30);
      assert.equal(scene.pick(rect.left-10000,rect.top),-1);
    };
    scene.reset(); rect = { left:18,top:84,width:360,height:320 }; draw(); assertPicks();
    assert.equal(scene.overlay.dataset.backend,'software');
    // Closed tiles have four sidewalls, four bevels and one cap. Verify the
    // original triangle split independently of the software fill topology.
    assert.equal(scene.picks.length, rows*cols*9*2);
    const xy = p => p.map(({x,y})=>[x,y]);
    const expected = [];
    for (let i=0; i<scene.picks.length; i+=2) {
      const [a,b] = scene.picks.slice(i,i+2);
      assert.equal(a.id, Math.floor(i/18));
      assert.equal(b.id, a.id);
      assert.equal(a.p.length, 3);
      assert.equal(b.p.length, 3);
      assert.deepEqual(b.p.slice(0,2), [a.p[0],a.p[2]]);
      const quad = [...a.p,b.p[2]];
      const depth = quad.reduce((sum,p)=>sum+p.z,0)/4;
      expected.push({depth, path:xy(quad), color:`rgb(${a.c.map(v=>Math.round(v*a.gain*255)).join(',')})`});
      if (i!==16) continue; // Cap of focused tile 0.
      const size=.414-.018, y=top(state.cells[0])+.001;
      const ring = r => [[-r,y,-r],[-r,y,r],[r,y,r],[r,y,-r]].map(scene.project);
      for (const [outer,inner,color] of [[size,size-.025,'rgb(16,28,43)'],[size-.025,size-.085,'rgb(255,223,141)']]) {
        const o=ring(outer), n=ring(inner);
        for (let k=0;k<4;k++) {
          const j=(k+1)%4;
          expected.push({depth,path:xy([o[k],o[j],n[j],n[k]]),color});
        }
      }
    }
    const ordered = expected.sort((a,b)=>b.depth-a.depth);
    assert.deepEqual(points,ordered.map(({path,color})=>({path,color})));
    for (const [width,height] of [[346,310],[892,428]]) {
      rect = {left:0,top:0,width,height};
      for (const dx of [0,65]) {
        scene.reset(); scene.orbit(dx,0); draw();
        assert.ok(scene.picks.every(face => face.p.every(({x,y}) =>
          x >= 11.99 && x <= width-11.99 && y >= 11.99 && y <= height-11.99)),
          `board clipped at ${width}×${height} on ${rows}×${cols}`);
      }
    }
    scene.reset(); draw();
    const before=scene.anchor(0);
    rect = { left:54,top:-32,width:1280,height:620 };
    scene.orbit(65,-25); scene.magnify(1.2); draw(); assertPicks(true);
    assert.notEqual(scene.anchor(0).z,before.z);
    const centered=scene.anchor(2*cols+3);
    scene.follow=true; draw(); assertPicks(true);
    const d = p => Math.hypot(p.x-rect.width/2,p.y-rect.height/2);
    assert.ok(d(scene.anchor(2*cols+3)) < d(centered));
  }
});

test('production rover walks, turns, jumps and applies intent once, on arrival only', () => {
  const state = new Minefield(9,9,10,() => 0);
  const actions=[];
  const rover = new Rover(state,(i,action,now)=>{
    actions.push([i,action]);
    if(action==='flag')state.flag(i);
    else {state.reveal(i); rover.react(state.active()?'safe':state.status,now);}
  });
  const idle = rover.advance(0);
  assert.ok(rover.key('d',0));
  let p=rover.advance(58);
  assert.equal(p.x,.5); assert.ok(p.stride && p.steps.length && p.yaw>.42);
  // Sample world-space triangles on the same board, without camera movement
  // or footprint triangles. Compare walk with idle at the same root and yaw.
  const geometry = pose => {
    const input = {...pose,state,steps:[]};
    const faces = triangles(input);
    const shadow = triangles({...input,modelDrawn:true});
    assert.ok(shadow.length > 0);
    assert.deepEqual(faces.slice(0,shadow.length),shadow);
    return {shadow, body:faces.slice(shadow.length)};
  };
  const resting = geometry(idle);
  const hasHeadDetail = color => resting.body.some(face => face[3].join(',') === rgb(color).join(',') &&
    face.slice(0,3).every(v => v[1] > idle.ground+1.1));
  assert.ok(hasHeadDetail(0x8f73fb), 'Luna has violet hair geometry above her shoulders');
  assert.ok(hasHeadDetail(0xffd27f), 'Luna has her gold head star, not only a shadow or torso');
  const walking = geometry({...idle,stride:p.stride});
  const vertices = body => body.flatMap(face => face.slice(0,3));
  assert.deepEqual(walking.shadow,resting.shadow);
  assert.equal(walking.body.length,resting.body.length);
  const walkVertices=vertices(walking.body), restVertices=vertices(resting.body);
  assert.ok(restVertices.some(([x,y,z],i) => y<idle.ground+.22 &&
    Math.hypot(walkVertices[i][0]-x,walkVertices[i][2]-z)>.05), 'walking changes foot vertices, not just root height');
  rover.advance(116); assert.equal(rover.selected,1);
  assert.ok(rover.key('ArrowDown',116)); rover.advance(232);
  assert.equal(rover.selected,10); assert.equal(state.status,'ready');
  const beforeJump=geometry(rover.advance(232));
  assert.ok(rover.key(' ',232)); p=rover.advance(492); assert.ok(p.y>p.ground+.5);
  const airborne=geometry(p);
  assert.deepEqual(airborne.shadow,beforeJump.shadow);
  assert.equal(airborne.body.length,beforeJump.body.length);
  const groundVertices=vertices(beforeJump.body), jumpVertices=vertices(airborne.body);
  assert.ok(groundVertices.length>0);
  assert.ok(groundVertices.every(([x,y,z],i) => {
    const [jx,jy,jz]=jumpVertices[i];
    return jx===x && jz===z && Math.abs(jy-y-(p.y-p.ground))<1e-9;
  }), 'jump lifts Luna geometry vertically while leaving its board position unchanged');
  assert.ok(rover.key('Enter',492)); assert.equal(state.status,'playing'); assert.ok(rover.advance(492).cheer);
  rover.go(12,'flag',500); rover.advance(731); assert.equal(state.cells[12].flag,false);
  rover.advance(732); assert.equal(state.cells[12].flag,true);
  rover.go(0,'open',800); assert.equal(rover.advance(900).lost,false);
  p=rover.advance(1200); assert.equal(state.status,'lost'); assert.ok(p.lost && p.active);
  assert.equal(rover.go(2,'flag',1200),false);
  assert.deepEqual(actions,[[10,'open'],[12,'flag'],[0,'open']]);
  rover.reset(); p=rover.advance(1500);
  assert.deepEqual([p.x,p.z,p.lost,p.cheer,p.steps.length],[0,0,false,false,0]);
});
