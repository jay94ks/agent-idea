# Mine Ring (지뢰 링)

A single-match game on a 7x7 ring: Luna (you) against Sora (AI), in real time (default) or simultaneous turns. Open `project.godot` in Godot 4.8 on Windows and press F5 (`main.tscn`, Forward+, Vulkan).

**Status:** the current source (after the review fixes to turn commitment, input lock, stains and result panel) has **not been run in Godot**. Windows Vulkan visuals, physical keyboard input, timing and enjoyment are **NOT RUN**. Everything under "Expected" below comes from reading the source.

## Keys
| Key | Real time | Simultaneous |
| --- | --- | --- |
| WASD / arrows | Move and face | Choose a move and its direction |
| Shift + direction | Turn in place | Change the direction, keep the chosen action |
| Space | Shove the fighter in front | Choose shove |
| F | Flag the cell in front | Choose flag |
| X | - | Choose wait |
| Enter | - | Confirm; both act together |
| M | Switch to simultaneous (restarts) | Switch to real time (restarts) |
| R | Restart, same mode | Restart, same mode |
| Esc | Quit | Quit |

## Preparation before play
A centre banner shows `파쇄 효과 준비 중… N%` while both models are cut. Until it disappears, gameplay keys are ignored (not queued) and neither the clock nor Sora runs. `R`, `M` and `Esc` work. Later restarts reuse the pieces. All scenarios start after the banner has gone.

## Rules
- A number is the count of **remaining** mines in the 8 surrounding cells. Safe cells open as fighters step on them; zeros flood open.
- Stepping or being shoved onto a mine costs 1 HP (both have 3). A mine fires once, then numbers are recounted. The rope blocks a shove without damage.
- **Real time:** Sora knows the mines and never walks onto one. She steps every 1.6 s and telegraphs a shove for 2.4 s. The match ends at 0 HP or 150 s (a time-out tie is a loss).

## Simultaneous mode
- Sora's choice is computed at the start of each turn from public data only: positions, opened numbers, blasted cells and flags. She does not see the mine list or your preview, and can walk onto a mine.
- Private commitment alternates. On turns 1, 3, 5… Sora commits first (right panel `선택 완료 (비공개)`). On turns 2, 4, 6… you commit first (`루나 확정 후 선택`), then the choice computed at turn start is committed. The message bar names who commits first.
- Your choice is previewed (marker on the target cell, left panel) and can be changed until `Enter`. Nothing on the board changes before that.
- Both choices resolve from the same starting positions:
  - Same destination or swapping cells: both stay.
  - Walking into a fighter who stays: you stay. Following a fighter who leaves: both move.
  - A shove works if the other fighter was in front **at turn start**, and replaces their move or flag. Two valid shoves cancel.
  - Flags toggle once per cell, even if both choose it.
- Both mine hits are applied before the result. Each victim shatters and recovers (or stays down) on its own. Equal HP at a KO is a draw (무승부). After 30 turns more HP wins; equal HP draws.
- Input is ignored while a turn plays and until every surviving victim is visible again (about 0.5 s, or 1.7 s or slightly more after a mine). `R` and `M` discard the turn, choices and effects.

## Mine fracture and blood (both modes)
- The victim's own GLB is cut into about 15 pieces with red cut faces. With HP left the fighter reappears after the break (the real-time match pauses 1.7 s). On the last HP the pieces settle after about 2.2 s and stay.
- When the pieces burst: 12 red drops (gone within 0.5 s) and 3 stains beside the clue of the mine cell. When the shards settle, or just before a survivor is restored: up to 5 more stains at the actual shard positions.
- Stains stay off the middle of each tile (numbers, ✕, ⚑). At most 24 drops and 16 stains exist.
- Each impact's stains are tracked separately. A survivor's stains fade over 4 s from that recovery. Fatal stains stay through the result screen. `R` and `M` remove everything at once.

## Layout at 1280x720 (calculated from the camera, not measured on screen)
- Near rope about y=601; A-G letters about y=618-640; message bar starts at y=660 and holds one line.
- The result panel is at the bottom left (x 16-272, y 560-652), outside the board, so the deciding cells, fracture and spray stay visible.
- The `▲앞` / choice marker sits on the far part of a tile, clues on the near part.
- Fighter names are **not drawn on the board** in either mode, so they cannot cover a number. Identify fighters by the side panels (`● 루나` cyan, `■ 소라` orange) and the matching floor markers (ring, square). The hidden name nodes are kept for the earlier name-to-name spacing check. `godot --headless --path . -s tools/fixtures.gd` checks clue clearance, spacing and the turn, blood and reset cases; it has **not been run** on this source.

## Reproduction: name over the E5 clue
At 1280x720 on Windows Vulkan, wait for the preparation banner to go.
1. Real time (press `M` first if in simultaneous mode, otherwise `R`). Press `D` at 0 s and again at 0.5 s.
2. At 13.5 s Sora (E6) is preparing a shove at Luna (D6). Expected: the `4` on E5 is fully readable, no name is on the board, and both panels and floor markers are visible.
3. Check the same after a mine hit and recovery (`W`), after `R`, and after `M` into simultaneous mode (`D`, `Enter` a few turns, then `R`).
- `피해 1` uses a non-breaking space.
- Worst cases to look at (glyph bounds and occlusion are unmeasured for this source): fighters side by side and front-to-back; a fighter on the top row; the choice marker pointing outside the ring (it sits on the rope); a long turn message such as both fighters hitting mines; the winning result text wrapping in its panel; camera shake.

## Reproduction: real time
Columns A-G run left to right, rows 1-7 far to near. Luna starts on B6, Sora on F2. Press R first.

