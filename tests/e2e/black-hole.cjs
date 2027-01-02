// Optional independent check of Agent Idea's saved HTML. Requires Playwright like desktop-readability.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const report = fs.readFileSync(path.join(__dirname, '../../examples/black-hole/black-hole.html'));
const url = 'https://study.invalid/black-hole.html';
const c = 299792458;

function close(actual, expected) {
  // Seven significant digits in the table and numerical quadrature in the reference.
  assert.ok(Math.abs(actual - expected) <= 1.1e-6 * Math.abs(expected), `${actual} vs ${expected}`);
}

async function checkTable(page, mass, start) {
  const mu = 6.67430e-11 * 1.9885e30 * mass;
  const radius = 2 * mu / (c * c);
  // Integrate d(tau) = sqrt(r / (2 GM)) dr instead of calling the page's analytic time function.
  function duration(to, from) {
    const dr = radius * (from - to) / 10000;
    let sum = 0;
    for (let i = 0; i < 10000; i++) sum += dr * Math.sqrt((to * radius + (i + 0.5) * dr) / (2 * mu));
    return sum;
  }
  const summary = await page.locator('#status').innerText();
  const [km, tide, before, after] = [...summary.matchAll(/[0-9.]+e[+-]?\d+/g)].map(m => Number(m[0]));
  close(km, radius / 1000);
  close(tide, 4 * mu / radius ** 3);
  close(before, duration(1, start));
  close(after, duration(0, 1));
  const rows = await page.locator('#rows tr').evaluateAll(trs =>
    trs.map(tr => Array.from(tr.cells, cell => cell.textContent)));
  assert.equal(rows.length, 14); // For these inputs the extra horizon row lies between regular samples.
  assert.equal(rows.filter(row => row[0] === '지평선').length, 1);
  let previous = Infinity;
  let sample = 0;
  for (const [phase, elapsed, coordinate, acceleration, ratio] of rows) {
    const horizon = phase === '지평선';
    const fraction = sample / 12;
    const x = horizon ? 1 : (start ** 1.5 * (1 - fraction) + 0.05 ** 1.5 * fraction) ** (2/3);
    assert.ok(previous > x && Math.abs(x - Number(coordinate)) < 5.1e-7);
    close(Number(elapsed), horizon ? before : fraction * duration(0.05, start));
    close(Number(acceleration), 4 * mu / (x * radius) ** 3);
    if (x > 1) close(Number(ratio), 1 - Math.sqrt(1 / x));
    else assert.equal(ratio, '—');
    if (!horizon) sample++;
    previous = x;
  }
}

async function verify() {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || undefined });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    const errors = [];
    await context.route('**/*', route => {
      if (route.request().url() !== url || !route.request().isNavigationRequest()) {
        errors.push('Unexpected network request');
        return route.abort();
      }
      return route.fulfill({ contentType: 'text/html', body: report, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
      } });
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
    await page.goto(url);
    const broken = await page.locator('a[href^="#"]').evaluateAll(links =>
      links.filter(a => !document.getElementById(decodeURIComponent(a.hash.slice(1)))).map(a => a.hash));
    assert.deepEqual(broken, []);
    await page.locator('a[href="#newsearch"]').click();
    await page.waitForURL(url + '#newsearch');
    assert.equal(await page.locator('#newsearch').count(), 1);
    assert.ok(await page.locator('#newsearch').evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && scrollY > 0;
    }), 'The search note should be visible after following its actual link');
    // Wave 1 computed the correct trajectory but misstated the worst L/r in the prose.
    const text = await page.locator('main').innerText();
    const ratio = text.match(/L\s*\/\s*r[^\n]{0,60}?(0\.\d{4,})/);
    assert.ok(ratio, 'Expected a numerical estimate for L/r in the report');
    const minRadius = 0.05 * 2 * 6.67430e-11 * 1.9885e30 * 3 / c ** 2;
    assert.ok(Math.abs(Number(ratio[1]) - 2 / minRadius) < 0.00005, 'Incorrect small-separation bound');
    await checkTable(page, 10, 2);
    await page.locator('#massive').click();
    await checkTable(page, 4000000, 2);
    await page.locator('#stellar').click();
    await checkTable(page, 10, 2);
    async function submit(m, x) {
      await page.locator('#mass').fill(String(m));
      await page.locator('#start').fill(String(x));
      await page.locator('#controls button[type=submit]').click();
    }
    for (const [m, x] of [[3, 1.001], [1e10, 100], [557.22, 6.35]]) {
      await submit(m, x);
      await checkTable(page, m, x);
    }
    // Choose x0 so sample 6 of 12 coincides with the horizon in proper time.
    const coincident = (2 - 0.05 ** 1.5) ** (2 / 3);
    await submit(10, coincident);
    assert.equal(await page.locator('#rows tr').count(), 13);
    assert.equal(await page.locator('#rows tr.horizon').count(), 1);
    assert.equal(await page.locator('#rows tr').nth(6).locator('td').nth(2).innerText(), '1.000000');
    await page.locator('#mass').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'start');
    const invalid = [
      [2, 3], [1e11, 2], [10, 1], [10, 101], ['', 2], [10, ''],
      [-1, 2], [10, -1], [0, 2], [10, 0],
      // Adjacent representable doubles just outside the inclusive bounds.
      [3 - 2 ** -51, 2], [1e10 + 2 ** -19, 2], [10, 1.001 - 2 ** -52], [10, 100 + 2 ** -46],
    ];
    for (const [m, x] of invalid) {
      await submit(m, x);
      assert.match(await page.locator('#status').innerText(), /오류/);
      assert.ok(await page.locator('#result').isHidden());
      assert.equal(await page.locator('#rows tr').count(), 0);
      const field = m === '' || m < 3 || m > 1e10 ? 'mass' : 'start';
      assert.equal(await page.evaluate(() => document.activeElement.id), field);
      assert.equal(await page.locator('#' + field).getAttribute('aria-invalid'), 'true');
      await page.locator('#' + field).fill(field === 'mass' ? '10' : '2');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#controls [aria-invalid=true]').count(), 0);
      assert.ok(await page.locator('#result').isVisible());
      await checkTable(page, 10, field === 'mass' ? x : 2);
    }
    await page.locator('#massive').click();
    await checkTable(page, 4000000, 2);
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const accessible = await page.evaluate(() => {
        const box = document.querySelector('#rows').closest('table').parentElement;
        box.scrollLeft = box.scrollWidth;
        return document.documentElement.scrollWidth <= innerWidth &&
          (box.clientWidth >= box.scrollWidth || box.scrollLeft > 0);
      });
      assert.ok(accessible, `Unreachable results or page overflow at ${width}px`);
    }
    assert.deepEqual(errors, []);
    console.log('Black hole study passed: ' + (7 + invalid.length) + ' table checks, coincident horizon, ' +
      invalid.length + ' invalid inputs and recoveries, 3 widths, local anchors and offline loading.');
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
