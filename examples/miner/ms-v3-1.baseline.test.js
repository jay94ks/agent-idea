'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const Minefield = require('./game');

const indices = Array.from({ length: 81 }, (_, i) => i);
const mines = indices.slice(0, 10);
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('every valid first reveal is safe; invalid and flagged reveals do not seed', () => {
  for (const first of indices) {
    let draws = 0;
    const game = new Minefield(9, 9, 10, () => { draws++; return 0; });
    assert.deepEqual([game.rows, game.cols, game.cells.length, game.remaining], [9, 9, 81, 71]);
    game.flag(first);
    for (const i of [-1, 81, first]) game.reveal(i);
    assert.equal(game.status, 'ready');
    assert.equal(draws, 0);
    assert.ok(game.cells.every(cell => !cell.open && !cell.mine));
    game.flag(first);
    game.reveal(first);
    // With RNG zero, indices 20..80 start the full safe-area flood.
    assert.equal(game.status, first >= 20 ? 'won' : 'playing');
    assert.equal(game.remaining, first >= 20 ? 0 : 70);
    assert.equal(draws, 10);
    assert.deepEqual(game.cells.flatMap((cell, i) => cell.mine ? [i] : []),
      indices.filter(i => i !== first).slice(0, 10));
    assert.ok(game.cells[first].open && !game.cells[first].mine);
  }
});

function assertLocked(game) {
  const snapshot = () => JSON.stringify([game.status, game.remaining, game.cells]);
  const before = snapshot();
  assert.equal(game.active(), false);
  for (const i of indices) {
    game.flag(i);
    game.reveal(i);
  }
  assert.equal(snapshot(), before);
}

test('adjacency, flood boundary, flag protection, win and loss lock', () => {
  const game = new Minefield(9, 9, 10, () => 0);
  game.flag(70);
  game.reveal(80);
  for (const i of indices) {
    const expected = mines.filter(j => j !== i &&
      Math.abs(Math.floor(i / 9) - Math.floor(j / 9)) <= 1 &&
      Math.abs(i % 9 - j % 9) <= 1).length;
    assert.equal(game.cells[i].count, expected, `adjacent mines at ${i}`);
  }
  assert.equal(game.cells[10].count, 4); // Number on the flood boundary.
  assert.deepEqual(game.cells.flatMap((cell, i) => cell.open ? [i] : []), indices.slice(10).filter(i => i !== 70));
  assert.equal(game.remaining, 1);
  game.flag(10);
  assert.equal(game.cells[10].flag, false);
  game.reveal(70);
  assert.equal(game.remaining, 1);
  game.flag(70);
  game.reveal(70);
  assert.equal(game.status, 'won');
  assert.equal(game.remaining, 0);
  assertLocked(game);

  const loss = new Minefield(9, 9, 10, () => 0);
  loss.reveal(10);
  loss.flag(0);
  loss.reveal(0);
  assert.equal(loss.status, 'playing');
  loss.flag(0);
  loss.reveal(0);
  assert.equal(loss.status, 'lost');
  assert.ok(loss.cells[0].open && loss.cells[0].mine);
  assertLocked(loss);
});

// Minimal DOM and fake clock: executes the shipped classic scripts, not a browser.
function element(value) {
  return {
    value, children: [], style: {}, dataset: {}, attributes: {}, listeners: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name]; },
    replaceChildren() { this.children = []; },
    append(child) { this.children.push(child); },
    addEventListener(name, listener) { this.listeners[name] = listener; },
  };
}

function startUi() {
  const dom = Object.fromEntries(Array.from(read('index.html').matchAll(/\bid="([\w-]+)"/g), m => m[1])
    .map(id => [id, element(id === 'level' ? '0' : undefined)]));
  const makeImage = () => Object.assign(element(), { replaceWith(node) { dom[node.id] = node; } });
  dom.portrait = makeImage();
  const body = element();
  const intervals = new Set(), frames = new Set(), glyphs = [], markers = [];
  const timeouts = new Set();
  const noop = () => {};
  const drawing = new Proxy({
    clearRect() { glyphs.length = 0; markers.length = 0; },
    fillText(text) { glyphs.push(text); },
    createLinearGradient: () => ({ addColorStop: noop })
  }, { get: (obj, key) => obj[key] ?? noop });
  dom.field.getContext = () => null;
  Object.assign(dom.overlay, { getContext: () => drawing, setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 64, width: 360, height: 320 }) });
  let now = 10000;
  let draws = 0;
  const ctx = vm.createContext({
    URLSearchParams, location: { search: '' }, window: {},
    performance: { now: () => now }, devicePixelRatio: 1,
    matchMedia: () => ({ matches: true, addEventListener: noop }),
    ResizeObserver: class { observe() {} },
    requestAnimationFrame(callback) { const token = { callback }; frames.add(token); return token; },
    cancelAnimationFrame: token => frames.delete(token),
    document: { body, getElementById: id => dom[id], createElement: tag => tag === 'img' ? makeImage() : element() },
    setInterval(callback, delay) { const token = { callback, delay }; intervals.add(token); return token; },
    clearInterval: token => intervals.delete(token),
    setTimeout(callback, delay) { const token = { callback, due: now + delay }; timeouts.add(token); return token; },
    clearTimeout: token => timeouts.delete(token),
  });
  for (const node of Object.values(dom)) node.focus = () => {
    ctx.document.activeElement = node;
    node.onfocus?.();
  };
  let view;
  for (const [, file] of read('index.html').matchAll(/<script src="([^"]+)"/g)) {
    if (file === 'ui.js') {
      ctx.StarScene.Scene3D = class extends ctx.StarScene.Scene3D {
        constructor(...args) { super(...args); view = this; }
      };
      ctx.Minefield = class extends ctx.Minefield {
        constructor(rows, cols, mines, rng = () => 0, ...rest) {
          super(rows, cols, mines, function (...args) {
            draws++;
            return rng.apply(this, args);
          }, ...rest);
        }
      };
    }
    vm.runInContext(read(file), ctx, { filename: file });
  }
  function paint() {
    for (const token of [...frames]) if (frames.delete(token)) token.callback(now);
    // In the forced software backend each emitted face produces one fill.
  }
  drawing.fill = function () { markers.push(this.fillStyle); };
  paint();
  function pointer(i, button) {
    const p = view.anchor(i);
    const e = { clientX: p.x, clientY: p.y + 64, pointerId: 1, button, preventDefault: noop };
    dom.overlay.listeners.pointerdown(e);
    dom.overlay.listeners.pointerup(e);
    paint();
  }
  return {
    dom, body, intervals, glyphs, markers, draws: () => draws,
    click: i => pointer(i, 0), flag: i => pointer(i, 2),
    advance(ms) {
      now += ms;
      for (const token of [...timeouts]) if (token.due <= now && timeouts.delete(token)) token.callback();
      intervals.forEach(interval => interval.callback());
      paint();
    },
  };
}

