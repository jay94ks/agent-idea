# Two layout decisions to test

These are proposed traces. Replace the example dimensions with the supported window range. Keep an unmodified comparison build.

## Board seen through a tilted camera

At 1280 × 720 place the mine count and time together outside the far row. Collapse instructions and secondary camera controls before shortening the board. Zoom in and out with a corner selected. Pick the four corners and a central tile after resizing. Verify the pointer, marker and selected cell agree. An avatar standing on a revealed number must leave that clue readable.

At the smallest supported size show “남은 지뢰”, “깃발 모드”, “시점 초기화” and a negative counter with enlarged text. Check whether the control labels wrap together and whether the final button remains reachable. Trigger defeat as the camera moves. Show the result and “다시 도전” without hiding the failed cell. Retry while particles are active. The old camera and audio must stop.

### A clue behind an opponent

In a seven-column duel, move from B6 to D6 in two steps. Capture the windup when the opponent reaches E6. Can the player read the 4 on E5 and infer danger on F6 before choosing to shove? Capture the same view after the shove, when E5 should show 3. Test with both characters facing each direction. Include glyph outlines and the aiming marker. Keep the input timing, file hashes and screenshots together. Rerun after any change to name scale or camera placement.

## Real-time duel

Put each name and an unmistakable health bar on the corresponding edge. Reserve space for a guard break and match timer. Place threat indicators at the actual hazard boundary and preserve the silhouettes of both feet. At a side swap check that stable player identity and world-space indicators remain unambiguous. Repeat on the brightest stage flash and with effects reduced.

Hold movement, pause, focus the settings control, close it and resume. Check that focus is visible, the character stays still during pause and a confirm key cannot also attack. Resolve a simultaneous defeat. Show one reason and one retry action. A new round must clear the winner, old warning and buffered input.

## What to record

State the viewport, UI scale, language, input device, camera position, frame or timestamp and running renderer. Save one ordinary frame and one stress frame. Describe the observed overlap or response and include a reproducible input trace. Record subjective enjoyment separately from measured behavior.
