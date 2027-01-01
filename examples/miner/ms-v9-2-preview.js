/* Offline browser acceptance for the production entry. No fixture code is loaded by the game. */
(() => {
  const frame = document.getElementById('preview');
  const out = document.getElementById('out');
  const wait = (test, message, timeout = 3000) => new Promise((resolve, reject) => {
    const deadline = performance.now() + timeout;
    function poll() {
      if (test()) resolve();
      else if (performance.now() > deadline) reject(new Error(message));
      else setTimeout(poll, 20);
    }
    poll();
  });
  async function run() {
    const w = frame.contentWindow, d = frame.contentDocument;
    if (!d && window.parent !== window) {
      // The interactive preview deliberately isolates documents. Only the
      // separate verifier can inspect the child page in this environment.
      frame.hidden = true;
      document.documentElement.dataset.agentVerify = out.dataset.result = 'unavailable';
      out.textContent = '미리보기에서는 자동 검사를 실행하지 않습니다. 플레이하려면 index.html을 선택하세요. 이 페이지의 검증은 “검증 및 테스트”를 누르세요. Open index.html to play or choose Verify & Test to run the checks.';
      return;
    }
    if (!d) throw new Error('Use Verify & Test in Agent Idea or serve this directory through a local HTTP server.');
    if (!w.StarScene?.Scene3D || !w.Minefield) throw new Error('Production game scripts failed to load');
    const $ = id => d.getElementById(id);
    const ok = (value, message) => { if (!value) throw new Error(message); };
    const until = wait;
    const state = () => d.body.dataset.state;
    const overlay = $('overlay'), board = $('board');
    const rect = element => element.getBoundingClientRect();
    const key = key => board.dispatchEvent(new w.KeyboardEvent('keydown', {key, bubbles:true, cancelable:true}));
    const pos = tile => `${(tile % 9).toFixed(2)},${Math.floor(tile / 9).toFixed(2)}`;
    let view, model, expectedBackend, backendMismatch, travelPaints;
    const draw = w.StarScene.Scene3D.prototype.draw;
    w.StarScene.Scene3D.prototype.draw = function(...args) {
      view = this; model = args[0];
      const start = travelPaints && performance.now();
      const result = draw.apply(this, args);
      if (travelPaints) travelPaints.push([start, performance.now() - start]);
      const actual = overlay.dataset.backend;
      if (expectedBackend && actual !== expectedBackend && !backendMismatch) {
        backendMismatch = `expected ${expectedBackend}, got ${actual} during gameplay`;
      }
      return result;
    };
    const seed = w.Minefield.prototype.seed;
    w.Minefield.prototype.seed = function(i) { this.rng = () => 0; return seed.call(this, i); };
    // Synthetic pointer IDs have no native capture; retain all other production handlers.
    overlay.setPointerCapture = () => {};
    const tap = (tile, button = 0) => {
      board.scrollIntoView({block:'center'});
      const p = view.anchor(tile), b = rect(overlay), x = b.left + p.x, y = b.top + p.y;
      ok(d.elementFromPoint(x,y) === overlay && view.pick(x,y) === tile, `tile ${tile} intercepted or mispicked`);
      for (const type of ['pointerdown','pointerup']) overlay.dispatchEvent(new w.PointerEvent(type, {
        pointerId:1, pointerType:w.innerWidth < 500 ? 'touch' : 'mouse', button, clientX:x, clientY:y, bubbles:true, cancelable:true
      }));
    };
    const original = async (id, file, width) => {
      const expected = w.__agentAssetMap?.[file] ?? file;
      await until(() => $(id).complete || $(id).getAttribute('src') !== expected, `${file} did not finish loading`);
      ok(loaded(id, file, width), `${file} did not decode (natural width ${$(id).naturalWidth}; original source ${$(id).getAttribute('src') === expected})`);
    };
    const loaded = (id, file, expectedWidth) => {
      const img = $(id);
      return img.complete && (expectedWidth ? img.naturalWidth === expectedWidth : img.naturalWidth > 0) &&
        img.getAttribute('src') === (w.__agentAssetMap?.[file] ?? file);
    };
    const luna = phase => {
      ok($('name').textContent.trim() === '루나', `${phase}: Luna name`);
      ok($('message').textContent.trim() === '별빛 길을 함께 밝혀요!', `${phase}: Luna greeting`);
      const selectors = [...d.querySelectorAll('select, [role="combobox"], [role="listbox"]')];
      ok(selectors.length === 1 && selectors[0] === $('level') &&
        !d.querySelector('#skin, .companion :is(button, input, [role="button"])'), `${phase}: character replacement UI`);
      return original('portrait','assets/luna-v3.png',1024);
    };
    // Keep evidence from pushing the live iframe below the viewport. Moving
    // a rendering surface offscreen can starve the child's animation frames;
    // UI motion deliberately caps progress after long inter-frame stalls.
    const evidenceLog = document.createElement('section');
    evidenceLog.setAttribute('aria-label', 'Verification evidence');
    frame.after(evidenceLog);
    const report = (text, result, evidence = {}) => {
      const p = document.createElement('p');
      p.dataset.check = result;
      Object.assign(p.dataset, evidence);
      p.textContent = text;
      evidenceLog.append(p);
    };
    const failures = [];
    const checkArt = async (label, check, evidence) => {
      try { await check(); report(`PASS — ${label}`, 'pass', evidence); }
      catch (error) { failures.push(`${label}: ${error.message}`); report(`FAIL — ${label}: ${error.message}`, 'fail', evidence); }
    };
    await until(() => Boolean(overlay.dataset.backend), 'initial production draw did not report a backend');
    const initialBackend = overlay.dataset.backend;
    ok(initialBackend === 'webgl' || initialBackend === 'software', `unknown initial backend: ${initialBackend}`);
    expectedBackend = initialBackend;
    // Canvas alone does not imply offscreen execution: retain normal timing
    // for interactive Canvas users and for every WebGL pass.
    const offscreen = /\bHeadlessChrome\//.test(w.navigator.userAgent) || d.hidden || document.hidden;
    // Asset transport failures must not prevent testing actual game controls.
    // Still fail the overall fixture if original PNGs did not decode.
    await Promise.all([
      checkArt('Initial Luna portrait, name, greeting and no replacement UI', () => luna('initial'), {art:'initial-luna'}),
      checkArt('Ruins background', () => original('ruins','assets/ruins-v3.png',1536), {art:'ruins'})
    ]);
    const go = async (tile, backend) => {
      const started = performance.now();
      if (tile === 40) travelPaints = [];
      let i = Number(board.dataset.selected);
      for (let delta = Math.floor(tile/9)-Math.floor(i/9); delta; delta -= Math.sign(delta)) key(delta > 0 ? 'ArrowDown' : 'w');
      for (let delta = tile%9-i%9; delta; delta -= Math.sign(delta)) key(delta > 0 ? 'd' : 'ArrowLeft');
      const timeout = tile === 40 && backend === 'software' && offscreen ? 12000 : 3000;
      try {
        await until(() => board.dataset.selected === String(tile) && board.dataset.position === pos(tile), `movement to ${tile}`, timeout);
      } catch (error) {
        if (tile !== 40) throw error;
        const maxGap = Math.max(0, ...travelPaints.slice(1).map(([at], i) => at - travelPaints[i][0]));
        const maxDraw = Math.max(0, ...travelPaints.map(([, cost]) => cost));
        throw new Error(`${error.message} (${w.innerWidth}px ${backend}, offscreen=${offscreen}, wait=${timeout}ms, elapsed=${(performance.now()-started).toFixed(0)}ms, selected=${board.dataset.selected}, position=${board.dataset.position}, moving=${board.dataset.moving}, draws=${travelPaints.length}, max draw gap=${maxGap.toFixed(0)}ms, max draw call=${maxDraw.toFixed(0)}ms)`);
      } finally { travelPaints = null; }
    };
    function compareCanvasCap(width, height) {
      // Use production geometry at the same board dimensions and reset camera
      // as the live game. Split only the cap fill for the matched control.
      const field = d.createElement('canvas'), canvas = d.createElement('canvas');
      canvas.getBoundingClientRect = () => rect(overlay);
      const ctx = canvas.getContext('2d');
      field.getContext = () => { throw new Error('Forced Canvas unexpectedly probed WebGL'); };
      const scene = new w.StarScene.Scene3D(field, canvas, true);
      const state = new w.Minefield(9,9,10);
      // A jade cap beside the selected sapphire cap; no rover obscures them.
      state.cells[1].open = true;
      // Call the original method; the fixture's live-game hook tracks another scene.
      draw.call(scene,state,0,{x:0,z:0},() => {});
      ok(canvas.dataset.backend === 'software', 'matched comparison must use Canvas');
      const dpr = canvas.width / rect(overlay).width, dprY = canvas.height / rect(overlay).height;
      const cap = (x,r,y) => [[x-r,y,-r],[x-r,y,r],[x+r,y,r],[x+r,y,-r]].map(scene.project);
      const selected = cap(0,.414,.24);
      const target = [selected, cap(1,.339,.025)];
      const bounds = target.flat();
      const left = Math.floor(Math.min(...bounds.map(p=>p.x*dpr)))-2;
      const top = Math.floor(Math.min(...bounds.map(p=>p.y*dprY)))-2;
      const cropWidth = Math.ceil(Math.max(...bounds.map(p=>p.x*dpr)))-left+2;
      const cropHeight = Math.ceil(Math.max(...bounds.map(p=>p.y*dprY)))-top+2;
      const sample = (split) => {
        const image = document.createElement('canvas');
        image.width = cropWidth; image.height = cropHeight;
        const paint = image.getContext('2d', {willReadFrequently:true});
        const fill = (p,color) => {
          paint.beginPath();
          p.forEach(({x,y},i) => paint[i ? 'lineTo' : 'moveTo'](x*dpr-left,y*dprY-top));
          paint.closePath(); paint.fillStyle=color; paint.fill();
        };
        target.forEach((p,i) => {
          const color = i ? '#90d6ba' : '#28508a';
          if (split) { fill([p[0],p[1],p[2]],color); fill([p[0],p[2],p[3]],color); }
          else fill(p,color);
        });
        const pixels = paint.getImageData(0,0,cropWidth,cropHeight).data;
        return {image,pixels};
      };
      const before = sample(true), after = sample(false);
      let deficits = 0, gold = 0;
      for (let i=3;i<after.pixels.length;i+=4) if (after.pixels[i]===255 && before.pixels[i]<255) deficits++;
      const actual = ctx.getImageData(left,top,cropWidth,cropHeight).data;
      for (let i=0;i<actual.length;i+=4) {
        if (actual[i]===255 && actual[i+1]===223 && actual[i+2]===141 && actual[i+3]===255) gold++;
      }
      ok(deficits>0 && gold>0, `${width}: expected split-fill seam and visible production gold trim`);
      report(`${width}×${height} Canvas matched cap crops: ${deficits} pixels regain full coverage; ${gold} solid gold trim pixels in the production crop.`, 'seams', {width});
      const figures = document.createElement('div');
      for (const [label,image] of [['Split triangles (control)',before.image],['Single polygons',after.image],['Production Canvas with trim',null]]) {
        const figure = document.createElement('figure');
        const caption = document.createElement('figcaption'); caption.textContent = label;
        const crop = image || document.createElement('canvas');
        if (!image) {
          crop.width = cropWidth; crop.height = cropHeight;
          crop.getContext('2d').drawImage(canvas,left,top,cropWidth,cropHeight,0,0,cropWidth,cropHeight);
        }
        figure.append(crop,caption); figures.append(figure);
      }
      figures.className = 'canvas-comparison';
      evidenceLog.append(figures);
    }
    async function play(backend, width, height) {
      ok(!backendMismatch, backendMismatch);
      expectedBackend = backend;
      backendMismatch = null;
      frame.width = width; frame.height = height;
      frame.scrollIntoView({block:'start', inline:'nearest'});
      if (state() === 'lost') $('retry').click();
      if (state() === 'won') $('play-again').click();
      $('restart').click();
      w.scrollTo(0, 0);
      await until(() => w.innerWidth === width && w.innerHeight === height && view && Math.abs(overlay.width / Math.min(w.devicePixelRatio,2)-rect(overlay).width)<1 && board.dataset.selected === '0', 'resize and render');
      const layout = phase => {
        ok(d.documentElement.scrollWidth <= width, `${width} ${phase}: document overflow`);
        for (const el of d.querySelectorAll('button:not([hidden]), select, .counter, .round-copy, .companion-info')) {
          const r = rect(el);
          ok(r.left >= -1 && r.right <= width+1 && el.scrollWidth <= el.clientWidth+1, `${width} ${phase}: clipped ${el.id || el.className}`);
        }
        ok(rect(board).height >= 300 && rect($('result')).top >= rect(board).bottom, `${width} ${phase}: board or result layout`);
      };
      ok(state() === 'ready', 'ready state'); layout('ready');
      ok(overlay.dataset.backend === backend, `expected ${backend}, got ${overlay.dataset.backend}`);
      const landscape = d.querySelector('.landscape'), backdrop = rect(landscape);
      ok(backdrop.left === 0 && backdrop.top === 0 && backdrop.width === d.documentElement.clientWidth && backdrop.height === height &&
        w.getComputedStyle(landscape).pointerEvents === 'none', `${width}: full viewport scenery or hit transparency`);
      if (backend === 'software') compareCanvasCap(width,height);
      const counterWidths = ['time','mines'].map(id => rect($(id).parentNode).width);
      ok(width < 500 ? rect($('portrait')).bottom < rect($('restart')).top : rect($('portrait')).left > rect(board).right, 'companion reflow');
      ok(rect($('portrait')).width >= (width < 500 ? 100 : 200), 'portrait too small');
      for (const id of ['board','restart','progress']) {
        const r = rect($(id));
        ok(r.top >= 0 && r.bottom <= height, `${width}: ${id} not in initial viewport`);
      }
      await checkArt(`${width}×${height} Luna on restart`, () => luna('restart'), {art:'luna', width, backend});
      $('follow').click(); ok($('follow').getAttribute('aria-pressed') === 'true', 'camera follow');
      $('zoom-in').click(); ok(view.zoom > 1, 'zoom in');
      $('zoom-out').click(); ok(Math.abs(view.zoom-1)<.001, 'zoom out');
      $('view-reset').click(); ok(!view.follow && view.zoom === 1, 'camera reset');
      await go(1);
      $('mode').click(); ok($('mode').getAttribute('aria-pressed') === 'true', 'flag mode selected');
      layout('flag mode');
      tap(1); await until(() => $('mines').textContent === '009', 'flag via projected pointer');
      ok($('tile-1').getAttribute('aria-label').endsWith(' 깃발'), 'visible flag label');
      $('mode').click(); key('f'); await until(() => $('mines').textContent === '010', 'unflag via key');
      tap(0); await until(() => state() === 'playing', 'reveal via projected pointer');
      ok(model.cells[0].count > 0 && $('tile-0').getAttribute('aria-label').endsWith(` ${model.cells[0].count}`), 'visible clue label');
      ok($('progress').textContent.includes('1 / 71'), 'safe cell progress');
      await until(() => Number($('time').textContent) > 0, 'elapsed counter ticks');
      ok(['time','mines'].every((id,i) => rect($(id).parentNode).width === counterWidths[i]), 'counter width changed');
      layout('playing');
      await go(1); key('Enter'); await until(() => state() === 'lost', 'loss'); layout('lost');
      ok(d.activeElement === $('retry') && !$('retry').hidden && $('loss-notice').textContent.length, 'loss retry focus and notice');
      $('retry').click(); await until(() => state() === 'ready' && board.dataset.selected === '0', 'loss restart');
      ok(d.activeElement === board && $('time').textContent === '000' && !$('loss-notice').textContent, 'clean loss restart'); layout('loss restart');
      await checkArt(`${width}×${height} Luna after loss`, () => luna('loss restart'), {art:'luna', width, backend});
      key('Enter'); await until(() => state() === 'playing', 'next round plays');
      // With the fixed seed, the center is empty and connects all remaining
      // safe cells. Exercise the actual flood reveal in a single move.
      ok(model.cells[40].count === 0 && !model.cells[40].mine, 'expected empty center');
      await go(40, backend); key('Enter');
      await until(() => state() === 'won', 'victory'); layout('won');
      ok(model.remaining === 0 && model.cells.every(c => c.open !== c.mine), 'victory exposes only safe cells');
      ok(d.activeElement === $('play-again') && !$('play-again').hidden, 'victory restart focus');
      $('play-again').click(); await until(() => state() === 'ready' && board.dataset.selected === '0', 'victory restart');
      ok(d.activeElement === board && $('time').textContent === '000', 'clean victory restart'); layout('victory restart');
      await checkArt(`${width}×${height} Luna after victory`, () => luna('victory restart'), {art:'luna', width, backend});
      const level = $('level');
      level.value = '2'; level.dispatchEvent(new w.Event('change'));
      await until(() => model.cols === 30 && model.rows === 16 && board.dataset.selected === '0', 'wide board');
      layout('wide');
      tap(0); await until(() => state() === 'playing', 'wide safe first reveal');
      ok($('progress').textContent.includes('1 / 381'), 'wide progress');
      $('restart').click();
      ok(state() === 'ready' && d.activeElement === board, 'wide restart');
      level.value = '0'; level.dispatchEvent(new w.Event('change'));
      ok(!backendMismatch, backendMismatch);
      ok(overlay.dataset.backend === backend, `expected ${backend}, got ${overlay.dataset.backend}`);
      report(`${width}×${height}: ready, playing, lost, retried, won, restarted; layout, Luna, counters, camera, picking, movement, focus (${overlay.dataset.backend}).`, 'gameplay', {width, backend:overlay.dataset.backend});
      expectedBackend = null;
    }
    const backends = initialBackend === 'webgl' ? ['webgl','software'] : ['software'];
    const completed = [];
    // Collect results from independent viewports/backends even if an earlier
    // phase fails. Never turn a failed or incomplete gameplay case into PASS.
    const gameplayFailures = [];
    for (const backend of backends) {
      if (backend === 'software' && initialBackend === 'webgl') {
        view.forceSoftware = true;
        view.init();
        // Hide the last GPU frame just as a fresh forced-Canvas field would.
        $('field').width = 0;
      }
      const before = gameplayFailures.length;
      for (const [width,height] of [[1366,768],[390,844]]) {
        try { await play(backend,width,height); }
        catch (error) {
          const message = `${width}×${height} ${backend}: ${error.message}`;
          gameplayFailures.push(message);
          report(`FAIL — ${message}`, 'fail', {width, backend});
        } finally {
          expectedBackend = null;
          backendMismatch = null;
          // Recover from failures in a non-default difficulty before the next case.
          if ($('level').value !== '0') {
            $('level').value = '0';
            $('level').dispatchEvent(new w.Event('change'));
          }
        }
      }
      if (gameplayFailures.length === before) completed.push(backend);
    }
    await checkArt('Luna SVG decodes after an actual PNG failure', async () => {
      await original('portrait','assets/luna-v3.png',1024);
      // Run last: the game can legitimately keep the fallback for this document.
      $('portrait').src = 'data:image/png,invalid';
      await until(() => loaded('portrait','explorer-luna.svg'), 'Luna fallback did not decode');
      ok(!$('portrait').hasAttribute('data-illustrated'), 'fallback retained illustrated styling');
    }, {art:'fallback'});
    if (failures.length || gameplayFailures.length) throw new Error([...gameplayFailures, ...failures].join('; '));
    return completed;
  }
  window.addEventListener('load', () => run().then(completed => {
    if (!completed) return;
    document.documentElement.dataset.agentVerify = out.dataset.result = 'pass';
    out.textContent = completed.includes('webgl')
      ? 'PASS — 1366×768 and 390×844 in WebGL and forced Canvas'
      : 'PASS — 1366×768 and 390×844 in Canvas; WebGL NOT RUN (initial production backend: software)';
  }, error => {
    document.documentElement.dataset.agentVerify = out.dataset.result = 'fail';
    out.textContent = `FAIL — ${error.message}`;
  }), {once:true});
})();
