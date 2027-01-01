---
name: software-engineering-reasoning
title: Software engineering reasoning and design alternatives
description: Evaluate contracts, change impact, refactoring and engineering tradeoffs. SW 공학적 사고, 설계 변형, 회귀, 성능, 구조 개선.
tags: [engineering, contracts, tradeoffs, refactoring]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Software engineering reasoning and design alternatives

## Turn an intent into a contract

Use the [NASA requirements checklist](https://www.nasa.gov/reference/appendix-c-how-to-write-a-good-requirement/) to make conditions observable. Specify inputs, outputs, state transitions, errors and the evidence needed. List invariants separately from tunable goals. Map a request to the module that owns its state and to the consumers that could break.

## Select a working style

| Situation | Approach | Evidence |
| --- | --- | --- |
| Known defect | A failing example, minimal fix and refactor | Red then green on the same example, plus a negative control |
| Legacy behavior | Characterization tests and a stable seam | Old and new paths agree except for explicitly changed behavior |
| Broad input space | Property and metamorphic tests | Conservation, order independence or symmetry over generated inputs |
| Performance limit | Profile a representative workload before optimizing | Tail latency, throughput, resource use and correctness together |
| Distributed or asynchronous state | Model transitions, retries and ownership | Duplicate, reorder, stale generation, cancellation and restart traces |
| Architecture change | Compare quality scenarios and stage a migration | Compatibility, fallback, rollback and removal criteria |

Use [test-driven development](https://martinfowler.com/bliki/TestDrivenDevelopment.html) for a tight defect loop. For larger changes consider [branch by abstraction](https://martinfowler.com/bliki/BranchByAbstraction.html) or [incremental replacement](https://martinfowler.com/bliki/StranglerFigApplication.html). [SEI tradeoff analysis](https://www.sei.cmu.edu/library/the-architecture-tradeoff-analysis-method/) motivates comparing a common set of quality scenarios. Reject options that violate a hard constraint before weighting convenience or speed.

## Keep variants testable

Change one design choice at a time. Record the changed assumption, expected benefit, new failure mode and a discriminating test. Preserve a reference implementation when optimizing. Use methodology.software-engineering-delivery for the release plan and methodology.hypothesis-driven-debugging for root-cause work.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
