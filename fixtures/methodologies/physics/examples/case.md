# A synthetic falling marker

Choose upward positive, height 10 m, zero initial speed and acceleration −10 m/s² for arithmetic. At 1 s the reference height is 5 m. Semi-implicit Euler updates velocity before position. With ten steps it gives 4.5 m. With twenty steps it gives 4.75 m. The error halves. This illustrates first-order behavior in this case.

Repeat at two display rates while keeping the same simulation ticks. If the height changes, inspect where delta time enters the update. Stop the free-flight comparison at first contact.

## Check a microscopic display interval

Suppose a material tint varies smoothly as a gap grows from 0 to 5 micrometers. The physical coordinate stays in meters. Normalize a copy for display with `t = clamp(gap / 0.000005, 0, 1)` and evaluate `t²(3 − 2t)` as a reference. At 0, 1.25, 2.5 and 5 micrometers expect 0, 0.15625, 0.5 and 1. Compare the production helper in the target runtime. A tolerance that treats the endpoints as equal can pass both endpoint checks while losing every intermediate state. Repeat in reverse and with an enlarged view. The measured gap must remain unchanged.
