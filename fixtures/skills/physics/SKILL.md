---
name: physics
description: Model physical systems, frames, scaling, dimensions and numerical error. 물리 연구, 관측자와 기준계, 단위, 모형과 시뮬레이션.
---

# Physical models and simulation checks

1. Define the system, observer, coordinate frame, units, signs, initial state, interactions and intended range. Separate a local measurement from what reaches a remote receiver. When comparing chapters, fix a common reference case or label each distinct input.
2. Predict a limiting case and a scaling ratio. State which variables are held fixed. Never infer an injury threshold from a field gradient or force alone. If simulating, separate fixed simulation time from rendered frames.
3. Check units and independently substitute the inputs. Find the combination of allowed controls most likely to break the approximation. Cross-check the resulting bound against prose, labels and plots as well as the computed output. For time-stepped calculations, compare an analytic reference and halve the step at equal elapsed time to measure error and cost.
4. When checking an inverse, feed it an independently obtained value. A round trip through two functions that share the same mistake can still pass.
5. For a change of state, derive the event from the modeled quantities. Test the state immediately before and after, including position, velocity and any justified impulse. Try a case that never crosses the threshold. Check contact, energy exchange, stability and replay after reset.
6. State which material properties are assumed. Keep display scaling, camera time, shader effects and illustrative shapes out of the equations. Check that pause, replay, rate changes and switching observers preserve the same physical sample. Report where the approximation fails.

For a numerical experiment, use skill.simulation-modeling. For visible changes in a rendered scene, use skill.scientific-visualization. Require independent evidence for the calculation and for its appearance.

Use methodology.physics for the worked case and checks. Stay within current role and tool grants.
