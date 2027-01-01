---
name: game-character-motion
title: Playable Characters, Locomotion and Reactions
description: Design and verify a readable playable character from model import to foot contact, animation transitions, impacts and reset. Use for GLB rigs, movement, turning and mesh fracture.
tags: [character, avatar, glb, rigging, locomotion, animation, foot, slicing, 캐릭터, 케릭터, 걷기, 절단]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Playable character production

Start with the player's camera and most frequent action. Decide how the character communicates direction, movement, readiness and failure when only a few dozen pixels tall. Keep a recognizable silhouette, face and costume accent. Check the back and side views seen during play. A portrait alone cannot demonstrate in-game legibility.

Use methodology.character-modeling for registration, motion and surface evidence. Verify held-out landmarks, garment clearance and independent actors on a matched camera. Sample the pose after simulation and before framing the camera. For contact during streaming, use methodology.world-engine. For interruptions, trace parent and child handling with methodology.state-machines.

## Asset contract

- Record the selected asset ID, hash, origin, scale, up/forward axes, pivot, texture color spaces, material groups, skin, inverse bind matrices and available clips. Handle missing clips explicitly. Verify the real asset and its offline copy. Transferring a file does not require the model provider to inspect its bytes.
- Validate standing height against the tile, feet against the surface, camera near and far limits, root orientation and loop seam. Calibrate with a flat test floor before a slope or stepped board. Decide between in-place and root-driven movement once.
- Keep material, interaction and preview work separable. Assign one owner to the character controller and agree on an impact pose, world transform, material identifiers and sleep signal with the renderer. Use `methodology.3d-game-shading` for lighting.

## Runtime and review

1. Implement the [walk and interruption contract](examples/walk-cycle.md). Trigger gameplay effects only from the authoritative controller. Keyframes and particles are presentation.
2. Define reactions by priority. An impact supersedes walk and jump. A new round invalidates every queued callback. Follow the [miner character example](examples/miner-reactions.md).
3. Run [motion cases](files/motion-cases.json) on a fixed seed and with real input. Include pause, interrupted movement, slow frames, camera orbit, reduced motion, loss during movement and restart. The cases describe expected outcomes.
4. Separate observed defects from hypotheses. Report visual inspection, world-space contact data, rendered pixels, rule tests and untested devices independently. If a renderer lacks skinning, keep the game operable and identify the active fallback.
