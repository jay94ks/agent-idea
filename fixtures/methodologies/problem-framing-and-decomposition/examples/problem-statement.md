# Problem Statement Example

Back to [Problem Framing & DAG Decomposition](../METHODOLOGY.md).

## Context
Users report that a single-file web game lacks clear visual feedback and deterministic test coverage.

## Binding Requirements
- Preserve existing board size, mine placement, and win/loss rules.
- Add character portrait state reactions (idle, safe, won, lost).
- Provide an automated test script runnable without external network access.

## Non-Goals
- Do not introduce external CDN dependencies or build frameworks.
- Do not change the public rule API contract.

## Next Step
Convert these requirements into parallel milestones following [DAG Plan Example](./dag-plan-example.md).
