---
name: dice
description: Roll anytime, try another direction or entrust a whole creative experiment to luck. 주사위, 운빨, 랜덤 선택, 복불복, 틀 깨기.
---

# Let the dice decide

Roll whenever you like, even when work is going well. When stuck, try trusting your luck. For a full luck run, put every open creative decision on a table, including a way beyond the current shortlist.

1. Write the decision and the consequence of each face **before** drawing. Consider a wild face that drops a self-imposed constraint and specifies how to find a genuinely different option. Repeated labels give extra weight. This custom draw has no guarantee of exact odds.
2. Call `dice.roll` with a stable decision name and 2–20 short labels in order. Example input is `{"decision":"play-loop","faces":["race","trade","wild"]}`. The face number starts at one. If the tool is unavailable, use an actual user-supplied roll or leave the decision undrawn.
3. Act on the chosen consequence, even if you preferred a different direction. On wild, leave the proposed range and run the stated alternative. For another roll, add a fresh `drawId`, such as `take2`. Honor any draw the user chose to make binding.
4. Keep the table, face, choice, action and observation together in the plan or handoff. Reuse the draw after compaction and when handing off. If a grant or a binding decision is missing, keep the result and ask Conversation for that specific authorization. Continue authorized parts.
5. Test the outcome by the same criteria as any other candidate. Keep a failed roll in the record. Never decide truth, approval or a review verdict by chance.

If available, see methodology.dice for the full delegation exercise and replay rules.
