# Walk cycle and contact

## Pick one movement authority

For a grid game, advance the root from the controller. Remove forward root translation from the walk clip while preserving local hip sway and vertical motion. A root-motion game can instead consume clip deltas through its movement controller. Applying both translations makes the body drift away from the selected tile.

Mark successive contacts of the same foot for one cycle. Measure the stride in world units after scaling. For each update, advance the normalized phase by horizontal distance traveled divided by stride. Interpolate the clip at phase times duration. Preserve phase on redirection, exclude jumps and teleports from distance, and reset the distance origin on respawn. If a game traverses many tiles per second, test a quicker gait or a stylized dash before accelerating a walk beyond recognition.

## Pose transitions

- Idle to walk. Blend toward the leading foot. Rotate toward the new heading by the shortest signed angle computed with `atan2(sin(delta), cos(delta))`. Preserve heading on zero displacement. Turn the visible character without changing the destination.
- During stance, record the world-space sole position at contact. Keep the planted foot near it until toe-off. A bounded pelvis offset or two-bone leg IK can correct small errors. Release the lock on lift, sharp reorientation, jump, hit or reset. Prevent overextension. Interpolate the swing foot above steps.
- Walk to idle. Find a supported phase or blend to a verified neutral pose. Hold the final transform. Do not interrupt input for a cosmetic blend. Reduced motion can go directly to that pose.
- Synchronize contact marks, sound cues and dust using crossed contact events. Avoid duplicating events at loop wrap and after long stalls.

## Evidence

Measure horizontal displacement of the same planted foot in world coordinates between heel strike and toe-off. Report maximum slip as a fraction of tile width. Separately project the selected tile and measure the nearest visible sole at rest before and after zoom. Pixel alignment can be exact even with excessive sliding. Report a camera offset or a synthetic foot estimate as such. Measure stalls caused by synchronous GPU readback before enabling it every frame.

Return to [playable characters](../METHODOLOGY.md).
