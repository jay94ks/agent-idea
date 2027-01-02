---
name: game-playtest
description: Specify or evaluate a game content trial using reproducible inputs, behavior checks and separate human observations. Use for 플레이테스트, 난이도 검증 or UX experiments.
---

# Evaluate the proposed experience

Turn the design hypothesis into one observable action and one failure that would change the recommendation. Define start state, build revision, board seed or replay, viewport, input device, motion preference, renderer and the comparison condition. Record event names and a denominator for each metric. Do not collect personal identifiers.

For an authorized prototype, Executor supplies the minimal playable change, an evidence path and a negative control. Reviewer independently repeats the trace. Exercise retry during the effect, interrupted input, reduced motion, a small screen and the lowest supported renderer. Verify rendered output as well as state. For a plan alone, describe the steps and mark them unrun.

For a turn or interruption, use skill.state-machines and skill.algorithmic-thinking to separate legal transitions from presentation. For a generated environment, use skill.world-engine and walk the same path in both directions after an edit. Check an interrupted foot plant, duplicate sound and retry with skill.sound-effects. Use skill.game-ui for HUD readability, Korean text expansion, camera and input ownership tests.

For a Godot Vulkan trial, preserve the candidate. Import a fresh disposable copy without the generated `.godot/` cache. Check the exit status and complete stdout and stderr for import, play and verification. A `SCRIPT ERROR` can accompany exit 0 and a verifier can print `PASS` after an `ERROR`. Withhold a pass until each error is resolved and the affected check is repeated. Flag missing or truncated logs as incomplete evidence.

Headless import leaves presentation open. Record the windowed game's actual driver, device and rendering method (Forward+ or Mobile). Trace input through a visible turn and reset. Check the instantiated character's face against a known target using the mesh or rig. Its local `+Z` alone cannot prove facing. See the Godot checks in `methodology.3d-renderer-architecture`, `examples/vulkan-checks.md`.

For an animated scientific claim, use skill.scientific-visualization. Compare landmarks on the subject with captions excluded, including the default playback path. Check that a camera move cannot explain the change.

For human testing, use a neutral task and ask what the player thought would happen before explaining the rule. Report confusion or preference only when observed. Separate a script passing, a rule being learnable and a player having fun. Reporter states the decision, sample size, missing evidence and the smallest next test. Never treat a missing measurement as zero.
