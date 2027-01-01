---
name: game-ui
title: Game UI, HUD and Playfield Readability
description: Turn player decisions into a themed, legible interface. Check Korean overflow, camera occlusion, input ownership, accessibility and reset on web and native renderers.
tags: [game-ui, hud, readability, typography, accessibility, godot, webgl, vulkan]
recommendedRoles: [coordinator, executor, reviewer]
---

# Design around the player's decision

Read the current brief, renderer, primary device and target audience. Use skill.game-ui for a short pass. For a reproducible review use the [worked cases](./examples/board-and-duel.md) and copy the [unmeasured matrix](./files/hud-checks.json) into an authorized test plan. Resolve conflicts with gameplay requirements through Conversation.

## 1. Map time to space

List what the player must notice in a single frame, within a few seconds and between rounds. For each item name the source state, anchor, expiry, input and the consequence of missing it. Prioritize a lethal warning over a score flourish. Keep health, turn or remaining objectives in one stable cluster when possible. Give the opponent a mirrored cluster if identity depends on it. Explain each persistent surface by a decision it supports.

Draw the union of selectable cells, camera paths, fighter silhouettes and incoming threats at the near and far edges. Reserve a margin for animation and safe-area insets. Anchor the HUD outside it. Target roughly a fifth of the desktop view for persistent UI as a starting estimate. A small overlay hiding one decisive clue still fails. On short or portrait views collapse nonessential content before using more of the playfield. Keep help accessible during pause.

For world labels, project the visible letters, icons, outlines and shadows into screen coordinates after the camera and UI scale are final. Compare different kinds of objects. Two names can be separate while one hides a number in the row behind it. Check horizontal, vertical and diagonal neighbors near both edges and during a crossing. If a name competes with a clue, preserve identity through a distinct silhouette or base shape and the corresponding side panel. Verify the decision on a saved frame as well as with geometry checks.

## 2. Set a visual language

Choose one motif from the setting and express it through corner geometry, a material, a hierarchy of type weights and a restrained motion cue. Use a small common set of spacing, text sizes, surface opacity and semantic colors. Test shadows and highlights over actual moving frames. Back text with a stable local surface or outline. Pair colors with shape, icon and words. Test missing glyphs, numerals, punctuation and keyboard prompts in the target font. Keep alignment stable when values tick. Reserve room for a negative count or a localized unit when the rules allow it.

For Korean, try the longest real label and a long unbroken name together. Allow rows to grow. Move secondary controls to the next row or a menu. Use a fallback break inside an overlong token. Keep primary actions and win or loss reasons complete. Scale icons with the text. Inspect glyph edges after final scaling and post-processing.

## 3. Give each input one owner

Document transitions among play, pause, modal, results and retry. Capture pointer lock or camera drag only in play. Release it on loss of focus. Clear held actions on transitions and consume the opening and closing input. Restore keyboard or controller focus to a visible control. Never let a touch used for a menu also select a tile. Pause the intended time source. Keep menu navigation alive. Make rapid retry cancel stale animation callbacks, audio and hit markers.

Provide immediate feedback for accepted and rejected input. Keep a non-moving, non-audio cue when shake, flash or sound is reduced. Give results and retry priority over particles. Test the transition with a key held and the pointer outside the window.

## 4. Implement and verify the target

- **WebGL or Canvas.** Use a DOM overlay for text-heavy controls when practical. Limit pointer capture to interactive elements. Use flexible tracks, min-width zero, safe-area padding, measured line height and scrollable secondary panels. Compare client and scroll bounds, inspect overlap between unrelated controls, and test picking after CSS resize, zoom and device-pixel scaling.
- **Godot.** Use CanvasLayer for screen UI, Control anchors for safe areas and Containers for content-driven sizes. Check minimum size, wrapping, font fallback, focus neighbors, mouse filtering, scale mode and pause processing. Validate the active window after import. Capture the actual rendering method, driver and device.
- **Native Vulkan.** Derive UI sizes from the current framebuffer and display scale. Rebuild affected resources on resize. Confirm font atlas coverage, scissor rectangles, coordinate conversion and blend order after tone mapping. Inspect presented frames and real input after minimizing and restoring.

Use the same scene seed and action trace at the smallest and usual supported sizes. Inspect the worst background, maximum text and the frame when a warning and a result compete. Compare timing with and without heavy overlays if stutter appears. Record missing evidence per renderer. A screenshot can show clipping. It cannot prove input ownership or learnability.
