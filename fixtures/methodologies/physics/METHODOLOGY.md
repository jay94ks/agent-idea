---
name: physics
title: Physical models and simulation checks
description: Model motion, conservation, dimensions and numerical error. 물리 모델, 단위, 시간 간격, 충돌, 보존량 검증.
tags: [physics, simulation, units, numerical-methods]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Physical models and simulation checks

## Select a testable approximation

Decide if a kinematic path, particle model, rigid body or deformable mesh is needed. Include the forces required by the decision. Record deliberate artistic adjustments separately. Check that position, velocity and acceleration have compatible dimensions using [SI units](https://www.bipm.org/en/publications/si-brochure). State the reference frame before interpreting motion.

## Predict, integrate, compare

For constant acceleration without drag, predict displacement from initial velocity and elapsed time using the [ballistic reference equations](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/ballistic-flight-equations/). Test zero force, a known equilibrium and a change of scale. Then compare a numerical trajectory at the same physical time. Report maximum and final error. A plausible-looking curve may still drift.

Separate [physics ticks from rendering](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html). Sample inputs by simulation tick. Specify a catch-up bound and what happens to excess time. On a discontinuity reset interpolation history. Compare slow, fast and irregular frame sequences.

## Make contact measurable

Track first contact, penetration depth, normal velocity, tangential slip, support identity, final rest and repeated sleep/wake transitions. Check momentum only for the chosen system including external impulses. A dissipative impact can lose mechanical energy. An unpowered object gaining height on repeated bounces needs investigation. Compare before and after on the same seed and solver settings.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
