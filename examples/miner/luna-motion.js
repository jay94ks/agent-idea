(() => {
  'use strict';
  const out=document.getElementById('out'),frame=document.getElementById('game');
  const check=(condition,message)=>{if(!condition)throw Error(message);};
  const step=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  async function until(label,predicate,ms=24000){
    const deadline=performance.now()+ms;
    do {const value=predicate();if(value)return value;await step();} while(performance.now()<deadline);
    throw Error(`Timed out: ${label}`);
  }
  function result(text,state){
    out.textContent=text;out.dataset.result=state;
    document.documentElement.dataset.agentVerify=state;
  }
  function verifyWalk(start,moving,stop,rest){
    const unique=field=>new Set(moving.map(s=>s[field])).size;
    check(moving.length>=2&&unique('position')>=2&&unique('projection')>=2,
      `Frozen movement (${moving.length} draws; ${start.position} → ${stop.position})`);
    check(unique('pose')>=2&&unique('clip')>=2&&moving.some(s=>s.walk>start.walk),'Frozen walk pose or mixer');
    check(stop.position!==start.position&&stop.walk>=Math.max(...moving.map(s=>s.walk)),'Travel did not finish');
    check(rest.length>=3&&rest.every(s=>s.position===stop.position&&s.projection===stop.projection&&
      s.walk===stop.walk&&s.pose===stop.pose&&s.clip===stop.clip&&!s.moving&&!s.walking),'Walk continued at rest');
  }
  async function run(width,height){
    frame.style.width=width+'px';frame.style.height=height+'px';
    const doc=await until('production DOM',()=>frame.contentDocument?.getElementById('luna-model')&&frame.contentDocument);
    const win=frame.contentWindow,$=id=>doc.getElementById(id);
    const board=$('board'),overlay=$('overlay'),model=$('luna-model');
    const key=value=>board.dispatchEvent(new win.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}));
    await until('board renderer',()=>overlay.dataset.backend);
    check(!win.matchMedia('(prefers-reduced-motion: reduce)').matches,'Use normal motion settings for this fixture');
    check(getComputedStyle(frame).width!=='0px','Production frame is not visible');
    const sample=()=>({draw:model.dataset.draw,height:Number(model.dataset.height),
      position:board.dataset.position,moving:board.dataset.moving==='true',
      walking:model.dataset.moving==='true',projection:`${model.dataset.x},${model.dataset.y}`,
      walk:Number(model.dataset.walk),clip:model.dataset.clipTime,pose:model.dataset.pose,yaw:model.dataset.yaw});
    const state=await until('Luna load outcome',()=>overlay.dataset.backend==='software'?'software':
      ['ready','error','unavailable'].includes(model.dataset.load)&&model.dataset.load);
    if(state==='software'||state==='unavailable'){
      key('ArrowRight');await until('legacy travel',()=>board.dataset.position==='1.00,0.00'&&board.dataset.moving==='false');
      check(model.hidden&&model.dataset.active==='false','Legacy move displayed GLB');
      result(`3D NOT RUN (${state}); legacy keyboard movement passed`,'not-run');return;
    }
    check(state==='ready',`Luna failed: ${model.dataset.error}`);
    await until('first visible render',()=>!model.hidden&&model.dataset.active==='true');
    check(model.dataset.skinned==='true'&&model.dataset.textured==='true'&&model.dataset.clip,'Missing actual textured skinned clip');
    check(win.getComputedStyle(model).pointerEvents==='none','Model intercepts pointers');
    let anchor;
    const proto=win.StarScene.Scene3D.prototype,draw=proto.draw;
    proto.draw=function(...args){draw.apply(this,args);anchor=this.anchor(69);};
    const offsets=[];
    // Read the composited draw buffer, not a placeholder or a load flag.
    function pixels(verifyFeet=false){
      const copy=doc.createElement('canvas');copy.width=model.width;copy.height=model.height;
      const ctx=copy.getContext('2d');ctx.drawImage(model,0,0);
      const rgba=ctx.getImageData(0,0,copy.width,copy.height).data;
      let count=0,hash=0;
      for(let i=3;i<rgba.length;i+=4)if(rgba[i]){count++;hash=(Math.imul(hash,31)^i^rgba[i-1])|0;}
      check(count>30&&count<copy.width*copy.height/3,`Not a transparent visible Luna draw: ${count} pixels`);
      if(verifyFeet){
        const rect=model.getBoundingClientRect();
        let row=-1,left=Infinity,right=-Infinity;
        for(let i=rgba.length-1;i>=3;i-=4)if(rgba[i]>100){
          const p=(i-3)/4,y=Math.floor(p/copy.width),x=p%copy.width;
          if(row<0)row=y;
          if(y!==row)break;
          left=Math.min(left,x);right=Math.max(right,x);
        }
        check(row>=0&&anchor,'No opaque foot pixels or tile 69 projection');
        // CSS coordinates from the actual bottom silhouette row. Pixel centers
        // horizontally, lower edge vertically (the visible sole contact).
        const x=((left+right)/2+.5)*rect.width/copy.width,y=(row+1)*rect.height/copy.height;
        const error=target=>Math.hypot(x-target,y-anchor.y);
        const offset=error(anchor.x);
        offsets.push(offset.toFixed(2));
        check(offset<=2&&error(anchor.x+56)>2,`Foot offset ${offsets} CSS px at ${width} (≤2 required)`);
      }
      return hash;
    }
    const firstPixels=pixels();
    await step(); // Keep the synchronous pixel readback out of the travel window.
    const start=sample();
    $('mode').click();
    const rect=overlay.getBoundingClientRect();
    // Search the lower projected board for a distant *real* clickable point.
    // Pointer capture requires a trusted pointer; dispatch the same production handlers
    // with the capture methods stubbed only for this synthetic pointer ID.
    const capture=overlay.setPointerCapture;
    function tap(x,y){
      const pointerId=187;
      overlay.setPointerCapture=id=>{if(id!==pointerId)capture.call(overlay,id);};
      try {
        for(const type of ['pointerdown','pointerup'])overlay.dispatchEvent(new win.PointerEvent(type,
          {clientX:x,clientY:y,button:0,pointerId,bubbles:true,cancelable:true}));
      } finally {overlay.setPointerCapture=capture;}
    }
    const moving=[];
    const observer=new win.MutationObserver(()=>{
      const s=sample();
      if(s.moving&&s.walking&&moving.at(-1)?.walk!==s.walk)moving.push(s);
    });
    observer.observe(model,{attributes:true,attributeFilter:['data-draw']});
    tap(rect.left+rect.width*.56,rect.top+rect.height*.74);
    const target=await until('active travel',()=>board.dataset.moving==='true'&&board.dataset.selected);
    await until('arrive from pointer',()=>board.dataset.moving==='false');
    observer.disconnect();
    check(target==='69'&&sample().position==='6.00,7.00',`Wrong target ${target} at ${width}`);
    const stop=sample(),lastPixels=pixels(true),rest=[];
    // Require separate successful draws even if the game has gone idle and
    // stopped requesting frames. Resetting the already-default view is a no-op
    // in world space but exercises the production redraw path.
    for(let i=0,last=stop;i<3;i++){
      $('view-reset').click();
      last=await until('fresh stationary draw',()=>model.dataset.draw!==last.draw&&sample());
      rest.push(last);
    }
    verifyWalk(start,moving,stop,rest);
    check(firstPixels!==lastPixels&&start.yaw!==stop.yaw,'Rendered travel or turn did not change');
    check($(`tile-${target}`).getAttribute('aria-label').endsWith('깃발'),'Pointer arrival did not flag selected tile');
    for(const [label,badMoving,badRest] of [['frozen',moving.map(()=>start),rest],['idle drift',moving,rest.map(s=>({...s,walk:s.walk+.01}))]]){
      let rejected=false;try{verifyWalk(start,badMoving,stop,badRest);}catch{rejected=true;}
      check(rejected,`Negative control accepted: ${label}`);
    }
    $('follow').click();
    await until('camera reprojection',()=>sample().projection!==stop.projection);
    for(let i=0;i<4;i++){
      const before=sample().projection;$('zoom-in').click();
      await until('zoom',()=>sample().projection!==before);
    }
    pixels(true);
    const grounded=sample();
    key(' ');
    await until('jump reprojection',()=>sample().height>grounded.height&&sample().projection!==grounded.projection);
    await until('jump lands',()=>sample().projection===grounded.projection);
    check(sample().walk===stop.walk,'Jump advanced walk');
    const wide=model.width;frame.style.width=width===390?'820px':'390px';
    await until('resize',()=>model.width!==wide);
    pixels();
    check(!model.hidden&&model.dataset.active==='true'&&sample().walk===stop.walk,
      'Resize hid Luna or advanced the stopped gait');
    const first=moving[0],last=moving.at(-1);
    proto.draw=draw;
    return `${width}×${height}: tile 69, ${moving.length} moving draws (${first.position} → ${last.position}), stable stop, both controls rejected, foot offsets ${offsets}px before/after follow +4, jump, resize`;
  }
  run(1366,768).then(async desktop=>{
    if(!desktop)return;
    frame.contentDocument.getElementById('restart').click();
    frame.style.width='390px';frame.style.height='844px';
    await step();await step();await step();
    const mobile=await run(390,844);
    if(mobile)result(`PASS: ${desktop}; ${mobile}`,'pass');
  }).catch(error=>result(`FAIL: ${error.message}`,'fail'));
})();