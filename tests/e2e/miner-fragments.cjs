// Black-box inputs, with read-only observation of the character draw and board picking.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(process.argv[2] || 'examples/miner');
const entry = pathToFileURL(path.join(root, 'index.html')).href;

async function check(browser, reducedMotion) {
  const page = await browser.newPage({viewport:{width:1366,height:768}, offline:true, reducedMotion});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', m => { if (m.type()==='error') errors.push(m.text().slice(0,180)); });
  await page.goto(entry);
  await page.waitForSelector('#luna-model[data-active="true"]');
  await page.evaluate(() => {
    const seed = Minefield.prototype.seed;
    Minefield.prototype.seed = function(i) { this.rng = () => 0; return seed.call(this,i); };
    const log = window.samples = {cuts:[], frames:[], grid:[]};
    const src = StarSlicer;
    window.StarSlicer = { ...src, slice(triangles, ...args) {
      const parts = src.slice(triangles, ...args);
      const surfaces=parts.flatMap(p=>p.triangles);
      log.cuts.push({count:parts.length, input:triangles.length, capCount:parts.reduce((n,p)=>n+p.caps.length,0),
        swatches:new Set(surfaces.map(f=>f.color?.join(','))).size,
        colored:surfaces.filter(f=>f.color?.every(Number.isFinite)).length,total:surfaces.length});
      return parts;
    }};
    const proto = StarScene.Scene3D.prototype, draw = proto.draw;
    proto.draw = function(state,focus,pose,mesh) {
      const pass = this.avatar, original = pass.draw;
      let count=0, fingerprint=0, clearance=Infinity, red=0;
      pass.draw = function(args) {
        const emit = args.emit;
        return original.call(this, { ...args, emit(a,b,c,...other) {
          count++;
          const [r,g,blue]=other[0];
          if (r>.5 && r>2*g && r>2*blue) red++;
          for (const [x,y,z] of [a,b,c]) {
            if(x<-.50001 || z<-.50001 || x>8.50001 || z>8.50001) throw Error('Fragment escaped board');
            clearance=Math.min(clearance,y-args.ground.heightAt(x,z));
          }
          for (const n of a) {
            if (!Number.isFinite(n)) throw new Error('Nonfinite fragment position');
            fingerprint = (Math.imul(fingerprint,31) + Math.round(n*10000))|0;
          }
          return emit(a,b,c,...other);
        }});
      };
      try {
        const result = draw.apply(this, arguments);
        const ids = new Set(this.picks.map(p=>p.id));
        const misses = [];
        const rect = this.overlay.getBoundingClientRect();
        for(let i=0;i<state.cells.length;i++){
          const p = this.anchor(i);
          if (this.pick(rect.x+p.x, rect.y+p.y)!==i) misses.push(i);
        }
        log.grid.push([state.cells.length,ids.size,misses.length]);
        const pieces=pass.fragmentState();
        log.cleared=pieces===null;
        if (pose.defeat) {
          const supported=pieces?.pieces.filter(p=>pieces.pieces.some(q=>p.supportId===q.id &&
            Math.abs(p.min[1]-q.max[1])<1e-5 &&
            [0,2].every(i=>Math.min(p.max[i],q.max[i])>Math.max(p.min[i],q.min[i])))).length;
          log.frames.push({age:pose.defeat.elapsedMs,count,red,fingerprint,settled:pieces?.settled,clearance,supported});
        }
        return result;
      } finally { pass.draw = original; }
    };
  });
  const board=page.locator('#board');
  await board.press('Enter');
  await page.waitForSelector('body[data-state="playing"]');
  await board.press('ArrowRight');
  await board.press('Enter');
  await page.waitForSelector('body[data-state="lost"]');
  const capture = async name => {
    if (!process.env.UI_SCREENSHOTS) return;
    fs.mkdirSync(process.env.UI_SCREENSHOTS,{recursive:true});
    await page.screenshot({path:path.join(process.env.UI_SCREENSHOTS,name+'.png')});
  };
  if (reducedMotion==='no-preference') {
    await page.waitForFunction(()=>samples.frames.at(-1)?.age>=250);
    await capture('luna-airborne');
  }
  await page.waitForFunction(()=>samples.frames.at(-1)?.settled);
  await page.waitForFunction(()=>samples.frames.at(-1)?.age >=
    (matchMedia('(prefers-reduced-motion: reduce)').matches ? 220 : 620));
  const snapshot=()=>page.evaluate(()=>samples.frames.at(-1));
  const settled=await snapshot();
  const idleDraws=await page.evaluate(()=>samples.frames.length);
  await page.evaluate(async()=>{ for(let i=0;i<6;i++)await new Promise(requestAnimationFrame); });
  assert.equal(await page.evaluate(()=>samples.frames.length), idleDraws, 'scene still animating');
  for (let i=0;i<2;i++){
    await page.click('#view-reset');
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal((await snapshot()).fingerprint,settled.fingerprint,'unstable settled geometry');
  }
  const result = await page.evaluate(()=>({cuts:samples.cuts, frames:samples.frames.length,
    positions:new Set(samples.frames.map(s=>s.fingerprint)).size, settled:samples.frames.at(-1),
    grid:[...new Set(samples.grid.map(g=>g.join('/')))]}));
  console.log(reducedMotion, result);
  assert.deepEqual(result.grid,['81/81/0']);
  assert.equal(result.cuts.length,1);
  const cut=result.cuts[0];
  assert(cut.input>100 && cut.count>=14 && cut.count<=18 && cut.capCount>0);
  assert(cut.swatches>20 && cut.colored===cut.total,'lost exterior palette');
  assert(result.settled.red>=cut.capCount,'missing red interiors');
  assert(result.settled.count>=cut.input, 'fragments missing on stationary board');
  assert(result.settled.supported>0, 'no fragment resting on a second piece');
  assert(result.settled.clearance>=-1e-5, 'resting pieces penetrated tile surface');
  if (reducedMotion==='no-preference') assert(result.positions>=3);
  else assert.equal(result.positions,1);
  await page.click('#follow');
  for(let i=0;i<4;i++)await page.click('#zoom-in');
  await capture('luna-pile-'+reducedMotion);
  assert.equal((await snapshot()).fingerprint,settled.fingerprint,'camera moved fragments');
  await page.click('#retry');
  await page.waitForSelector('#luna-model[data-active="true"]');
  assert.equal(await page.locator('body').getAttribute('data-state'),'ready');
  assert.equal(await page.evaluate(()=>samples.cuts.length),1);
  assert(await page.evaluate(()=>samples.cleared));
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL || undefined});
  try { await check(browser,'no-preference'); await check(browser,'reduce'); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
