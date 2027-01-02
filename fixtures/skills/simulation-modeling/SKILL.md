---
name: simulation-modeling
description: Build or audit a numerical simulation, spatial model, particle system or evolving process. 시뮬레이션 설계와 검증, 입자, 공간, 시간 적분, 매개변수 실험.
---

# From a question to a reproducible simulation

1. State one quantity the user can observe, its units, observer and useful accuracy. Choose a case that would falsify the proposed model. For an implementation request, deliver a runnable model and a way to replay the case.
2. Specify state, equations or transition rules, driving inputs, assumed parameters, initial and boundary conditions, stopping conditions and omitted interactions. Record what the source data constrain. Mark any illustrative parameters.
3. Choose a spatial and time resolution from the fastest process of interest. Test stability, units and a known limit. For coupled scales, write down the actual data exchanged and whether feedback is justified. Keep a separate magnified experiment independent when the missing coupling is unknown.
4. Compare a baseline, a changed input and a control with no event. Refine the step or grid at a common physical time. Cross-check one observable against an independent calculation. Read the actual coordinate at a shared slider position in both cases. If it differs, resample at the same physical coordinate or explain the different question being tested. Record tolerances, work, residuals, failures and the valid range. Report nonconvergence.
5. Keep a replayable state independent of camera, frame rate and display gain. Supply sample IDs, parameters, seed if applicable, solver version and the command that produced the evidence. A successful replay checks repeatability. Validation against observations requires separate evidence.

Read methodology.simulation-modeling for a worked convergence test. Use skill.scientific-visualization when a rendered output is requested. Respect the active role, workspace and execution grants.
