# Crossing a marker under uniform acceleration

A synthetic bead starts from rest at 0 m, accelerating at 2 m/s². It reaches a marker at 0.5 m after √0.5 s. At one second it is at 1 m. These are analytic references. The fixture contains no measured run.

Use forward Euler. At each step advance position with the old velocity, then add acceleration times the step to velocity. Use four, eight and sixteen equal steps. The position error at one second should halve. The sixteen-step result is 0.9375 m, still outside a 0.04 m tolerance. A smooth playback or a stable ratio of successive errors would miss this failure. Try thirty-two steps. Check crossing time separately by bracketing the first sample at or above the marker with its predecessor. Record the width of that bracket.

Repeat with zero acceleration. A scripted transition at the same playback time would still flash at the marker, even though the bead never moves. Run the two cases at different playback speeds. Preserve the physical timestamp of each sample.

Now compare the same one-metre run with a second bead moving at a constant 1 m/s. Both arrive after one second. At 50% on their sliders the accelerating bead has travelled 0.25 m and the second 0.5 m. A comparison at the marker instead samples the first bead at about 70.71% and the second at 50%. Verify these values using the analytic trajectories before testing the approximate solver. Record which question the display answers.
