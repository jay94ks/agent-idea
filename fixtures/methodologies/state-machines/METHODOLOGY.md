---
name: state-machines
title: Finite and hierarchical state machines
description: Model and verify FSM and HFSM behavior, guards and interruption. 유한 상태 기계, 계층형 상태 기계, 전이와 복구.
tags: [fsm, hfsm, statecharts, events]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Finite and hierarchical state machines

## Choose the structure

A flat transition table is often enough. Write one row for each source, event, guard, action and target. A missing row must mean an explicit ignore, defer or error. If selection, movement and recovery all implement the same cancellation rule, factor that rule into one parent. Give each composite state an initial child. Avoid encoding independent concerns as the product of every possible flag.

## Define semantics before coding

For this single-active-leaf example, search from leaf toward root for an enabled transition. Reject ambiguous equal-priority guards. For an external transition between siblings exit the old branch from the leaf upward, apply the action, then enter the target branch from the common ancestor downward. Define self-transition and internal action behavior explicitly. Queue emitted events until the current transition finishes. This subset draws on [W3C SCXML](https://www.w3.org/TR/scxml/). Parallel regions and history need additional rules.

Keep guards pure. Cancel owned timers on exit and attach a generation to delayed completions. On reset invalidate old callbacks, clear pending choices and enter the initial child without restoring history. A recovery timer alone is insufficient when an actor may still be unavailable. Require the actual completion signal.

## Verify the graph and the trace

Enumerate reachable leaves. Identify unintended dead ends, unconditional cycles and duplicate guards. Test a child override, inherited handling, a missing transition, interruption at every phase and a stale completion. Compare the same trace with a flat reference. Reaching the end depends on receiving completion events. Specify timeout or user recovery if they can be lost.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
