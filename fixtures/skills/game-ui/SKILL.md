---
name: game-ui
description: Design or audit a readable game HUD, menus, overlays and input focus in Godot Vulkan, native or web games. Use for 게임 UI, 시인성, 한글 잘림, 전투 HUD, 조작 피드백 or responsive playfields.
---

# Make the next decision readable

Use the built-in methodology.game-ui for layout choices, test cases and the evidence template. Work within the current role. Read existing controls and the playable entry point before proposing changes.

1. **Name the decision.** Identify the camera, player verb, danger cue, target device, longest supported string and smallest supported window. Sketch the area occupied by the moving subject, reticle, landing cells or threat. Protect this area in all camera positions.
2. **Choose the hierarchy.** Keep essential live values at stable edges. Show the next action beside its target without covering it. Move instructions and rare controls to pause or help. Derive type, spacing, material, silhouette and one state-change animation from the game's setting. Back labels against both bright and dark frames.
3. **Exercise transitions.** Start, act, take a hit, pause during held input, open a dialog, cancel, resume, finish and retry. Verify that focus returns visibly, camera input stops behind menus, and closing a dialog cannot trigger an attack. Check a reduced-motion path with the same information.
4. **Stress the layout.** Combine a narrow window, Korean text, scaled fonts, maximum counters and an active effect. Wrap at word boundaries with a safe fallback. Reflow control groups before shrinking type. Reserve digit width. Compare moving nameplates and their outlines with every nearby clue and warning, including the row behind the actor. Capture the last frame in which the player can still react. Read critical labels without hover, color, sound or motion.
5. **Show evidence.** Record build, renderer, viewport, scale, locale, input, action, expected state, observed frame and residual risk. Use actual windowed output for Godot Vulkan or native targets. Inspect DOM bounds and the rendered playfield independently on web. Report unobserved checks as NOT RUN.

Coordinator names the protected region and acceptance cases. Executor implements the assigned change and records repeatable steps. Reviewer independently checks the worst frame and a failed input or edge case. Reporter distinguishes observed behavior from taste and untested devices. A design request alone authorizes no edits or paid assets.
