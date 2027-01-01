# First survey · proposal 1

The question is whether a novice can learn to use a flag before finishing a first game. Keep the original 9×9 board, ten mines and first-click safety. Do not claim every random board can be solved by logic alone.

Option A offers a one-time hint after the first revealed clue. Option B adds a timed mission and awards tokens for correct flags. A requires one localized line and an existing flag icon. B introduces a timer, persistent payout state and pressure to guess. Choose A for the first trial. Revisit B only after measuring whether urgency improves the intended decision.

Show “의심스러운 칸에 깃발을 꽂아 보세요” after a clue. Dismiss after the first flag or on explicit skip. Preserve the normal win condition. Show an optional survey badge on victory if at least one distinct flagged mine remains. An incorrect flag must not reveal a mine or change the hint. Lose, retry or skip without penalties. Do not reveal correctness mid-round.

Compare a run with the hint against a run without it. Hold seed, viewport and inputs constant for scripted behavior. Record eligible starts, first flag, undo, skip, reveal, terminal state and replay. Compute first-flag rate per eligible start and median time to first flag among flagged starts. Report censored starts separately. A bot can establish rule consistency. A claim about clarity needs human observation. Ask players to explain the flag before teaching the interaction.

See the [trace table](../files/first-survey.json). Return to [content planning](../METHODOLOGY.md).
