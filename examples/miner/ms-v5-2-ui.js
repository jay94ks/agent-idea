(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const levels = [[9,9,10], [16,16,40], [16,30,99]];
  const board = $('board'), field = $('field'), overlay = $('actor');
  const view = new ProjectedBoard(field), ctx = overlay.getContext('2d');
  const { explorers, createActor, drawActor } = StarExplorers;
  const { name, guidance } = explorers.luna;
  const staging = {x: 36, y: 62};
  const actor = createActor(staging);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let game, cursor, labels, flagMode, start, interval, frame, referenceWidth;

  function tick() {
    const seconds = Math.floor((performance.now() - start) / 1000);
    $('time').textContent = String(Math.min(999, seconds)).padStart(3, '0');
  }

  function drawBoard() {
    view.draw(game, {focusIndex: document.activeElement === board ? cursor : -1});
    board.setAttribute('aria-activedescendant', `tile-${cursor}`);
  }

  // Motion stays in the round's initial CSS coordinate space across resizes.
  function paintActor() {
    cancelAnimationFrame(frame);
    const pose = actor.sample(reduced.matches ? Infinity : performance.now());
    const zoom = view.width / referenceWidth;
    const pad = field.offsetTop;
    const height = pad + view.height;
    const h = Math.round(height * devicePixelRatio);
    if (overlay.width !== field.width) overlay.width = field.width;
    if (overlay.height !== h) overlay.height = h;
    ctx.setTransform(overlay.width / view.width, 0, 0, h / height, 0, 0);
    ctx.clearRect(0, 0, view.width, height);
    const scale = Math.min(1.26, (view.anchor(1).x - view.anchor(0).x) / 34);
    pose.x = game.status === 'ready' ? staging.x : pose.x * zoom;
    pose.y = pad + (pose.y - pad) * zoom;
    drawActor(ctx, pose, scale);
    // Keep nearby clues visible even when the explorer stops above them.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,.86)';
    game.cells.forEach((cell, i) => {
      if (!(cell.flag || (cell.open && (cell.mine || cell.count)))) return;
      const p = view.anchor(i);
      if (Math.abs(p.x - pose.x) > 36 * scale || Math.abs(p.y + pad - pose.y) > 65 * scale) return;
      ctx.beginPath();
      ctx.arc(p.x, p.y + pad, 9 * scale, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
    if (pose.active) frame = requestAnimationFrame(paintActor);
  }

  function updateLuna() {
    const message = $('message');
    if (message.textContent !== guidance[game.status]) message.textContent = guidance[game.status];
    paintActor();
  }

  function render() {
    let flags = 0;
    game.cells.forEach((c, i) => {
      if (c.flag) flags++;
      const visible = c.open || (game.status === 'lost' && c.mine);
      const text = visible ? (c.mine ? '지뢰' : c.count || '빈 칸') : c.flag ? '깃발' : '닫힘';
      labels[i].setAttribute('aria-label', `${1 + Math.floor(i/game.cols)}행 ${1 + i%game.cols}열 ${text}`);
    });
    document.body.dataset.state = game.status;
    $('mines').textContent = String(game.mines - flags).padStart(3,'0');
    $('face').textContent = game.status === 'won' ? '★' : '☺';
    $('face').hidden = game.status === 'lost';
    $('retry').hidden = game.status !== 'lost';
    $('mode').disabled = !game.active();
    board.setAttribute('aria-disabled', String(!game.active()));
    drawBoard();
  }

  function act(i, flag) {
    const cell = game.cells[i];
    if (!game.active() || !cell || cell.open || (!flag && cell.flag)) return;
    cursor = i;
    if (flag) {
      game.flag(i);
    } else {
      const first = game.status === 'ready';
      game.reveal(i);
      if (first) {
        start = performance.now();
        interval = setInterval(tick, 250);
      }
      if (!game.active()) { clearInterval(interval); tick(); }
    }
    render();
    if (!flag) {
      const p = view.anchor(i), factor = referenceWidth / view.width;
      const pitch = view.anchor(1).x - view.anchor(0).x;
      const target = {x: p.x * factor, y: field.offsetTop + (p.y - pitch * .32) * factor};
      actor.reveal(target, game.active() ? 'safe' : game.status, performance.now(), reduced.matches);
    }
    updateLuna();
    if (game.status === 'lost') $('retry').focus();
  }

  function reset() {
    cancelAnimationFrame(frame);
    clearInterval(interval);
    game = new Minefield(...levels[+$('level').value]);
    cursor = 0;
    flagMode = false;
    $('mode').setAttribute('aria-pressed', 'false');
    $('time').textContent = '000';
    $('stage').style.minWidth = ['0','650px','1080px'][+$('level').value];
    $('scroll').scrollLeft = 0;
    $('cells').replaceChildren();
    let row;
    labels = game.cells.map((_, i) => {
      if (i % game.cols === 0) {
        row = document.createElement('div');
        row.setAttribute('role', 'row');
        $('cells').append(row);
      }
      const tile = document.createElement('div');
      tile.id = `tile-${i}`;
      tile.setAttribute('role', 'gridcell');
      row.append(tile);
      return tile;
    });
    render();
    referenceWidth = view.width;
    actor.reset(staging);
    updateLuna();
  }

  function followCursor() {
    const scroller = $('scroll'), x = view.anchor(cursor).x;
    if (x - 30 < scroller.scrollLeft) scroller.scrollLeft = x - 30;
    else if (x + 30 > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = x + 30 - scroller.clientWidth;
  }
  board.onfocus = () => { drawBoard(); followCursor(); };
  board.onblur = drawBoard;
  board.onkeydown = e => {
    if (e.ctrlKey || e.altKey || e.metaKey || !game.active()) return;
    const col = cursor % game.cols;
    const steps = {ArrowLeft: col ? -1 : 0, ArrowRight: col < game.cols-1 ? 1 : 0, ArrowUp: -game.cols, ArrowDown: game.cols};
    if (Object.hasOwn(steps, e.key)) {
      e.preventDefault();
      const next = cursor + steps[e.key];
      if (game.cells[next]) cursor = next;
      drawBoard(); followCursor();
    } else if (['Enter',' ','f','F'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) act(cursor, e.key.toLowerCase() === 'f' || (e.key === ' ' && flagMode));
    }
  };
  // Use native click for both tap and mouse; never dispatch again on pointerup.
  field.onmousedown = e => e.preventDefault();
  field.onclick = e => act(view.pick(e.clientX, e.clientY), flagMode);
  field.oncontextmenu = e => {
    e.preventDefault();
    if (e.button === 2 && e.pointerType !== 'touch') act(view.pick(e.clientX, e.clientY), true);
  };
  $('restart').onclick = $('level').onchange = reset;
  $('retry').onclick = () => { reset(); board.focus(); };
  $('retry').onkeydown = e => { if (e.repeat) e.preventDefault(); };
  $('mode').onclick = () => $('mode').setAttribute('aria-pressed', String(flagMode = !flagMode));
  $('name').textContent = name;
  reset();
  function resize() { drawBoard(); paintActor(); }
  new ResizeObserver(resize).observe(field);
  window.addEventListener('resize', resize);
  reduced.addEventListener('change', paintActor);
})();
