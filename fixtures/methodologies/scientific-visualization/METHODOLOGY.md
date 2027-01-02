---
name: scientific-visualization
title: From simulation samples to visible evidence
description: Map data to a rendered scene, distinguish cameras and test scientific imagery against numerical predictions. 과학 시각화, 관측자, 가시성, 시각 증거, 프레임 검증.
tags: [visualization, rendering, simulation, evidence]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# From simulation samples to visible evidence

## Agree on what counts as seeing the result

Ask what a viewer should be able to point to, in which view, and after which action. For a request to show a process on the main screen, start from a fresh launch and use the advertised playback action. Keep the subject visible across the interval. Optional inspectors can carry formulas and controls. A paragraph in an inspector cannot demonstrate motion in the scene.

For each claim record a **sample identifier**, **raw value and units**, **mapping**, **visible feature**, **camera** and **failure condition**. A repeated sample should reproduce the feature. A different physical input should matter where the mapping predicts it. If only a hypothesis changes, hold the trajectory and deformation fixed and identify which illustrative layer may change.

## Protect the meaning of the image

- Give the subject a readable silhouette, depth and contrast against its surroundings. Check the smallest requested viewport in motion. Use spacing, shape or continuity as well as color. Keep labels short and off the relevant geometry.
- Separate a received signal from a reconstruction using local data. Test occlusion, delay, loss of signal and camera changes. Clear obsolete geometry, glow and trails. Never imply that a remote observer receives inaccessible information.
- A physical camera model needs a reference projection. For a spherical shadow, compare the computed angular boundary with the rendered radius using the actual field of view and projection. Verify off-axis sources too. A matching center or an ornamental bright ring proves little about paths of light.
- Where direct display is impossible, choose a magnifier, displacement gain or separate time scale. Show a reference length, mark the transformation and retain raw values for inspection. Test a near-zero value, a midpoint and saturation. A magnified response in a tiny system does not imply that it drives the entire scene.

## Test the subject with the words removed

Capture the same physical sample in both conditions. Lock camera, lighting, background and seed, or use landmarks in subject coordinates. Exclude overlays. Compare a region on the subject and an unchanged control region. Measure a silhouette extent, endpoint distance, connectivity or a reference angle. Whole-frame differences can come entirely from the clock, noise or moving scenery. Rewind and compare again. Inspect the motion between key frames for abrupt jumps, temporal aliasing, cropping and stale signals.

Record model validity, numerical agreement, visible correspondence and audience comprehension separately. A screenshot is evidence for appearance on the tested build. A numerical check alone cannot establish that a person recognized the change. When no renderer is available, record the untested step and hand off its inputs.

Use the [matched-frame exercise](./examples/case.md) with its [synthetic landmarks](./files/verification.json). The fixture is a prediction, with no observed frames.
