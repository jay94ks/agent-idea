---
name: physics
description: Model motion, conservation, dimensions and numerical error. 물리 모델, 단위, 시간 간격, 충돌, 보존량 검증.
---

# Physical models and simulation checks

1. Define the system, coordinate frame, units, signs, initial state, interactions and intended range. Draw a free-body diagram or list the forces.
2. Predict a limiting case before simulating. Separate fixed simulation time from rendered frames.
3. Compare an analytic reference with a numerical result. Halve the time step at equal elapsed time and measure error and cost.
4. Check contact, energy exchange, stability and replay after reset. Report model assumptions and where the approximation fails.

Use methodology.physics for the worked case and checks. Stay within current role and tool grants.
