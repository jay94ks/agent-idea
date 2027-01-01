// Build tool only: use installed Playwright and Edge, serve only local files.
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');

async function main() {
  const [out, ...extra] = process.argv.slice(2);
  if (!out || extra.length) throw Error('Usage: node convert-luna.cjs <generated-luna.glb>');
  const output = path.resolve(out);
  const root = path.resolve(__dirname, '../../assets');
  const temporary = `${output}.tmp`;
  // Read before starting Edge, including the actual GLB (not just its sidecar).
  const routes = new Map([['/', ['text/html', Buffer.from('<!doctype html><meta charset="utf-8">')]]]);
  for (const filename of ['agent-glb.js', 'luna.glb.js', 'luna.glb']) {
    routes.set(`/assets/${filename}`, [filename.endsWith('.js') ? 'text/javascript' : 'model/gltf-binary',
      await fs.readFile(path.join(root, filename))]);
  }
  if (path.relative(root, output).split(path.sep)[0] !== '..' && !path.isAbsolute(path.relative(root, output)))
    throw Error('Refusing to write to the source assets directory');
  routes.set('/luna-bake.js', ['text/javascript', await fs.readFile(path.join(__dirname, 'luna-bake.js'))]);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.rm(temporary, { force: true });
  let playwright;
  try { playwright = require('playwright'); }
  catch { throw Error('Set NODE_PATH to the installed Playwright node_modules directory (no download required)'); }
  const server = http.createServer((req, res) => {
    const entry = req.method === 'GET' && routes.get(req.url);
    if (!entry) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': entry[0], 'Cache-Control': 'no-store' });
    res.end(entry[1]);
  });
  let browser;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = `http://127.0.0.1:${server.address().port}`;
    try { browser = await playwright.chromium.launch({ channel: 'msedge', headless: true, timeout: 30000 }); }
    catch (error) { throw Error(`Installed Microsoft Edge could not start: ${error.message}`); }
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => {
      const target = new URL(route.request().url());
      return target.origin === url || target.protocol === 'blob:' || target.protocol === 'data:'
        ? route.continue() : route.abort();
    });
    await page.goto(url);
    for (const script of ['/assets/agent-glb.js', '/assets/luna.glb.js', '/luna-bake.js'])
      await page.addScriptTag({ url: url + script });
    let timer;
    const { bytes, ...stats } = await Promise.race([
      page.evaluate(async () => {
        const response = await fetch('assets/luna.glb');
        if (!response.ok) throw Error(`Cannot read Luna source: HTTP ${response.status}`);
        return globalThis.bakeLuna(await response.arrayBuffer());
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Luna decode timed out')), 60000); })
    ]).finally(() => clearTimeout(timer));
    await fs.writeFile(temporary, Buffer.from(bytes), { flag: 'wx' });
    await fs.rename(temporary, output);
    console.log(`Luna conversion OK: ${JSON.stringify(stats)} -> ${output}`);
  } finally {
    try { if (browser) await browser.close(); }
    finally { server.close(); await fs.rm(temporary, { force: true }); }
  }
}

main().catch(error => { console.error(`Luna conversion failed: ${error.message}`); process.exitCode = 1; });