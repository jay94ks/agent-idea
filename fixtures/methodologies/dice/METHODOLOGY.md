---
name: dice
title: Let the dice decide · 운빨
description: Roll at any time, explore alternatives and test the outcome. 주사위와 운빨에 맡기는 탐색과 검증.
tags: [dice, chance, exploration, decision, creativity]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Let the dice decide

When an entire experiment is delegated to luck, let chance decide the problem framing, the mechanic, the approach and which counterexample to try first. Keep the user's purpose visible so the result can still be evaluated. This can be useful even when nothing has failed.

## Commit before rolling

Describe the choices and what each will change. A wild face may lead outside every candidate listed so far. Define its consequence in advance, such as replacing a turn limit with a spatial constraint. A result outside the proposed range stands even if it breaks a team convention. Document the assumption it overturned.

Use one stable decision name per question. Give the local `dice.roll` tool an ordered array of two to twenty short labels. To weight an option, give it more positions and publish the table first. Keep sensitive text out of labels. You may roll as often as you like, even before encountering a problem. For a connected sequence, fix the mapping from each outcome to the next table before starting.

## How a fresh face is drawn

The backend draws 32 random bytes locally. It adds the repeated MD5 bytes to the sample and takes the outer product with the SHA-256 bytes. Both hashes use the original sample. Products occupy 32-bit little-endian cells in row order. The backend reinterprets the matrix as 512 unsigned little-endian 64-bit integers, takes the floor of their mean and returns one plus its remainder modulo the face count. With test bytes 0 through 31, the mean is 70130943936437 and a twenty-sided die shows 18. Models cannot supply a seed. This creative rule makes no guarantee of exact uniformity. Do not use it for security or statistical sampling.

## Follow through

- **Conversation** captures which decisions the user delegated and any binding targets. The user may delegate every open decision in one request.
- **Coordinator** publishes the mapping and records the draw in the plan. If the result changes a binding requirement, seek its revision through ordinary intake. Work on a permitted prototype while an approval is pending.
- **Executor** follows the chosen branch using available grants. An unexpected result is a reason to explore it. If blocked, record the missing dependency and preserve the draw. Do not silently substitute another option.
- **Reviewer** compares the recorded face with the committed table, checks the actual artifact and tests a rival explanation. **Reporter** distinguishes the choice, the observation and the conclusion. Randomness does not confer access, approve spending or establish correctness.

## Replay and stop

Use a fresh `drawId` to roll again whenever you wish. Using the same decision, draw ID and table returns the original result within one invocation, including after compaction. Changing the table needs a fresh ID. Only the latest twelve draws appear in the compacted prompt. Beyond this invocation, reuse the handoff, including after a restart. Replaying a recorded face checks the mapping without generating another draw. If no roll occurred, leave the face empty.

Try the [worked game experiment](examples/case.md) and fill in the [decision record](files/verification.json).
