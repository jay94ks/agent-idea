# Architecture ADR Example

Back to [Software Engineering & Delivery](../METHODOLOGY.md).

## ADR-001: Modular Monolith with Typed Boundary Contracts

- **Status:** Accepted
- **Context:** Multiple subsystems (runtime kernel, persistence, UI, tool execution) need fast in-memory coordination without distributed infrastructure overhead.
- **Decision:** Run a modular monolith with strict workspace package boundaries and runtime schema validation at untrusted IPC/tool boundaries.
- **Alternatives Rejected:**
  - Microservices + Redis: premature operational complexity and serialization latency.
  - Shared mutable globals: breaks replay determinism and test isolation.
- **Consequences:** All cross-boundary payloads must use versioned DTOs from [Contract Schema Template](../files/contract-schema-template.ts).
- **Next:** Break delivery into testable waves using [Vertical Slice Plan](./vertical-slice-plan.md).
