---
name: algorithmic-thinking
title: Algorithmic thinking and procedural execution
description: Design correct algorithms and express them as reliable steps. 알고리즘적 사고, 절차적 사고, 자료구조, 복잡도, 정확성.
tags: [algorithms, procedures, correctness, complexity]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Algorithmic thinking and procedural execution

## From procedure to algorithm

A procedure makes dependencies and action order explicit. Algorithm design also asks whether the chosen representation and steps solve the whole problem within budget. See the [NIST definition](https://xlinux.nist.gov/dads/HTML/algorithm.html) and [MIT introduction to algorithms](https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/).

State the problem in terms of sets, sequences, graphs or states. Define equality, tie-breaking, precision and allowed mutation. Articulate a loop invariant and a quantity that decreases or is bounded. A workflow that waits for external input needs cancellation and timeout semantics. Waiting is not a termination proof.

## Choose and challenge a solution

- For unit-cost shortest paths, compare breadth-first search with simple enumeration on tiny graphs. Mark visited nodes at discovery. With adjacency lists, time is O(V + E) and extra space O(V). Revisit the choice when edge costs differ.
- For simultaneous actions, snapshot the same state for all actors, collect intentions, resolve conflicts and apply the result once. A sequential implementation may still need simultaneous semantics.
- For a proposed speedup, count dominant operations and memory across input sizes. Time the whole workload including construction. State worst-case assumptions. Check output equivalence before adopting it.

Use differential tests against the reference and transformations such as renaming agents, permuting independent inputs or reflecting the board. Include a failure case that would expose dependence on an implementation detail.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
