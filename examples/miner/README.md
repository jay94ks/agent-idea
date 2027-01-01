# Starlight Minesweeper · 별빛 지뢰찾기

Open [index.html](index.html) locally. The Korean game runs offline without installing dependencies or creating an account. It uses WebGL when available. Open `index.html?renderer=software` to force the Canvas 2D perspective renderer.

## Play

- Explore with Luna. Choose 9×9 (10 mines), 16×16 (40) or 30×16 (99). Click or tap to walk to a tile. It opens on arrival. The first reveal is safe. Numbers count nearby mines. Reveal every safe tile to win.
- Right-click or turn on **깃발 모드** to place or remove a flag. The gold check and border indicate flag mode. The remaining mine estimate can be negative. The progress indicator counts open safe tiles.
- Focus the board and use the arrow keys or WASD to move, Enter to reveal, F to flag and Space to jump. Drag to orbit. Zoom with the wheel or +/−. **따라가기** tracks the explorer and **시점 초기화** restores the overview.
- Choose **새 게임** during play, **다시 도전** after a loss or **새 탐사** after a win. Retry returns focus to the board. The game respects reduced motion.

## Luna on the board

Luna is the only companion. Enable WebGL for her animated model. The [Tripo Studio GLB](assets/luna.glb) contains a rig, diffuse texture and walk clip. Agent Idea imported it from the same chat as a PNG reference. The classic script next to the model contains identical bytes so file URLs can load locally. The Three.js loader and Meshopt decoder ship in `assets/agent-glb.js`. If the skinned renderer is unavailable the game keeps a smaller procedural explorer.

Flag a far tile, enable **따라가기** and zoom in to inspect the feet at rest. The controller owns travel and the model rotates to face it. This rig needs a −90° local yaw adjustment. The in-place clip advances by distance, using the combined travel of both ankles relative to the hips over 32 samples of the walk clip. The fallback is 1.44 tiles per cycle. A redirect keeps the current phase. Stopping returns to the first contact pose. The screen-space correction at rest does not lock the moving foot to the ground. See the [walking methodology](../../fixtures/methodologies/game-character-motion/examples/walk-cycle.md).

On a mine, Luna freezes in the impact pose. Three axis cuts produce up to eight groups, then each group is split again along a suitable long axis. The target is 16 pieces. Exterior triangles carry a color sampled from the original texture atlas per source triangle. Recovered loops have scarlet interiors (`#c91e36`) with bright red edges (`#ff5963`). Open sections can leave gaps. The 90 Hz simulation uses transformed bounding boxes and conservative tile heights. Those can leave small gaps between irregular shapes. The board remains fixed and only the character breaks apart. Settled pieces remain until the next round. Reduced motion goes directly to the resting arrangement.

## Lighting

Compare the [default stylized board](index.html?shading=stylized) with the [direct-light PBR reference](index.html?shading=pbr) in WebGL. The board and fragments use the selected shader. The intact Luna model has its own cel material. Canvas retains its simpler palette. Check `#overlay` for the actual `data-backend` and `data-shading` values.

## Verify

The art in `assets/` was generated through Agent Idea's image workflow. The live view uses a transparent Luna portrait and a full-screen ruins landscape. An SVG portrait remains available on load failure. Open [the art check](assets/ms-v3-1-proof.html) in a local server to inspect decoded dimensions and alpha coverage.

For [native offscreen Vulkan](native/vulkan/README.md), run `make evidence` then `make materials` in `native/vulkan` on Linux or WSL with the listed dependencies. The exporter serializes this game's board into two fixtures. The renderer draws them into images and checks the changed cells, then compares two materials on the same board. This is a separate headless test. The interactive game and Windows launcher still use the browser.

From `examples/miner` run `node --test` with Node 20 or newer. The tests cover game rules, projected picking and camera fit, explorer movement, effects and restart. The local package marks these files as CommonJS. No pnpm install is needed here.

For the production [interaction fixture](ms-v9-2-preview.html), select this page and choose **Verify & Test** in Agent Idea, or serve this directory locally with `python3 -m http.server 8000 --bind 127.0.0.1` and open [the local test page](http://127.0.0.1:8000/ms-v9-2-preview.html). For interactive play inside Agent Idea, select `index.html`. The sandboxed preview isolates nested frames. Direct file URLs can also block same-origin access. The fixture uses a fixed mine seed, synthetic pointer and keyboard events and the real game scripts. It reports both 1366×768 and 390×844. Wait for the final result in `#out`. For sandbox verification use a 90,000 ms timeout on slow software GPUs and require the text `PASS`. Check real input separately.

Use [the movement check](luna-motion.html) and [the loss check](luna-loss.html) through the same verifier. Check the final result and actual renderer. A WebGL-unavailable result leaves the model tests outstanding. From the repository root with Playwright available, run these scripts against the source, then repeat with the extracted directory as their first argument. Set `UI_BROWSER_CHANNEL=msedge` for installed Edge. Set `UI_SCREENSHOTS` to save local captures.

```sh
node tests/e2e/miner-readability.cjs
node tests/e2e/miner-model.cjs
node tests/e2e/miner-fragments.cjs
node tests/e2e/miner-materials.cjs
```

For the Windows launcher and package, see [desktop/WINDOWS.md](desktop/WINDOWS.md). In WSL run the following commands from this directory.

```sh
GO111MODULE=off GOPROXY=off GOTOOLCHAIN=local go test ./desktop
python3 desktop/package.py
python3 desktop/package.py --check
```

The ZIP in `dist/` is generated. From the repository root run `python3 tests/e2e/miner-archive.py` to check it and reject six kinds of invalid copies, including a retired asset. Extract all files together. Opening the extracted HTML checks browser assets. Launch the EXE separately to verify native startup.

## Maintenance

The user reported USD 69 in cumulative project costs on 2027-01-02. See the [cost and verification record](../../docs/IMPLEMENTATION_STATUS.md) for scope and attribution.

This directory is the active source. Keep the game independent of the parent application. The [shading case study](../../fixtures/methodologies/3d-game-shading/examples/miner-shading.md) explains the shared lighting model. The v5 preview, legacy renderer, early handoff and baseline tests preserve earlier work. They are excluded from the runtime asset list. See the [verification ledger](../../docs/IMPLEMENTATION_STATUS.md) for the current evidence.
