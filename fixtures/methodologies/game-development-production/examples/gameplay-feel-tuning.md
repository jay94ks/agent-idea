# Gameplay Feel & Juice Tuning

Back to [Game Development & Playable Systems](../METHODOLOGY.md).

## High-Impact Feedback Checklist
- **Anticipation & Follow-Through**: Short 80–160 ms ease-out scale/bounce when opening tiles, landing jumps, or triggering combos.
- **Input Forgiveness**: Coyote time (80–120 ms) and input buffering (100–150 ms) for responsive action games.
- **Layered Feedback**: Pair visual flash/shake with state-dependent character reactions and concise micro-copy (e.g., idle, tense, win, loss).
- **Zero Blocking Transitions**: Ensure rapid clicks during animations either buffer cleanly or complete safely without corrupting state.

Keep simulation stable underneath using [Fixed-Timestep Loop](../files/fixed-timestep-loop.mjs).
