---
name: problem-framing-and-decomposition
title: Problem Framing & DAG Decomposition
description: Frame ambiguous requests into verifiable problem statements, decompose into parallelizable DAG milestones, and bind acceptance criteria to concrete evidence.
tags: [planning, architecture, decomposition]
recommendedRoles: [conversation, coordinator, reviewer]
---

# Problem Framing & DAG Decomposition

Use this methodology when defining a new feature, refactor, or multi-step product goal before dispatching Executor sessions.

## Workflow

1. **Frame the Problem**: Separate binding requirements, non-goals, assumptions, and constraints. See the annotated example in [Problem Statement Example](./examples/problem-statement.md).
2. **Decompose into a DAG**: Split independent modules into parallel milestones with explicit `dependencyIds` and clear `HANDOFF` contracts. Follow [DAG Plan Example](./examples/dag-plan-example.md).
3. **Bind Acceptance Criteria to Evidence**: Map every requirement to a concrete verification check (unit test, CLI output, or sandboxed DOM/screenshot check) using [Acceptance Matrix Template](./files/acceptance-matrix.json).
4. **Re-evaluate on Revision**: When a checklist generation bumps, preserve unaffected `SUCCEEDED` milestones and replan only impacted nodes.
