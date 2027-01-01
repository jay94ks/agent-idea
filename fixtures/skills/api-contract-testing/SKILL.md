---
name: api-contract-testing
description: Verify API endpoints against pinned versioned contract schemas before submitting HANDOFF.
---

# API Contract Testing Skill

1. Lookup the pinned contract version via `mcp.contract-fixture.lookup_contract` when authorized.
2. Verify request/response shapes, pagination bounds, and error codes against the contract.
3. Attach actual test output hashes and contract version to your HANDOFF evidence.
4. Exercise missing credentials, revoked grants, non-success HTTP status, empty success payloads, malformed content and duplicate target paths with local fixtures. Assert that failures leave no published artifact. Redact credentials and raw binary bodies.

## Hosted tool evidence

For a search or interpreter request, include an HTTP 200 fixture containing only an assistant message. It must fail the execution check. Require a completed call of the requested type. Compare interpreter logs against an independently calculated small input and retain the source URLs for a search. For an image, decode the returned file in the consuming view and test the missing-image branch separately. Distinguish each fixture result from an authorized provider run.
