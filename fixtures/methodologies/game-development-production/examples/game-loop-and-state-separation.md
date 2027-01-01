# Game Loop & State Separation

Back to [Game Development & Playable Systems](../METHODOLOGY.md).

## Architecture Split

| Layer | Responsibility | Allowed Dependencies |
|---|---|---|
| `core/rules` | Pure entity/board updates, collision, scoring, win/loss | None (injectable RNG + fixed `dt`) |
| `core/loop` | Fixed-timestep accumulator & pause/resume lifecycle | `core/rules`, see [Fixed-Timestep Loop](../files/fixed-timestep-loop.mjs) |
| `view/renderer` | Draws current state & interpolated transforms | Canvas/WebGL/DOM (read-only view of state) |
| `view/input` | Maps key/mouse/touch events into intent commands | Emits commands to `core/rules` |

This split enables deterministic Node unit tests without spinning up a browser, while keeping feel tuning isolated in [Gameplay Feel Tuning](./gameplay-feel-tuning.md).
