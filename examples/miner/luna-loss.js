(() => {
  'use strict';
  const frame=document.querySelector('#game'),out=document.querySelector('#out');
  const axes=[0,1,2], eps=1e-5, contact=.015;
  const step=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  function finish(state,text){out.textContent=text;out.dataset.result=document.documentElement.dataset.agentVerify=state;}
  async function wait(label,test){
    const end=performance.now()+20000;
    do {const value=test();if(value)return value;await step();} while(performance.now()<end);
    throw Error('Timeout: '+label);
  }
  const distance=(a,b)=>Math.hypot(...axes.map(i=>a[i]-b[i]));
  const edges=([a,b,c])=>[distance(a,b),distance(b,c),distance(c,a)].sort((x,y)=>x-y);
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function bounds(faces){
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const face of faces)for(const p of face)for(const i of axes){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
    return {min,max};
  }
  function verifyPiece(piece,faces,ground){
    const {min,max}=bounds(faces);
    check(distance(min,piece.min)<eps&&distance(max,piece.max)<eps,`Fragment ${piece.id} state disagrees with emitted world bounds`);
    check(min[0]>=ground.minX-eps&&max[0]<=ground.maxX+eps&&min[2]>=ground.minZ-eps&&max[2]<=ground.maxZ+eps,'Fragment outside board');
    for(const face of faces)for(const [x,y,z] of face)
      check(y>=ground.heightAt(x,z)-contact,'Fragment penetrated tile surface');
  }
  function supported(pieces){
    return pieces.some(upper=>{
      const lower=pieces.find(p=>p.id===upper.supportId&&p.id!==upper.id);
      return lower&&Math.abs(upper.min[1]-lower.max[1])<=contact&&
        [0,2].every(i=>Math.min(lower.max[i],upper.max[i])-Math.max(lower.min[i],upper.min[i])>eps);
    });
  }
  function unchanged(before,after){
    check(equal(before.faces,after.faces),'Settled world geometry disappeared, shrank or shifted');
  }
  function reject(label,probe){
    try {probe();} catch {return;}
    throw Error('Negative control accepted: '+label);
  }
  async function run(){
    await wait('renderer',()=>frame.contentDocument?.getElementById('overlay')?.dataset.backend);
    const win=frame.contentWindow,doc=frame.contentDocument,$=id=>doc.getElementById(id);
    const overlay=$('overlay'),model=$('luna-model'),board=$('board');
    await wait('model',()=>overlay.dataset.backend==='software'||['ready','error','unavailable'].includes(model.dataset.load));
    if(overlay.dataset.backend==='software'||model.dataset.load==='unavailable')return finish('not-run','WebGL NOT RUN: board or Luna context unavailable');
    check(model.dataset.load==='ready',`Luna load failed: ${model.dataset.error}`);
    check(win.StarSlicer?.slice,'Missing StarSlicer');
    const visible=()=>!model.hidden&&model.dataset.active==='true';
    await wait('first draw',visible);
    const slicer=win.StarSlicer,proto=win.StarScene.Scene3D.prototype,draw=proto.draw,seed=win.Minefield.prototype.seed;
    const mq=win.MediaQueryList.prototype, matches=Object.getOwnPropertyDescriptor(mq,'matches');
    const points=new WeakMap();
    let cuts=[],loss,latest,draws=0,scene;
    win.StarSlicer={slice(triangles){
      const result=slicer.slice(triangles);
      cuts.push({input:bounds(triangles),pieces:result.map(p=>({exterior:p.triangles.map(edges),caps:p.caps.map(edges)}))});
      return result;
    }};
    win.Minefield.prototype.seed=function(i){this.rng=()=>0;seed.call(this,i);};
    proto.draw=function(state,focus,pose,mesh){
      scene=this;draws++;
      const avatar=this.avatar,original=avatar.draw;
      // Observe the real projector inputs so unchanged board triangles can be
      // compared in world space even when the camera or viewport changes.
      let projector=this.project;
      Object.defineProperty(this,'project',{configurable:true,get:()=>projector,set:project=>{
        projector=p=>{const q=project(p);points.set(q,Array.from(p));return q;};
      }});
      const sample={faces:[],colors:[],kinds:[],age:pose.defeat?.elapsedMs,now:performance.now()};
      if(pose.defeat)avatar.draw=args=>{
        sample.ground=args.ground;
        return original.call(avatar,{...args,emit(a,b,c,color,id,kind){
          check(id===undefined||id===-1,'Fragment claimed a tile pick ID');
          sample.faces.push([a,b,c].map(p=>Array.from(p)));sample.colors.push(Array.from(color).join(','));
          sample.kinds.push(kind);
          args.emit(a,b,c,color,id,kind);
        }});
      };
      try {
        draw.call(this,state,focus,pose,(emit,p)=>{
          if(pose.defeat)sample.duplicate=!p.modelDrawn||!model.hidden;
          mesh(emit,p);
        });
        if(pose.defeat){
          sample.state=avatar.fragmentState?.();sample.moving=avatar.fragmentsMoving;
          sample.tile=pose.defeat.tileIndex;sample.reduced=pose.defeat.reducedMotion;
          loss.first??=sample;
          if(loss.last&&sample.faces.length&&loss.last.faces.length&&distance(sample.faces[0][0],loss.last.faces[0][0])>eps)loss.motion=true;
          loss.last=sample;
          loss.badDuplicate||=sample.duplicate;
          if(sample.state?.pieces.length&&sample.ground){
            for(const p of sample.state.pieces){
              check(p.min[0]>=sample.ground.minX-eps&&p.max[0]<=sample.ground.maxX+eps&&p.min[2]>=sample.ground.minZ-eps&&p.max[2]<=sample.ground.maxZ+eps,'Moving fragment outside board');
            }
          }
        }
        latest={sample,pose,fragmentState:avatar.fragmentState?.(),open:state.cells.map(c=>c.open),
          picks:this.picks.map(({p,id})=>({id,p:p.map(q=>points.get(q))}))};
      }catch(error){if(loss)loss.error??=error;else throw error;}
      finally{
        avatar.draw=original;
        Object.defineProperty(this,'project',{configurable:true,writable:true,value:projector});
      }
    };
    const key=key=>board.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    function boardSnapshot(){
      const grouped=Array.from({length:81},()=>[]),rect=overlay.getBoundingClientRect();
      check($('cells').querySelectorAll('[role=gridcell]').length===81,'Accessible board lost tiles');
      for(const {id,p} of latest.picks){check(grouped[id]&&p.every(Boolean),'Invalid board pick topology');grouped[id].push(p);}
      for(let i=0;i<81;i++){
        const {x,y}=scene.anchor(i);
        check(grouped[i].length&&scene.pick(rect.left+x,rect.top+y)===i,'Missing or changed tile pick '+i);
      }
      return grouped;
    }
    function fixedBoard(before,after,hit=-1){
      for(let i=0;i<81;i++)if(i!==hit)check(equal(before[i],after[i]),`Tile ${i} moved or fractured`);
    }
    function geometry(sample,cut){
      check(sample.ground&&sample.state?.pieces.length===cut.pieces.length,'Missing persistent fragment state or ground');
      const caps=new Set(),exterior=new Set();
      const scarlet=[201/255,30/255,54/255].join(','),light=[1,89/255,99/255].join(',');
      let cursor=0,rims=0;
      for(const [i,piece] of cut.pieces.entries()){
        const faces=[];
        for(const [kind,palette] of [['exterior',exterior],['caps',caps]])for(const expected of piece[kind]){
          const actual=sample.faces[cursor],color=sample.colors[cursor],material=sample.kinds[cursor++];
          check(actual&&distance(edges(actual),expected)<eps,'Missing, resized or replaced fragment faces');
          check(kind==='caps'?material==='cut'&&color===scarlet:material==='exterior','Wrong cap/exterior material or scarlet cut color');
          faces.push(actual);palette.add(color);
        }
        // Include the contour strips in the bounds check. Their vertices
        // are part of the emitted geometry, not part of the slicer output.
        const next=cut.pieces[i+1]?.exterior[0];
        while(cursor<sample.faces.length&&(!next||distance(edges(sample.faces[cursor]),next)>=eps)){
          check(!caps.has(sample.colors[cursor])&&!exterior.has(sample.colors[cursor]),'Unexpected extra exterior or cap face');
          check(sample.kinds[cursor]==='rim'&&sample.colors[cursor]===light,'Wrong raised rim material or color');
          rims++;
          faces.push(sample.faces[cursor++]);
        }
        verifyPiece(sample.state.pieces[i],faces,sample.ground);
      }
      check(caps.size&&exterior.size&&[...caps].some(c=>!exterior.has(c)),'No distinct cap surface material');
      check(rims>0,'No cut rim geometry');
    }
    function checkLoss(){if(loss?.error)throw loss.error;}
    async function lose(reduced){
      loss={};const count=cuts.length;
      key('Enter');
      await wait('safe opening',()=>doc.body.dataset.state==='playing'&&latest?.open[0]);
      const before=boardSnapshot();
      key('ArrowRight');key('Enter');
      await wait('real mine impact',()=>{checkLoss();return loss.first;});
      const first=loss.first,cut=cuts[count];
      check(doc.body.dataset.state==='lost'&&!$('retry').hidden&&first.tile===1&&board.dataset.position==='1.00,0.00','Not a real mine arrival');
      check(latest.pose.defeat.avatarId==='luna','Loss did not identify Luna');
      check(cuts.length===count+1&&cut?.pieces.length>1&&cut.input.min[0]<1&&cut.input.max[0]>1&&cut.input.max[1]-cut.input.min[1]>1,'Did not slice the posed GLB at the mine once');
      check(!loss.badDuplicate&&first.reduced===reduced,'Duplicate rover or wrong motion setting');
      geometry(first,cut);
      const revealed=boardSnapshot();
      fixedBoard(before,revealed,1);
      return {revealed,cut,count};
    }
    async function retry(){
      $('retry').click();
      await wait('recovery',()=>visible()&&doc.body.dataset.state==='ready'&&latest&&!latest.pose.defeat);
      check(latest.fragmentState===null&&!scene.avatar.fragmentsMoving&&board.dataset.position==='0.00,0.00'&&$('retry').hidden&&model.dataset.walk==='0.000000','Retry retained fragments or stale pose');
      boardSnapshot();
    }
    function orbit(){
      const id=187,rect=overlay.getBoundingClientRect(),capture=overlay.setPointerCapture;
      overlay.setPointerCapture=function(pointer){if(pointer!==id)capture.call(this,pointer);};
      try{
        for(const [type,dx] of [['pointerdown',0],['pointermove',32],['pointerup',32]])
          overlay.dispatchEvent(new win.PointerEvent(type,{pointerId:id,button:1,clientX:rect.left+50+dx,clientY:rect.top+50,bubbles:true,cancelable:true}));
      }finally{overlay.setPointerCapture=capture;}
    }
    async function persistence(round){
      const settled=await wait('stable fragment stack',()=>{checkLoss();return loss.last?.state?.settled&&!loss.last.moving&&loss.last;});
      geometry(settled,round.cut);
      check(supported(settled.state.pieces),'No overlapping vertically supported fragment pair');
      // Allow the independent blast animation to finish, then require an idle
      // interval. The orbit itself must produce a new draw after the old expiry.
      const idleMs=Math.max(2400-settled.age,0);
      await new Promise(resolve=>setTimeout(resolve,idleMs));checkLoss();
      const idle=draws;
      await new Promise(resolve=>setTimeout(resolve,250));checkLoss();
      check(draws===idle,'Settled scene keeps drawing without input');
      const anchor=scene.anchor(0),yaw=scene.yaw;
      orbit();
      await wait('orbit redraw',()=>{checkLoss();return draws>idle;});
      const after=loss.last;
      check(scene.yaw!==yaw&&scene.anchor(0).x!==anchor.x&&after.age>1700&&after.state?.settled&&!after.moving,'No settled post-1700ms camera redraw');
      unchanged(settled,after);geometry(after,round.cut);
      fixedBoard(round.revealed,boardSnapshot());
      check(!loss.badDuplicate&&cuts.length===round.count+1,'Repeated slice or duplicate during persistence');
      reject('expired geometry',()=>unchanged(settled,{faces:[]}));
      reject('shifted geometry',()=>unchanged(settled,{faces:settled.faces.map(face=>face.map(([x,y,z])=>[x+.05,y,z]))}));
      reject('moved tile',()=>fixedBoard(round.revealed,round.revealed.slice(1)));
      reject('invented stack',()=>check(supported(settled.state.pieces.map(p=>({...p,supportId:null}))),'Unsupported'));
    }
    function reduced(value){
      Object.defineProperty(mq,'matches',{...matches,get(){
        return this.media==='(prefers-reduced-motion: reduce)'?value:matches.get.call(this);
      }});
    }
    try{
      reduced(false);$('restart').click();
      await wait('normal restart draw',()=>latest&&!latest.pose.defeat&&visible());
      const normal=await lose(false);
      check(normal.cut.pieces.length>1&&loss.first.moving&&!loss.first.state.settled,'Normal fracture did not start moving');
      await persistence(normal);check(loss.motion,'No actual world-space fragment motion');
      await retry();
      await lose(false);check(loss.first.moving&&!loss.last.state.settled,'Early retry did not precede settlement');
      await retry();
      reduced(true);$('restart').click();
      const prior=draws;
      await wait('reduced restart draw',()=>draws>prior&&visible()&&!latest.pose.defeat);
      const reducedRound=await lose(true);
      check(loss.first.state.settled&&!loss.first.moving,'Reduced motion was not settled on first draw');
      await persistence(reducedRound);check(!loss.motion,'Reduced-motion fragments moved');
      await retry();
      check(cuts.length===3,'Unexpected captures across three losses');
      finish('pass',`PASS: WebGL actual Luna impact, one slice per loss, ${normal.cut.pieces.length} full-size capped fragments, scarlet cut and lighter rim at renderer input, bounded motion and supported stack, idle and persistent past 1700ms after orbit, 81 fixed picks, early/late retry and reduced motion, negative controls rejected`);
    }finally{
      proto.draw=draw;win.StarSlicer=slicer;win.Minefield.prototype.seed=seed;Object.defineProperty(mq,'matches',matches);
    }
  }
  run().catch(error=>finish('fail','FAIL: '+error.message));
})();