---
name: hypothesis-driven-debugging
title: Hypothesis-Driven Debugging
description: Isolate defects using reproducible minimal tests, explicit root-cause hypotheses, targeted fixes, and post-fix verification.
tags: [debugging, verification, root-cause]
recommendedRoles: [executor, reviewer, coordinator]
---

# Hypothesis-Driven Debugging

Use this methodology whenever a test fails, runtime behavior diverges from specification, or an Inspector anomaly flags repeated errors.

## Loop

1. **Reproduce Deterministically**: Capture exact failing inputs and error output before editing production code. Start from [Repro Test Template](./files/repro-template.test.mjs).
2. **State Ranked Hypotheses**: Record 2–3 falsifiable causes and how to distinguish them in [Root-Cause Log Example](./examples/root-cause-log.md).
3. **Minimal Targeted Fix**: Change only what proves necessary to fix the confirmed cause.
4. **Verify & Record Lesson**: Re-run the reproducer and full affected test suite, then record the root cause lesson into project memory.
