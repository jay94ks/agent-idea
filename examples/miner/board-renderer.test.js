'use strict';

const assert = require('node:assert/strict');
const ProjectedBoard = require('./board-renderer');

const labels = [];
const transforms = [];
const fills = [];
const strokes = [];
const noop = () => {};
const ctx = {
  beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, clearRect: noop,
  fill() { fills.push(this.fillStyle); },
  stroke() { strokes.push(this.strokeStyle); },
  setTransform(...args) { transforms.push(args); },
  createLinearGradient() { return { addColorStop: noop }; },
  fillText(label) { labels.push(label); },
};
const canvas = {
  clientWidth: 360, style: {}, left: 41, top: 127, zoom: 1,
  getContext(kind) { assert.equal(kind, '2d'); return ctx; },
  getBoundingClientRect() {
    return { left: this.left, top: this.top, width: this.clientWidth * this.zoom,
      height: parseFloat(this.style.height) * this.zoom };
  },
};
const renderer = new ProjectedBoard(canvas);
const snapshot = (rows, cols, status = 'playing') => Object.freeze({
  rows, cols, status,
  cells: Object.freeze(Array.from({ length: rows * cols }, (_, i) => Object.freeze({
    open: i % 3 === 0, mine: i % 3 === 1, flag: i % 3 === 2, count: i % 3 === 0 ? 2 : 8,
  }))),
});

function verifyPicking(state, width, zoom) {
  canvas.clientWidth = width;
  canvas.zoom = zoom;
  renderer.draw(state, { focusIndex: 0 });
  const rect = canvas.getBoundingClientRect();
  const pick = (x, y) => renderer.pick(rect.left + x * zoom, rect.top + y * zoom);
  for (let i = 0; i < state.cells.length; i++) {
    const center = renderer.anchor(i);
    assert.equal(pick(center.x, center.y), i, `${width}px: center ${i}`);
  }
  assert.equal(renderer.anchor(state.cells.length), null);
  assert.equal(pick(-1, 40), -1);
  assert.equal(pick(40, -1), -1);
  assert.equal(renderer.pick(rect.left + rect.width, rect.top + 40), -1);
  assert.equal(renderer.pick(rect.left + 40, rect.top + rect.height), -1);
  assert.equal(pick(1, 1), -1, 'canvas padding is not a tile');
  assert.equal(pick(1, rect.height / zoom - 1), -1);
  // CSS scroll changes only viewport coordinates; no redraw should be needed.
  canvas.left -= 40;
  canvas.top -= 200;
  const { x, y } = renderer.anchor(0);
  assert.equal(renderer.pick(canvas.left + x * zoom, canvas.top + y * zoom), 0);
}

for (const [rows, cols] of [[9, 9], [16, 16], [16, 30]]) {
  const state = snapshot(rows, cols);
  globalThis.devicePixelRatio = 1;
  verifyPicking(state, 360, 1);
  const narrow = renderer.anchor(0);
  globalThis.devicePixelRatio = 2.25;
  verifyPicking(state, 1280, 0.75);
  assert.ok(renderer.anchor(0).x > narrow.x);
  assert.equal(canvas.width, 2880);
  assert.equal(canvas.height, Math.round(parseFloat(canvas.style.height) * 2.25));
  assert.equal(transforms.at(-1)[0], 2.25);
  verifyPicking(snapshot(rows, cols, 'lost'), 360, 1);
}

const state = snapshot(1, 3);
labels.length = fills.length = strokes.length = 0;
renderer.draw(state, { focusIndex: 2 });
assert.deepEqual(labels, [2, '⚑'], 'covered mine count is masked');
assert.ok(fills.includes('#283569') && fills.includes('#462e6e'), 'two separately shaded walls');
assert.ok(fills.includes('#7162a7') && fills.includes('#414076'), 'separately shaded bevels');
assert.ok(strokes.includes('#9c94cf') && strokes.includes('#fff2b1'), 'rim and focus strokes');
const closedMine = renderer.anchor(1);
labels.length = 0;
renderer.draw(snapshot(1, 3, 'won'));
assert.deepEqual(labels, [2, '⚑'], 'covered mine remains masked at victory');
labels.length = 0;
renderer.draw(snapshot(1, 3, 'lost'));
assert.deepEqual(labels, [2, '✹', '⚑']);
assert.ok(renderer.anchor(1).y > closedMine.y, 'revealed mine top is lowered');

console.log('Projected board tests passed (360/1280 CSS px, all tile centers, resize, scroll, DPR, misses, materials, and labels)');