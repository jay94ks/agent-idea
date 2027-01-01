# Late result after restart

A task returns after the active generation changed. The original implementation applies it to the wrong document. A faster queue improves latency while retaining the stale write. A generation check at the commit boundary rejects that write. Test cancellation between validation and publication as well as a valid result in the new generation.

A refactor moving the check into a helper is behavior preserving only if ownership and generation are still checked at the final mutation point.
