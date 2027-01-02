# Does a light dip tell us the size of an object?

**A 1% dip alone leaves the size uncertain.** Even with a simple disk model, the inferred radius ratio depends on how much of the detected light comes from the target.

Use the [synthetic measurements](../files/verification.json). A detector records 10,000 units before a dip and 9,900 at minimum. Two reports describe the same exposure. There is one measurement series. The exercise omits noise and assumes a linear detector.

**Observation.** The fractional loss is (10,000 − 9,900) / 10,000 = 0.01. The cause remains open.

**Conditional prediction.** Suppose an opaque disk lies entirely within the outline of a uniformly bright circular source. Let `f` be the target's fraction of the initial light and `k` the disk radius divided by the source radius. The disk covers a fraction `k²` of the source, so the fractional loss in total light is `d = f × k²`. Thus `k = √(d/f)`.

With no other light, `f = 1` gives a radius ratio of 0.10. If an unaffected neighbor supplies half the light, `f = 0.5` gives about 0.1414. Both explain the same observation. Converting either ratio to a physical radius also requires the source radius.

**Hypothesis and test.** Borrow background separation from imaging. Compare the fractional loss with a narrower aperture that excludes the neighbor while preserving the same fraction of the target light before and during the dip. The blended model predicts a deeper dip. The isolated model predicts no change. A moving image or changing aperture response would confound the comparison.

**Model limit.** At `d = f = 0.01`, the disk must cover the whole source. A smaller target contribution cannot explain the observed dip, even with complete coverage. Neither an object nor its physical size has been established.

The [research log](./research-log.md) records the objection and correction.
