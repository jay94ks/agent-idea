---
name: game-content-planning
title: Game Content Planning and Playtest Design
description: Design missions, progression and rewards with a testable player hypothesis. Compare production cost and evidence before expanding a game.
tags: [game, content, quest, balance, playtest, 콘텐츠, 기획, 밸런스]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# From a player decision to an experiment

Use for missions, encounters, story beats or progression. Separate a design study from authorization to change the product. For the implementation of input, timing and rendering use the game-development-production methodology.

| Responsibility | Decision | Evidence to pass forward |
|---|---|---|
| Conversation | Who plays, what choice changes, and what must remain familiar? | Source request, known rules, unresolved questions and scope. Read `skill.game-content-brief`. |
| Coordinator | Which alternative teaches the desired choice within the asset and performance budget? | Compare options on discoverability, risk, cost and replay. Define a revisioned plan and a cut list. Read `skill.game-balance`. |
| Executor | What is the smallest authorized change that can falsify the idea? | If implementation is requested, build one reversible encounter with a fixed replay, fresh save and reset. Keep content values independent of rendering. |
| Reviewer | Can the player understand the task without a hidden hint or a reward exploit? | Read `skill.game-playtest`. Run an independent comparison, identify untested assumptions and give a verdict within the assigned scope. |
| Reporter | What is known and what remains a design bet? | Distinguish simulated numbers, executed traces and observed player behavior. Label skipped evidence. |

## Design review

- Map start, first cue, player action, response, failure, recovery, completion and optional replay. Include a localization check for narrow screens and alternatives to color, audio or motion.
- Track level, dialogue, illustration, character, animation and effect dependencies with their reuse rights, expected effort and fallback. Keep optional assets off the critical path.
- State which rules are authoritative. Version IDs, save migration, reward eligibility and reset behavior matter when a mission ships. Record which hypotheses or tests must be revisited after a rule change.
- Compare a [worked miner mission](examples/first-survey.md) with its [example parameters and expected traces](files/first-survey.json). These are a proposal. No example unlocks a live reward or grants a tool.
