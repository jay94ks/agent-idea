---
name: state-machines
description: Model and verify FSM and HFSM behavior, guards and interruption. 유한 상태 기계, 계층형 상태 기계, 전이와 복구.
---

# Finite and hierarchical state machines

1. Name the state owner, initial state, terminal states, events, guards, effects and illegal transitions. Separate mutually exclusive modes from independent data.
2. Use a flat FSM for a small set of modes. Extract a shared parent in an HFSM when children share meaningful behavior such as reset or cancellation.
3. Specify dispatch priority, entry and exit order, history and stale-event policy. Process one event to stability before accepting another.
4. Trace success, rejected input, interruption, duplicate events and restart. Check reachability, required exits and the progress assumptions.

Use methodology.state-machines for the worked case and checks. Stay within current role and tool grants.