function cells(dom) {
  return dom.cells.children.flatMap(row => row.children);
}

function checkTile(dom, i, text) {
  const cell = cells(dom)[i];
  assert.deepEqual(cell.attributes, { role: 'gridcell', 'aria-label': `${1+Math.floor(i/9)}행 ${1+i%9}열 ${text}` });
  assert.deepEqual(cell.dataset, {});
  assert.ok(!cell.className && !cell.textContent);
}

test('renderer masks covered mine data before loss, including flags and victory', () => {
  const { dom, body, click, flag, glyphs, markers } = startUi();
  const fills = hex => {
    const color = [16, 8, 0].map(shift => (hex >> shift) & 255);
    const shades = [1, .79, .54].map(band => `rgb(${color.map(v => Math.round(v * band)).join(',')})`);
    return markers.filter(fill => shades.includes(fill)).length;
  };
  const crystals = () => fills(0xcc5681) + fills(0xff6aa4);
  click(10);
  assert.equal(body.dataset.state, 'playing');
  for (const i of indices.filter(i => i !== 10)) {
    checkTile(dom, i, '닫힘');
  }
  assert.deepEqual(glyphs.map(String), ['4']);
  assert.equal(crystals(), 0);
  flag(0);
  flag(80);
  for (const i of [0, 80]) checkTile(dom, i, '깃발');
  assert.deepEqual(glyphs.map(String), ['4']);
  assert.equal(fills(0xffcd59), 4); // Two flag pennants, each double-sided.
  assert.equal(crystals(), 0);
  assert.equal(dom.mines.textContent, '008');
  flag(0);
  click(0);
  assert.equal(body.dataset.state, 'lost');
  for (const i of mines) checkTile(dom, i, '지뢰');
  assert.equal(fills(0xff6aa4), 0); // The blast replaces the struck crystal.
  assert.equal(fills(0xcc5681), 102); // Nine 10-triangle gems plus the 12-triangle strike mark.
  dom.restart.onclick();
  click(80);
  assert.equal(body.dataset.state, 'won');
  for (const i of mines) checkTile(dom, i, '닫힘');
  assert.equal(crystals(), 0);
});

test('flags beyond the mine count keep the minus sign at the left of the counter', () => {
  const {dom, flag} = startUi();
  for (let i = 0; i < 11; i++) flag(i);
  assert.equal(dom.mines.textContent, '-01');
  flag(10);
  assert.equal(dom.mines.textContent, '000');
});

test('first valid reveal starts UI timer; win/loss freeze it; restart clears it and flag mode', () => {
  const { dom, body, intervals, draws, click, flag, advance } = startUi();
  const assertReady = () => {
    assert.equal(body.dataset.state, 'ready');
    assert.equal(cells(dom).length, 81);
    for (const i of indices) checkTile(dom, i, '닫힘');
    assert.equal(dom.time.textContent, '000');
    assert.equal(dom.mines.textContent, '010');
    assert.equal(dom.mode.attributes['aria-pressed'], 'false');
    assert.equal(intervals.size, 0);
  };
  assertReady();
  flag(10);
  click(10);
  advance(5000);
  assert.equal(draws(), 0);
  assert.equal(body.dataset.state, 'ready');
  assert.equal(dom.time.textContent, '000');
  flag(10);
  click(10);
  assert.equal(draws(), 10);
  assert.deepEqual(Array.from(intervals, token => token.delay), [250]);
  assert.equal(body.dataset.state, 'playing');
  advance(999);
  assert.equal(dom.time.textContent, '000');
  advance(1);
  assert.equal(dom.time.textContent, '001');
  click(0);
  assert.equal(body.dataset.state, 'lost');
  advance(10000);
  assert.equal(dom.time.textContent, '001');
  dom.restart.onclick();
  assertReady();
  click(10);
  advance(2000);
  dom.mode.onclick();
  click(80);
  assert.equal(body.dataset.state, 'playing');
  click(80); // Unflag via flag mode.
  dom.mode.onclick();
  click(80);
  assert.equal(body.dataset.state, 'won');
  advance(10000);
  assert.equal(dom.time.textContent, '002');
  dom.restart.onclick();
  assertReady();
  click(10);
  advance(1000);
  assert.equal(dom.time.textContent, '001');
});
