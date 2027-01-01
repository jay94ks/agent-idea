/* Offline world geometry and two backends. X = column, Y = up, Z = row. */
(function (root) {
  'use strict';
  const TAU = 2 * Math.PI;
  const sub = (a,b) => a.map((v,i) => v-b[i]);
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit = a => { const d = Math.hypot(...a) || 1; return a.map(v=>v/d); };
  const rgb = hex => [16,8,0].map(s => ((hex>>s)&255)/255);
  const light = unit([-.5,1,.42]);
  // Legacy Canvas palette; WebGL evaluates M1 per pixel instead.
  const bandGain = cosine => cosine > .70 ? 1 : cosine > .14 ? .79 : .54;
  const near = .16, far = 240;
  const eyeAt=(focus,yaw,pitch,distance)=>[focus[0]+Math.sin(yaw)*Math.cos(pitch)*distance,
    focus[1]+Math.sin(pitch)*distance,focus[2]+Math.cos(yaw)*Math.cos(pitch)*distance];

  function camera(width,height,focus,yaw,pitch,distance) {
    const eye = eyeAt(focus,yaw,pitch,distance);
    const f = unit(sub(focus,eye)), r = unit(cross(f,[0,1,0])), u = cross(r,f);
    const lens = Math.min(width,height)*1.04;
    return p => {
      const q = sub(p,eye), z = dot(q,f), x = dot(q,r)*lens, y = dot(q,u)*lens;
      return {x:width/2+x/z,y:height/2-y/z,z,world:p,clip:[x*2/width,y*2/height,(far+near)/(far-near)*z-2*far*near/(far-near),z]};
    };
  }

  // Solve |screen offset| = lens * |axis| / (distance - towardEye)
  // for the minimum distance at each corner of the board's bounding box.
  function fitBoard(w,h,cols,rows,yaw,pitch) {
    const lens = Math.min(w,h)*1.04, inset = Math.min(12, w/10, h/10);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const up = Math.sin(pitch), forward = Math.cos(pitch);
    let distance = 0;
    for (const x of [-cols/2, cols/2]) for (const z of [-rows/2, rows/2]) {
      const lateral = x*cos - z*sin, along = x*sin + z*cos;
      for (const y of [-.22, .24]) {
        const vertical = y*forward - along*up;
        const towardEye = y*up + along*forward;
        distance = Math.max(distance, towardEye + lens * Math.max(
          Math.abs(lateral)/(w/2-inset), Math.abs(vertical)/(h/2-inset)));
      }
    }
    return distance;
  }

  function quad(emit,a,b,c,d,color,id) {
    if (emit.quad) return emit.quad(a,b,c,d,color,id);
    else { emit(a,b,c,color,id); emit(a,c,d,color,id); }
  }
  function slab(emit,x,z,base,top,size,bevel,color,id,depth=.09) {
    const ring = (s,y) => [[x-s,y,z-s],[x-s,y,z+s],[x+s,y,z+s],[x+s,y,z-s]];
    const a = ring(size,base), b = ring(size,top-depth), c = ring(size-bevel,top);
    quad(emit,...c,color,id);
    for(let i=0;i<4;i++) {
      const j=(i+1)%4;
      quad(emit,b[j],b[i],a[i],a[j],color,id);
      quad(emit,c[j],c[i],b[i],b[j],color,id);
    }
  }
  function box(emit,x,y,z,w,h,d,color) {
    const a=[x-w,y-h,z-d], b=[x-w,y-h,z+d], c=[x+w,y-h,z+d], e=[x+w,y-h,z-d];
    const A=[x-w,y+h,z-d], B=[x-w,y+h,z+d], C=[x+w,y+h,z+d], E=[x+w,y+h,z-d];
    quad(emit,A,B,C,E,color); quad(emit,b,a,A,B,color); quad(emit,c,b,B,C,color);
    quad(emit,e,c,C,E,color); quad(emit,a,e,E,A,color); quad(emit,e,c,b,a,color);
  }
  function gem(emit,x,y,z,w,h,color,sides=5) {
    for(let i=0;i<sides;i++) {
      const p = j => [x+Math.cos(j*TAU/sides)*w,y,z+Math.sin(j*TAU/sides)*w];
      emit([x,y+h,z],p(i+1),p(i),color); emit([x,y-h,z],p(i),p(i+1),color);
    }
  }
  function disk(emit,x,y,z,w,d,color) {
    for(let i=0;i<12;i++) {
      const p=j=>[x+Math.cos(j*TAU/12)*w,y,z+Math.sin(j*TAU/12)*d];
      emit([x,y,z],p(i+1),p(i),color);
    }
  }
  const top = c => c.open ? .025 : .24;
  // Shared horizontal dimensions and heights for the visible tile and the
  // loss collider. Use the outer edge height across the narrow tile seams.
  const tileOuter=.486, tileRim=.414, tileWell=.339, openRimY=.103, closedEdgeY=.153;
  function fixedGround(state) {
    const {cols,rows}=state, open=state.cells.map(cell=>Boolean(cell.open));
    const minX=-.5, maxX=cols-.5, minZ=-.5, maxZ=rows-.5;
    const heightAt=(x,z)=>{
      x=Math.max(minX,Math.min(maxX,x)); z=Math.max(minZ,Math.min(maxZ,z));
      let height=-Infinity;
      // Include both neighbors at a seam instead of introducing a slit or a
      // direction-dependent step. Each tile's sections are square rings.
      for(let row=Math.max(0,Math.ceil(z-.5));row<=Math.min(rows-1,Math.floor(z+.5));row++)
        for(let col=Math.max(0,Math.ceil(x-.5));col<=Math.min(cols-1,Math.floor(x+.5));col++) {
          const r=Math.min(tileOuter,Math.max(Math.abs(x-col),Math.abs(z-row)));
          const opened=open[row*cols+col], y=top({open:opened});
          const surface=opened ? y+(openRimY-y)*Math.max(0,Math.min(1,(r-tileWell)/(tileRim-tileWell)))
            : y+(closedEdgeY-y)*Math.max(0,(r-tileRim)/(tileOuter-tileRim));
          height=Math.max(height,surface);
        }
      return height;
    };
    return Object.freeze({minX,maxX,minZ,maxZ,heightAt});
  }
  const gold=rgb(0xffdf8d), flag=rgb(0xffcd59), flagBase=rgb(0x101c2b);
  const strike=rgb(0xff6aa4), mine=rgb(0xcc5681);
  const caps = [0x28508a,0x23467c].map(rgb);
  const shoulder = rgb(0x628fca), sidewall = rgb(0x203d67);
  const well = [0xa1e2c7,0x90d6ba].map(rgb);
  const lip = rgb(0x67b697), recess = [0x468a77,0x77bea6,0x77bea6,0x468a77].map(rgb);
  const ring = (x,z,r,y) => [[x-r,y,z-r],[x-r,y,z+r],[x+r,y,z+r],[x+r,y,z-r]];

  function tileBody(emit,x,z,open,focused,id) {
    const y=top({open});
    const bottom=ring(x,z,tileOuter,-.22);
    const edge=ring(x,z,tileOuter,open?openRimY:closedEdgeY);
    const rim=ring(x,z,tileRim,open?openRimY:y);
    const floor=open?ring(x,z,tileWell,y):rim;
    const border=open?lip:shoulder;
    for(let i=0;i<4;i++) {
      const j=(i+1)%4;
      quad(emit,edge[j],edge[i],bottom[i],bottom[j],sidewall,id);
      quad(emit,rim[j],rim[i],edge[i],edge[j],border,id);
      if(open)quad(emit,floor[j],floor[i],rim[i],rim[j],recess[i],id);
    }
    // Keep inlaid trim at the cap's painter-sort position, so the cap cannot
    // cover the far edge of its own trim in the Canvas backend.
    const capDepth=quad(emit,...floor,(open?well:caps)[(x+z)%2],id);
    if(focused) {
      // Inlaid contrasting outline on the horizontal face, above its depth plane.
      const size=(open?tileWell:tileRim)-.018;
      const trim = (outer,inner,color) => {
        const a=ring(x,z,outer,y+.001), b=ring(x,z,inner,y+.001);
        for(let i=0;i<4;i++) {
          const j=(i+1)%4;
          emit.quad(a[i],a[j],b[j],b[i],color,-1,capDepth);
        }
      };
      trim(size,size-.025,flagBase);
      trim(size-.025,size-.085,gold);
    }
  }
  function tiles(state,focus,emit,blastTile) {
    state.cells.forEach((c,i) => {
      const x=i%state.cols,z=Math.floor(i/state.cols),y=top(c);
      tileBody(emit,x,z,c.open,i===focus,i);
      if(c.flag && !(state.status==='lost' && c.mine)) {
        disk(emit,x,y+.008,z,.16,.16,flagBase);
        box(emit,x,y+.34,z,.043,.34,.043,flagBase);
        const a=[x,y+.68,z],b=[x,y+.30,z],p=[x+.45,y+.49,z];
        emit(a,b,p,flag); emit(p,b,a,flag);
      }
      if ((c.open || state.status==='lost') && c.mine) {
        const hit=c.open;
        if(hit) disk(emit,x,y+.003,z,.30,.30,mine);
        if(i!==blastTile)gem(emit,x,y+.23,z,.23,hit?.33:.23,hit?strike:mine);
      }
    });
  }
  // M1 (chk-1798819181059-1): board-local right/toward viewer/up maps
  // to world +X/+Z/+Y at the reference front; the key does not orbit.
  const keyLight=unit([-.45,.82,.35]);
  const stone=[.05,.62], exposed=[.03,.78], exterior=[.02,.60];
  // Luna's fracture surfaces override the original M1 gold material only.
  const cut={color:rgb(0xc91e36),material:[.02,.56]};
  const rim={color:rgb(0xff5963),material:[.02,.46]};
  const unlit=[-1,1];
  const linearPalette=new WeakMap();
  function linearColor(color){
    // All current board and fragment emitter colors are display RGB: Luna
    // applies the GLB factor in linear space, then returns sRGB to this API.
    let value=linearPalette.get(color);
    if(!value){
      value=color.map(v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4));
      linearPalette.set(color,value);
    }
    return value;
  }
  const m1Vertex=`
    precision highp float;
    attribute vec4 aClip;
    attribute vec3 aWorld, aNormal, aColor;
    attribute vec2 aMaterial;
    varying vec3 vWorld, vNormal, vColor;
    varying vec2 vMaterial;
    void main(){
      gl_Position=aClip;
      vWorld=aWorld; vNormal=aNormal; vColor=aColor; vMaterial=aMaterial;
    }`;
  const m1Fragment=`
    precision highp float;
    varying vec3 vWorld, vNormal, vColor;
    varying vec2 vMaterial;
    uniform vec3 uEye, uLight;
    uniform bool uStylized;
    const float PI=3.14159265359;
    const vec3 cool=vec3(.56,.51,.92), warm=vec3(1.10,.96,.80);
    float sat(float x){return clamp(x,0.,1.);}
    vec3 displayRGB(vec3 c){
      c=c/(1.+c); // unit exposure, Reinhard; ordinary WebGL canvas stores display RGB
      return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
    }
    vec3 lightM1(){
      vec3 towardEye=uEye-vWorld;
      if(dot(vNormal,vNormal)<1e-8 || dot(towardEye,towardEye)<1e-8)return vec3(0.);
      vec3 N=normalize(vNormal), V=normalize(towardEye), L=uLight;
      float x=sat(dot(N,L)), y=sat(dot(N,V));
      if(y<=0.)return vec3(0.);
      vec3 fill=uStylized?.06*vColor*cool:vec3(0.);
      vec3 halfSum=V+L;
      if(x<=0. || dot(halfSum,halfSum)<1e-8)return fill;
      vec3 H=normalize(halfSum);
      float m=sat(vMaterial.x), r=clamp(vMaterial.y,.04,1.);
      float a=r*r, a2=a*a, nh=sat(dot(N,H)), nh2=nh*nh;
      float q=(1.-nh2)+nh2*a2;
      float D=a2/(PI*q*q);
      float Vis=.5/max(x*sqrt(y*y*(1.-a2)+a2)+y*sqrt(x*x*(1.-a2)+a2),1e-5);
      vec3 F0=mix(vec3(.04),vColor,m);
      vec3 F=F0+(1.-F0)*pow(1.-sat(dot(H,V)),5.);
      vec3 d=(1.-F)*(1.-m)*vColor/PI, s=D*Vis*F;
      if(!uStylized)return 3.2*x*(d+s);
      float b=smoothstep(.36,.56,x);
      float angular=mix(x,.18+.68*b,.72*smoothstep(0.,.12,x));
      vec3 rim=.08*x*pow(1.-y,4.)*vec3(.65,.72,1.);
      return fill+rim+3.2*(d*mix(cool,warm,b)*angular+.65*x*s/(1.+s));
    }
    void main(){
      gl_FragColor=vec4(vMaterial.x<0.?vColor:displayRGB(lightM1()),1.);
    }`;
  function glBackend(canvas,stylized) {
    const gl = canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:false});
    if(!gl) return null;
    const failure=(stage,message)=>Object.assign(new Error(message||'No driver log'),{stage});
    const shader = (type,source,label) => {
      const s=gl.createShader(type); gl.shaderSource(s,source); gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){
        const log=gl.getShaderInfoLog(s); gl.deleteShader(s); throw failure(`${label}-compile-error`,log);
      }
      return s;
    };
    const vs=shader(gl.VERTEX_SHADER,m1Vertex,'vertex');
    let fs;
    try { fs=shader(gl.FRAGMENT_SHADER,m1Fragment,'fragment'); }
    catch(error){gl.deleteShader(vs);throw error;}
    const program=gl.createProgram(); gl.attachShader(program,vs); gl.attachShader(program,fs); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      const log=gl.getProgramInfoLog(program); gl.deleteProgram(program); throw failure('link-error',log);
    }
    const buffer=gl.createBuffer(), attrs=['aClip','aWorld','aNormal','aColor','aMaterial'].map(name=>gl.getAttribLocation(program,name));
    const eyeUniform=gl.getUniformLocation(program,'uEye');
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program,'uLight'),keyLight);
    gl.uniform1i(gl.getUniformLocation(program,'uStylized'),Number(stylized));
    const sizes=[4,3,3,3,2], stride=15;
    let data=new Float32Array(0);
    return (faces,w,h,eye) => {
      const needed=faces.reduce((n,{p})=>n+3*(p.length-2)*stride,0);
      if(data.length<needed)data=new Float32Array(Math.max(needed,data.length*2));
      let k=0;
      for(const {p,c,n,material} of faces) {
        const base=material===unlit?c:linearColor(c);
        for(let i=1;i<p.length-1;i++) for(const j of [0,i,i+1]) {
          data.set(p[j].clip,k);
          data.set(p[j].world,k+4); data.set(n,k+7);
          data.set(base,k+10); data.set(material,k+13);
          k+=stride;
        }
      }
      gl.viewport(0,0,w,h); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER,buffer); gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,k),gl.DYNAMIC_DRAW);
      gl.uniform3fv(eyeUniform,eye);
      let offset=0;
      attrs.forEach((loc,i)=>{
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,sizes[i],gl.FLOAT,false,stride*4,offset*4);
        offset+=sizes[i];
      });
      gl.drawArrays(gl.TRIANGLES,0,k/stride);
    };
  }
  function software(ctx,faces) {
    faces.sort((a,b)=>b.depth-a.depth);
    for(const {p,c,gain} of faces) {
      ctx.fillStyle=`rgb(${c.map(v=>Math.round(v*gain*255)).join(',')})`;
      ctx.beginPath(); ctx.moveTo(p[0].x,p[0].y);
      for(let i=1;i<p.length;i++)ctx.lineTo(p[i].x,p[i].y);
      ctx.closePath(); ctx.fill();
    }
  }
  function pickFace(faces,x,y) {
    let closest=Infinity,id=-1;
    for(const {p:[a,b,c],id:index} of faces) {
      if(x<Math.min(a.x,b.x,c.x)||x>Math.max(a.x,b.x,c.x)||y<Math.min(a.y,b.y,c.y)||y>Math.max(a.y,b.y,c.y))continue;
      const den=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
      if(Math.abs(den)<1e-8)continue;
      const u=((b.y-c.y)*(x-c.x)+(c.x-b.x)*(y-c.y))/den;
      const v=((c.y-a.y)*(x-c.x)+(a.x-c.x)*(y-c.y))/den;
      const w=1-u-v;
      if(Math.min(u,v,w)<-1e-7)continue;
      const z=1/(u/a.z+v/b.z+w/c.z);
      if(z<closest){closest=z;id=index;}
    }
    return id;
  }

  class Scene3D {
    constructor(field,overlay,forceSoftware=false) {
      this.field=field; this.overlay=overlay; this.ctx=overlay.getContext('2d');
      this.forceSoftware=forceSoftware;
      this.shading=new URLSearchParams(root.location?.search).get('shading')==='pbr'?'pbr':'stylized';
      this.init();
      field.addEventListener('webglcontextlost',e=>{
        e.preventDefault(); this.gpu=null; this.overlay.dataset.webgl='context-lost'; this.invalidate?.();
      });
      field.addEventListener('webglcontextrestored',()=>{ this.init(); this.invalidate?.(); });
      this.reset();
    }
    init() {
      const data=this.overlay.dataset;
      this.gpu=null;
      if(data){delete data.webglError; data.webgl=this.forceSoftware?'forced-off':'unavailable';}
      if(this.forceSoftware)return;
      try {
        this.gpu=glBackend(this.field,this.shading==='stylized');
        if(this.gpu&&data)data.webgl='ready';
      }catch(error){
        const stage=error.stage||'init-error';
        if(data){data.webgl=stage;data.webglError=error.message;}
        root.console.error(`Board WebGL M1 (${this.shading}): ${stage}: ${error.message}`);
      }
    }
    reset() { this.yaw=.26; this.pitch=.93; this.zoom=1; this.follow=false; }
    orbit(dx,dy) { this.yaw=(this.yaw-dx*.009)%TAU; this.pitch=Math.max(.32,Math.min(1.40,this.pitch+dy*.008)); }
    magnify(factor) { this.zoom=Math.max(.64,Math.min(2.3,this.zoom*factor)); }
    draw(state,focus,pose,mesh) {
      this.lossActivity=null;
      const rect=this.overlay.getBoundingClientRect(), w=rect.width, h=rect.height;
      if(!w||!h)return;
      const dpr=Math.min(root.devicePixelRatio||1,2), width=Math.round(w*dpr),height=Math.round(h*dpr);
      for(const canvas of [this.field,this.overlay]) { if(canvas.width!==width) canvas.width=width; if(canvas.height!==height)canvas.height=height; }
      const center=[(state.cols-1)/2,0,(state.rows-1)/2];
      if(this.follow){center[0]+=(pose.x-center[0])*.72;center[2]+=(pose.z-center[2])*.72;}
      const distance=fitBoard(w,h,state.cols,state.rows,this.yaw,this.pitch)/this.zoom;
      this.project=camera(w,h,center,this.yaw,this.pitch,distance);
      const faces=[], picks=[], trim=[];
      const clipped = v => v.z<=near||v.z>=far;
      const faceRecord=(p,c,gain,id)=>({p,c,gain,depth:p.reduce((sum,v)=>sum+v.z,0)/p.length,id});
      const faceFor=(p,color,n,id,material)=>Object.assign(faceRecord(p,color,bandGain(dot(n,light)),id),{n,material});
      const boardMaterial=id=>id<0?unlit:state.cells[id].open?exposed:stone;
      const emit=(a,b,c,color,id=-1,material=boardMaterial(id))=>{
        const p=[a,b,c].map(this.project);
        if(p.some(clipped))return;
        const n=unit(cross(sub(b,a),sub(c,a)));
        const face=faceFor(p,color,n,id,material);
        faces.push(face); if(id>=0)picks.push(face);
      };
      emit.quad=(a,b,c,d,color,id=-1,sortDepth)=>{
        const p=[a,b,c,d].map(this.project);
        if(p.some(clipped)) {
          // Keep the previous per-triangle visibility at the clip planes.
          emit(a,b,c,color,id); emit(a,c,d,color,id);
          return;
        }
        const face=faceFor(p,color,unit(cross(sub(b,a),sub(c,a))),id,boardMaterial(id));
        if(sortDepth!==undefined){face.depth=sortDepth;trim.push(face);}
        faces.push(face);
        // Picking keeps the original ordered triangle records, including each
        // triangle's mean depth, not the quad's painter-sort depth.
        if(id>=0) {
          picks.push(faceRecord([p[0],p[1],p[2]],face.c,face.gain,id),
            faceRecord([p[0],p[2],p[3]],face.c,face.gain,id));
        }
        return face.depth;
      };
      const defeat=state.status==='lost'?pose.defeat:null;
      if(!defeat)this.lossGround=null;
      else if(this.lossGround?.state!==state||this.lossGround.roundId!==defeat.roundId)
        this.lossGround={state,roundId:defeat.roundId,ground:fixedGround(state)};
      // Reuse projected board geometry while only the rover moves. Keep
      // per-frame mesh and blast faces out of the cache and Canvas sort.
      const stationaryView=pose.walking&&!this.follow&&!defeat;
      const key=stationaryView?[w,h,this.yaw,this.pitch,distance,state.cols,state.rows,focus,state.status,
        state.cells.map(c=>Number(!!c.open)+2*!!c.flag+4*!!c.mine).join('')].join(':'):null;
      if(key&&this.walkBoard?.key===key){
        faces.push(...this.walkBoard.faces);
        picks.push(...this.walkBoard.picks);
        trim.push(...this.walkBoard.trim);
      }else{
        tiles(state,focus,emit,defeat?.tileIndex);
        this.walkBoard=key?{key,faces:faces.slice(),picks:picks.slice(),trim:trim.slice()}:null;
      }
      // Only Luna's explicit fracture kinds can override the supplied color.
      // The same display RGB feeds Canvas and the WebGL linear decoder.
      const emitFragment=(a,b,c,color,id,kind)=>{
        const fracture=kind==='cut'?cut:kind==='rim'?rim:null;
        emit(a,b,c,fracture?fracture.color:color,id,fracture?fracture.material:exterior);
      };
      const modelDrawn=this.avatar?.draw({gpu:this.gpu,pose,defeat,ground:this.lossGround?.ground,emit:emitFragment,w,h,dpr,center,distance,
        yaw:this.yaw,pitch:this.pitch,project:this.project});
      mesh(emit,modelDrawn?{...pose,modelDrawn}:pose);
      this.picks=picks; this.state=state;
      const ctx=this.ctx;
      ctx.setTransform(width/w,0,0,height/h,0,0); ctx.clearRect(0,0,w,h);
      if(this.gpu) this.gpu(faces,width,height,eyeAt(center,this.yaw,this.pitch,distance)); else software(ctx,faces);
      // Draw the selected tile's inlay and numbers above the pointer-transparent model.
      if(modelDrawn)software(ctx,trim);
      this.overlay.dataset.backend=this.gpu?'webgl':'software';
      this.overlay.dataset.shading=this.gpu?this.shading:'legacy';
      ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.lineJoin='round';
      const inks=['','#152f64','#064b38','#7f2042','#503074','#773023','#084454','#253040','#522441'];
      state.cells.forEach((c,i)=>{
        if(!c.open||c.mine||!c.count)return;
        const x=i%state.cols,z=Math.floor(i/state.cols), a=this.project([x,.041,z]);
        const side=this.project([x+.45,.041,z]);
        const size=Math.max(9,Math.min(30,Math.hypot(a.x-side.x,a.y-side.y)*1.46));
        ctx.font=`800 ${size}px system-ui`; ctx.strokeStyle='#f4fcff'; ctx.lineWidth=Math.max(1.6,size/6);
        ctx.strokeText(c.count,a.x,a.y); ctx.fillStyle=inks[c.count]; ctx.fillText(c.count,a.x,a.y);
      });
      if(defeat)this.lossActivity={modelDrawn:modelDrawn===true,fragmentsMoving:Boolean(modelDrawn&&this.avatar?.fragmentsMoving===true)};
    }
    anchor(index) { return this.project?.([index%this.state.cols,top(this.state.cells[index]),Math.floor(index/this.state.cols)]); }
    pick(clientX,clientY) { const b=this.overlay.getBoundingClientRect(); return pickFace(this.picks||[],clientX-b.left,clientY-b.top); }
  }
  const api={Scene3D,camera,pickFace,box,gem,disk,rgb,top,bandGain};
  if(typeof module==='object')module.exports=api; else Object.assign(root,{StarScene:api});
})(globalThis);
