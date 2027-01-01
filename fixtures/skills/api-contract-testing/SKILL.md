---
name: api-contract-testing
description: Verify API endpoints against pinned versioned contract schemas before submitting HANDOFF.
---

# API Contract Testing Skill

1. Lookup the pinned contract version via `mcp.contract-fixture.lookup_contract` when authorized.
2. Verify request/response shapes, pagination bounds, and error codes against the contract.
3. Attach actual test output hashes and contract version to your HANDOFF evidence.
