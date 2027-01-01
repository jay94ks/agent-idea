// Drive the game source or a fresh extraction, with all networking disabled.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(process.argv[2] || 'examples/miner');
const model = fs.readFileSync(path.join(root, 'assets/luna.glb'));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(model), '8e78a2fb0956ed918df0feb6ad6e573edbc89d120a4cc52515e68a9a2976def1');
const gltf = JSON.parse(model.subarray(20,20+model.readUInt32LE(12)));
const duration = Math.max(...gltf.animations[0].samplers.map(s => gltf.accessors[s.input].max[0]));

async function check(browser, width, height) {
  const mobile = width < 500;
  const page = await browser.newPage({ viewport: {width, height}, offline: true, isMobile: mobile,
    hasTouch: mobile, reducedMotion: 'no-preference' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('unexpected network dependency'); });
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  const canvas = page.locator('#luna-model');
  await page.waitForSelector('#luna-model[data-active="true"]');
  assert.equal(hash(Buffer.from(await page.evaluate(() => globalThis.__agentModels['assets/luna.glb']), 'base64')), hash(model));
  const pixels = () => canvas.evaluate(c => {
    const view = document.createElement('canvas');
    view.width = c.width; view.height = c.height;
    const ctx = view.getContext('2d');
    ctx.drawImage(c,0,0);
    const data = ctx.getImageData(0,0,c.width,c.height).data;
    const ax = Number(c.dataset.x)*view.width/c.clientWidth, ay = Number(c.dataset.y)*view.height/c.clientHeight;
    let n = 0, x = 0, y = 0, nearest = Infinity;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 40) {
      const px = (i >> 2) % c.width, py = Math.floor((i >> 2) / c.width);
      n++; x += px; y += py;
      nearest = Math.min(nearest, Math.hypot(px - ax, py - ay));
    }
    return { n, x: x/n, y: y/n, anchorGap: Math.round(nearest * c.clientWidth / view.width) };
  });
  const start = await pixels();
  const atRest = () => canvas.evaluate(c => [c.dataset.walk, c.dataset.clipTime, c.dataset.pose]);
  await page.evaluate(() => {
    const c = document.getElementById('luna-model');
    window.steps = [];
    // Observe the rig, not a heading attribute. The source asset faces +X
    // while a zero controller angle means +Z on the board.
    const update=AgentGLB.Group.prototype.updateMatrixWorld;
    let joints, pivot;
    AgentGLB.Group.prototype.updateMatrixWorld=function(...args){
      const result=update.apply(this,args);
      if(!joints && this.parent?.isScene){
        const names=['LeftFoot','LeftToeBase','RightFoot','RightToeBase'];
        const bones=[];
        this.traverse(n=>{ if(n.isBone) bones.push(n); });
        if(bones.length){
          joints=names.map(name=>bones.find(n=>n.name.endsWith(name)));
          pivot=this;
        }
      }
      return result;
    };
    window.heading=()=>{
      const [l,lt,r,rt]=joints.map(b=>b.matrixWorld.elements.slice(12,15));
      const dx=lt[0]-l[0]+rt[0]-r[0],dz=lt[2]-l[2]+rt[2]-r[2];
      return (dx*6+dz*7)/(Math.hypot(dx,dz)*Math.hypot(6,7));
    };
    new MutationObserver(() => {
      if (c.dataset.moving === 'true' && pivot) window.steps.push([
        c.dataset.x,c.dataset.y,c.dataset.clipTime,c.dataset.pose,
        pivot.position.x,pivot.position.z,Number(c.dataset.walk)
      ]);
    }).observe(c,{ attributes: true, attributeFilter: ['data-walk'] });
  });
  const box = await page.locator('#overlay').boundingBox();
  await page.click('#mode');
  const point = [box.x+box.width*.56, box.y+box.height*.74];
  if (mobile) await page.touchscreen.tap(...point);
  else await page.mouse.click(...point);
  await page.waitForFunction(() => window.steps.length && document.querySelector('#board').dataset.moving === 'false');
  const steps = await page.evaluate(() => [0,1,2,3].map(i => new Set(window.steps.map(s => s[i])).size));
  assert(steps.every(n => n >= 2), JSON.stringify(steps));
  // Check the distance covered per cycle across unequal frame intervals.
  // Use the rig's actual pivot and the original GLB duration.
  const samples = await page.evaluate(()=>window.steps);
  const strides = [];
  for (let i=1;i<samples.length;i++) {
    const a=samples[i-1], b=samples[i];
    const distance=Math.hypot(b[4]-a[4],b[5]-a[5]);
    if(distance<.005)continue;
    assert(b[6]>a[6], 'walk clock stopped during travel');
    strides.push(distance*duration/(b[6]-a[6]));
  }
  assert(strides.length>0);
  const stride=[Math.min(...strides),Math.max(...strides)];
  assert(stride[0]>=.5 && stride[1]<=2.4 && stride[1]-stride[0]<.002, JSON.stringify(stride));
  const end = await pixels();
  assert(start.n > 30 && end.n > 30 && Math.hypot(start.x - end.x, start.y - end.y) > 50, JSON.stringify({start,end}));
  const stop = await atRest();
  assert(stop[2] && Number(stop[0]) > 0);
  const tile = await page.locator('#board').getAttribute('data-selected');
  assert.match(await page.locator('#tile-' + tile).getAttribute('aria-label'), /깃발$/);
  await page.click('#follow');
  for (let i=0; i<4; i++) await page.click('#zoom-in');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.deepEqual(await atRest(), stop);
  const closeup = await pixels();
  const forward=await page.evaluate(()=>window.heading());
  assert(closeup.n > end.n);
  const gaps = [start, end, closeup].map(p => p.anchorGap);
  console.log({width, tile, steps, stride, clipSeconds: stop[0], pixels: [start.n,end.n,closeup.n], gaps,forward});
  assert.equal(tile, '69');
  assert(forward>.90,'feet face away from travel direction');
  assert(gaps.every(g => g <= 2), 'No visible character within 2 CSS pixels of the tile anchor');
  if (process.env.UI_SCREENSHOTS) {
    fs.mkdirSync(process.env.UI_SCREENSHOTS, { recursive: true });
    await page.screenshot({path: path.join(process.env.UI_SCREENSHOTS, width+'-luna-follow.png')});
  }
  assert.equal(await page.locator('#skin').count(),0);
  assert.equal((await page.locator('#name').innerText()).trim(),'루나');
  await canvas.waitFor({ state:'visible' });
  await page.click('#restart');
  await page.waitForFunction(() => Number(document.querySelector('#luna-model').dataset.walk) === 0);
  assert.deepEqual(errors, []);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL || undefined});
  try { await check(browser,1366,768); await check(browser,390,844); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
