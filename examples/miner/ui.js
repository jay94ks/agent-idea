(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const levels=[[9,9,10],[16,16,40],[16,30,99]];
  const board=$('board'), overlay=$('overlay');
  const view=new StarScene.Scene3D($('field'),overlay,new URLSearchParams(location.search).get('renderer')==='software');
  const luna=globalThis.StarLuna?.create($('luna-model'),()=>invalidate());
  view.avatar=luna;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const dialogue={ready:'별빛 길을 함께 밝혀요!',playing:'별빛 단서를 따라 한 칸씩!',lost:'',won:'모든 안전한 길을 찾았어요!'};
  const ruins = 'assets/ruins-v3.png';
  const asset = file => window.__agentAssetMap?.[file] ?? file;
  const portrait=$('portrait');
  document.body.dataset.skin=portrait.dataset.skin='luna';
  $('name').textContent='루나';
  portrait.dataset.illustrated='';
  portrait.addEventListener('error',()=>{
    delete portrait.dataset.illustrated;
    portrait.src=asset('explorer-luna.svg');
  },{once:true});
  portrait.src=asset('assets/luna-v3.png');
  $('ruins').addEventListener('error', () => { $('ruins').hidden=true; }, {once:true});
  $('ruins').src=asset(ruins);
  const roundLabels={ready:'첫 칸을 선택하세요',playing:'탐사 중',won:'탐사 성공',lost:''};
  const fallbackDefeatDuration=2200; // Keep the legacy low-poly loss timeline.
  const blastDuration=StarRovers.blastDuration??620;
  const reducedBlastDuration=StarRovers.reducedBlastDuration??220;
  let game,rover,labels,flagMode,start,clock,frame=0,gesture;
  let roundId=0,defeat=null,expiry=null;
  let previousPaint;
  // Don't skip the visible transition after a long compositor stall. Normal
  // frames still use wall time; bound only the catch-up on a rendered frame.
  const maxMotionStep=125;
  // Travel takes 116 ms per tile. Allow stalled draws to catch up without
  // crossing the gait's 2.88-tile teleport boundary or skipping a long walk.
  const maxTravelStep=330;
  function tick(){ $('time').textContent=String(Math.min(999,Math.floor((performance.now()-start)/1000))).padStart(3,'0'); }
  function invalidate(){
    if(frame)return;
    const round=roundId;
    frame=requestAnimationFrame(now=>{if(round===roundId)paint(now,round);});
  }
  function cancelExpiry(){
    if(expiry!==null){clearTimeout(expiry);expiry=null;}
  }
  function paint(now,round){
    frame=0;
    const travel=rover.intent;
    const loadedLuna=Boolean(view.gpu)&&luna?.ready===true;
    const motionStep=loadedLuna?maxMotionStep:Infinity;
    const motionGap=started=>Math.max(0,now-Math.max(previousPaint??started,started));
    let walkDelta=0;
    if(travel?.duration){
      const gap=motionGap(travel.now);
      const step=loadedLuna?Math.min(gap,maxTravelStep):gap;
      travel.now+=gap-step;
      walkDelta=Math.max(0,step-Math.max(0,now-travel.now-travel.duration))/1000;
    }
    if(loadedLuna&&Number.isFinite(rover.jumpAt)&&(previousPaint??rover.jumpAt)<rover.jumpAt+520)
      rover.jumpAt+=Math.max(0,motionGap(rover.jumpAt)-motionStep);
    previousPaint=now;
    const pose=rover.advance(now);
    if(round!==roundId)return;
    if(defeat)defeat.elapsedMs=Math.max(defeat.elapsedMs,now-defeat.at);
    const loss=defeat&&{roundId:round,tileIndex:defeat.tileIndex,avatarId:'luna',
      elapsedMs:defeat.elapsedMs,reducedMotion:motion.matches};
    view.draw(game,rover.selected,{...pose,walkDelta,walking:Boolean(rover.intent),state:game,defeat:loss},StarRovers.mesh);
    board.setAttribute('aria-activedescendant',`tile-${rover.selected}`);
    board.dataset.selected=rover.selected;
    board.dataset.position=`${pose.x.toFixed(2)},${pose.z.toFixed(2)}`;
    board.dataset.moving=String(Boolean(rover.intent));
    // Reduced motion draws a static blast and one expiry frame, not a loop.
    const remaining=loss?.reducedMotion?reducedBlastDuration-loss.elapsedMs:0;
    if(remaining<=0)cancelExpiry();
    else if(expiry===null)expiry=setTimeout(()=>{
      if(round!==roundId)return;
      expiry=null;
      invalidate();
    },Math.ceil(remaining));
    const activity=view.lossActivity;
    const effectDuration=activity?.modelDrawn?blastDuration:fallbackDefeatDuration;
    if(pose.active||(loss&&!loss.reducedMotion&&(activity?.fragmentsMoving||loss.elapsedMs<effectDuration)))invalidate();
  }
  view.invalidate=invalidate;
  function update(){
    let flags=0,opened=0;
    game.cells.forEach((c,i)=>{
      if(c.flag)flags++;
      if(c.open)opened++;
      const visible=c.open||(game.status==='lost'&&c.mine);
      const text=visible?(c.mine?'지뢰':c.count||'빈 칸'):c.flag?'깃발':'닫힘';
      labels[i].setAttribute('aria-label',`${1+Math.floor(i/game.cols)}행 ${1+i%game.cols}열 ${text}`);
    });
    document.body.dataset.state=game.status;
    board.dataset.opened=opened;
    $('progress').textContent=game.active() ? `안전한 칸 ${opened} / ${game.cells.length-game.mines}` : '';
    const remaining = game.mines - flags;
    $('mines').textContent = remaining < 0 ? '-' + String(-remaining).padStart(2,'0') : String(remaining).padStart(3,'0');
    if($('face').textContent!==roundLabels[game.status])$('face').textContent=roundLabels[game.status];
    $('face').hidden=game.status==='lost';
    $('retry').hidden=game.status!=='lost';
    $('play-again').hidden=game.status!=='won';
    $('restart').disabled=!game.active();
    $('mode').disabled=!game.active();
    board.setAttribute('aria-disabled',String(!game.active()));
    $('message').textContent=dialogue[game.status];
    invalidate();
  }
  function clearGesture(){
    const id=gesture?.id;
    gesture=null;
    if(id!==undefined&&overlay.hasPointerCapture(id))overlay.releasePointerCapture(id);
  }
  function arrive(round,i,action,now){
    if(round!==roundId)return;
    const c=game.cells[i];
    if(!game.active()||!c||c.open||(action==='open'&&c.flag))return;
    if(action==='flag')game.flag(i);
    else if(action==='open'){
      const before=game.status;
      game.reveal(i);
      if(before==='ready'){
        start=performance.now();
        if(game.active())clock=setInterval(()=>{if(round===roundId&&game.active())tick();},250);
      }
      if(!game.active()){clearInterval(clock);tick();}
      if(before!=='lost'&&game.status==='lost'){
        defeat={tileIndex:i,at:now,elapsedMs:0};
        rover.intent=null;rover.jumpAt=-Infinity;rover.reaction=null;rover.steps=[];
        clearGesture();
      }else rover.react(game.active()?'safe':game.status,now);
    }else return;
    update();
    if(defeat){
      $('loss-notice').textContent='루나: 지뢰 폭발로 사망했습니다.';
      $('retry').focus();
    }else if(game.status==='won')$('play-again').focus();
  }
  function reset(){
    const round=++roundId;
    previousPaint=undefined;luna?.rewind();
    cancelAnimationFrame(frame);frame=0;clearInterval(clock);cancelExpiry();clearGesture();defeat=null;
    $('loss-notice').textContent='';
    game=new Minefield(...levels[+$('level').value]);
    rover=new StarRovers.Rover(game,(i,action,now)=>arrive(round,i,action,now),motion.matches);
    flagMode=false;view.reset();
    $('mode').setAttribute('aria-pressed','false');$('follow').setAttribute('aria-pressed','false');
    $('time').textContent='000';
    $('cells').replaceChildren();
    let row;
    labels=game.cells.map((_,i)=>{
      if(i%game.cols===0){row=document.createElement('div');row.setAttribute('role','row');$('cells').append(row);}
      const tile=document.createElement('div');tile.id=`tile-${i}`;tile.setAttribute('role','gridcell');row.append(tile);return tile;
    });
    update();
  }
  board.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||!game.active())return;
    if(e.repeat&&['enter',' ','f'].includes(e.key.toLowerCase())){e.preventDefault();return;}
    if(rover.key(e.key,performance.now())){e.preventDefault();invalidate();}
  });
  overlay.addEventListener('pointerdown',e=>{
    if(gesture||![0,1,2].includes(e.button))return;
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,button:e.button,move:e.button===1||e.shiftKey?true:false};
    overlay.setPointerCapture(e.pointerId);e.preventDefault();
  });
  overlay.addEventListener('pointermove',e=>{
    if(gesture?.id!==e.pointerId)return;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
    if(!gesture.move&&Math.hypot(dx,dy)<6)return;
    gesture.move=true;gesture.x=e.clientX;gesture.y=e.clientY;
    view.orbit(dx,dy);invalidate();
  });
  overlay.addEventListener('pointerup',e=>{
    if(gesture?.id!==e.pointerId)return;
    const g=gesture;gesture=null;
    if(g.move||!game.active())return;
    const index=view.pick(e.clientX,e.clientY);
    if(index>=0){board.focus({preventScroll:true});rover.go(index,g.button===2||flagMode?'flag':'open',performance.now());invalidate();}
  });
  for(const type of ['pointercancel','lostpointercapture'])overlay.addEventListener(type,e=>{if(gesture?.id===e.pointerId)gesture=null;});
  overlay.addEventListener('contextmenu',e=>e.preventDefault());
  overlay.addEventListener('wheel',e=>{e.preventDefault();view.magnify(Math.exp(-Math.max(-150,Math.min(150,e.deltaY))*.002));invalidate();},{passive:false});
  $('follow').onclick=()=>{view.follow=!view.follow;$('follow').setAttribute('aria-pressed',String(view.follow));invalidate();};
  $('zoom-in').onclick=()=>{view.magnify(1.20);invalidate();};
  $('zoom-out').onclick=()=>{view.magnify(1/1.20);invalidate();};
  $('view-reset').onclick=()=>{view.reset();$('follow').setAttribute('aria-pressed','false');invalidate();};
  $('mode').onclick=()=>{
    if(!game.active())return;
    flagMode=!flagMode;
    $('mode').setAttribute('aria-pressed',String(flagMode));
    board.focus({preventScroll:true});
  };
  function restart(){reset();board.focus();}
  $('restart').onclick=restart;
  $('play-again').onclick=()=>{if(game.status==='won')restart();};
  $('retry').onclick=()=>{if(defeat)restart();};
  $('retry').addEventListener('keydown',e=>{if(e.repeat&&(e.key==='Enter'||e.key===' '))e.preventDefault();});
  $('level').onchange=reset;
  motion.addEventListener('change',()=>{rover.reduced=motion.matches;invalidate();});
  new ResizeObserver(invalidate).observe(overlay);
  reset();
})();
