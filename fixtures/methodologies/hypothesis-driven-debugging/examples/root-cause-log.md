# Root-Cause Log Example

Back to [Hypothesis-Driven Debugging](../METHODOLOGY.md).

## Symptom
`FIRST_CLICK_FLOOD` returns `'playing'` instead of `'won'` when all safe tiles reveal on the first click.

## Hypotheses
1. **Win check skipped on flood-fill path** — Confirmed if `checkWin()` only runs in single-tile reveal.
2. **Mine count miscalculated on tiny boards** — Check `mines.size` after placement.

## Reproducer
Adapt [Repro Test Template](../files/repro-template.test.mjs) to assert expected end state deterministically.
