# Vertical Slice Plan Example

Back to [Software Engineering & Delivery](../METHODOLOGY.md).

| Slice | Deliverable | Parallelizable With | Verification Gate |
|---|---|---|---|
| `S1` | Typed contract DTO & validation schema | *(none — root contract)* | Schema unit tests pass |
| `S2` | Pure domain state machine & error paths | `S3` | Deterministic property/unit tests |
| `S3` | Read-only adapter & fixture harness | `S2` | Adapter contract test |
| `S4` | Integration wiring + UI surface | *(depends on S2, S3)* | End-to-end test + build |

Reference contract starter: [Contract Schema Template](../files/contract-schema-template.ts).
