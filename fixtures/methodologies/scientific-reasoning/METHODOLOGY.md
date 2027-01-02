---
name: scientific-reasoning
title: Scientific reasoning and fair comparisons
description: Turn a claim into competing predictions and a reproducible comparison. 과학적 사고, 가설, 반증, 대조군, 재현성.
tags: [science, hypotheses, measurement, reproducibility]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Scientific reasoning and fair comparisons

## Make rival explanations disagree

Label what was observed, what was inferred and what remains unknown. Describe the mechanism and a plausible alternative. Ask which observation is more likely under one explanation than the other. If both predict the same result, change the comparison or narrow the claim. A plausible story alone does not select a cause.

## When the answer is partly inaccessible

Distinguish an unavailable source, a present measurement limit and a limit implied by the model. For each state which evidence could change the conclusion. Preserve an honest uncertainty in the abstract as well as the technical body. If an indirect test is proposed, identify a rival explanation that predicts a different measurable result and state what remains undecidable even after a successful test.

## Build a fair comparison

Use [NIST experimental design guidance](https://itl.nist.gov/div898/handbook/pri/section1/pri11.htm) to specify factors, responses, units, baseline, repetitions and nuisance variables. When appropriate, [block comparable runs](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm) and vary order within a block. Test the measuring instrument against a known input. Separate pilot choices from confirmatory comparisons. Record missing data and exclusions. Multiple frames of a single run are correlated.

## Decide what the evidence warrants

Report the effect in its native units, spread, uncertainty, counterexamples and the threshold chosen in advance. Distinguish practical importance from evidence of a difference. Do not infer causation merely from correlation. A failed check can reflect an invalid measurement, an assumption or the claim itself. Propose the least costly observation that could distinguish them.

Following the [National Academies discussion](https://www.nationalacademies.org/read/25303/chapter/3), preserve inputs and computation for reproduction and use genuinely new observations for replication. Keep biological and biochemical use to benign conceptual analysis of published records. Do not turn this general workflow into laboratory instructions.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
