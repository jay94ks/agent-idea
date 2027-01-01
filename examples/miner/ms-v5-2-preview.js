(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clock = window.previewClock;
  const luna = StarExplorers.explorers.luna;
  const board = $('board'), field = $('field'), actor = $('actor');
  const guid = () => $('message').textContent;
  const state = () => document.body.dataset.state;
  const label = i => $(`tile-${i}`).getAttribute('aria-label');
  const rows = $('results'), filter = $('filter');
  const assert = (condition, detail) => { if (!condition) throw new Error(detail); };
  const eq = (actual, expected, context) => assert(actual === expected, `${context}: expected ${expected}; observed ${actual}`);

  function updateFilter() {
    const entries = [...rows.children];
    for (const row of entries) row.hidden = filter.value !== 'all' && filter.value !== row.dataset.status;
    $('counts').textContent = `${entries.filter(row => !row.hidden).length} shown · ` +
      ['verified', 'failed', 'untested'].map(status => `${entries.filter(row => row.dataset.status === status).length} ${status}`).join(' · ');
  }
  filter.addEventListener('change', updateFilter);
  function result(id, status, text) {
    const row = document.createElement('li');
    row.id = id;
    row.dataset.status = status;
    row.textContent = `${status[0].toUpperCase() + status.slice(1)} · ${text}`;
    rows.append(row);
    updateFilter();
  }
  function check(id, topic, work) {
    try { result(id, 'verified', `${topic} · ${work()}`); }
    catch (error) { result(id, 'failed', `${topic} · ${error.message}`); }
  }

  function pixels(canvas) { return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; }
  function colorCount(canvas, hex, minAlpha = 255, tolerance = 0) {
    const rgb = hex.match(/../g).map(n => parseInt(n, 16));
    const data = pixels(canvas);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] >= minAlpha && rgb.every((channel, offset) => Math.abs(data[i + offset] - channel) <= tolerance)) count++;
    }
    return count;
  }
  function spriteX() {
    const data = pixels(actor);
    let count = 0, sum = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 180) { count++; sum += ((i - 3) / 4) % actor.width; }
    }
    assert(count > 20, 'Actor canvas has too few nontransparent sprite pixels');
    return sum / count * field.clientWidth / actor.width;
  }
  function frame(title) {
    const figure = document.createElement('figure'), canvas = document.createElement('canvas');
    canvas.width = actor.width;
    canvas.height = actor.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#282342';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(field, 0, canvas.height - field.height);
    ctx.drawImage(actor, 0, 0);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', title);
    const caption = document.createElement('figcaption');
    caption.textContent = title;
    figure.append(canvas, caption);
    $('frames').append(figure);
  }
  function send(i, type = 'click', options = {}) {
    const p = clock.view.anchor(i), rect = field.getBoundingClientRect();
    field.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: 'mouse',
      clientX: p.x + rect.left, clientY: p.y + rect.top, ...options
    }));
  }
  function key(name, options = {}) {
    board.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key: name, ...options}));
  }
  function reset() { $('restart').click(); }
  function ready() {
    eq(state(), 'ready', 'Phase');
    eq($('name').textContent, luna.name, 'Luna identity');
    eq(guid(), luna.guidance.ready, 'Luna ready guidance');
    eq($('time').textContent, '000', 'Timer');
    eq($('mines').textContent, '010', 'Mine counter');
    eq($('mode').getAttribute('aria-pressed'), 'false', 'Reveal mode');
    eq(board.getAttribute('aria-activedescendant'), 'tile-0', 'Cursor');
    eq(clock.pendingTimers, 0, 'Pending intervals');
    eq(clock.pendingFrames, 0, 'Pending animation frames');
    assert($('retry').hidden, 'Retry should be hidden');
    assert([...$('cells').querySelectorAll('[role=gridcell]')].every(cell => cell.getAttribute('aria-label').endsWith('닫힘')), 'All cells should be closed');
  }

  check('render-result', '3D canvas material and projected pick', () => {
    ready();
    const counts = ['283569', '462e6e', '7162a7', '9c94cf'].map(hex => colorCount(field, hex));
    assert(counts.every(n => n > 10), `Expected side, bevel and rim pixels; observed ${counts.join('/')}`);
    frame('Ready · raised tiles, bevels and rims');
    const before = clock.view.anchor(0);
    send(0);
    eq(state(), 'playing', 'First click phase');
    assert(/ 3$/.test(label(0)), `Tile 0 should show 3; got ${label(0)}`);
    eq(clock.view.anchor(0).x, before.x, 'Opened tile x');
    assert(clock.view.anchor(0).y > before.y, 'Opening should lower the tile top');
    assert(label(1).endsWith('닫힘'), 'Neighbor unexpectedly changed');
    return `Actual pixels: two side colors, bevel and rim (${counts.join('/')}). Projected click opened tile 0 only and lowered its top.`;
  });

  check('walk-result', 'Walking and safe arrival', () => {
    reset();
    const start = spriteX(), target = clock.view.anchor(0).x;
    send(0);
    clock.advance(75); const a = spriteX(); frame('Walk · +75 ms');
    clock.advance(75); const b = spriteX(); frame('Walk · +150 ms');
    clock.advance(200); const end = spriteX(); frame('Safe arrival · +350 ms');
    assert(start + 1 < a && a + 1 < b && b + 1 < end && Math.abs(end - target) < 8,
      `Expected increasing sprite x ending near ${target.toFixed(1)}; observed ${[start, a, b, end].map(x => x.toFixed(1)).join(' → ')}`);
    assert(clock.pendingFrames > 0, 'Expected the safe reaction to have an active animation frame');
    // The tiny stars mix their gold fill with a purple outline at this scale.
    assert(colorCount(actor, 'ffe59a', 100, 50) > 0, 'Expected visible gold pixels during the safe reaction');
    clock.advance(700);
    eq(clock.pendingFrames, 0, 'Settled frame queue');
    return `Sprite x advanced ${[start, a, b, end].map(x => x.toFixed(1)).join(' → ')} CSS px and stopped at the clicked tile; safe reaction recorded at +350 ms.`;
  });

  check('loss-result', 'Gentle defeat, lock and retry', () => {
    reset(); send(0); clock.advance(1100);
    eq($('time').textContent, '001', 'Running timer');
    send(1);
    eq(state(), 'lost', 'Mine click phase');
    eq(guid(), luna.guidance.lost, 'Defeat guidance');
    eq(document.activeElement, $('retry'), 'Loss focus');
    eq(board.getAttribute('aria-disabled'), 'true', 'Terminal board lock');
    assert(!$('retry').hidden && clock.pendingFrames === 1, 'Retry should be visible during the effect');
    frame('Loss · surprised pose and star puff');
    const snapshot = $('cells').innerHTML;
    const frozen = $('time').textContent;
    send(80); key('f'); clock.advance(250);
    eq($('cells').innerHTML, snapshot, 'Locked board labels');
    eq($('time').textContent, frozen, 'Frozen timer');
    eq(clock.pendingFrames, 1, 'Effect still active before retry');
    frame('Loss · effect at +250 ms');
    $('retry').click(); ready();
    eq(document.activeElement, board, 'Retry returns focus to grid');
    clock.advance(1800); ready();
    frame('Retry · cleared board and staging pose');
    return 'Mine at tile 1 locked the grid and stopped time. Retry was focusable during the star effect and cleared it without stale updates.';
  });

  check('input-result', 'Keyboard and tap-style event handlers', () => {
    reset(); board.focus();
    key('ArrowRight'); key('f'); key('f', {repeat: true});
    eq(board.getAttribute('aria-activedescendant'), 'tile-1', 'Keyboard cursor');
    assert(label(1).endsWith('깃발'), 'Expected one flag after held F');
    eq($('mines').textContent, '009', 'Flag counter');
    key('Enter'); clock.advance(1300);
    eq(state(), 'ready', 'Flagged tile remains protected');
    eq($('time').textContent, '000', 'Flag does not start timer');
    key('f');
    $('mode').click();
    send(8, 'pointerup', {pointerType: 'touch'});
    send(8, 'click', {pointerType: 'touch'});
    assert(label(8).endsWith('깃발'), 'Tap-style sequence should flag once');
    send(8, 'contextmenu', {pointerType: 'touch', button: 2});
    assert(label(8).endsWith('깃발'), 'Touch context menu must not unflag');
    send(8, 'contextmenu', {button: 2});
    assert(label(8).endsWith('닫힘'), 'Mouse secondary click should unflag');
    return 'Arrows, F, repeat suppression, flag protection, touch-style pointerup/click, and right-click dispatch produced expected labels and counters.';
  });

  check('victory-result', 'Keyboard victory and restart', () => {
    reset(); clock.reduced(true); board.focus();
    try {
      key('Enter'); eq(state(), 'playing', 'Keyboard reveal');
      eq(guid(), luna.guidance.playing, 'Luna playing guidance');
      clock.advance(1000);
      // With RNG fixed at zero and tile 0 first, mines are 1 through 10.
      for (let r = 0; r < 9; r++) {
        for (let step = 0; step < 9; step++) {
          const i = r * 9 + (r % 2 ? 8 - step : step);
          if (state() === 'won') break;
          eq(board.getAttribute('aria-activedescendant'), `tile-${i}`, 'Keyboard traversal');
          if (i > 10) key('Enter');
          if (step < 8) key(r % 2 ? 'ArrowLeft' : 'ArrowRight');
        }
        if (state() === 'won') break;
        key('ArrowDown');
      }
      eq(state(), 'won', 'Win phase');
      eq($('face').textContent, '★', 'Victory indicator');
      eq(guid(), luna.guidance.won, 'Luna victory guidance');
      eq(clock.pendingFrames, 0, 'Reduced-motion frame queue');
      eq(clock.pendingTimers, 0, 'Victory interval queue');
      const snapshot = $('cells').innerHTML;
      key('f'); send(1); clock.advance(1600);
      eq($('cells').innerHTML, snapshot, 'Victory locks grid');
      eq($('time').textContent, '001', 'Victory freezes timer');
      frame('Victory · Luna (reduced-motion pose)');
      reset(); ready();
      const previousTicks = clock.ticks;
      send(0); clock.advance(1000);
      eq(clock.ticks - previousTicks, 4, 'One 250 ms interval');
      eq($('time').textContent, '001', 'New-round elapsed time');
      reset(); ready();
      return 'Arrows and Enter reached won; time and inputs froze. Restart restored Luna’s ready guidance and the next round started exactly one timer. Reduced motion queued no frames.';
    } finally { clock.reduced(false); }
  });

  check('filter-result', 'Status filter', () => {
    for (const value of ['verified', 'failed', 'untested', 'all']) {
      filter.value = value;
      filter.dispatchEvent(new Event('change', {bubbles: true}));
      assert([...rows.children].every(row => row.hidden === (value !== 'all' && value !== row.dataset.status)), `Incorrect visibility for ${value}`);
    }
    return 'Native select change updates row visibility and live counts; synthetic change tested for every option.';
  });

  function verifyLunaPortrait() {
    check('portraits-result', 'Original local Luna portrait and sprite', () => {
      eq(Object.keys(StarExplorers.explorers).join(','), 'luna', 'Explorer roster');
      eq(luna.portrait, 'explorer-luna.svg', 'Original Luna portrait source');
      for (const image of [$('luna-evidence'), $('portrait')]) {
        assert(image.complete && image.naturalWidth > 0, `${image.id} did not decode`);
        const src = image.getAttribute('src');
        if (src.startsWith('data:image/svg+xml;base64,')) {
          // The browser verifier can inline local images; check the embedded original instead of the URL.
          assert(atob(src.split(',')[1]).includes('<title id="title">Luna, lunar cartographer</title>'), `${image.id} is not the Luna SVG`);
        } else {
          eq(src, luna.portrait, `${image.id} local source`);
        }
      }
      eq($('name').textContent, '루나', 'Luna name');
      assert(colorCount(actor, 'a78ee9') > 0, 'Expected Luna purple sprite pixels');
      return 'The original local Luna portrait decoded in both places and her purple sprite pixels were present.';
    });
  }
  if (document.readyState === 'complete') verifyLunaPortrait();
  else window.addEventListener('load', verifyLunaPortrait, {once: true});
})();
