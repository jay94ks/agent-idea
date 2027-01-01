# A two-player round

Playing owns Choosing, Moving and Recovering. Choosing accepts previews. A confirm after both choices are ready enters Moving. A hit enters Recovering. A normal move or the last recovery returns to Choosing. Playing handles reset for every child. In the exercise reset re-enters Choosing and advances the generation.

The trace resets mid-recovery and immediately begins another round. A previous round's delayed recovery event arrives while the new round is also recovering. Ignoring it is essential even though the leaf name matches. A later current-generation event finishes normally.
