---
name: simulation-modeling
title: Designing and verifying simulations
description: Define a numerical experiment, compare spatial and time scales, verify events and quantify error. 시뮬레이션 설계, 동역학, 공간, 입자, 수치 검증.
tags: [simulation, numerical-methods, modeling, verification]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Designing and verifying simulations

## Choose the prediction before the solver

Start with the decision the result might change. For a shadow, one observable is the angle between the optical axis and the last direction blocked from the distant sky. For a network, it might be the earliest loss of a path between two named nodes. Define the observer, extent, units, sampling convention, resolution and an acceptable discrepancy before comparing outputs.

Separate measured inputs, idealizations, fitted parameters and hypothetical alternatives. Write down the states the model cannot distinguish. Record the inputs, source revision and held-out test. Never calibrate and validate against the same point without disclosing that reuse.

## Choose a representation

- **Continuous fields** need a domain, boundary data, discretization and flux or residual checks. Refine spatial and temporal resolution separately before refining both.
- **Particles and constraints** need masses or weights, neighboring interactions, integration and contact rules. Measure penetration, drift or a conserved quantity appropriate to the system. A stress color, a broken edge and loss of a function are three different observables.
- **Discrete and stochastic processes** need transition guards, event ordering and a sampling plan. Save seeds for replay. Use independent repeats for spread. Test simultaneous events and a run in which the target event never occurs.
- **Coupled scales** need a transfer rule with units and direction. Compare the fastest local time to the global step. If the scales are too far apart, solve a restricted local problem under a frozen input, state its interval and test sensitivity. An illustrative microscopic response cannot establish the behavior of a whole organism without a validated bridge.

## Verify, then assess applicability

Begin with a dimensional check, an equilibrium or symmetry, and an independent solution in a tractable limit. Compare runs at the same physical sample, including just before and after an event. Keep never reached, outside the domain and numerically unresolved separate. Track step count, error, time and memory. Interpolation and display gain must leave the raw result intact. For tiny increments evolve the difference directly and check precision in both solver and renderer.

For two runs with different clocks, check the middle of each trajectory as well as both endpoints. Choose the question first. Comparing the state at one elapsed second and comparing it at the same radius may require different samples. Log the control position and the actual coordinate in each run. If a comparison is impossible before a cutoff, report that limit. A test that obtains both the expected and displayed values from the same helper checks the wiring. To test the helper itself, use an independent derivation, integration or reference measurement.

Repeat at smaller steps or finer grids and check an observable against a predeclared tolerance. Agreement between a function and its own inverse can conceal a common error. Change a modeling assumption separately from changing the step. State how the result compares with independent observations, or that the test covers only the chosen equations. Preserve dissent and the shortest reproduction for a reviewer.

Use the [worked example](./examples/case.md) and [synthetic inputs](./files/verification.json). For an image, apply methodology.scientific-visualization to the same saved samples.
