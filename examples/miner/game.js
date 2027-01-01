(function(root){
'use strict';
class Minefield {
 constructor(rows=9,cols=9,mines=10,rng=Math.random){if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<1||!Number.isInteger(mines)||mines<0||mines>=rows*cols)throw new RangeError('Invalid board');Object.assign(this,{rows,cols,mines,rng,status:'ready',remaining:rows*cols-mines});this.cells=Array.from({length:rows*cols},()=>({mine:false,open:false,flag:false,count:0}));}
 neighbors(i){const r=Math.floor(i/this.cols),c=i%this.cols,out=[];for(let y=Math.max(0,r-1);y<=Math.min(this.rows-1,r+1);y++)for(let x=Math.max(0,c-1);x<=Math.min(this.cols-1,c+1);x++)if(y*this.cols+x!==i)out.push(y*this.cols+x);return out;}
 seed(i){const pool=this.cells.map((_,j)=>j).filter(j=>j!==i);for(let k=0;k<this.mines;k++){const j=k+Math.floor(this.rng()*(pool.length-k));[pool[k],pool[j]]=[pool[j],pool[k]];this.cells[pool[k]].mine=true;}this.cells.forEach((c,j)=>c.count=this.neighbors(j).filter(n=>this.cells[n].mine).length);this.status='playing';}
 active(){return this.status==='ready'||this.status==='playing';}
 flag(i){const c=this.cells[i];if(this.active()&&c&&!c.open)c.flag=!c.flag;}
 reveal(i){const c=this.cells[i];if(!this.active()||!c||c.flag||c.open)return;if(this.status==='ready')this.seed(i);if(c.mine){c.open=true;this.status='lost';return;}const queue=[i];while(queue.length){const j=queue.pop(),v=this.cells[j];if(v.open||v.flag||v.mine)continue;v.open=true;this.remaining--;if(!v.count)queue.push(...this.neighbors(j));}if(!this.remaining)this.status='won';}
}
if(typeof module!=='undefined')module.exports=Minefield;else root.Minefield=Minefield;
})(globalThis);
