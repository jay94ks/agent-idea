---
name: physics
title: Physical models and simulation checks
description: Model motion, conservation, dimensions and numerical error. 물리 모델, 단위, 시간 간격, 충돌, 보존량 검증.
tags: [physics, simulation, units, numerical-methods]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Physical models and simulation checks

## Compare what two observers can measure

Define the clock, the quantity measured and the route by which a signal reaches each observer. A signal delay, a detector limit and a causal prohibition imply different conclusions. State which is responsible. Separate idealized assumptions from environmental hazards. Explain what changes under a different trajectory or geometry.

For a scaling claim, compare two cases with one declared quantity held fixed. A distance fixed in meters and a distance fixed as a fraction of a changing length scale define different experiments. Carry units and a shared reference case through every handoff. Check that a result reported for one mass has not silently migrated to another. A model endpoint does not supply a biological survival time.

## Check the full input range

Find the combination of settings that maximizes the error indicator, including any interior extremum. For a local approximation governed by the ratio of a fixed sample length to a varying radius, test the smallest physical radius allowed by all controls together. For example, a 2 m sample over a minimum radius of 400 m gives 0.005. A correct calculation at a preset radius of 1,000 m gives 0.002 and cannot establish the worst case. State whether a small ratio is a heuristic or a proven bound on numerical error.

Check the published number wherever it appears. Compare a hand calculation to the running interface, paragraph, units, caption and any fallback shown when scripts are disabled. Save one failing input and the corrected result. Keep the status of the calculation separate from the status of the explanation.

## Select a testable approximation

Decide if a kinematic path, particle model, rigid body or deformable mesh is needed. Include the forces required by the decision. Record deliberate artistic adjustments separately. Check that position, velocity and acceleration have compatible dimensions using [SI units](https://www.bipm.org/en/publications/si-brochure). State the reference frame before interpreting motion.

## Predict, integrate, compare

For constant acceleration without drag, predict displacement from initial velocity and elapsed time using the [ballistic reference equations](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/ballistic-flight-equations/). Test zero force, a known equilibrium and a change of scale. Then compare a numerical trajectory at the same physical time. Report maximum and final error. A plausible-looking curve may still drift.

Separate [physics ticks from rendering](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html). Sample inputs by simulation tick. Specify a catch-up bound and what happens to excess time. On a discontinuity reset interpolation history. Compare slow, fast and irregular frame sequences.

## Separate a model from its display

A receiver clock and an inverse lookup can agree because they share one incorrect integrand. Derive the delay from the stated clock and signal law. Integrate that relation numerically in a different variable, then pass the resulting times to the inverse. Check limits, a midpoint and the region in which the signal becomes difficult to detect. Keep a display-time mapping separate from physical elapsed time.

For deformation, identify a reference length, shape variables, the assumed material response and the range of loads. A rig, mesh or marker is a visualization. If a threshold releases a constraint, locate the crossing inside the step and carry position and velocity across it unless an impulse is justified. Check just before and after release. Vary the initial condition, include a no-release case and compare two step sizes. Report model uncertainty separately from integration error.

A thin gap can be physically meaningful yet smaller than a pixel. Give the measurement with appropriate units. If an inset magnifies a gap or changes surface appearance, label that choice and leave model coordinates intact. Test an interior value at the smallest relevant scale on the target runtime. A correct pair of endpoints can hide a jump in between. Test a paused frame after advance, rewind and observer changes. A receiver view must use an allowed emission event. A local cutaway needs its own label.

## Make contact measurable

Track first contact, penetration depth, normal velocity, tangential slip, support identity, final rest and repeated sleep/wake transitions. Check momentum only for the chosen system including external impulses. A dissipative impact can lose mechanical energy. An unpowered object gaining height on repeated bounces needs investigation. Compare before and after on the same seed and solver settings.

Use methodology.simulation-modeling to define the refinement experiment. For a rendered simulation, use methodology.scientific-visualization to test the corresponding frame independently. Compare a physical prediction with projected geometry before attributing an apparent change to the model.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