1. **Deduce and shove.** `D` at 0 s, `D` at 0.5 s (Luna D6). Sora walks to E6 and winds up at about 12.9 s. E5 shows 4 with exactly four closed neighbours, so F6 is a mine. `Space` at about 13.5 s: Sora HP 2, F6 ✕, E5 becomes 3. Blood: drops and stains at F6, then fading after Sora returns.
2. **No counter.** Same without `Space`: at about 15.3 s Sora pushes Luna to C6 (safe).
3. **Own mistake.** `W`: B5 mine, Luna HP 2, blood at B5, gone about 5.25 s after the burst. `R` during the flight or the fade removes pieces and blood at once.
4. **Defeat.** `W` five times with gaps of 2.5 s, 0.5 s, 2.5 s, 0.5 s: mines on B5, B3, B1; banner `패배…`; pieces and B1 stains remain; only `R`, `M`, `Esc` act.
5. **Time win.** After scenario 1 press nothing until 150 s: `승리!`.

## Reproduction: simultaneous (keyboard)
1. `M`, then `W`: the marker shows `▲이동` on B5; nothing else changes. `Shift`+`D`: marker `▶이동` on C6. `Shift`+`W`, `Enter`: Luna to B5 (mine, HP 2), Sora to E2 at the same time. Message `1턴: 루나 지뢰 B5 피해 1`.
2. `R`, `X`, `Enter`: Luna stays, Sora moves to E2.
3. `R`, `W`, `Enter`, then `R` during the break: full reset, no pieces or blood, turn 0, same mode. Repeat with `M` (real time).
4. **Dual hit.** Start in real time, press `M`, then (`D`, `Enter`, wait until the action ends) four times. On turn 4 Luna hits F6 and Sora E3, HP 3/3 → 2/2, both shatter. Expected blood: 24 drops, 6 stains at the burst, 16 once the shards are sampled, then all fade. Repeat and press `R` during the flight, and again during the fade.

## Reproduction: fixtures
Normal keys do not easily reach these. In a temporary copy, set the state on `rules` after `reset()` and call `Turns.resolve(rules, flags, luna, sora)` with `flags` starting as `{}`, then `Turns.judge(rules, 1)`. Directions are (column, row) steps. These rule calls check logic only; they draw no fracture or blood (use keyboard scenario 4 for that).

| Case | Luna, Sora cells | Intents (Luna / Sora) | Expected |
| --- | --- | --- | --- |
| Dual KO | B6, D3; HP 1, 1 | move up / move down | B5 and D4 hit, HP 0, 0, `draw` |
| Mixed | B6, D3; HP 1, 3 | move up / move down | HP 0, 2, `lose`; Sora survives |
| Both survive | B6, D3; HP 3, 3 | move up / move down | HP 2, 2, no result |
| Same cell | A5, C5 | move right / move left | both stay, `bumped` |
| Swap | B6, C6 | move right / move left | both stay |
| Follow | B6, C6 | move right / move right | C6, D6 |
| Into waiting | B6, C6 | move right / wait | both stay |
| Mutual shove | B6, C6 | shove right / shove left | both stay, `cancelled` |
| Shove overrides move | B6, C6 | shove right / move up | Luna stays, Sora to D6, no damage |
| Same flag | A5, C5 | flag right / flag left | `flags` holds only B5 |

Each row should give the mirrored result with the two actors exchanged. Real-time regression: `scripts/rules.gd` is the same logic as before; real time does not use `scripts/turns.gd`.

**Uneven-frame recovery (production path).** In a temporary copy, after preparation, switch to simultaneous, set `pick` to move up from the start and call `_run_turn()`; then call `_process(0.096)` with engine processing of the main node disabled. After 18 calls `turn_locked()` is still true (Luna's pieces are at age 1.248 s of 1.25 s); after the 19th Luna is visible and it is false.

## External observations (older builds, not evidence for this source)
- First-pass build of the three changes (`main.gd` SHA-256 `DD6A5941…7868FE4`; Windows, Godot 4.8, Vulkan Forward+, RTX 3050 Ti, 1280x720, fixed 30 fps): keyboard scenario 4 gave a real dual fracture with 15 pieces each, 24 drops, 6 then 16 stains, then removal; A-G and `피해 1` were visible. The dual-KO draw at 1 HP each was checked only by an independent rules test.
- Previous real-time fracture build: preparation 916 ms, longest frame 110 ms; first hit frame at most 31 ms; restore and `R` cleanup worked.

Files changed since these runs have not been executed.

## What to test with a player
- Can they say why they shoved ("E5 is 4 with four closed neighbours")?
- Is 2.4 s of warning enough in real time, and does private selection feel fair in turn mode?
- The mine layout is fixed; judge deduction on a first play. After one hit, standing still can win on time.

## Sources and design reuse (reference games were read-only)
- `miner/game.js`: 8-neighbour counting, zero flood-fill and flags; fixed layout and consumed mines.
- `fighter/scripts/match_rules.gd`: hit events, result lock, rematch. `fighter/scripts/rig.gd`: GLB skeleton normalization, in `scripts/pawn.gd`.
- `skill.game-ui` / `methodology.game-ui`: clear centre playfield, mirrored side panels, shape plus colour for identity.

## Models
| Attachment | Id | Bytes | File | SHA-256 |
| --- | --- | --- | --- | --- |
| luna.glb | 668ef930-82f2-419f-810f-ed36ab8cd0be | 1044944 | `assets/luna.glb` | `aa6c698cdfeb1dd652c6802d9500b0dbc441ceafea1009730d189d138ecaa974` |
| sora.glb | 9d68000c-41fe-47a2-a35a-f4e83f49b3ed | 998180 | `assets/sora.glb` | `e885362ce244e8be8dc646fff3bd3b5275e6bf502531368e295cbf3c462b0b05` |

Models were not re-imported for this change.
