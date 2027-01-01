/* A transparent Three.js pass sharing the board's actual world and camera. */
(() => {
  'use strict';
  // The loaded texture outlives individual rounds. Cache failures too so a
  // blocked canvas read never turns into repeated work on subsequent losses.
  const diffusePixels=new WeakMap();
  function readDiffuse(map){
    if(diffusePixels.has(map))return diffusePixels.get(map);
    let pixels=null;
    try {
      const image=map.image,canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth||image.width;
      canvas.height=image.naturalHeight||image.height;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    } catch { /* Keep the legacy exterior if the atlas is unreadable. */ }
    diffusePixels.set(map,pixels);
    return pixels;
  }
  function faceSampler(material,attributes){
    const map=material?.map;
    const uv=map&&attributes[map.channel?'uv'+map.channel:'uv'];
    const pixels=uv&&material.color&&readDiffuse(map);
    if(!pixels)return null;
    const {width,height,data}=pixels;
    if(map.matrixAutoUpdate)map.updateMatrix();
    const coord=map.offset.clone(),color=material.color.clone();
    return (a,b,c)=>{
      coord.set((uv.getX(a)+uv.getX(b)+uv.getX(c))/3,
                (uv.getY(a)+uv.getY(b)+uv.getY(c))/3);
      // Three applies the atlas matrix, wrapping and flipY (false for glTF).
      map.transformUv(coord);
      if(!Number.isFinite(coord.x+coord.y))return;
      const x=Math.max(0,Math.min(width-1,Math.floor(coord.x*width)));
      const y=Math.max(0,Math.min(height-1,Math.floor(coord.y*height)));
      const i=4*(y*width+x);
      // Apply the linear GLB base factor, then return display RGB for Scene3D.
      color.setRGB(data[i]/255,data[i+1]/255,data[i+2]/255,map.colorSpace);
      return color.multiply(material.color).convertLinearToSRGB().toArray();
    };
  }
  // Skinning moves positions, not UVs or material groups. Build the palette
  // once per loaded skin, keyed by source triangle ordinal, never by pose.
  const palettes=new WeakMap();
  function exteriorPalette(mesh){
    if(palettes.has(mesh))return palettes.get(mesh);
    const {index,attributes,groups}=mesh.geometry;
    const samplers=[mesh.material].flat().map(mat=>faceSampler(mat,attributes));
    const vertexId=i=>index?index.getX(i):i;
    const palette=[];
    for(let i=0;i+2<(index?.count??attributes.position.count);i+=3){
      const group=samplers.length>1&&groups.find(g=>i>=g.start&&i<g.start+g.count);
      const sample=samplers[group?.materialIndex??0];
      const rgb=sample?.(vertexId(i),vertexId(i+1),vertexId(i+2));
      palette.push(rgb?.every(Number.isFinite)?Object.freeze(rgb):null);
    }
    palettes.set(mesh,palette);
    return palette;
  }
  function create(canvas,invalidate) {
    if(!canvas)return null;
    const data=canvas.dataset;
    let renderer,scene,camera,pivot,mixer,action,rig,elapsed=0;
    let width,height,pixelRatio,started=false,draws=0;
    let previous=null,phase=0,runIn=0,readyPose;
    const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    let stride=1.44; // Fallback for unnamed or stationary ankle tracks.
    function calibrateStride(){
      const feet=rig.filter(b=>/foot$/i.test(b.name));
      if(feet.length!==2)return;
      // In a symmetric walk each ankle sweeps one step relative to the
      // pelvis during stance. Measure both steps along Tripo's local +X
      // before applying rover yaw. World matrices already include scale.
      const lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
      action.setEffectiveWeight(1);
      readyPose.setEffectiveWeight(0);
      for(let i=0;i<32;i++){
        action.time=action.getClip().duration*i/32;
        mixer.update(0);
        pivot.updateMatrixWorld(true);
        const rootX=rig[0].matrixWorld.elements[12];
        feet.forEach((foot,k)=>{
          const x=foot.matrixWorld.elements[12]-rootX;
          lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);
        });
      }
      const steps=hi.map((x,k)=>x-lo[k]);
      if(steps.every(x=>x>=.25&&x<=1.2))stride=steps[0]+steps[1];
      action.time=0;
      action.setEffectiveWeight(0);
      readyPose.setEffectiveWeight(1);
      mixer.update(0);
      pivot.updateMatrixWorld(true);
    }
    function gait(pose,impact){
      const travel=previous?Math.hypot(pose.x-previous.x,pose.z-previous.z):0;
      const active=!reduced?.matches&&(pose.walking||impact);
      const walking=active&&travel<=2.88; // Teleport threshold in board units, independent of clip.
      previous={x:pose.x,z:pose.z};
      if(!walking){phase=runIn=0;}
      else if(pose.walkDelta>0||impact){
        const cycles=travel/stride;
        phase=(phase+cycles)%1;
        elapsed+=cycles*action.getClip().duration;
        runIn=Math.min(1,runIn+cycles*6);
      }
      // Keep a frozen first contact (not the bind pose) beneath the walk.
      // Redirecting mid-stride keeps both phase and blend; idle needs no RAF.
      const weight=runIn*runIn*(3-2*runIn);
      readyPose.setEffectiveWeight(1-weight);
      action.setEffectiveWeight(weight);
      action.time=phase*action.getClip().duration;
      mixer.update(0);
    }
    let body,origin,hips,fragments;
    const skins=[];
    const footY={value:0};
    function cel(shader){
      shader.uniforms.lunaFootY=footY;
      // Three has already decoded the map and evaluated the skinned normal.
      // Replace the lighting sum, not the alpha or output colour conversion.
      shader.fragmentShader='uniform float lunaFootY;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 Ncel=normalize(normal);
        vec3 Lcel=normalize(mat3(viewMatrix)*vec3(-3.,7.,5.));
        vec3 Vcel=normalize(vViewPosition);
        float dCel=dot(Ncel,Lcel);
        float wCel=clamp(fwidth(dCel)*.5,.015,.09);
        vec3 ramp=mix(vec3(.39,.36,.75),vec3(.79,.76,1.07),smoothstep(.08-wCel,.08+wCel,dCel));
        ramp=mix(ramp,vec3(1.45,1.21,1.03),smoothstep(.60-wCel,.60+wCel,dCel));
        float rimCel=pow(1.-clamp(dot(Ncel,Vcel),0.,1.),3.)*
          smoothstep(-.25,.6,dot(Ncel,normalize(mat3(viewMatrix)*vec3(4.,3.,-5.))));
        // Approximate hair mask from world height on the shared atlas.
        float head= smoothstep(1.21,1.49,cameraPosition.y-(vViewPosition*mat3(viewMatrix)).y-lunaFootY);
        float gloss=head*step(.0,dCel)*smoothstep(.88,.97,dot(Ncel,normalize(Lcel+Vcel)));
        outgoingLight=min(vec3(1.),diffuseColor.rgb*ramp+vec3(.25,.52,1.)*rimCel+vec3(.54,.41,.37)*gloss+totalEmissiveRadiance);
        #include <opaque_fragment>`);
    }
    function ground(){
      body.position.copy(origin);
      pivot.updateMatrixWorld(true);
      hips.setFromMatrixPosition(rig[0].matrixWorld);
      pivot.worldToLocal(hips);
      body.position.x-=hips.x;
      body.position.z-=hips.z;
      pivot.updateMatrixWorld(true);
    }
    function poseHash(){
      let hash=2166136261;
      for(const bone of rig)for(const v of bone.matrix.elements)
        hash=Math.imul(hash^Math.round(v*100000),16777619);
      return (hash>>>0).toString(16).padStart(8,'0');
    }
    data.load='idle';

    function hide(reason) {
      previous=null;phase=runIn=0;
      canvas.hidden=true;
      data.active='false';
      data.reason=reason;
      data.moving='false';
      return false;
    }
    function fail(error) {
      fragments=null;
      data.load='error';
      data.error=String(error?.message??error);
      hide('legacy');
      invalidate();
    }
    async function load() {
      started=true;
      const context=canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true});
      if(!context){data.load='unavailable';invalidate();return;}
      data.load='loading';
      try {
        const {scene:model,animations}=await AgentGLB.load("assets/luna.glb");
        if(data.load!=='loading')return;
        let textured=false;
        model.traverse(node=>{
          if(!node.isSkinnedMesh||!node.skeleton?.bones.length)return;
          rig??=node.skeleton.bones;
          skins.push(node);
          for(const mat of [node.material].flat())mat.onBeforeCompile=cel;
          textured||=[node.material].flat().some(mat=>mat?.map?.image);
        });
        const clip=animations[0];
        if(!rig||!textured||!clip?.tracks.length||!(clip.duration>0))throw new Error('Missing textured skin or walk clip');
        model.updateMatrixWorld(true);
        const bounds=new AgentGLB.Box3().setFromObject(model,true);
        const size=bounds.getSize(new AgentGLB.Vector3());
        if(!Number.isFinite(size.y)||size.y<=0)throw new Error('Invalid Luna bounds');
        const feet=bounds.getCenter(new AgentGLB.Vector3());
        feet.y=bounds.min.y;
        body=new AgentGLB.Group();
        body.add(model);
        body.position.copy(feet).multiplyScalar(-1);
        origin=body.position.clone();hips=new AgentGLB.Vector3();
        pivot=new AgentGLB.Group();
        pivot.add(body);
        pivot.scale.setScalar(1.80/size.y);
        scene=new AgentGLB.Scene();
        scene.add(pivot,new AgentGLB.AmbientLight(0xffece3,1.5));
        const key=new AgentGLB.DirectionalLight(0xfff4e6,3.2);
        const rim=new AgentGLB.DirectionalLight(0x94dfff,3.6);
        rim.position.set(4,3,-5);scene.add(rim);
        key.position.set(-3,7,5);scene.add(key);
        camera=new AgentGLB.PerspectiveCamera(45,1,.16,240);
        renderer=new AgentGLB.WebGLRenderer({canvas,context,alpha:true});
        renderer.setClearColor(0x000000,0);
        mixer=new AgentGLB.AnimationMixer(model);
        readyPose=mixer.clipAction(clip.clone()).play();
        readyPose.paused=true;
        action=mixer.clipAction(clip).setEffectiveWeight(0).play();
        mixer.update(0);
        calibrateStride();
        data.skinned='true';data.textured='true';data.clip=clip.name||'animations[0]';
        data.load='ready';
        invalidate();
      } catch(error) { fail(error); }
    }
    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault();fail(new Error('Luna WebGL context lost'));
    });

    function fracture(){
      const triangles=[],point=new AgentGLB.Vector3();
      for(const mesh of skins){
        const {index,attributes}=mesh.geometry;
        const vertices=Array.from({length:attributes.position.count},(_,i)=>
          mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld).toArray());
        const palette=exteriorPalette(mesh);
        const vertexId=i=>index?index.getX(i):i;
        for(let i=0;i+2<(index?.count??vertices.length);i+=3){
          const a=vertexId(i),b=vertexId(i+1),c=vertexId(i+2);
          const face=[vertices[a],vertices[b],vertices[c]];
          const color=palette[i/3];
          if(color)face.color=color;
          triangles.push(face);
        }
      }
      // Keep the request on the captured mesh across single-argument wrappers.
      triangles.bisectGroups=true;
      return globalThis.StarSlicer.slice(triangles);
    }
    const hz=90, axes=[0,1,2];
    function rigid({center,triangles,caps,group},id){
      const indices=new Map(),local=[],world=[],faces=[],edges=new Map();
      function index(p){
        if(!indices.has(p)){
          indices.set(p,local.length);
          local.push(p.map((v,k)=>v-center[k]));world.push(p.slice());
        }
        return indices.get(p);
      }
      const blue=[.18,.56+id%3*.12,1],scarlet=[201/255,30/255,54/255],light=[1,89/255,99/255];
      for(const f of triangles)faces.push([...f.map(index),f.color??blue,'exterior']);
      const key=p=>p.map(x=>Math.round(x*1e6)).join(':');
      for(const f of caps){
        faces.push([...f.map(index),scarlet,'cut']);
        for(const i of axes){
          const a=f[i],b=f[(i+1)%3],c=f[(i+2)%3];
          const k=[key(a),key(b)].sort().join('|');
          if(edges.has(k))edges.delete(k);else edges.set(k,[a,b,c]);
        }
      }
      // Only unpaired contour edges, not the cap triangulation diagonals.
      for(const [a,b,c] of edges.values()){
        const u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
        const n=axes.map(i=>u[(i+1)%3]*v[(i+2)%3]-u[(i+2)%3]*v[(i+1)%3]);
        const len=Math.hypot(...n),width=Math.hypot(...u);
        if(len<1e-13||width<1e-7)continue;
        const rise=n.map(x=>x*.000002/len);
        const fraction=Math.min(.9,.012*width/len);
        const strip=(p,t)=>index(p.map((x,i)=>x+rise[i]+t*fraction*(c[i]-x)));
        const l=strip(a,0),r=strip(b,0),s=strip(b,1),t=strip(a,1);
        faces.push([l,r,s,light,'rim'],[l,s,t,light,'rim']);
      }
      return {id,group,center,local,world,faces,min:[],max:[],angle:0,tilt:0,supportId:null};
    }
    function launch(pieces,board,pose){
      // Fan the eight source groups into separate landing lanes. Shift the
      // entire fan inward near a boundary rather than piling up at the wall.
      const inside=(k,x)=>Math.max(board.lo[k]+1.9,Math.min(board.hi[k]-1.9,x));
      const x=inside(0,pose.x),z=inside(2,pose.z);
      for(const p of pieces){
        const g=p.group,outer=!!(g&2),sign=g&4?1:-1;
        const dx=sign*(outer?1.3:.52),dz=(g&1?1:-1)*(outer?.53:1.31);
        const mate=pieces.find(q=>q!==p&&q.group===g);
        const upper=mate&&p.center[1]>mate.center[1];
        // Horizontal cuts retain nearly parallel contact faces; other
        // groups tumble freely. Support is resolved by collision, not by ID.
        const flat=mate&&Math.abs(p.center[1]-mate.center[1])>.22&&!outer;
        p.spin=sign*(flat?.36+g*.05:2.1+p.id*.14);
        p.roll=flat?0:(upper?-1:1)*(2.4+g*.28);
        p.velocity=[(x+dx-p.center[0])/.8,2.85+(upper?.55:0)+g*.045,(z+dz-p.center[2])/.8];
      }
    }
    function measure(p,render=false){
      const c=Math.cos(p.angle),s=Math.sin(p.angle),u=Math.cos(p.tilt),v=Math.sin(p.tilt);
      const [X,Y,Z]=p.center;
      let l=Infinity,b=l,f=l,r=-l,t=r,h=r;
      for(let i=0;i<p.local.length;i++){
        const a=p.local[i],q=a[0]*u-a[1]*v;
        const x=X+c*q+s*a[2],y=Y+v*a[0]+u*a[1],z=Z+c*a[2]-s*q;
        l=Math.min(l,x);b=Math.min(b,y);f=Math.min(f,z);
        r=Math.max(r,x);t=Math.max(t,y);h=Math.max(h,z);
        if(render){const w=p.world[i];w[0]=x;w[1]=y;w[2]=z;}
      }
      p.min=[l,b,f];p.max=[r,t,h];
    }
    function freeze(g){
      const {minX,maxX,minZ,maxZ}=g,tiles=[];
      for(let x=Math.ceil(minX);x<maxX;x++)for(let z=Math.ceil(minZ);z<maxZ;z++)
        // The conservative box spans a tile's raised open rim as well as
        // its recessed center. Sample inside the edge, away from seams.
        tiles.push([x,z,Math.max(g.heightAt(x,z),g.heightAt(x+.45,z))]);
      return {lo:[minX,0,minZ],hi:[maxX,0,maxZ],tiles};
    }
    function shift(p,k,d){p.center[k]+=d;p.min[k]+=d;p.max[k]+=d;}
    function step(sim){
      const {pieces,board}=sim;
      for(const p of pieces){
        p.velocity[1]-=10/hz;
        for(const k of axes)p.center[k]+=p.velocity[k]/hz;
        p.angle+=p.spin/hz;p.tilt+=p.roll/hz;
        measure(p);
        for(const k of [0,2]){
          const d=Math.max(0,board.lo[k]-p.min[k])+Math.min(0,board.hi[k]-p.max[k]);
          if(d){shift(p,k,d);if(d*p.velocity[k]<0)p.velocity[k]*=-.32;}
        }
      }
      // Bottom-up sequential impulses: earlier bodies are the resolved
      // support manifold. Use conservative transformed boxes for contacts.
      const order=pieces.slice().sort((a,b)=>a.min[1]-b.min[1]||a.id-b.id);
      let quiet=true;
      for(const p of order){
        let floor=-Infinity,base=null;
        for(const [x,z,y] of board.tiles)if(x+.5>=p.min[0]&&x-.5<=p.max[0]&&z+.5>=p.min[2]&&z-.5<=p.max[2])floor=Math.max(floor,y);
        for(const q of order){
          if(q===p)break;
          // Adjacent cut faces share overlapping boxes while separating.
          // Don't push the whole pose up a tower of airborne boxes.
          if(!q.grounded||p.velocity[1]>0)continue;
          if(q.max[1]>floor&&p.min[0]<q.max[0]&&p.max[0]>q.min[0]&&p.min[2]<q.max[2]&&p.max[2]>q.min[2]){
            floor=q.max[1];base=q;
          }
        }
        p.supportId=null;p.grounded=false;
        const vel=p.velocity;
        if(p.min[1]<=floor+1e-8){
          shift(p,1,floor-p.min[1]);
          const normal=base?base.velocity[1]:0,impact=normal-vel[1];
          if(impact>=0){
            vel[1]=normal+(impact>1?impact*.14:0);
            vel[0]*=.68;vel[2]*=.68;p.spin*=.68;p.roll*=.68;
            p.grounded=vel[1]===0;
            if(base&&p.grounded)p.supportId=base.id;
          }
        }else quiet=false;
        if(Math.hypot(...vel,p.spin,p.roll)>.008)quiet=false;
      }
      sim.tick++;
      sim.settled=quiet;
    }
    function scatter(emit,defeat){
      const sim=fragments;
      const target=defeat.reducedMotion?900:Math.min(sim.tick+180,Math.floor(defeat.elapsedMs*hz/1000));
      while(!sim.settled&&sim.tick<target)step(sim);
      for(const p of sim.pieces){
        if(p.renderTick!==sim.tick){measure(p,true);p.renderTick=sim.tick;}
        for(const [a,b,c,color,kind] of p.faces)emit(p.world[a],p.world[b],p.world[c],color,-1,kind);
      }
    }
    return {
      get ready(){return data.load==='ready';},
      get fragmentsMoving(){return !!fragments&&!fragments.settled;},
      fragmentState(){return fragments?{settled:fragments.settled,pieces:fragments.pieces.map(({id,center,min,max,supportId})=>
        ({id,center:center.slice(),min:min.slice(),max:max.slice(),supportId}))}:null;},
      rewind(){fragments=null;previous=null;phase=runIn=elapsed=0;if(mixer)mixer.setTime(0);},
      draw({gpu,pose,defeat,emit,w,h,dpr,center,distance,yaw,pitch,project,ground:board}) {
        if(!gpu)return hide('software');
        if(defeat&&(data.load!=='ready'||!globalThis.StarSlicer))return hide('defeat');
        if(!started)void load();
        if(data.load!=='ready')return hide('legacy');
        const anchor=project([pose.x,pose.y,pose.z]);
        if(!defeat&&(anchor.z<=camera.near||anchor.z>=camera.far))return hide('clipped');
        try {
          if(defeat&&fragments){scatter(emit,defeat);return true;}
          if(w!==width||h!==height||dpr!==pixelRatio){
            width=w;height=h;pixelRatio=dpr;
            renderer.setDrawingBufferSize(w,h,dpr);
            camera.aspect=w/h;
            camera.fov=2*Math.atan(h/(2*Math.min(w,h)*1.04))*180/Math.PI;
            camera.updateProjectionMatrix();
          }
          camera.position.set(center[0]+Math.sin(yaw)*Math.cos(pitch)*distance,
            center[1]+Math.sin(pitch)*distance,center[2]+Math.cos(yaw)*Math.cos(pitch)*distance);
          camera.lookAt(...center);
          pivot.position.set(pose.x,pose.y,pose.z);
          footY.value=pose.y;
          // Tripo faces +X; the rover's zero heading is +Z, including impact.
          pivot.rotation.y=pose.yaw-Math.PI/2;
          gait(pose,!!defeat);
          ground();
          if(defeat){
            hide('defeat');
            const pieces=fracture().map(rigid);
            if(!pieces.length)throw Error('Empty Luna fracture');
            fragments={pieces,board:freeze(board),tick:0,settled:false};
            launch(pieces,fragments.board,pose);
            step(fragments);
            scatter(emit,defeat);
            return true; // suppress only the rover body; its blast still draws
          }
          camera.clearViewOffset();
          renderer.render(scene,camera);
          // At rest pin the visible sole rather than the pelvis. Read only
          // the small contact region; keep the world rig and walk unchanged.
          if(!pose.walking&&anchor.x>0&&anchor.x<w&&anchor.y>0&&anchor.y<h){
            const gl=renderer.getContext(),sx=canvas.width/w,sy=canvas.height/h;
            const x0=Math.max(0,Math.floor((anchor.x-80)*sx)),y0=Math.max(0,Math.floor((h-anchor.y-64)*sy));
            const rw=Math.min(canvas.width-x0,Math.ceil(160*sx)),rh=Math.min(canvas.height-y0,Math.ceil(128*sy));
            const pixels=new Uint8Array(rw*rh*4);
            gl.readPixels(x0,y0,rw,rh,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
            for(let y=0;y<rh;y++){
              let left=rw,right=-1;
              for(let x=0;x<rw;x++)if(pixels[4*(y*rw+x)+3]>100){left=Math.min(left,x);right=x;}
              if(right<0)continue;
              const dx=(x0+(left+right+1)/2)/sx-anchor.x,dy=h-(y0+y)/sy-anchor.y;
              camera.setViewOffset(w,h,Math.round(dx*sx)/sx,Math.round(dy*sy)/sy,w,h);
              renderer.render(scene,camera);
              break;
            }
          }
          if(!renderer.info.render.triangles||renderer.getContext().isContextLost())throw new Error('Luna draw unavailable');
          canvas.hidden=false;
          data.active='true';data.reason='webgl';
          data.x=anchor.x.toFixed(3);data.y=anchor.y.toFixed(3);
          data.yaw=pose.yaw.toFixed(4);data.height=pose.y.toFixed(4);
          data.moving=String(pose.walking);
          data.walk=elapsed.toFixed(6);data.clipTime=action.time.toFixed(6);
          data.pose=poseHash();
          data.draw=String(++draws);
          return true;
        } catch(error) {fail(error);return false;}
      }
    };
  }
  globalThis.StarLuna={create};
})();