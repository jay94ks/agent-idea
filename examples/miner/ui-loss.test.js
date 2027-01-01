'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const test=require('node:test');
const vm=require('node:vm');
const Minefield=require('./game.js');
const {Rover,mesh}=require('./rover-3d.js');
const source=readFileSync(require.resolve('./ui.js'),'utf8');

function fixture(rng=()=>0,assetMap){
  let time=100,serial=0,focus,picked=0,pose;
  const frames=new Map(),intervals=new Map(),timeouts=new Map(),fields=[],rovers=[],nodes=new Map();
  class Node {
    dataset={}; attributes={}; handlers={}; writes=[]; srcWrites=[];
    set textContent(value){this.text=value;this.writes.push(value);}
    get textContent(){return this.text;}
    set src(value){this.srcWrites.push(value);}
    get src(){return this.srcWrites.at(-1);}
    setAttribute(k,v){this.attributes[k]=v;}
    getAttribute(k){return this.attributes[k];}
    addEventListener(k,fn,{once=false}={}){this.handlers[k]=event=>{
      if(once)delete this.handlers[k];
      fn(event);
    };}
    emit(k,props={}){
      const event={...props,preventDefault(){this.defaultPrevented=true;}};
      this.handlers[k]?.(event);
      return event;
    }
    focus(){focus=this;}
    append(){} replaceChildren(){}
    setPointerCapture(id){this.capture=id;}
    hasPointerCapture(id){return this.capture===id;}
    releasePointerCapture(){this.capture=undefined;}
  }
  const $=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);};
  $('level').value='0';
  const motion=new Node();motion.matches=false;
  vm.runInNewContext(source,{
    document:{getElementById:$,body:$('body'),createElement:()=>new Node()},
    StarScene:{Scene3D:class {draw(_game,_selected,p){pose=p;}reset(){} pick(){return picked;} orbit(){} }},
    StarRovers:{mesh,Rover:class extends Rover {constructor(...args){super(...args);rovers.push(this);}}},
    Minefield:class extends Minefield {constructor(...args){super(...args,rng);fields.push(this);}},
    ResizeObserver:class {observe(){}},location:{search:''},window:{__agentAssetMap:assetMap},URLSearchParams,matchMedia:()=>motion,
    performance:{now:()=>time},
    requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial;},cancelAnimationFrame:id=>frames.delete(id),
    setInterval:fn=>{intervals.set(++serial,fn);return serial;},clearInterval:id=>intervals.delete(id),
    setTimeout:(fn,delay)=>{timeouts.set(++serial,{fn,due:time+delay});return serial;},
    clearTimeout:id=>timeouts.delete(id)
  });
  const key=(name,el=$('board'),repeat=false)=>el.emit('keydown',{key:name,repeat});
  return {$,key,fields,rovers,frames,intervals,timeouts,motion,get focus(){return focus;},get pose(){return pose;},
    get game(){return fields.at(-1);},
    frame(ms=0){time+=ms;
      for(const [id,{fn,due}] of timeouts)if(due<=time){timeouts.delete(id);fn();}
      const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn(time));},
    pointer(index,button=0){picked=index;const e={pointerId:1,clientX:20,clientY:20,button};
      $('overlay').emit('pointerdown',e);$('overlay').emit('pointerup',e);},
    // Model native button activation in the DOM double (not a browser keyboard test).
    retryWithKey(){const button=$('retry');assert.equal(focus,button);assert.equal(button.hidden,false);
      if(!key('Enter',button).defaultPrevented)button.onclick();},
    retryWithPointer(){const button=$('retry');assert.equal(button.hidden,false);button.onclick();}
  };
}

