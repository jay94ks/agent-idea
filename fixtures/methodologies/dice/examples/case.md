# A board without a finish line

This is a synthetic replay of a [decision record](../files/verification.json). No random call or playtest took place.

A designer delegates the whole prototype to chance. The initial list contains a race and a trading game. Freeze two tables before the first roll.

| Face | Main loop | First stress test |
| --- | --- | --- |
| 1 | Race to a marker | Empty board |
| 2 | Exchange pieces | Blocked exit |
| 3 | Wild. Remove the finish line and let players change the board topology | Both players choose the same cell |

Replay the supplied faces 3 and 3. Build a prototype where players secretly select a cell to rotate a route. The goal is to connect opposite edges. When both choose the same cell, apply the two rotations together. The first test compares that resulting orientation with two sequential quarter turns. If the rotations cancel by mistake, record a failed test and fix the rotation rule. Preserve the draw.

The [method](../METHODOLOGY.md) explains when a new decision is needed.
