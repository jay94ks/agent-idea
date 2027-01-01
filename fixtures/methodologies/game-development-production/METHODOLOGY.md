---
name: game-development-production
title: Game Development & Playable Systems
description: Structured approach for building games from core loop design and decoupled simulation to deterministic fixed-timestep physics, game feel, audio/UI feedback, and automated playtest verification.
tags: [game-dev, simulation, physics, game-feel, ux]
recommendedRoles: [coordinator, executor, reviewer]
---

# Game Development & Playable Systems

Use this methodology for 2D/3D games, interactive puzzles, simulations, and playable web/desktop prototypes.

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

## Phase 4 — Verification & Pitfalls
- Test edge cases: tiny maps, instant-win first moves, rapid double-clicks, zero-delta/huge-delta frames (tab switching), and restart state leakage.
- Use `deliverable.verify` to assert canvas/board presence, zero console errors, and readable layout in sandboxed Chromium.
