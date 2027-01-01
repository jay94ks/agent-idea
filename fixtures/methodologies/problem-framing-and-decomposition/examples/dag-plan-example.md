# DAG Plan Example

Back to [Problem Framing & DAG Decomposition](../METHODOLOGY.md).

## Milestone Graph

| Milestone | Scope | Depends On | Assigned Role |
|---|---|---|---|
| `ms-1` | Core rules baseline & regression tests | *(none)* | Executor slot 1 |
| `ms-2` | SVG character portraits & reaction state map | *(none)* | Executor slot 2 |
| `ms-3` | Integrate UI board with reaction states & verify DOM | `ms-1`, `ms-2` | Executor slot 1 |

Track criteria and evidence using [Acceptance Matrix Template](../files/acceptance-matrix.json).
