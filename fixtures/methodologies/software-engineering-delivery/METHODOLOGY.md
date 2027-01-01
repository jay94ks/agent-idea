---
name: software-engineering-delivery
title: Software Engineering & Delivery
description: Phased software delivery combining domain analysis, ADR architecture decisions, vertical-slice DAG decomposition, typed contracts, and automated regression verification.
tags: [software, architecture, engineering, delivery, testing]
recommendedRoles: [conversation, coordinator, executor, reviewer]
---

# Software Engineering & Delivery

Use this methodology for designing, building, refactoring, or migrating production software modules with clear boundaries and zero regressions.

## Phase 1 — Analysis & Constraints
1. Inventory existing entry points, public contracts, persistence schemas, and runtime invariants before editing.
2. Separate **functional requirements** from **non-functional budgets** (latency, durability, security, backward compatibility, platform limits).
3. Record key tradeoffs and rejected alternatives as an ADR — see [Architecture ADR Example](./examples/architecture-adr-example.md).

## Phase 2 — Problem Decomposition
1. Split features into **vertical slices** that deliver an end-to-end testable path (contract → core logic → persistence/API → UI → test), avoiding giant horizontal layers that cannot be verified until the end.
2. Map shared types/interfaces first so sibling modules can implement in parallel without merge conflicts — see [Vertical Slice Plan](./examples/vertical-slice-plan.md).
3. Isolate untrusted boundaries with explicit runtime schemas using [Contract Schema Template](./files/contract-schema-template.ts).

## Phase 3 — Phased Implementation
1. **Contracts First**: Define DTOs, error codes, and invariants at module boundaries.
2. **Core Domain Logic**: Implement pure, deterministic state transitions before wiring I/O, timers, or UI.
3. **Adapters & Persistence**: Keep external services, filesystem, and databases behind narrow injectable interfaces.
4. **Minimal Diffs**: Keep changes cohesive; do not refactor unrelated modules inside a feature slice.

## Phase 4 — Verification & Pitfalls
- Run unit tests for pure logic, integration tests across real boundaries (SQLite/temp Git/IPC), and typecheck/build in dependency order.
- Watch for hidden coupling: ambient clocks (`Date.now()`), global mutable state, unvalidated JSON parsing, and silent catch blocks.
