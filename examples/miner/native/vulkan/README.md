# Starlight offscreen Vulkan (Linux / WSL2)

Ubuntu 24.04, Bash, no display or swapchain required. Install inside Linux:

```bash
sudo apt update
sudo apt install build-essential libvulkan-dev vulkan-tools mesa-vulkan-drivers vulkan-validationlayers glslang-tools spirv-tools nodejs python3
cd native/vulkan
set -o pipefail
# Optional: force Mesa Lavapipe (software, not GPU proof) for headless WSL2.
# export VK_ICD_FILENAMES="$(find /usr/share/vulkan/icd.d -name 'lvp*.json' -print -quit)"
make evidence
```

`make evidence` enables validation and creates a fresh `evidence.XXXXXXXX/` per attempt. It records device inventory, compiler and shader output, both renderer invocations and pixel checks. Failed runs leave partial diagnostics. Only after checking matching device selections, both readback lines, validation diagnostics and the checker exit does it write `SHA256SUMS`. Inside the directory, run `sha256sum -c SHA256SUMS` to verify retained files. This does not certify hardware acceleration. For a quick run without the evidence bundle use `make -B check`.

The Makefile builds `render` and both SPIR-V shaders. To repeat the inputs and checks separately from this directory:

```bash
node export.cjs
./render before.board before.ppm
./render after.board after.ppm
python3 check.py
```

## M1 material comparison (separate from legacy evidence)

After `make evidence`, run sequentially in the same directory with `set -o pipefail`:

```bash
VK_INSTANCE_LAYERS=VK_LAYER_KHRONOS_validation make -B materials 2>&1 | tee materials.log
```

The target rebuilds and validates `tile.pbr.spv` and `tile.stylized.spv` for Vulkan 1.0, exports once and runs `./render after.board pbr.ppm pbr` and `./render after.board stylized.ppm stylized`. Keep the log, board, shaders and PPMs separately from the legacy bundle. Check both device and readback lines, no validation errors, rejected swapped/identical/blank/truncated/wrong-size controls and `materials PASS` with nonzero changed face samples. `python3 materials.py` rechecks existing files but does not establish freshness; use the Make target for fresh results.

Board-local right, front and up correspond to WebGL X, Z and Y. The native view is orthographic from above. M1 uses the native palette with linear GGX lighting on caps and recessed wells, including their bevels; stylization changes the diffuse and specular lobes before tone mapping. Symbols and gutters stay unlit. Compare modes on this board, not pixel-for-pixel against an orbiting WebGL camera.

`require('./export.cjs')(game)` serializes a Minefield as `STAR1 columns rows` (1–64 each), followed by row-major strings: `#` covered, `F` flag, `0`–`8` open, `*` visible mine. CLI fixture uses the root engine with fixed RNG, opens cell 6, flags 14, then opens 8 and loses on 0. The checker independently expects differences only at 0,1,2,8. It samples faces, bevels, gutters, glyphs and markers in both P6 images and runs blank, stale, wrong-size and extra-change controls.

Each 48 px cell uses a scissored triangle and a fragment push constant. Top-left origin, +Y down, display palette in RGBA8 UNORM; depth is simulated by opposed bevel lighting, not a depth buffer. The pass transitions to transfer source, copies to a tightly packed buffer, synchronizes host reads and invalidates mapped memory.

Keep both logs, boards and images. Confirm exit zero, both device and readback lines, measured samples, rejected controls, final PASS and no validation errors. Match driverVersion and name against `devices.log`; first graphics-capable device is selected. CPU/llvmpipe/Lavapipe are software. Do not infer physical acceleration from a translated/virtual adapter or WSL alone; record as unknown until independently established. No web renderer output counts as Vulkan evidence.