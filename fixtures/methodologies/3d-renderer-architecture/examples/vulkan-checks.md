# Vulkan evidence for a game renderer

## Start with the release entry point

Write down the requested behavior and every target. For example, a separate playable C++ Vulkan game and a WebGL game need two independent demonstrations. A native launcher may delegate all drawing to a browser. Follow the build recipe and actual process tree from the extracted entry point to the code that submits and presents frames. Include the executable identity and selected backend in the result.

| Evidence | What it establishes | Still open |
|---|---|---|
| Shader compiles and SPIR-V passes validation | Build and shader validity checks | Actual draw and presented output |
| A C++ CLI reads a board and saves a PPM through Vulkan | Offscreen execution on the named device | Window, input, animation, integration and package |
| A Windows EXE opens an HTML file in a browser | Web startup through a launcher | A separate C++ game using Vulkan |
| A screenshot shows the player down in one piece | A visible discrepancy if fragments were required | Which binary, backend, asset and fallback were active |

## Godot 4 project

1. On an authorized host, use a fresh disposable copy of the delivered project without a generated `.godot/` cache. Record the candidate digest and Godot version. Run `godot --headless --path "<copy>" --import` with the matching [editor CLI](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html). Inspect the exit status and import diagnostics for every required scene and GLB. Headless import leaves rendering and gameplay unverified.
2. A Windows Godot 4.8 import of a Tripo GLB rejected `KHR_mesh_quantization` and `EXT_meshopt_compression`. Check the actual import log for this asset and version. Declared extensions alone cannot establish decoder support. On rejection, preserve the original and obtain a separately attached GLB with meshopt decoded and quantized attributes expanded. Record both attachment IDs and SHA-256 values. Recheck a clean copy with the assigned derivative, inspect materials, scale, rig and clips, and verify which model appears in play. Removing extension names cannot convert geometry.
3. Launch the main scene in a window, for example `godot --path "<copy>" --rendering-method forward_plus --rendering-driver vulkan --verbose`. Use `mobile` for a Mobile target. Capture the actual [rendering method and driver](https://docs.godotengine.org/en/stable/tutorials/rendering/renderers.html), device name and any fallback from startup output. Forward+ and Mobile support other drivers too. Require observed Vulkan and a visible response to input. Record software rendering, Direct3D, Metal or Compatibility explicitly. Repeat through the documented launch path for any requested export.

### Check each run through process exit

Save the exit code and full stdout and stderr of the import, windowed run and verifier separately outside the candidate. Inspect all three logs through shutdown, including lines before and after any success marker. Check for `SCRIPT ERROR`, `Parse Error`, `ERROR:` and failed resource loads. A headless import once exited 0 with a parse error. Another verifier printed `PASS` despite a `%g` formatting error. Check the verifier's own diagnostics as well as the game. Keep the affected result open until the error is explained and a clean repeat succeeds. Missing or truncated logs leave the result unverified.

### Check which way the character actually faces

Instantiate the same `PackedScene` used in play. In a neutral pose, establish a forward direction from the visible face or rig landmarks, for example from the back of the head toward the nose. Transform both points through the model hierarchy into world space. Compare their difference with the direction to a known target on the movement plane. A root `+Z` arrow can point at the target while the visible face points away. If the projected direction is too short to measure, record it as inconclusive.

Place the target on opposite sides in two runs. Capture the settled pose from a fixed camera and check that the face turns toward each target. Repeat after reset. Record any import rotation or visual child offset separately from movement and collision. Preserve the evaluated model and use an external probe on the disposable copy.

## Offscreen check

1. Record target OS, loader, headers, compiler, shader compiler, driver and validation-layer availability separately. Enumerate physical devices and queue families. Report the selected device, API version and device type. Identify software devices explicitly.
2. Render a small deterministic board using the game's real cell states and camera. An offscreen path can use a color attachment with transfer-source usage. Clear to a known color, draw distinguishable tiles, then copy to a host-visible staging buffer. Apply suitable [synchronization and layout transitions](https://docs.vulkan.org/guide/latest/synchronization_examples.html), wait for completion and invalidate non-coherent host memory before reading it.
3. Sample a background pixel, at least two tile states and a marker. Change the state and verify that the output changes at the expected coordinates. Report measured pixels, extent and validation messages. Check for an all-clear frame, incorrect row order and missing synchronization.

## Playable target

1. Inspect the target's build and runtime path. Trace the window surface, device, graphics and present queues, swapchain, command submission and presentation. Frameworks may own individual calls. Confirm which process is drawing gameplay. Identify browser or software fallback explicitly.
2. Test a clean package with the source tree unavailable. Launch the documented executable, change the board through real input, observe a new presented frame, resize, minimize, restore and exit. Review [swapchain recreation](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/04_Swap_chain_recreation.html) and [present semaphore reuse](https://docs.vulkan.org/guide/latest/swapchain_semaphore_reuse.html). Capture validation messages and the device actually selected.
3. On a known board exercise reveal, flag, movement, loss, retry and victory. Inspect the actual model and animated pose, visible material response, tile picking and text at the supported sizes. When character fracture is required, check contact, separation, rest, board integrity and retry in this process. Compare reduced motion separately.
4. Use a disposable copy to withhold one required external asset or force an unavailable backend. Verify the documented failure or fallback and ensure the fallback cannot silently earn native credit. Leave the candidate intact. Repeat against each requested renderer.

## Decision

Report observed coverage per target. A missing required implementation is a defect (FAIL). A present but untested path has missing coverage (PARTIAL), or BLOCKED if a prerequisite prevents review. Preserve the offscreen observations, external reports and independent checks separately. Under restricted permissions, record exactly what could be inspected and what could not run. Do not imply execution or request broader access simply to turn the result green.
