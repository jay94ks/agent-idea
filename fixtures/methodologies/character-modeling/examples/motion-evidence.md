# Keep shape, motion and facial evidence distinct

| Question | Relevant public description | What still needs a check |
| --- | --- | --- |
| How does an action unfold? | [AMASS](https://amass.is.tue.mpg.de/) describes motion capture represented with common body parameters. | Confirm the particular joint profile, coordinate frame, frame rate, root and action interval. |
| How does a moving surface deform? | [D-FAUST](https://dfaust.is.tue.mpg.de/) describes dynamic surface scans and registrations. | Confirm correspondence, valid regions and temporal alignment. A registration can have local error. |
| Which facial changes come from shape, articulation or expression? | [FLAME](https://flame.is.tue.mpg.de/) separates parameters for face shape, expression and articulated motion. | Pin the model release and landmark mapping. Compare neutral, jaw movement, gaze and expression separately. |

These are research references. Reading a project page grants no dataset rights. Check the specific version, allowed purpose, derived data, storage and delivery terms separately. Use synthetic geometry for portable examples. Keep identifiable observations and restricted source data out of shared artifacts.

## Compare motion without assuming a shared rig

1. Record time origin, last sample, sampling rate, handedness, root convention and whether rotations are local or global. N samples at rate f span (N−1)/f between first and last timestamps. Check loop duplication separately.
2. Derive targets such as support intervals, footprint, travel direction and hand destination. Evaluate on the target rig. An achievable contact can require different joint rotations on a character with different proportions.
3. Keep missing landmarks and occluded depth explicitly uncertain. Compute a residual per valid landmark and frame. Report valid coverage, median, high percentile, worst frame and visible residuals at seams. Compare before and after alignment. A fit that removes root drift can hide a walking error.
4. Separate subjects and sequences across calibration and evaluation. Different encodings of one take are not independent trials. Test unseen proportions and a new action, then compare CPU reference and GPU output at the same sample time, space and precision.
5. Treat published ranges as review signals. Record original source, units, interpretation, sampling limits and which values were estimated. Do not turn a design approximation into an anatomical claim.
