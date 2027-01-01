# Resolve two moves fairly

Two agents occupy distinct cells in a corridor. Legal intents stay or move one cell. For this exercise both wait on a shared destination or an attempted swap. Following a departing agent is legal. Compute both targets from the original state. Return the starting pair if targets coincide or swap. Otherwise return the targets.

A sequential approach can block a legal follow when the leading agent has not yet been processed. Reverse the two identities and reverse the result. It must agree. The fixed pair takes constant time. For many actors, conflict chains and cycles require an explicit policy.
