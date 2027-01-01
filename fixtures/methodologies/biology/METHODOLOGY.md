---
name: biology
title: Biological observations and ecological evidence
description: Reason about public natural history records, sampling coverage and uncertainty. 생물 관찰, 생태 자료, 표본 편향과 불확실성.
tags: [biology, ecology, observations, evidence]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Biological observations and ecological evidence

## Read an observation as a claim

Use existing public natural-history records, such as a season of bird sightings. Follow [Darwin Core](https://dwc.tdwg.org/terms/) when interpreting event IDs, taxon names, occurrence status, event dates and sampling effort. Preserve the verbatim identification and any later interpretation. Remove sensitive coordinates and personal information from examples.

## Build the denominator

The [GBIF survey guide](https://docs.gbif.org/guide-publishing-survey-data/en/) distinguishes event context from individual occurrences. Join records to a visit and deduplicate repeated reports of the same event. An opportunistic sighting list cannot by itself establish absence. A completed survey with no detection is informative about that survey. It does not establish that the species never occurs there.

Compare equivalent scope, season, duration and observation method. Separate missing data from explicit zero counts. Examine whether repeated visits share an observer, route or day. Show both the count and the rate. If observation effort or detectability changed, withhold claims about population change.

## Limit conclusions

Separate description, association and causal claims. Offer a plausible alternative explanation and identify what extra information in existing records would distinguish it. Do not extrapolate to individuals or clinical judgments. Limit biochemical content to introductory terminology and interpretation of published summaries. Do not provide procedural or experimental biological guidance.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
