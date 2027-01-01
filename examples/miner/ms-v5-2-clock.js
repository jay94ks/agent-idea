/* Fixture-only adapters. Loaded after game libraries and before the real UI. */
(() => {
  let now = 0, id = 0, ticks = 0, view;
  const frames = new Map(), timers = new Map();
  Math.random = () => 0;
  Object.defineProperty(performance, 'now', { value: () => now });
  const realMatchMedia = window.matchMedia.bind(window);
  const motion = new EventTarget();
  motion.matches = false;
  window.matchMedia = query => query === '(prefers-reduced-motion: reduce)' ? motion : realMatchMedia(query);
  window.ProjectedBoard = class extends window.ProjectedBoard {
    constructor(canvas) { super(canvas); view = this; }
  };
  window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  window.cancelAnimationFrame = key => frames.delete(key);
  window.setInterval = (callback, period) => { timers.set(++id, { callback, period, next: now + period }); return id; };
  window.clearInterval = key => timers.delete(key);
  window.previewClock = {
    get view() { return view; }, get now() { return now; }, get ticks() { return ticks; },
    get pendingFrames() { return frames.size; }, get pendingTimers() { return timers.size; },
    reduced(value) { motion.matches = value; motion.dispatchEvent(new Event('change')); },
    advance(delta) {
      const end = now + delta;
      for (const timer of timers.values()) {
        while (timer.next <= end) {
          now = timer.next;
          timer.next += timer.period;
          ticks++;
          timer.callback();
        }
      }
      now = end;
      for (const key of [...frames.keys()]) {
        const callback = frames.get(key);
        frames.delete(key);
        if (callback) callback(now);
      }
    }
  };
})();
