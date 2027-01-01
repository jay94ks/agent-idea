# Deterministic & Live Demo Walkthrough

## Deterministic Demo (`tests/integration/demo-e2e.test.ts`)
Run:
```bash
corepack pnpm test:e2e
```
Demonstrates:
1. Local stdio MCP fixture (`fixtures/mcp/contract-server.mjs`) + `SKILL.md` (`fixtures/skills/api-contract-testing/SKILL.md`) discovery.
2. Mixed-intent intake, Coordinator scope ownership, and `StatusProjection`.
3. Parallel Executor peer `QUESTION`/`CONTRACT_SHARE` with model-slot yield.
4. Reviewer `FAIL` -> bounded corrective round -> `PASS` -> Controller `FINAL` publication.
5. Backend crash & SQLite journal replay recovery.

## Live Walkthrough (Manual Opt-In)
Set `OPENAI_API_KEY` and run `corepack pnpm test:live` to exercise the 8-scenario Live Golden Suite against `OpenAIResponsesProvider` within a `200,000` token cap.
