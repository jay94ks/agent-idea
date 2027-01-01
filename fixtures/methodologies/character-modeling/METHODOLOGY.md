---
name: character-modeling
title: Character modeling and motion evidence
description: Register an original 3D character, rig, expression and outfit for reliable movement. 인체 계측, 3D 모델링, 리깅, 의상과 동작 검수.
tags: [3d, modeling, rigging, landmarks, motion]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Character modeling and motion evidence

## Separate structure, movement and appearance

Start with an authorized original character and a neutral frame. Use a consistent scale, handedness and reference plane. Record joint hierarchy, rest matrices, bind transforms, mesh topology version and material slots. Keep adult character proportions specific to the brief. Population summaries can identify outliers for review, but cannot prescribe one correct shape. Do not derive personal traits or clinical judgments from images.

Use [motion and surface evidence](./examples/motion-evidence.md) to choose what a reference can test. Mark inferred depth and hidden landmarks. Solve the camera before changing shape. Compare front, profile, rear and three-quarter silhouettes, then freeze the base before changing pose, costume or expression.

## Register from the inside out

Map stable joint identifiers before applying rotations. Check left and right independently. Compare visible landmarks in a shared frame. Hold some out of the fit. Register a surface attachment by topology version, triangle ID and barycentric weights. Validate weights and triangle membership. A changed topology invalidates that mapping. Rebuild or explicitly verify the correspondence after remeshing or reducing detail.

Add skinning, corrective shapes and clothing in separate passes. Check weight sums, joint limits appropriate to the design, seam continuity, inverted faces and attachments during bends. Compare a neutral garment, contact under motion and return to rest. A lighting change cannot fix an intersecting cuff.

## Validate the runtime

Test foot plants, hand contacts, root travel, turns and interrupted actions. Keep motion goals separate from source joint indices. For multiple instances, vary proportions and selection, change update tier and verify independent poses. Check lower detail against held-out anchors and a full-rate reference. Compare silhouette and contact error with frame time. Use methodology.game-character-motion for playable-state checks.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
