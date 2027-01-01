# Test one streaming boundary

Give two adjacent tiles the same edge samples and one owner per crossing prop. Load east first, then west. Repeat in reverse. Compare edge heights, collision support, links, stable IDs and placement digests. A distant material swap may change shading. It must leave walking support intact.

Begin loading region A at generation 7, leave it, then return at generation 8. Deliver the older result last. The visible generation must remain 8. Check old callbacks, collision, sound emitters, resident memory and save state as well as graphics. Repeat with a closed door saved before unload and verify that reopening restores the closed state.

Capture a fixed camera and input trace before optimizing. Compare full and reduced update rates on the same machine. Report median and tail times, longest upload, loaded region count and maximum contact error alongside representative frames. Do not accept a faster configuration that loses the doorway.
