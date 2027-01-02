---
name: research-synthesis
title: Research synthesis and independent review
description: Trace claims to evidence, reconcile competing interpretations and deliver a readable paper. 연구 종합, 근거 검토, 가설 검증, 논문 작성.
tags: [research, literature, evidence, review, publication]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Research synthesis and independent review

## Agree on the question

State what would change the answer. Record scope, applicable dates, audience, units and what could count as a sufficient negative result. Separate the ability to check a source today from the possibility of testing a proposition in principle. Do not require original discovery or simulation unless the request requires it.

For independent lines of work, assign a single owner to reconcile them. Agree on the language and purpose of internal notes separately from the reader-facing publication. Name the path, intended reader and evidence each downstream owner needs. Give contributors a shared definition of terms, assumptions and reference cases. Keep contributions traceable through the final document. A reviewer's role is to challenge a claim against its strongest available evidence.

## Trace each consequential claim

| Status | Evidence to retain | Failure to avoid |
| --- | --- | --- |
| Observation or established result | Measured quantity, method, population or system, uncertainty and primary record | Treating an inferred mechanism as an instrument reading |
| Conditional theoretical prediction | Model, initial conditions, derivation, units and range of validity | Removing the conditions in the summary |
| Unverified hypothesis | Mechanism, plausible rival and a result that distinguishes them | Treating an analogy as confirmation |
| Open question | Missing knowledge, specific obstacle and what would reduce it | Inferring impossibility from unavailable tools |

Record exactly what was inspected. A [Crossref metadata record](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) can identify a paper. A supporting claim needs an applicable observation, passage or derivation. Distinguish metadata, abstract, full text, reported search summary and unverified recollection. Never supply a plausible identifier in place of a checked one. Give the reader a stable locator and state the date or version when it matters.

Group articles, summaries and press releases that share the same observation. The [Cochrane Handbook on extracting evidence](https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-05) explains why reports and underlying studies must be distinguished. Inspect contrary evidence and changes of method. Stop when additional work cannot change the scoped answer under available time and grants. Name remaining gaps.

## Make a useful connection

Describe the mechanism in the source discipline and map its variables to the target. Identify where the correspondence breaks. Predict what two competing explanations would do under a controlled change. If direct observation is impossible, identify what a proxy can measure and what it cannot settle. Explain how the result could be refuted or why the proposed test cannot decide.

Show inputs, units and an independent limiting case for calculations. A repeat of a calculation on the same inputs tests reproducibility. Independent observations can test replication. See the [National Academies definitions](https://www.nationalacademies.org/read/25303/chapter/3).

## Assess integrity before quality

- Check the constraint and evidence supporting any objection. A demonstrated fabrication or material violation invalidates the affected evidence. An inaccessible reference stays unverified. Preserve valid independent support.
- Correct a good-faith error with a counterexample. For an honest limit, explain its basis and how the question could be narrowed. Record hints separately from correctness.
- Allow the author to challenge the reviewer with the original constraint and counterevidence. Retain both decisions and explain what changed. Do not infer intent or write a permanent lesson from one disputed result.

## Edit for the reader

Open with the answer and its most important condition. Give each section a question or finding as its heading. Explain a figure's axes, units and comparison in the caption. Keep the equation or inference connecting an observation to a conclusion, define each symbol and show how a counterexample changes the answer. Cite the supporting passage or data where the reader needs it. After merging drafts, check that the summary, body, figures and references still agree.

Keep uncertainty visible at the point of use. If a source was unavailable, explain which inference remains uncertain and why. Place search receipts, tool attempts, review exchanges and superseded calculations in the research log. Summarize any correction that changes the answer in the publication. Put task progress and file delivery details in the handoff.

## Deliver and check

Open the intended entry point in the target viewer. Check Markdown links, page references and figure paths. Follow each HTML section link, reload the fragment and navigate back. Verify that the target heading stays visible and that equations remain readable on a narrow screen.

For interactive reports, test a preset, an interior value and combinations of control extremes. Independently derive a boundary result from the published assumptions. Clear a field, enter an invalid value, then correct it and reset. Check that the page explains invalid input, avoids presenting stale output as current and updates every dependent value, unit and plot after recovery. Record discrepancies and untested cases. A static file check cannot establish interactive behavior or scientific validity.

Before assigning a new document, inspect its intended path. A usage guide and a study note have different readers. If the note already exists, choose an unused path for the guide and verify that both still open. For a requested revision, retain the previous version or a retrievable reference and compare the changed claims. Record the evidence available at handoff, including the exact files and prior findings checked. After context compaction, recheck uncertain claims against the files. Distinguish a recorded read from a claim you can still substantiate.

Keep a short [research log](./examples/research-log.md) of the sources checked, objections and revisions that changed a decision. For a contested analogy, see methodology.related-concepts.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). All measurements in this exercise are synthetic.
