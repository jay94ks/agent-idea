// Run with Playwright on NODE_PATH. Optionally pass the extracted game directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(process.argv[2] || 'examples/miner');
const target = pathToFileURL(path.join(root, 'index.html')).href;
const output = process.env.UI_SCREENSHOTS;
const viewports = [{ width: 1366, height: 768 }, { width: 390, height: 844 }];

async function checkPhoneControls(page) {
  for (const width of [320, 340, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const report = await page.evaluate(() => {
      const problems = [];
      const controls = [...document.querySelectorAll('button, select, .round-copy, #message, #progress, .counter')];
      for (const el of controls) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (el.scrollWidth > el.clientWidth+1 || r.left < 0 || r.right > innerWidth+1)
          problems.push([el.id || el.className, r.left, r.right, el.scrollWidth, el.clientWidth]);
        if (el.matches('button, select') && (r.width < 44 || r.height < 44))
          problems.push(['small', el.id, r.width, r.height]);
      }
      const mode=document.querySelector('#mode'), range=document.createRange();
      range.selectNodeContents(mode.lastChild);
      const modeLines=[...range.getClientRects()].filter(r=>r.width>1).length;
      return {width:innerWidth, overflow:document.documentElement.scrollWidth-innerWidth, problems, modeLines};
    });
    console.log('flag mode',report);
    assert(report.overflow<=1 && !report.problems.length, JSON.stringify(report));
    if (width===390) assert.equal(report.modeLines,1,'Korean flag label wrapped');
    if (output) await page.screenshot({path:path.join(output,width+'-flag-mode.png'),scale:'css'});
  }
}

async function check(browser, viewport, software) {
  const mobile = viewport.width === 390;
  const page = await browser.newPage({ viewport, offline: true, hasTouch: mobile, isMobile: mobile,
    deviceScaleFactor: mobile ? 2 : 1, reducedMotion: 'reduce' });
  const errors = [];
  page.on('request', r => { if (/mio/i.test(r.url().split('/').pop())) errors.push('retired companion requested'); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(target + (software ? '?renderer=software' : ''));
  // The 3D loader also draws random IDs. Seed only mine placement.
  await page.evaluate(() => {
    const original = Minefield.prototype.seed;
    Minefield.prototype.seed = function (i) {
      let seed = 5;
      this.rng = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
      return original.call(this, i);
    };
  });
  await page.waitForSelector('#overlay[data-backend]');
  const backend = await page.locator('#overlay').getAttribute('data-backend');
  assert.equal(backend, software ? 'software' : 'webgl');
  const board = page.locator('#board');
  if (!software) await page.waitForSelector('#luna-model[data-active="true"]');
  const key = async value => {
    await board.press(value);
    await page.waitForFunction(() => document.querySelector('#board').dataset.moving === 'false');
  };
  await key('Enter');
  await page.waitForSelector('#board[data-opened="41"]');
  assert.equal(await page.locator('#progress').innerText(), '안전한 칸 41 / 71');
  await key('ArrowRight');
  await key('ArrowRight');
  await key('f');
  await page.waitForSelector('#tile-2[aria-label$="깃발"]', { state: 'attached' });
  await key('ArrowDown');
  const hud = await page.evaluate(() => {
    const luminance = color => {
      const [r,g,b] = color.match(/\d+/g).slice(0,3).map(Number).map(n => n/255)
        .map(n => n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4);
      return .2126*r + .7152*g + .0722*b;
    };
    const ratios = ['mines','time','progress','restart'].map(id => {
      const el = document.getElementById(id);
      let bg = el;
      while (bg && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement;
      const fgL = luminance(getComputedStyle(el).color);
      const bgL = luminance(getComputedStyle(bg).backgroundColor);
      return ((Math.max(fgL,bgL)+.05)/(Math.min(fgL,bgL)+.05)).toFixed(2);
    });
    const visible = ['board','restart','mode','progress','portrait'].every(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
    });
    return { ratios, visible, overflow: document.documentElement.scrollWidth - innerWidth };
  });
  assert(hud.visible && hud.overflow <= 1 && hud.ratios.every(v => Number(v) >= 4.5), JSON.stringify(hud));
  assert.equal(await page.locator('#skin, .companion select, [value="mio"]').count(),0);
  assert.equal((await page.locator('#name').innerText()).trim(),'루나');
  assert.doesNotMatch(await page.locator('body').innerText(), /미오|파트너 선택|캐릭터 선택/);
  await page.waitForFunction(() => {
    const img = document.querySelector('#portrait');
    return img.src.endsWith('/assets/luna-v3.png') && img.naturalWidth === 1024 &&
      img.naturalHeight === 1536 && document.querySelector('#ruins').naturalWidth === 1536;
  });
  if (output) {
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, [viewport.width,backend,'luna'].join('-') + '.png'), scale: 'css' });
  }
  if (mobile) await page.tap('#restart');
  else await page.click('#restart');
  await page.waitForSelector('body[data-state="ready"]');
  assert.equal(await page.locator('#time').innerText(), '000');
  if (mobile && !software) {
    await page.tap('#mode');
    await checkPhoneControls(page);
  }
  assert.deepEqual(errors, []);
  console.log(viewport.width, backend, hud);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || undefined, headless: true });
  try {
    for (const viewport of viewports) for (const software of [false,true]) await check(browser, viewport, software);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
