# A caption can change while the subject stays still

An orthographic camera shows two markers joined by a strand. Their resting center distance is 1 m. At 40 px/m, a 0.025 m physical extension is one pixel. To show that extension clearly, multiply only the displacement by eight. Hold the left marker fixed. Keep the rest length and the physics untouched.

The predicted center distance is 48 px at peak and 44 px halfway there. Crop the caption and clock out of both images. A candidate with the correct label but 40 px at peak fails. Translating both points by the same amount also fails. Test the midpoint even if the endpoints agree. Return to rest and check for stale trails. With gain disabled expect 41 px at peak.

For a perspective view, replace the orthographic conversion with calibrated projection or world-space reconstruction. At the optical axis, a circular boundary of angular radius α projects to a radius of half the viewport height times tan(α) divided by tan(vertical field of view / 2). If the boundary lies off screen, report clipping and change the framing for the test. Never count a decorative halo as the boundary.
