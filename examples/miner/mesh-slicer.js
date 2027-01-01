(() => {
  'use strict';
  const axes = [0, 1, 2];
  const triple = a => Array.isArray(a) && a.length === 3;
  function area2([a,b,c]) {
    const x=b[0]-a[0], y=b[1]-a[1], z=b[2]-a[2];
    const u=c[0]-a[0], v=c[1]-a[1], w=c[2]-a[2];
    return Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u);
  }

  function bounds(faces) {
    const lo = axes.map(() => Infinity), hi = axes.map(() => -Infinity);
    for (const face of faces) for (const p of face) for (const i of axes) {
      lo[i] = Math.min(lo[i], p[i]);
      hi[i] = Math.max(hi[i], p[i]);
    }
    return {lo, span: axes.map(i => hi[i]-lo[i])};
  }

  // Cyclic projection: positive winding faces the positive cut axis.
  function section(axis, origin, eps) {
    const u=(axis+1)%3, v=(axis+2)%3;
    const nodes = new Map();
    function weld(p) {
      const key = Math.round((p[u]-origin[u])/eps)+','+Math.round((p[v]-origin[v])/eps);
      if (!nodes.has(key)) nodes.set(key, {p, edges:new Set()});
      return nodes.get(key);
    }
    function connect(a,b) {
      const s=weld(a), t=weld(b);
      if (s !== t) { s.edges.add(t); t.edges.add(s); }
    }
    const turn = (a,b,c) => (b[u]-a[u])*(c[v]-a[v])-(b[v]-a[v])*(c[u]-a[u]);
    function triangulate(loop) {
      const tol=32*eps*eps;
      let signed=0;
      for (let i=2;i<loop.length;i++) signed+=turn(loop[0],loop[i-1],loop[i]);
      if (signed<0) loop.reverse();
      const faces=[];
      // Ear clipping retains boundary subdivisions for the next cut.
      while (loop.length>=3) {
        const n=loop.length;
        for (let i=0;i<n;i++) {
          const a=loop[(i+n-1)%n], b=loop[i], c=loop[(i+1)%n];
          if (turn(a,b,c)<=tol) continue;
          if (loop.some(p => p!==a && p!==b && p!==c &&
              turn(a,b,p)>=-tol && turn(b,c,p)>=-tol && turn(c,a,p)>=-tol)) continue;
          faces.push([a,b,c]);
          loop.splice(i,1);
          break;
        }
        if (loop.length===n) break;
      }
      return faces;
    }
    function close(low,high) {
      for (const start of nodes.values()) while (start.edges.size) {
        const path=[], seen=new Map();
        let s=start;
        while (!seen.has(s) && s.edges.size) {
          seen.set(s,path.length);
          path.push(s.p);
          const t=s.edges.values().next().value;
          s.edges.delete(t); t.edges.delete(s);
          s=t;
        }
        // Never bridge disconnected shells or invent a surface across an open chain.
        if (!seen.has(s)) continue;
        for (const [a,b,c] of triangulate(path.slice(seen.get(s)))) {
          low.push([a,b,c]); high.push([a,c,b]);
        }
      }
    }
    return {connect,close};
  }

  function split(piece, axis, plane, origin, eps) {
    const low={triangles:[],caps:[]}, high={triangles:[],caps:[]};
    const seam=section(axis,origin,eps);
    function fan(poly,out,color) {
      for (let i=2;i<poly.length;i++) {
        const face=[poly[0],poly[i-1],poly[i]];
        // Preserve the source swatch across successive cuts without adding a
        // fourth vertex or changing the shape of plain triangles and caps.
        if (color!==undefined) face.color=color;
        const area=area2(face);
        if (Number.isFinite(area) && area>eps*eps) out.push(face);
      }
    }
    for (const kind of ['triangles','caps']) for (const face of piece[kind]) {
      const d=face.map(p => p[axis]-plane);
      const min=Math.min(...d), max=Math.max(...d);
      if (min>=0 || max<=0) {
        (max<=0 ? low : high)[kind].push(face);
        if (min===0 && max>0) {
          const edge=face.filter((_,i)=>d[i]===0);
          if (edge.length===2) seam.connect(...edge);
        }
        continue;
      }
      const left=[], right=[], hits=[];
      for (let i=0;i<3;i++) {
        const j=(i+1)%3, p=face[i], q=face[j];
        if (d[i]<=0) left.push(p);
        if (d[i]>=0) right.push(p);
        if (d[i]===0) hits.push(p);
        if ((d[i]<0 && d[j]>0) || (d[i]>0 && d[j]<0)) {
          // Evaluate shared edges in the same direction on both incident faces.
          const a=d[i]<0 ? p : q, b=d[i]<0 ? q : p;
          const t=(plane-a[axis])/(b[axis]-a[axis]);
          const hit=axes.map(k => k===axis ? plane : a[k]+(b[k]-a[k])*t);
          left.push(hit); right.push(hit); hits.push(hit);
        }
      }
      seam.connect(...hits);
      fan(left,low[kind],face.color); fan(right,high[kind],face.color);
    }
    if (!low.triangles.length || !high.triangles.length) return [piece];
    seam.close(low.caps,high.caps);
    return [low,high];
  }

  // Refine only the captured pose. A gap between shells is not a cut:
  // require a fresh two-sided section and meaningful exterior area on both sides.
  function bisect(piece,origin,eps) {
    const {lo,span}=bounds(piece.triangles);
    const surface=p=>p.triangles.reduce((sum,f)=>sum+area2(f),0);
    const minimum=surface(piece)*.10;
    const longest=Math.max(...span);
    const order=axes.slice().sort((a,b)=>span[b]-span[a]);
    // Favor a horizontal contact patch when the vertical extent is comparable.
    if(span[1]>=longest*.8)order.unshift(...order.splice(order.indexOf(1),1));
    for(const axis of order){
      if(span[axis]<=eps)continue;
      const plane=lo[axis]+span[axis]*.493;
      const halves=split(piece,axis,plane,origin,eps);
      if(halves.length!==2||!halves.every(p=>surface(p)>=minimum&&
          p.caps.some(f=>f.every(v=>v[axis]===plane))))continue;
      return halves;
    }
    return [piece];
  }

  function slice(input) {
    if (!Array.isArray(input)) return [];
    const triangles=input.filter(face => {
      if (!triple(face) || !axes.every(i => triple(face[i]) && axes.every(j => Number.isFinite(face[i][j])))) return false;
      const area=area2(face);
      return Number.isFinite(area) && area>0;
    });
    if (!triangles.length) return [];
    const {lo,span}=bounds(triangles);
    const eps=Math.max(...span)*1e-8;
    if (!Number.isFinite(eps) || eps<=0) return [];
    let pieces=[{triangles,caps:[]}];
    // Stagger cuts to avoid common center seams and coincident diagonals.
    for (const axis of axes) if (span[axis]>eps) {
      const plane=lo[axis]+span[axis]*[0.47,0.56,0.51][axis];
      pieces=pieces.flatMap(piece => split(piece,axis,plane,lo,eps));
    }
    if(input.bisectGroups===true)pieces=pieces.flatMap((piece,group)=>{
      const parts=bisect(piece,lo,eps);
      for(const part of parts)part.group=group;
      return parts;
    });
    for (const piece of pieces) {
      const box=bounds(piece.triangles.concat(piece.caps));
      piece.center=axes.map(i => box.lo[i]+box.span[i]/2);
    }
    return pieces;
  }
  const StarSlicer={slice};
  globalThis.StarSlicer=StarSlicer;
  if (typeof module!=='undefined' && module.exports) module.exports=StarSlicer;
})();