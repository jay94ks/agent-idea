# Luna vs Sora (Godot 4.8, Forward+ / Vulkan)

A one-round 3D fighter: Luna (blue, you) against Sora (vermilion, AI).

## Import and launch (Windows)
Use your Godot 4.8 executable in place of `godot`, from this folder:

1. Import once (needed before the GLBs and MP3s can load): `godot --headless --path . --import`
2. Play: `godot --path . --rendering-driver vulkan`

Or open `project.godot` in the editor, wait for the import to finish and press F5.

## Keys (physical key positions)
| Key | Action |
|---|---|
| A / D | move back / forward |
| W / S | sidestep away from / toward the camera (evades attacks) |
| J / K / L | light / heavy / kick; press again during a connecting swing to combo (up to 3) |
| Space | guard; press just before a hit (0.2 s) to counter |
| P / R | pause / rematch (R works in every state) |
| B | reduce blood, shake, cutting and screams |
| T | training (AI stops) |
| 1 / 2 / 3 | training only: place Luna, Sora or both in the shredder zone |
| E / Esc | execution / skip |

## Rules and assumptions
- Rounds last 60 s. On time-out the higher health wins; equal health is a draw.
- When Luna knocks Sora out, E is offered for 3 s. No input (or Esc) gives a normal win.
- If Sora knocks Luna out, the defeat screen appears with no prompt.
- A counter staggers the attacker and boosts your next hit by 1.5x for 1.2 s.
- B and T settings are kept across rematches.

## Stage shredder
A floor shredder with a ringed zone sits at the arena edge. The ring and the rotating rollers and
saws are visible at all times. The ring is the exact trigger area, and a fighter counts as inside
when their ground position is within it.

**Touching it shreds at once.** In the first frame of the fight in which anyone is inside, both
positions are checked together, whoever is inside is caught whatever their health, their health
drops to 0, attacks stop and the destruction starts:

| Touching in that frame | Result |
|---|---|
| Luna only | Sora wins (패배…) |
| Sora only | Luna wins (승리!) |
| both | 공멸 · 무승부 (draw) |

- Nobody is added later: a fighter who enters after the trigger is not caught.
- It fires once per match and never offers E. A knockout or time-out in the same frame comes first.
- Coming close without crossing the ring does nothing.
- A survivor keeps their health and body and is not hit or pushed afterwards. The camera moves to
  keep both fighters' places and the machine in view.
- Each caught fighter is cut from their own current pose into 12-16 capped fragments. The cutting is
  spread over later frames; the result is already decided. With B on, or if cutting, spawning or the
  4 s preparation limit fails, every caught fighter falls whole with the same result.
- P freezes every phase. R restores the fighters, fragments, machine, voices, timer and camera.
- The output log gets one line:
  `shredder: victims=... result=draw|luna_win|sora_win | <name> fragments=N cuts=N cap_triangles=N ms=N ... | prep_frames=N max_step_ms=N total_ms=N`,
  or `shredder: victims=... result=... skipped reason=<text>`.

Check on Windows (Vulkan), pressing T first:
1. Press 1, then after a rematch 2, then 3: each triggers on the next frame, the health bar of the
   caught fighters is empty at once, the results match the table and the log line appears once.
2. Walk into the ring with A/D/W/S: it triggers the moment Luna's ground point crosses the ring.
3. Near miss: stop just outside the ring. Nothing happens and no voice plays.
4. Press R and P during the pull-in, the cutting and while pieces fly.
5. Repeat with B on: whole-body fall, same result, no voice.

Check in normal play, with training off (AI active; press T again if the status shows 훈련 모드):
1. Lure Sora or push her in with hits while you stay outside: only she is shredded, title 승리!.
2. Step into the ring while Sora is outside: only Luna is shredded, title 패배….
3. Both inside in the same frame gives a draw. With instant contact one fighter almost always enters
   first, so key 3 in training is the practical way to see it.
In each case the survivor does not slide or jump, including one standing at the arena edge.

## Voices
Two short screams, made with xAI text to speech through the built-in voice tool:

| File | Voice | Text |
|---|---|---|
| `assets/luna_scream.mp3` | `luna` | `<loud>으아아악!</loud>` |
| `assets/sora_scream.mp3` | `eve` | `<loud>꺄아아악!</loud>` |

Both were generated successfully (21120 bytes each). Each has its own player at -6 dB and never
loops. The general fight is silent.

| Event | Voices |
|---|---|
| Shredder trigger, B off | caught fighters only; both start together |
| E finishing blow, B off (also through Esc during the execution) | Sora, once |
| Near miss, normal win or loss, time-out, B on | none |

P pauses and resumes them, R stops them, and turning B on stops a playing voice. The files are
loaded at run time: if one is missing or not yet imported, that voice is silent and the game runs on.

Check on Windows: run the import step first, then use training keys 1, 2 and 3 and one E execution.
Listen for the right voice or voices, once, at a comfortable level; try P, R, B and Esc.

## Execution slicing
- The E execution blow with B off cuts Sora (posed body) into 12-16 capped fragments that fly,
  spin and settle on the floor. Esc during the execution applies the same blow, at most once.
- Normal wins, losses, time-out and B mode keep the whole-body fall. So does a failed slice.
- R removes the fragments and restores both fighters.
- The output log gets one line per execution blow:
  `execution slice: fragments=N cuts=N cap_triangles=N ms=N`, or
  `execution slice: skipped reason=<text>` (also with B on).

Check on Windows (Vulkan):
1. Knock Sora out, press E with B off: Sora is replaced by fragments, dark red cut faces show,
   all pieces come to rest on the floor inside the arena and not inside Luna, and the log shows
   `execution slice: fragments=...`.
2. Repeat and press Esc early and late in the execution: one log line each time, one set of pieces.
3. Press R while pieces are flying, while paused (P) and after they settle: no pieces remain.
4. With B on, and with Esc at the E prompt: no cutting.

Limits: execution slicing runs in one frame, so a brief hitch is possible (`ms` in the log). The
shredder spreads the work over frames (about 8 ms each; a single step may take longer;
`max_step_ms` times slicer steps only, not job setup or fragment spawning). Open shells
such as hair or clothing can leave some openings uncapped, and a fragment may hold separate parts.
Fragments do not collide with each other or with the machine. Their centers are kept inside the
arena, and about 0.45 away from a survivor (not applied when both are shredded), so the edges of a
large piece can still reach past either limit. While moving, floor contact uses a few support points
per piece, so a corner may dip slightly into the floor until it settles. The AI was not changed and
does not avoid the shredder on purpose. The machine's housing is hidden when the camera is behind it.

## Verification and limits
This project's changes were checked by source review and static file checks only.

Observed by the user on Windows with the version before slicing (not re-verified here): it runs, both
GLBs are unchanged, the rig correction runs, the log reports 90 thin-line triangles removed, and the
J to L combo and counter work. Not reported: whether the stray line is visually gone and whether the
downed body looks grounded.

Observed by the user on Windows for the E execution slicing (not re-verified here): 13 cuts and 14
red-capped fragments that settled, R restored Sora, and one slice took about 0.3 s. The slicer has
since been changed into a resumable job, so that observation does not cover the current E code.

Observed by the user on Windows with the previous shredder version (with the warning countdown; not
re-verified here): 14 pieces each, 28 for both, and the shredder was reached in a match against
the AI.

**Not run in Godot:** instant contact, the new shredder camera and audio import and playback.

To check: confirm the output log has no errors and two `rig hip=` lines (expected hips about
(0.005, 0.619, -0.002) and (0.415, 0.554, 0)), then try every key and a rematch from each ending.