test('local and mapped Luna portraits fall back once from PNG to SVG without retry',()=>{
  const png='assets/luna-v3.png',svg='explorer-luna.svg',ruins='assets/ruins-v3.png';
  for(const mapped of [false,true]){
    const map=mapped?Object.fromEntries([png,svg,ruins].map(file=>[file,`/mapped/${file}`])):undefined;
    const url=file=>map?.[file]??file;
    const {$}=fixture(undefined,map);
    const portrait=$('portrait');
    assert.equal(portrait.dataset.skin,'luna');
    assert.equal($('name').textContent,'루나');
    assert.deepEqual(portrait.srcWrites,[url(png)]);
    assert.ok('illustrated' in portrait.dataset);
    assert.equal($('ruins').src,url(ruins));
    portrait.emit('error'); // PNG failure.
    assert.equal($('portrait'),portrait);
    assert.equal(portrait.src,url(svg));
    assert.deepEqual(portrait.srcWrites,[url(png),url(svg)]);
    assert.ok(!('illustrated' in portrait.dataset));
    assert.equal(portrait.handlers.error,undefined);
    portrait.emit('error'); // SVG failure must not assign either URL again.
    assert.equal($('portrait'),portrait);
    assert.deepEqual(portrait.srcWrites,[url(png),url(svg)]);
    assert.ok(!('illustrated' in portrait.dataset));
    $('ruins').emit('error');
    assert.equal($('ruins').hidden,true);
  }
});

test('keyboard loss emits one round event, locks inputs, and permits retry during the effect',()=>{
  const f=fixture(),{$,key}=f;
  key('Enter');f.frame();
  assert.equal(f.game.status,'playing');assert.equal(f.pose.defeat,null);
  key('ArrowRight');key('Enter');f.frame(100);
  assert.equal(f.game.status,'playing'); // No reveal in transit.
  f.frame(16);
  assert.equal(f.game.status,'lost');assert.equal(f.pose.defeat.tileIndex,1);
  assert.equal(f.pose.defeat.avatarId,'luna');assert.equal(f.pose.defeat.elapsedMs,0);
  assert.equal(f.pose.active,false);assert.equal(Array.isArray(f.pose.steps),true);assert.equal(f.pose.steps.length,0);
  assert.equal($('board').getAttribute('aria-disabled'),'true');assert.equal($('mode').disabled,true);
  assert.equal($('loss-notice').textContent,'루나: 지뢰 폭발로 사망했습니다.');
  assert.equal(f.focus,$('retry'));assert.equal($('retry').hidden,false);
  assert.equal(key('Enter',$('retry'),true).defaultPrevented,true);
  const timer=$('time').textContent;
  key('ArrowRight');key('Enter');f.pointer(2);f.frame(1100);
  assert.equal(f.rovers[0].selected,1);assert.equal(f.pose.defeat.elapsedMs,1100);
  assert.equal($('time').textContent,timer);
  assert.equal($('loss-notice').writes.filter(Boolean).length,1);

  const staleFrame=[...f.frames.values()][0],staleArrive=f.rovers[0].arrive;
  f.retryWithKey();
  staleFrame(10000);staleArrive(1,'open',10000);
  assert.equal(f.game.status,'ready');assert.equal($('time').textContent,'000');
  assert.equal($('loss-notice').textContent,'');assert.equal($('retry').hidden,true);
  assert.equal(f.focus,$('board'));
  f.frame();assert.equal(f.pose.defeat,null);
  key('Enter',$('board'),true);assert.equal(f.game.status,'ready');
  key('Enter');assert.equal(f.game.status,'playing');assert.equal(f.game.cells[0].open,true);
});

function reducedLoss(f){
  f.motion.matches=true;f.motion.emit('change');
  f.pointer(0);f.frame();f.pointer(1);f.frame(116);
  assert.equal(f.game.status,'lost');assert.equal(f.pose.defeat.reducedMotion,true);
  assert.equal(f.pose.defeat.elapsedMs,116);assert.equal(f.frames.size,0);assert.equal(f.timeouts.size,1);
}

