# How Agent Idea can coordinate work and learn from failure

[한국어](ko/ORGANIZATION.md) · [Explorer proposal](EXPLORER.md) · [Observed trials](IMPLEMENTATION_STATUS.md)

Research note, 2027-01-02. The interventions below are proposals. The source studies concern people and organizations. They motivate tests in software but do not establish agent behavior.

## What the examples tell us

- M4.18 tested an offscreen board. The user wanted a separately playable C++ application. The internal PARTIAL and the failed product audit can both be correct. M4.19 obtained executable evidence separately.
- The unfinished fighter web attempt planned seven milestones. The engine changed before completion. The first Godot attempt used one executor, imported two GLBs and hit a response limit. These cases changed several variables. They do not determine the optimal number of roles.
- A reference about model coordinates was queued and expired before the next tool turn. The revised request explicitly carried it forward. A receipt proves only its named event.

## A small operating model

| Decision or outcome | Responsible party | Evidence to retain | Intervention to test |
|---|---|---|---|
| Target, engine, paid boundary | User via Conversation | Exact decision and affected generation | Show which items wait and which can continue. Never turn a card response into a host grant. |
| Shared interface or resource | Coordinator | Owner, write scope and consumer check | Give one writer the root scene and separate owners disjoint files only after the interface stabilizes. |
| Reversible local change | Executor | First saved file and tool receipt | Save small complete changes early. Preserve successful imports when a later call is truncated. |
| Fit for use | Independent Reviewer | Per requirement, candidate fingerprint, environment, observation and limits | Test a downstream operation against the artifact. Keep missing evidence distinct from a demonstrated defect. |
| Claim to user | Reporter | Outcome plus unresolved conditions | Report the target that was checked. Separate queued, included, expired and independently confirmed. |

[Okhuysen and Bechky](https://journals.aom.org/doi/full/10.5465/19416520903047533) link coordination to accountability, predictability and shared understanding. A concrete test of shared understanding is whether the next owner can load the promised scene and call the agreed action. [Aghion and Tirole](https://www.journals.uchicago.edu/doi/10.1086/262063) describe the tradeoff between initiative and control. Keep local implementation choices cheap while reserving consequential changes for the user.

## Experiments in priority order

1. **Measure the right outcome.** Replay an offscreen-only request, a playable-game request with an image, an inaccessible host, evidence from an older build and a verified game. Compare the current wave verdict against a per-requirement record in [the live pipeline](../apps/backend/src/ipc-server.ts). Count false acceptance among unmet requirements and false blocking among met ones. Record review time and unnecessary edits separately. [Bevan and Hood](https://doi.org/10.1111/j.1467-9299.2006.00600.x) explain how a narrow indicator can displace a wider goal.
2. **Make losses observable.** Replay the same messages around Stop, reassignment, duplicates and truncation. Project [feedback receipts](../apps/backend/src/assignment-feedback.ts) back onto the original message. Measure unreported expiration, time to visibility and claims of successful delivery without evidence. Require zero stale deliveries and zero unauthorized starts. Avoid a notification per event. Never score a worker by raw report count because reporting is selective, as [AHRQ explains](https://psnet.ahrq.gov/primer/reporting-patient-safety-events).
3. **Coordinate by dependency.** Replay competing writes, missing prerequisites, an invalid scene node, an outdated signal signature and fully independent tasks. Compare the current ready set with a proposed write-scope conflict check and a minimal consumer check at each shared interface. Measure collisions, time waiting for independent work, rejected good handoffs and cost per independently verified outcome. A blanket serial queue is a confounder. Preserve the [runtime fences](../RUNTIME.md).
4. **Check that a fix transfers.** For each incident retain observation, causal hypothesis, immediate recovery, prevention, counterexample and retest. The Claude output-window test covers bounded recovery. A future held-out task must still show whether early saves improve overall completion at equal cost. [GAO-19-25](https://www.gao.gov/products/gao-19-25) recommends timely sharing and evaluating corrective actions. Follow [memory scope and deletion rules](../ADAPTIVE_MEMORY.md). One failed project cannot justify a permanent rating for a model.

Keep all four experiments offline first. The controller owns enforcement, the existing gate checks remain authoritative, and the experiments confer no execution rights.
