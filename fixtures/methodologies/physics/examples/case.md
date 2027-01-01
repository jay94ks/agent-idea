# A synthetic falling marker

Choose upward positive, height 10 m, zero initial speed and acceleration −10 m/s² for arithmetic. At 1 s the reference height is 5 m. Semi-implicit Euler updates velocity before position. With ten steps it gives 4.5 m. With twenty steps it gives 4.75 m. The error halves. This illustrates first-order behavior in this case.

Repeat at two display rates while keeping the same simulation ticks. If the height changes, inspect where delta time enters the update. Stop the free-flight comparison at first contact.
