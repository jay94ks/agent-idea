---
name: chemistry
title: Chemistry data and consistency
description: Interpret benign chemistry tables, composition, units and phase labels. 화학 수치, 조성, 물질수지, 단위 검산.
tags: [chemistry, units, composition, data]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Chemistry data and consistency

## Start from the definition

Use the [IUPAC mass fraction definition](https://goldbook.iupac.org/terms/view/M03722) to label which component mass is divided by which total mass. A fraction of 0.03 corresponds to 3 percent. The basis might refer to a dry component, an entire sample or a subset. Name it. A mass fraction cannot determine a volume fraction without additional information.

## Reconcile the record

- Keep original values, reported precision and units beside normalized fields. Use [SI conventions](https://www.bipm.org/en/publications/si-brochure). Reject nonfinite values, negative masses and a zero denominator.
- For an exhaustive set of disjoint components, test closure against the declared total. Choose tolerance from source precision. If each of three values was rounded to the nearest 0.1 g, their worst-case rounding contribution is 0.15 g before considering uncertainty in the total.
- If a remainder represents an unreported component, label it unknown. Never normalize a failed table silently. Test a tenfold or thousandfold discrepancy as a possible unit error.
- For a physical property, match identity, phase, reference state, temperature and pressure before comparing values in the [NIST Chemistry WebBook](https://webbook.nist.gov/chemistry/). If entries use incompatible conditions, preserve both and withhold the comparison.

Keep the scope to safe conceptual explanation and existing benign data. Biochemical discussion stops at definitions, provenance and interpretation. Do not derive actionable protocols or production parameters.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
