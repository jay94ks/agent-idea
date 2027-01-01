/* Deterministic arrival controller and original low-poly explorer meshes. */
(function(root){
  'use strict';
  const {box,gem,disk,rgb,top}=typeof module==='object'?require('./scene-3d.js'):root.StarScene;
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const tau=2*Math.PI;
  const blastDuration=620, reducedBlastDuration=220;
  const keys={arrowleft:[-1,0],a:[-1,0],arrowright:[1,0],d:[1,0],arrowup:[0,-1],w:[0,-1],arrowdown:[0,1],s:[0,1]};
  class Rover {
    constructor(state,arrive,reduced=false) { Object.assign(this,{state,arrive,reduced}); this.reset(); }
    reset(){ this.x=0;this.z=0;this.yaw=.42;this.selected=0;this.progress=0;this.intent=null;this.jumpAt=-Infinity;this.reaction=null;this.steps=[];this.nextStep=.28;this.foot=1; }
    go(index,action,now){
      if(!this.state.active()||!Number.isInteger(index)||!this.state.cells[index])return false;
      this.selected=index;
      const x=index%this.state.cols,z=Math.floor(index/this.state.cols);
      const distance=Math.hypot(x-this.x,z-this.z);
      this.intent={index,action,now,x,z,sx:this.x,sz:this.z,yaw:this.yaw,duration:this.reduced?0:distance*116};
      this.progress=0;this.nextStep=.28;
      if(!this.intent.duration)this.advance(now);
      return true;
    }
    key(key,now){
      key=key.toLowerCase();
      const d=Object.hasOwn(keys,key)?keys[key]:null;
      if(d){
        const {cols,rows}=this.state;
        const x=clamp(this.selected%cols+d[0],0,cols-1),z=clamp(Math.floor(this.selected/cols)+d[1],0,rows-1);
        if(x+cols*z!==this.selected)this.go(x+cols*z,null,now);
        return true;
      }
      if(key==='enter'||key==='f'){this.go(this.selected,key==='f'?'flag':'open',now);return true;}
      if(key===' '){if(this.state.active()&&!this.reduced&&now-this.jumpAt>520)this.jumpAt=now;return true;}
      return false;
    }
    react(kind,now){ this.reaction={kind,now}; if(!this.state.active()){this.intent=null;this.jumpAt=-Infinity;} }
    advance(now){
      if(!this.state.active())this.intent=null;
      const m=this.intent;
      if(m){
        const t=m.duration?clamp((now-m.now)/m.duration,0,1):1;
        this.x=m.sx+(m.x-m.sx)*t;this.z=m.sz+(m.z-m.sz)*t;
        if(m.duration){
          const target=Math.atan2(m.x-m.sx,m.z-m.sz);
          const diff=Math.atan2(Math.sin(target-m.yaw),Math.cos(target-m.yaw));
          this.yaw=m.yaw+diff*Math.min(1,(now-m.now)/125);
          this.progress=t*m.duration/116;
          while(this.nextStep<=this.progress){
            this.foot*=-1;
            const f=this.nextStep/(m.duration/116);
            this.steps.push({x:m.sx+(m.x-m.sx)*f+Math.cos(target)*.10*this.foot,z:m.sz+(m.z-m.sz)*f-Math.sin(target)*.10*this.foot,now:m.now+f*m.duration});
            this.nextStep+=.38;
          }
        }
        if(t===1){this.intent=null;if(m.action)this.arrive(m.index,m.action,now);}
      }
      this.steps=this.steps.filter(s=>now-s.now<600).slice(-12);
      const age=this.reaction?now-this.reaction.now:Infinity;
      const lost=this.reaction?.kind==='lost';
      const jumping=now-this.jumpAt<520;
      const x=clamp(Math.round(this.x),0,this.state.cols-1),z=clamp(Math.round(this.z),0,this.state.rows-1);
      const cell=this.state.cells[z*this.state.cols+x];
      return {x:this.x,z:this.z,y:top(cell)+(jumping?.52*Math.sin(Math.PI*(now-this.jumpAt)/520):0),ground:top(cell),yaw:this.yaw,
        stride:this.intent?.duration?Math.sin(this.progress*9):0,steps:this.steps,reduced:this.reduced,
        age,lost,cheer:!lost&&age<850,active:Boolean(this.intent||jumping||this.steps.length||(!this.reduced&&(lost?age<2200:age<850)))};
    }
  }
  const [ink,hair,coat,skin,trim,white]=[0x26204e,0x8f73fb,0x563db4,0xffe3dc,0xffd27f,0xfaf3ff].map(rgb);
  function ellipsoid(emit,x,y,z,w,h,d,color){
    const ring=(j,i)=>{const p=Math.PI*j/6,a=tau*i/10;return [x+w*Math.sin(p)*Math.cos(a),y+h*Math.cos(p),z+d*Math.sin(p)*Math.sin(a)];};
    for(let j=0;j<6;j++)for(let i=0;i<10;i++){
      const a=ring(j,i),b=ring(j+1,i),c=ring(j+1,i+1),e=ring(j,i+1);
      if(j<5)emit(a,c,b,color);if(j>0)emit(a,e,c,color);
    }
  }
  function star(emit,x,y,z,size,roll,color){
    for(let i=0;i<10;i++){
      const p=j=>{const a=j*Math.PI/5+roll,r=size*(j%2?.45:1);return [x+Math.cos(a)*r,y+Math.sin(a)*r,z];};
      emit([x,y,z+.036],p(i),p(i+1),color);emit([x,y,z-.036],p(i+1),p(i),color);
    }
  }
  const ember=rgb(0xff663c), gold=rgb(0xffbc51), core=rgb(0xfff0b6), ash=rgb(0x955967);
  function blast(emit,x,y,z,age,reduced){
    if(age>=(reduced?reducedBlastDuration:blastDuration))return;
    const t=reduced?.38:age/blastDuration;
    const r=.16+.62*(1-(1-t)**2), width=.07*(1-t)+.013;
    const rim=(i,radius)=>[x+Math.cos(i*tau/16)*radius,y+.032,z+Math.sin(i*tau/16)*radius];
    for(let i=0;i<16;i++){
      emit(rim(i,r-width),rim(i+1,r),rim(i,r),gold);
      emit(rim(i,r-width),rim(i+1,r-width),rim(i+1,r),gold);
    }
    if(t<.44&&!reduced){
      const fade=1-t/.44, flare=(.15+.86*t)*fade;
      gem(emit,x,y+.31,z,flare,.39*fade+flare*.83,ember,8);
      gem(emit,x,y+.58,z,flare*.70,.27*fade+flare*.85,core,7);
    }
    for(let i=0;i<12;i++){
      const angle=i*tau/12+.23;
      const radius=r*(.68+(i%4)*.12), size=(.105+(i%3)*.018)*(1-t);
      const lift=.12+Math.sin(Math.PI*t)*(.46+(i%5)*.16);
      gem(emit,x+Math.cos(angle)*radius,y+lift,z+Math.sin(angle)*radius,size,size*1.7,t>.63?ash:i%2?ember:gold,4);
    }
  }
  function mesh(emit,p){
    const defeat=p.state.status==='lost'?p.defeat:null;
    const age=defeat?Math.max(0,defeat.elapsedMs):0;
    const x=defeat?defeat.tileIndex%p.state.cols:p.x;
    const z=defeat?Math.floor(defeat.tileIndex/p.state.cols):p.z;
    const ground=defeat?top(p.state.cells[defeat.tileIndex]):p.ground;
    const stride=defeat?0:p.stride, cheer=!defeat&&p.cheer;
    disk(emit,x+.07,ground+.008,z-.045,.35,.25,rgb(0x8074b3));
    if(!defeat)for(const s of p.steps){ const c=p.state.cells[Math.round(s.z)*p.state.cols+Math.round(s.x)];if(c)disk(emit,s.x,top(c)+.011,s.z,.067,.035,trim); }
    const yaw=p.yaw+(!p.reduced&&cheer?.32*Math.sin(p.age/140):0);
    const bob=p.reduced||defeat?0:Math.abs(stride)*.056+(cheer?.18*Math.sin(Math.PI*p.age/850):0);
    const fall=defeat?(defeat.reducedMotion?1:clamp((age-90)/570,0,1)):0;
    const down=fall*fall*(3-2*fall), pitch=down*Math.PI/2;
    const close=Boolean(defeat)&&(defeat.reducedMotion||age>=150);
    const tr=([lx,ly,lz])=>{
      const y=ly*Math.cos(pitch)+lz*Math.sin(pitch);
      const forward=lz*Math.cos(pitch)-ly*Math.sin(pitch)*(1-down*.26)+down*.46;
      return [x+Math.cos(yaw)*lx+Math.sin(yaw)*forward,(defeat?ground+down*.27:p.y)+y+bob,z-Math.sin(yaw)*lx+Math.cos(yaw)*forward];
    };
    const e=(a,b,c,col)=>emit(tr(a),tr(b),tr(c),col);
    if(!p.modelDrawn){
    for(const side of [-1,1]){
      const kick=side*stride;
      box(e,side*.105,.21+Math.max(0,kick)*.09,kick*.16,.081,.18,.075,ink);
      ellipsoid(e,side*.105,.086+Math.max(0,kick)*.09,.06+kick*.19,.11,.081,.154,white);
      ellipsoid(e,side*(.27+down*.08),.54+(cheer?.30:0),-kick*.13,.085,.17,.085,coat);
      ellipsoid(e,side*(.285+down*.16),.42+(cheer?.54:0),-kick*.13,.068,.085,.07,skin);
    }
    ellipsoid(e,0,.55,0,.245,.27,.165,coat);
    box(e,0,.62,.17,.15,.036,.015,white);
    gem(e,0,.61,.21,.067,.067,trim,4);
    box(e,0,.55,-.16,.14,.16,.07,trim);
    ellipsoid(e,0,.99,-.043,.286,.30,.237,hair);
    ellipsoid(e,0,1.00,.065,.232,.235,.204,skin);
    for(const side of [-1,1]){
      if(close)box(e,side*.086,1.022,.261,.044,.009,.015,ink);
      else{
        ellipsoid(e,side*.086,1.022,.247,.032,.062,.025,ink);
        box(e,side*.081,1.043,.269,.009,.012,.009,white);
      }
      ellipsoid(e,side*.129,.960,.225,.050,.019,.026,rgb(0xf5a4ad));
      ellipsoid(e,side*.234,1.021,-.008,.069,.199,.128,hair);
    }
    ellipsoid(e,0,.916,.253,.043,cheer?.032:.013,.013,rgb(0xaa536d));
    ellipsoid(e,-.058,1.172,.124,.208,.089,.141,hair);
    ellipsoid(e,0,1.227,-.066,.321,.079,.219,ink);
    ellipsoid(e,0,1.284,-.085,.208,.092,.17,hair);
    star(e,.05,1.257,.128,.096,.35,trim);
    }
    if(defeat)blast(emit,x,ground,z,age,defeat.reducedMotion);
    else if(cheer){
      const t=p.reduced?.35:p.age/1000;
      for(let i=0;i<4;i++){
        const a=t*2+i*tau/4,r=.34+t*.59;
        star(emit,p.x+Math.cos(a)*r,p.y+1.47+Math.sin(a)*.12+t*.29,p.z+Math.sin(a)*r,.11,a,trim);
      }
    }
  }
  const api={Rover,mesh,blastDuration,reducedBlastDuration}; if(typeof module==='object')module.exports=api;else root.StarRovers=api;
})(globalThis);
