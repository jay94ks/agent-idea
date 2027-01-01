# Slow mode with provider batches

[한국어](ko/BATCH_MODE.md) · [Milestones](../MILESTONES.md) · [Explorer](EXPLORER.md)

**Feasibility study · 2027-01-02 · proposal only.** Offer “Run in batch” per eligible job. Keep the project interactive. Start with a manual comparison of independent, text-only evaluations of a frozen example. No provider batch was submitted and the product has no batch switch yet.

## Which work can wait?

Use one test for eligibility. Could the request finish from its sealed input if the application closed immediately after submission? Its answer must still go through an acceptance check when the application returns.

| Work | Recommended route | Reason |
| --- | --- | --- |
| Conversation, Inspector, desk questions and decisions, stop, compact and resume | Live | The user might change the request or unblock a dependency now. |
| Coordinator, Executor and tool calls | Live | The next step often needs a read, a permission check or a newly written file. Holding a lease for a day blocks other work. |
| Official Reviewer, Reporter, guidance checks and Quick Explorer | Live | Preserve independent verdicts, delivery, guidance isolation and existing deadlines. |
| Independent quality checks on fixed artifacts, prompt regression cases and alternative hypotheses for a future Deep Explorer | Batch candidate | Evaluate each case once, without tools, plans, approvals, edits, official verdicts or memory writes. |
| Media and sensitive inputs | Exclude from pilot | Distinct retention, pricing, payload and delivery requirements. |

The [current turn interface](../packages/model-openai/src/provider.ts) streams events. A tool result often becomes the next model input. With three dependent rounds on a 24-hour service, the allotted windows alone can span 72 hours. Several tools in one round can run together, so tool count is a poor estimate of round count. Independent evaluations can share a submission window.

## Provider snapshot

| Provider | Submission and accounting | Time and data handling |
| --- | --- | --- |
| [OpenAI Batch](https://developers.openai.com/api/docs/guides/batch) | 50% off eligible requests. One model per JSONL input. Start with `/v1/responses`, at most 50,000 requests and 200 MB. Match by `custom_id`. | 24-hour window. Collect completed items and errors on expiry. Output and error files default to 30 days from creation. [Data controls](https://developers.openai.com/api/docs/guides/your-data) exclude batches from zero data retention and distinguish stored state from file expiry. |
| [Anthropic Message Batches](https://platform.claude.com/docs/en/build-with-claude/batch-processing) | 50% off standard rates. Submit `/v1/messages/batches` with independent `custom_id` and `params` entries. Cap at 100,000 or 256 MB, whichever comes first. | Often within an hour, expires at 24 hours. Results available for 29 days from creation. Ineligible for zero data retention. A stopped batch can still contain successes. |
| [xAI Batch](https://docs.grok.com/developers/advanced-api-usage/batch-api) | For the create-then-add route, reconcile both steps and each `batch_request_id`. [Pricing](https://docs.grok.com/developers/pricing) lists a 20% discount on specific text models, none on unlisted models or image/video generation. | Typically within 24 hours, best effort. Defer until model support, account and retention rules are confirmed. No xAI live test in this study. |

Refresh supported model IDs, endpoints, input limits, price tiers, cache billing and retention before enabling a combination. Never infer batch support from ordinary chat support. If a policy requires zero retention or a price ceiling cannot be checked, keep that submission disabled. Do not silently reroute it.

## Proposed pilot in Agent Idea

1. **Preview.** Show the exact excerpts, provider, model, item count, token ceiling, estimated spend, deadline and remote retention before sending. Select OpenAI and Anthropic separately. Split by project, credential scope, provider, endpoint, model and policy. A local read grant does not authorize export. Omit secrets, raw workspace paths and default chat history. Apply role-specific guidance and information-flow checks at capture and again before send.
2. **Admit.** Register an optional backend batch adapter alongside `runTurn`. Reuse [WORK reservations](../packages/runtime/src/budget-allocator.ts) per item under all relevant ancestors. Keep CONTROL available. Discounted price changes projected money, never the token limit. Set an explicit maximum and leave room for foreground work. Persist the intent, opaque member IDs, input digest, version fences and reservations before the first upload. Archive only authorized material. No renderer keys or SQLite access.
3. **Submit and recover.** Record each remote file, container, submission and membership receipt durably. If acceptance is uncertain, mark `SUBMISSION_UNKNOWN`, keep the reservation and reconcile through provider receipts. Never automatically replay a paid POST. A backend timer with backoff and jitter polls provider status. Restore timers from the journal on reopen. Use the live router for notifications. Hold no worktree, actor slot or execution lease during the wait.
4. **Stop.** A local stop immediately prevents adoption. Before send it releases unspent holds. After send request cancellation where supported, preserve outstanding cost and reconcile partial successes even after cancellation, timeout or closure. Retire remote files or batches where supported and show incomplete cleanup. Never promise erasure on cancel.
5. **Collect.** Read all pages, successes and errors with size bounds. Match opaque IDs against the exact submission. Quarantine unknown IDs, conflicting duplicates, malformed output and tool calls. Track missing items. Deduplicate usage by submission and item across restarts. Settle known usage once, including stale paid work. Retain uncertain amounts. A new attempt requires a fresh preview and authorization for the selected unresolved items only.
6. **Consider.** Recheck project identity, revision, execution generation, guidance digest, reference grants, model settings, source hashes and cancellation immediately before publishing advice. Changed inputs leave a visible stale record and no downstream message. A valid suggestion may be forwarded explicitly to Conversation after another check. It cannot answer a desk card, unblock a checklist, mark PASS, merge work or publish a report.

Expose counts for queued, succeeded, failed, expired, cancelled, stale and unresolved items with the last check, deadline, estimated cost, actual usage and any held balance. Show completion and admissibility separately. A project can remain usable while a comparison is pending.

## How to decide whether to ship

- Replay a frozen Fusion review packet with a seeded README timing mismatch, a control without the mismatch and a stale evidence hash. Ask each model to cite the conflicting lines and suggest a reproducible check. Use the same model, evidence, prompt and output cap in live and batch conditions. Compare providers separately. Blind the evaluator to transport. A mixed-team versus single-model experiment changes another variable and belongs in a different trial.
- Start with a scripted adapter, fake clock, real journal and fault injection. Cover lost upload/create/add acknowledgements, crash before settlement, partial results, out-of-order and duplicate pages, rate limits, revocation, changed guidance, user stop, missed collection deadline and recovery. Require zero duplicate settlements, authority changes and stale adoptions. Test desk responsiveness and budgets during the wait.
- Only after opt-in for that trial, measure eligible spend, queue and end-to-end p50/p95, time to first useful answer, recall of seeded defects, false positives, stale share, extra review work and **total spend per accepted, current answer**. Include retries, cache changes and stale completions. If no answer qualifies, report that outcome explicitly.
- If 30% of normal spend qualifies for a 50% discount, gross savings are 15% of the whole under identical usage. In a simple constant-price example, losing half of the discounted answers to staleness erases the per-useful-answer advantage. The recorded USD 69 miner total has no itemized eligibility split and cannot establish savings. Ship only if useful-answer cost falls without a loss in defect detection or a missed agreed deadline.
