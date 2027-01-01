# A layout that fits in every language?

Three English strings fit a 160 px panel. A designer proposes that all supported translations fit. At the same font scale one held-out Korean label measures 174 px. This defeats the universal statement. It does not show that all Korean text is wider.

A missing fallback font and a fixed panel width could both cause overflow. Verify the chosen font while keeping width fixed, then vary width using the same font. Describe the supported locales and scales after rechecking.
