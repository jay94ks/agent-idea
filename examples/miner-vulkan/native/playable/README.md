# Starlight Miner — native Windows x64

`StarlightMiner.exe` owns the Win32 window, game simulation and live Vulkan presentation. It does not launch a browser. GDI rasterizes the Korean glyphs into an in-memory texture at startup; the Vulkan graphics pipelines draw that texture, the board, Luna and all effects. Original assets are read-only inputs. No downloads or new artwork.

## Offline build and installation

Use Windows with VS 2026 Desktop development with C++ (x64), Windows SDK, CMake 4.2 or later, and Vulkan SDK 1.4.357.0 already installed. Set `VULKAN_SDK` to the installed SDK folder; `Bin\glslangValidator.exe` and `Bin\spirv-val.exe` must be present. The build also needs Node on `PATH`, installed Microsoft Edge, and `NODE_PATH` pointing to the installed Playwright `node_modules` directory. The Luna bake serves the original model and bundled decoder over temporary loopback only; no browser, Node or scripts ship with the game. Run from the repository root in Developer PowerShell, using a fresh build directory:

```powershell
node -p "require.resolve('playwright')"
cmake -S native/playable -B native/playable/build -G 'Visual Studio 18 2026' -A x64
cmake --build native/playable/build --config Release --target miner_luna
cmake --build native/playable/build --config Release
ctest --test-dir native/playable/build -C Release --output-on-failure
cmake --install native/playable/build --config Release --prefix "$PWD/native/playable/dist"
Get-FileHash native/playable/build/generated/luna.glb,native/playable/build/Release/assets/luna.glb,native/playable/dist/assets/luna.glb
& native/playable/build/Release/miner_luna_check.exe native/playable/dist/assets/luna.glb
```

Stop if any command fails. The three asset hashes must match; the staged CTest and installed probe must report 4,049 vertices, 16,281 indices, 5,427 triangles and more than 16 distinct JPEG RGB samples. CTest also checks that the loader rejects the raw compressed source with the `miner_luna` rebuild diagnostic. Do not copy the original `assets/luna.glb` into the package. For a standalone conversion check, run `node native/playable/convert-luna.cjs native/playable/out/luna-probe.glb`.

Use a clean `dist` directory. The release allowlist is `StarlightMiner.exe`, `README.md`, `assets/luna.glb`, `assets/luna-v3.png`, `assets/ruins-v3.png`, `assets/miner.vert.spv`, `assets/miner.frag.spv`. Archive or copy only those files locally. Release uses the static MSVC runtime; target Windows still needs a compatible GPU driver and x64 Vulkan loader (`vulkan-1.dll`, installed by the driver/runtime), and a Korean Windows font (Malgun Gothic or fallback). Vulkan SDK, source, CMake, network, browser and working-directory assumptions are not runtime dependencies. GPU/loader DLLs are not redistributed by this package.

## Play and verify on Windows

1. Move a copy of `dist` away from the repo; set a different working directory. Double-click `StarlightMiner.exe` and verify artwork, textured 3D Luna, Korean text and responsive selection. Start with `Start-Process -Wait -PassThru -FilePath <full-exe-path> -ArgumentList '--self-test'` for rules-only verification: exit 0 and `PASS` in `%TEMP%\StarlightMiner.log`. This does not initialize Vulkan.
2. Use `--smoke` for a deterministic interactive board. In beginner, first click the center (row 5, column 5; 1-based, row increases roughly down the screen). Check that Luna arrives before the reveal and that the safe region opens. Right-click the upper-left tile and check one flag and remaining count; toggle it back. Left-click that tile for a loss. Watch flash, expanding ring, stars/sparks and red-cut rotating pieces. Wait at least five seconds: verify resting fragments, untouched tiles, clear digits and clickable restart. Restart and check effects, marks, timer and rover all reset.
3. Repeat with center as first click; for a victory reveal all covered non-mines. The only smoke mines for this specific opening are row 1 columns 1–5, row 2 columns 1 and 3, row 3 columns 1–3. The pocket at row 2 column 2 is safe and requires a direct click. Check victory, clock stop and replay. Select all difficulties and check the matching dimensions and mine counts. `--seed=42` reproduces a normal mine layout when the same opening cell and difficulty are chosen.
4. Drag-resize, maximize, minimize, restore and exit with the close box and Esc. Check that input and display agree after recreation. Test once with `--validation` on an SDK-installed machine and watch validation-layer output (debugger/SDK layer settings); inspect `%TEMP%\StarlightMiner.log` for selected GPU, queues and swapchain extents. Confirm no GPU wait hangs, device loss, synchronization warnings or fallback browser process.
5. On a disposable installed copy, rename `assets/luna.glb` and run again. Expect an error dialog identifying the missing asset and nonzero exit, not substitute artwork. Repeat for one SPIR-V file. If the system Vulkan loader itself is missing, Windows may stop the executable before its own log or dialog.

## Rendering and limits

Right-handed Y-up scene; orthographic oblique camera, Vulkan depth 0–1 and viewport Y down. Picking inverts the same board-plane projection. One depth-tested scene stream and blended background/UI stream share an sRGB atlas; fallback UNORM swapchains encode shader output to sRGB (alpha blends then operate in encoded space). Vulkan uses one in-flight graphics fence and one render-finished semaphore per swapchain image. The animation uses a static skinned GLB pose plus procedural body motion, not the original GLB walk clip. Cut exteriors are clipped from that textured geometry with approximate angular-fan caps (not guaranteed watertight on concave surfaces). Physics uses fixed-step gravity, transformed height extents and footprint support, not a rigid-body contact solver; verify the visible pile and actual nonempty piece count on Windows. No Vulkan, WIC or package execution was available in the restricted authoring environment.