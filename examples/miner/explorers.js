(function (root) {
  'use strict';

  const explorers = Object.freeze({
    luna: Object.freeze({ name: '루나', portrait: 'explorer-luna.svg', guidance: Object.freeze({
      ready: '달 지도를 펼쳤어요. 첫 칸은 안전하니 천천히 출발해요!',
      playing: '숫자는 주위 지뢰의 수예요. 달빛을 따라 한 칸씩 확인해요.',
      won: '별 지도가 완성됐어요! 안전한 칸을 모두 찾았네요.',
      lost: '잠시 쉬어도 괜찮아요. 새 지도에서 다시 함께 출발해요.'
    }) })
  });

  const clamp01 = n => Math.max(0, Math.min(1, n));
  const ease = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const gaitPeriod = 300;

  // Points are projected foot anchors; times are in one caller-owned monotonic clock.
  // This actor does not schedule frames or read board state.
  function createActor(staging) {
    let origin, motion, settled, stillCheer;

    function reset(point) {
      origin = { x: point.x, y: point.y };
      motion = null;
      settled = null;
      stillCheer = false;
    }

    function sample(time) {
      const base = { ...origin, vx: 0, vy: 0, gaitPhase: 0, stride: 0,
        leftFoot: 0, rightFoot: 0, bob: 0, star: stillCheer ? 1 : 0,
        state: settled || (stillCheer ? 'cheer' : 'idle'), active: false };
      if (!motion) return base;

      const { from, to, start, duration, reaction } = motion;
      const age = Math.max(0, time - start);
      if (age < duration) {
        const t = age / duration;
        const t2 = t * t;
        const t3 = t2 * t;
        // Hermite interpolation keeps position AND velocity continuous at retarget.
        const carry = t3 - 2 * t2 + t;
        const position = (a, b, v) => lerp(a, b, ease(t)) + v * duration * carry;
        const velocity = (a, b, v) => (b - a) * (6 * t - 6 * t2) / duration + v * (3 * t2 - 4 * t + 1);
        const gaitPhase = from.gaitPhase + age * 2 * Math.PI / gaitPeriod;
        const stride = lerp(from.stride, 1, ease(clamp01(age / 70))) * ease(clamp01((duration - age) / 80));
        const step = Math.sin(gaitPhase) * stride;
        const bob = 2.1 * Math.sin(gaitPhase) ** 2 * stride +
          (from.bob - 2.1 * Math.sin(from.gaitPhase) ** 2 * from.stride) * (1 - ease(clamp01(age / 85)));
        return { ...base, x: position(from.x, to.x, from.vx), y: position(from.y, to.y, from.vy),
          vx: velocity(from.x, to.x, from.vx), vy: velocity(from.y, to.y, from.vy), gaitPhase, stride,
          leftFoot: step, rightFoot: -step, bob,
          state: 'walk', active: true };
      }

      const t = (age - duration) / reaction;
      const end = { ...base, ...to };
      if (t >= 1) return end;
      if (settled === 'lost') {
        return { ...end, state: 'surprised', star: 1 - t, active: true };
      }
      return { ...end, state: 'cheer', bob: 3 * Math.sin(Math.PI * t), star: 1 - t, active: true };
    }

    function reveal(point, result, time, reducedMotion = false) {
      if (settled || !['safe', 'won', 'lost'].includes(result)) return false;
      const from = sample(time);
      const to = { x: point.x, y: point.y };
      origin = to;
      settled = result === 'won' || result === 'lost' ? result : null;
      // The loss pose is immediate, replacing any queued or active celebration.
      // Reduced motion always features a static expression, with no animation loop.
      if (reducedMotion) {
        motion = null;
        stillCheer = result !== 'lost';
        return true;
      }

      stillCheer = false;
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      const duration = result === 'lost' || (distance < .5 && Math.hypot(from.vx, from.vy) < .01)
        ? 0 : Math.max(160, Math.min(620, distance * 3));
      motion = { from, to, start: time, duration, reaction: result === 'lost' ? 360 : 460 };
      return true;
    }

    reset(staging);
    return { reset, reveal, sample };
  }

  // Sprite dimensions at scale 1: about 40 × 49 CSS px including effects and shadow.
  function drawActor(ctx, pose, scale = 1) {
    const line = '#3e305e', hair = '#a78ee9', suit = '#6752a8', face = '#ffddcb', accent = '#ffe59a';
    const happy = pose.state === 'cheer' || pose.state === 'won';
    const startled = pose.state === 'surprised';

    function ellipse(x, y, rx, ry, fill, stroke = true) {
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) ctx.stroke();
    }
    function shape(fill, path, stroke = true) {
      ctx.beginPath(); path(); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
      if (stroke) ctx.stroke();
    }
    function star(x, y, radius) {
      shape(accent, () => {
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          const r = i % 2 ? radius * .39 : radius;
          const px = x + r * Math.sin(angle), py = y - r * Math.cos(angle);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      });
    }

    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = line; ctx.lineWidth = 1.25; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ellipse(0, 0, 11, 2.8, 'rgba(20,18,48,.25)', false);
    for (const [x, foot] of [[-4, pose.leftFoot], [4, pose.rightFoot]]) {
      const dx = 4 * foot, lift = Math.max(0, foot) * 2.5;
      ctx.beginPath(); ctx.moveTo(x, -9 - pose.bob); ctx.lineTo(x + dx, -2 - lift);
      ctx.lineWidth = 2.8; ctx.stroke(); ctx.lineWidth = 1.25;
      ellipse(x + dx, -1.7 - lift, 3.5, 1.9, suit);
    }
    ctx.translate(0, -pose.bob);

    shape(hair, () => {
      ctx.moveTo(-11, -35); ctx.quadraticCurveTo(-17, -22, -15, -13);
      ctx.quadraticCurveTo(-7, -11, -4, -19); ctx.lineTo(4, -19);
      ctx.quadraticCurveTo(9, -11, 15, -13); ctx.quadraticCurveTo(17, -23, 11, -35);
    });
    shape(suit, () => {
      ctx.moveTo(-5, -20); ctx.lineTo(5, -20); ctx.lineTo(10, -10);
      ctx.quadraticCurveTo(0, -6, -10, -10);
    });
    ellipse(-10, -13 + pose.rightFoot * 2, 2.5, 2.8, face);
    ellipse(10.5, happy ? -20.5 : -13 + pose.leftFoot * 2, 2.5, 2.8, face);
    ellipse(0, -29, 11.5, 10, face);
    shape(hair, () => {
      ctx.moveTo(-12, -27); ctx.quadraticCurveTo(-15, -43, 2, -42);
      ctx.quadraticCurveTo(15, -42, 12, -27); ctx.lineTo(7, -33);
      ctx.lineTo(0, -36); ctx.lineTo(-4, -31); ctx.lineTo(-8, -32);
    });
    shape(suit, () => {
      ctx.moveTo(-13, -34); ctx.quadraticCurveTo(-18, -45, -2, -46);
      ctx.quadraticCurveTo(9, -46, 10, -39); ctx.quadraticCurveTo(-3, -41, -13, -34);
    });
    star(9, -37, 3.3);
    for (const x of [-4.5, 4.5]) {
      if (happy) {
        ctx.beginPath(); ctx.moveTo(x - 1.8, -27); ctx.quadraticCurveTo(x, -31, x + 1.8, -27); ctx.stroke();
      } else {
        ellipse(x, -28, startled ? 1.7 : 1.2, 1.8, line, false);
      }
    }
    if (startled) ellipse(0, -23.8, 1.35, 1.65, line, false);
    else {
      ctx.beginPath(); ctx.moveTo(-2, -24);
      ctx.quadraticCurveTo(0, happy ? -20 : pose.state === 'lost' ? -24 : -22.5, 2, -24); ctx.stroke();
    }
    star(0, -14, 2.6);
    if (pose.star > 0) {
      ctx.globalAlpha *= Math.min(1, pose.star * 2);
      star(17, -25 - (1 - pose.star) * 8, 3.3);
      if (startled) star(-17, -27 - (1 - pose.star) * 7, 2.1);
    }
    ctx.restore();
  }

  const api = Object.freeze({ explorers, createActor, drawActor });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StarExplorers = api;
})(globalThis);