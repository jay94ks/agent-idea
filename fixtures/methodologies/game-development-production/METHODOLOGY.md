---
name: game-development-production
title: Game Development & Playable Systems
description: Structured approach for building games from core loop design and decoupled simulation to deterministic fixed-timestep physics, game feel, audio/UI feedback, and automated playtest verification.
tags: [game-dev, simulation, physics, game-feel, ux]
recommendedRoles: [coordinator, executor, reviewer]
---

# Game Development & Playable Systems

Choose the smallest relevant companion. Use methodology.algorithmic-thinking for order-independent decisions and methodology.state-machines for cancellation and recovery. Use methodology.world-engine to test a traversable slice and methodology.physics for quantitative contact checks. Separate musical transitions (methodology.music) from immediate event feedback (methodology.sound-effects). Test each during replay, retry and a dropped frame.

Use this methodology for 2D/3D games, interactive puzzles, simulations, and playable web/desktop prototypes.

For a Godot game, anchor the first playable loop in the main scene configured by `project.godot`. Test the supplied models with the target editor before building gameplay around them. Prioritize the requested controls, visible reactions and restart. Defer extra modes, platforms and mechanics outside the brief.

Use the built-in game-ui methodology and skill.game-ui for readable HUDs, protected playfields, input focus and localization checks.

For a new mission or progression proposal, start with the built-in `game-content-planning` methodology. Keep unresolved balance changes out of a rendering task. For a character that fractures, use the character cut-surface study under `3d-game-shading` and allocate separate acceptance checks for geometry, physics, settled state and retry.

## Phase 1 — Analysis & Core Loop
1. Define the **30-second core loop**: input → state change → immediate feedback → reward/risk decision.
2. Specify win/loss/restart invariants, difficulty tuning knobs, and target frame budget (e.g., 60 FPS = 16.67 ms/frame).
3. Separate **pure simulation rules** from **rendering, audio, and DOM/input** — see [Game Loop & State Separation](./examples/game-loop-and-state-separation.md).

## Phase 2 — Problem Decomposition
1. **Rules & State Module**: Deterministic board/world/entity state with injectable RNG seed for reproducible tests.
2. **Simulation Loop**: Fixed-timestep accumulator with clamped `dt` — adapt [Fixed-Timestep Loop Template](./files/fixed-timestep-loop.mjs).
3. **Presentation & Juice**: Animation timing, hit-stop, screen shake, particle bursts, character reactions, and crisp HUD — see [Gameplay Feel Tuning](./examples/gameplay-feel-tuning.md).
4. **Controls & Accessibility**: Keyboard + mouse/touch bindings, pause/restart, colorblind-safe silhouettes, clear affordances.

## Phase 3 — Phased Implementation
1. Build the **graybox playable loop** first (no fancy assets) and verify rules with headless unit tests.
2. Integrate input buffering, state transitions (`title` → `playing` → `paused` → `won`/`lost`), and clean reset with zero leaked timers/listeners.
3. Layer visual polish, portraits/sprites, sound cues, and responsive layout.
4. For 3D games, use the built-in `3d-game-shading` methodology to test material readability under camera motion and on the lowest supported renderer.
5. For playable characters, use `methodology.game-character-motion` to plan scale, rig, walk timing, contact, pose capture and restart across renderers.

## Phase 4 — Verification & Pitfalls
- Test edge cases: tiny maps, instant-win first moves, rapid double-clicks, zero-delta/huge-delta frames (tab switching), and restart state leakage.
- For web builds, use `deliverable.verify` to assert canvas/board presence, zero console errors, and readable layout in sandboxed Chromium.

## Integration checkpoints

1. Agree on asset paths, state format and minimum viewport before assigning work. Let gameplay, art and native rendering progress independently. Schedule integration as soon as the required files exist. Keep packaging and platform checks visible if a host tool is unavailable.
2. Verify a fixed seed from ready through play, loss, retry, win and restart. Include a touch-sized viewport, keyboard focus, a wide board, long localized counters and reduced motion. Check visibility before scrolling.
3. Compare a direct launch, bundled preview and extracted distribution. Check the selected character's decoded dimensions. For a single-character game verify identity after loss, retry and victory. Test switching only when requested. Withhold one resource in a disposable copy and confirm the visible fallback.
4. Give each playable target a separate acceptance row. Record the binary, renderer, actual device, input and resulting frames. For native Vulkan use the presentation checks in `3d-renderer-architecture`. For WebGL and Canvas compare picking, hints, flags, focus and character effects. Keep offline image tests separate from gameplay.
5. At review, compare the original request with the brief that reached each role. If a prototype became the only assigned output, record the missing game integration explicitly. Preserve the candidate and report the gap to the Coordinator.
