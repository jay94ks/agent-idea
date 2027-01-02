# A silent receiver

**Question.** Does an empty event log establish that nothing arrived? Assume an ideal instrument that logs amplitudes at or above its threshold. The [toy measurements](../files/verification.json) are simulated examples.

**Connections.** A light detector with a recording threshold is the near example. Monitoring software that suppresses short pauses is a distant analogy. Amplitude maps to duration and the detection threshold maps to a logging cutoff. A disconnected sensor is a look-alike. It also produces no events, yet lowering the cutoff cannot restore a lost connection.

**Discriminating change.** Keep input fixed and lower the threshold from 10 to 2. A weak signal of 4 becomes visible. An absent input of 0 stays invisible. A positive control of 12 tests the receiver at both thresholds. A signal of 1 stays invisible too.

**Limit.** If the positive control works, detecting the weak signal refutes its absence in the model. A second empty log cannot separate zero from an even smaller input. The example says nothing about whether transmission is physically possible in another system.

**Decision.** Report the observed range and unresolved alternatives. Investigate the path separately if a transmission claim matters.
