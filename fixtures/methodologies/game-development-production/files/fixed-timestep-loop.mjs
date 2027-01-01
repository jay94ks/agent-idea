/**
 * Deterministic fixed-timestep simulation loop with frame-delta clamping
 * and render interpolation alpha.
 */
export function createFixedLoop({ fixedHz = 60, maxFrameDt = 0.25, onUpdate, onRender }) {
  const step = 1 / fixedHz;
  let accumulator = 0;
  let lastTimeMs = 0;
  let running = false;
  let rafId = 0;

  function frame(nowMs) {
    if (!running) return;
    const rawDt = lastTimeMs === 0 ? step : (nowMs - lastTimeMs) / 1000;
    lastTimeMs = nowMs;
    accumulator += Math.min(Math.max(rawDt, 0), maxFrameDt);

    let substeps = 0;
    while (accumulator >= step && substeps < 8) {
      onUpdate(step);
      accumulator -= step;
      substeps += 1;
    }

    const alpha = Math.min(accumulator / step, 1);
    onRender(alpha);
    rafId = requestAnimationFrame(frame);
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastTimeMs = 0;
      accumulator = 0;
      rafId = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },
  };
}
