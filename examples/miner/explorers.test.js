'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { explorers, createActor, drawActor } = require('./explorers');

const start = { x: 20, y: 100 };
const far = { x: 220, y: 100 };
const near = { x: 50, y: 110 };
const point = ({ x, y }) => ({ x, y });
const close = (actual, expected, tolerance = 1e-10) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
};

test('Luna uses the original local portrait and guidance for all phases', () => {
  assert.deepEqual(Object.keys(explorers), ['luna']);
  const { name, portrait, guidance } = explorers.luna;
  assert.equal(name, '루나');
  assert.equal(portrait, 'explorer-luna.svg');
  assert.deepEqual(guidance, {
    ready: '달 지도를 펼쳤어요. 첫 칸은 안전하니 천천히 출발해요!',
    playing: '숫자는 주위 지뢰의 수예요. 달빛을 따라 한 칸씩 확인해요.',
    won: '별 지도가 완성됐어요! 안전한 칸을 모두 찾았네요.',
    lost: '잠시 쉬어도 괜찮아요. 새 지도에서 다시 함께 출발해요.'
  });
  const svg = readFileSync(join(__dirname, portrait), 'utf8');
  assert.match(svg, /^<svg\b[^>]*viewBox="0 0 240 248"/);
  assert.match(svg, /<title id="title">Luna, lunar cartographer<\/title>/);
  assert.match(svg, /<path d="M143 41a10 10 0 1 0 10 15 12 12 0 0 1-10-15Z" fill="#ffe39b"/);
  assert.match(svg, /stop-color="#6651ae"/);
  assert.doesNotMatch(svg, /(?:href=|<script|<image|<foreignObject)/i);
});

test('elapsed-time walk alternates feet with a bob and cheers at the safe arrival', () => {
  const actor = createActor(start);
  assert.deepEqual(point(actor.sample(10)), start);
  assert.equal(actor.sample(10).active, false);
  assert.equal(actor.reveal(far, 'safe', 100), true);
  const first = actor.sample(175), second = actor.sample(325);
  assert.ok(start.x < first.x && first.x < second.x && second.x < far.x);
  assert.equal(first.state, 'walk');
  assert.equal(second.state, 'walk');
  assert.ok(first.leftFoot > 0 && first.rightFoot < 0 && first.bob > 0);
  assert.ok(second.leftFoot < 0 && second.rightFoot > 0 && second.bob > 0);
  assert.equal(second.star, 0);
  const arrival = actor.sample(700);
  assert.deepEqual(point(arrival), far);
  assert.equal(arrival.state, 'cheer');
  assert.equal(arrival.star, 1);
  assert.equal(arrival.leftFoot, 0);
  assert.ok(actor.sample(930).bob > 0);
  assert.equal(actor.sample(1160).state, 'idle');
  assert.equal(actor.sample(1160).active, false);
});

test('retarget preserves position, velocity and gait; one safe destination replaces the previous one', () => {
  const actor = createActor(start);
  actor.reveal(far, 'safe', 0);
  const before = actor.sample(205);
  assert.equal(actor.reveal(near, 'safe', 205), true);
  const after = actor.sample(205);
  for (const key of ['x', 'y', 'vx', 'vy', 'leftFoot', 'rightFoot', 'bob']) close(after[key], before[key]);
  const next = actor.sample(205.01);
  close((next.x - after.x) / .01, before.vx, .001);
  assert.deepEqual(point(actor.sample(370)), near);
  assert.equal(actor.sample(370).state, 'cheer');
  assert.deepEqual(point(actor.sample(600)), near);
  const duringCheer = actor.sample(600);
  actor.reveal(far, 'safe', 600);
  close(actor.sample(600).bob, duringCheer.bob);
});

test('ignore non-reveal events, replace queued/active cheers on loss and lock terminal outcomes', () => {
  for (const time of [105, 650]) {
    const actor = createActor(start);
    actor.reveal(far, 'safe', 0);
    const before = actor.sample(time);
    assert.equal(actor.reveal(near, 'flag', time), false);
    assert.deepEqual(actor.sample(time), before);
    assert.equal(actor.reveal(near, 'lost', time), true);
    assert.equal(actor.sample(time).state, 'surprised');
    assert.deepEqual(point(actor.sample(time)), near);
    assert.equal(actor.reveal(far, 'safe', time + 1), false);
    assert.equal(actor.sample(time + 360).state, 'lost');
    assert.equal(actor.sample(time + 360).active, false);
  }
  const actor = createActor(start);
  actor.reveal(far, 'won', 0);
  assert.equal(actor.sample(600).state, 'cheer');
  assert.equal(actor.sample(1060).state, 'won');
  assert.equal(actor.reveal(near, 'lost', 1100), false);
});

test('reduced motion uses instant static poses and reset cancels pending effects', () => {
  const actor = createActor(start);
  actor.reveal(far, 'safe', 100, true);
  const still = actor.sample(100);
  assert.deepEqual(point(still), far);
  assert.equal(still.state, 'cheer');
  assert.equal(still.star, 1);
  assert.equal(still.active, false);
  assert.equal(still.bob, 0);
  assert.deepEqual(actor.sample(500), still);
  actor.reveal(near, 'lost', 500, true);
  assert.equal(actor.sample(500).state, 'lost');
  assert.equal(actor.sample(500).star, 0);
  assert.equal(actor.sample(500).active, false);
  actor.reset(start);
  actor.reveal(far, 'safe', 550);
  assert.equal(actor.sample(605).state, 'walk');
  actor.reset(near);
  const after = actor.sample(605);
  assert.deepEqual(point(after), near);
  assert.equal(after.state, 'idle');
  assert.equal(after.active, false);
  assert.deepEqual(actor.sample(2000), after);
  assert.equal(actor.reveal(far, 'safe', 2001), true);
});

test('Canvas draws Luna’s purple sprite with projected feet and gait; restores caller state', () => {
  const actor = createActor(start);
  actor.reveal(far, 'safe', 0);
  const draw = time => {
    const ops = [];
    const pose = actor.sample(time);
    const methods = ['save', 'restore', 'translate', 'scale', 'beginPath', 'closePath',
      'ellipse', 'fill', 'stroke', 'moveTo', 'lineTo', 'quadraticCurveTo'];
    const ctx = { globalAlpha: 1 };
    for (const key of methods) ctx[key] = (...args) => ops.push([key, ...args]);
    Object.defineProperty(ctx, 'fillStyle', { set: color => ops.push(['fillStyle', color]) });
    drawActor(ctx, pose, .8);
    assert.deepEqual(ops.slice(0, 3), [['save'], ['translate', pose.x, pose.y], ['scale', .8, .8]]);
    assert.deepEqual(ops.at(-1), ['restore']);
    assert.ok(ops.flat().every(x => typeof x !== 'number' || Number.isFinite(x)));
    return ops;
  };
  const luna = draw(75);
  for (const color of ['#a78ee9', '#6752a8', '#ffe59a']) {
    assert.ok(luna.some(([op, value]) => op === 'fillStyle' && value === color));
  }
  const bootSegments = ops => ops.filter(op => op[0] === 'lineTo').slice(0, 2);
  assert.notDeepEqual(bootSegments(luna), bootSegments(draw(225)));
  assert.ok(draw(650).length > luna.length);
});