test('reduced-motion blast gets one expiry redraw and retains the settled defeat',()=>{
  const f=fixture();reducedLoss(f);
  const round=f.pose.defeat.roundId;
  f.frame(103);assert.equal(f.pose.defeat.elapsedMs,116);assert.equal(f.timeouts.size,1);
  f.frame(1);assert.equal(f.pose.defeat.elapsedMs,220);assert.equal(f.pose.defeat.roundId,round);
  assert.equal(f.frames.size,0);assert.equal(f.timeouts.size,0);
  f.frame(500);assert.equal(f.pose.defeat.elapsedMs,220);
  f.retryWithKey();f.frame();assert.equal(f.pose.defeat,null);assert.equal(f.focus,f.$('board'));
});

test('pointer retry during reduced-motion blast cancels expiry and guards a stale callback',()=>{
  const f=fixture();reducedLoss(f);
  const [{fn:staleExpiry}]=f.timeouts.values();
  f.retryWithPointer();assert.equal(f.timeouts.size,0);
  f.frame();staleExpiry();assert.equal(f.frames.size,0);assert.equal(f.pose.defeat,null);
  f.pointer(0);f.frame(500);assert.equal(f.game.status,'playing');assert.equal(f.pose.defeat,null);
});

test('Luna pointer-triggered loss persists after settling and pointer retry clears it',()=>{
  const f=fixture(),{$}=f;
  f.pointer(0);f.frame();
  const oldTick=[...f.intervals.values()][0];
  f.pointer(1);f.frame(116);const round=f.pose.defeat.roundId;
  assert.equal(f.game.status,'lost');
  f.frame(2400);assert.equal(f.frames.size,0);
  assert.equal(f.pose.defeat.roundId,round);assert.equal(f.pose.defeat.avatarId,'luna');
  assert.equal($('loss-notice').textContent,'루나: 지뢰 폭발로 사망했습니다.');
  f.motion.matches=true;f.motion.emit('change');f.frame();
  assert.equal(f.pose.defeat.reducedMotion,true);assert.equal(f.frames.size,0);
  f.retryWithPointer();f.frame();oldTick();
  assert.equal(f.pose.defeat,null);assert.equal(f.game.status,'ready');assert.equal(f.focus,$('board'));
  assert.equal($('portrait').dataset.skin,'luna');assert.equal($('time').textContent,'000');
  assert.equal($('loss-notice').textContent,'');assert.equal($('retry').hidden,true);
  f.pointer(0);f.frame();assert.equal(f.game.status,'playing');
  f.pointer(1);f.frame();assert.equal(f.pose.defeat.roundId,round+1);
  assert.equal(f.pose.defeat.avatarId,'luna');
});

test('flags, invalid opens, safe actions, transit, and victory do not emit defeat',()=>{
  const f=fixture(),{$,key}=f;
  key('Enter');f.frame();
  f.pointer(1,2);f.frame(116);
  assert.equal(f.game.cells[1].flag,true);assert.equal(f.pose.defeat,null);
  f.pointer(1);f.frame();assert.equal(f.game.cells[1].open,false);assert.equal(f.pose.defeat,null);
  f.pointer(0);f.frame(116);assert.equal(f.pose.defeat,null);
  f.pointer(80);f.frame(1500);assert.equal(f.game.status,'won');
  assert.equal(f.pose.defeat,null);assert.equal($('retry').hidden,true);
  assert.equal($('loss-notice').writes.filter(Boolean).length,0);
});

test('loss and reset release pointer capture and cannot finish an obsolete pointer gesture',()=>{
  const f=fixture(),{$,key}=f;
  key('Enter');f.frame();
  const e={pointerId:7,button:0,clientX:20,clientY:20};
  $('overlay').emit('pointerdown',e);assert.equal($('overlay').capture,7);
  key('ArrowRight');key('Enter');f.frame(116);
  assert.equal(f.game.status,'lost');assert.equal($('overlay').capture,undefined);
  f.retryWithPointer();$('overlay').emit('pointerup',e);f.frame();
  assert.equal(f.game.status,'ready');assert.equal(f.pose.defeat,null);
});