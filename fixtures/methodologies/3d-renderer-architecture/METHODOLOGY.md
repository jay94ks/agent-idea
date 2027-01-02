---
name: 3d-renderer-architecture
title: 3D Renderer Architecture & Pipeline Design
description: Design and verify real-time 3D renderers (Godot, Vulkan, WebGL, WebGPU, Three.js) with explicit coordinate conventions, frame graphs, resource lifetime management and GPU profiling.
tags: [3d, renderer, godot, webgl, webgpu, vulkan, graphics, math, native]
recommendedRoles: [coordinator, executor, reviewer]
---

# 3D Renderer Architecture & Pipeline Design

Use this methodology when building custom 3D engines, interactive WebGL/WebGPU viewports, scene viewers, or rendering subsystems.

## Identify the deliverable

Record a separate row for each requested platform, language, graphics API, entry point and player action. Carry the rows from intake into the plan, HANDOFF and review. If the user asks for a game, treat a renderer that writes a still image as a development step. Keep the playable target open through integration and packaging. If the user asks only for image export, judge the exporter on its own terms.

For a native Vulkan game, read the [target and presentation checks](examples/vulkan-checks.md) before dividing work. Assign integration of simulation, renderer, input and distribution to an explicit owner. Revisit that assignment when the target changes.

For Godot with Vulkan, deliver a standalone Godot project with `project.godot`, a configured main scene, scripts and local assets. Let the engine own presentation. Add a web version or custom C++ renderer only if requested. Apply the [Godot checks](examples/vulkan-checks.md) at import and during play. Review full logs even on exit 0, confirm the active windowed driver and verify visible model facing independently of the root transform.

## Phase 1 — Analysis & Conventions
1. Lock **coordinate conventions** in writing before coding a single matrix: handedness (right-handed vs left-handed), up axis (`+Y` vs `+Z`), clip-space depth (`[-1, 1]` OpenGL vs `[0, 1]` WebGPU/Vulkan/D3D), and winding order (CCW front).
2. Lock **color space**: linear working space in shaders, sRGB decode on albedo/color textures only (never normal/roughness/metallic/AO maps), sRGB encode once at final display pass.
3. Define frame budgets (draw calls, triangle count, texture memory, MSAA/post-process cost) — see [Camera & Projection Math](./examples/camera-and-projection-math.md).

## Phase 2 — Problem Decomposition
1. **Math & Transform Layer**: Vec/Mat/Quat, frustum extraction, hierarchical scene transforms (`dirty` flags).
2. **GPU Resource Manager**: Buffers, textures, pipelines, shader cache, resize handling, and explicit `.dispose()` lifecycle.
3. **Render Graph / Frame Graph**: Declarative passes with explicit read/write target dependencies — see [Render Graph Pass Design](./examples/render-graph-pass-design.md) and [Frame Graph Spec](./files/frame-graph-spec.json).
4. **Culling & Submission**: Frustum culling, material/shader state sorting, instancing for repeated geometry, transparent back-to-front sorting.

## Phase 3 — Phased Implementation
1. **Clear + Triangle + Depth**: Verify NDC, winding, depth test, and viewport resize.
2. **Camera + Scene Graph**: Implement perspective/orbit camera, model-view-projection matrices, and sky/grid reference helpers.
3. **Render Passes**: Add shadow pass, opaque HDR pass, transparent pass, and tone-mapping/composite pass.
4. **Diagnostics**: Expose wireframe/normal/depth/UV debug visualization modes and handle `webglcontextlost` / fallback cleanly.

## Phase 4 — Verification & Pitfalls
- For a model already present in the workspace, use `deliverable.verify` with `artifactChecks` and `expectFormat: "glb"` to check the path. A `LOCAL_MODEL_ASSET` text-read denial can include header facts and declared geometry extensions. Missing metadata means unknown. Never request the raw model or generated sidecar as text. For a native build, verify decoder support for meshopt or Draco and quantized attributes as applicable. If using an offline build conversion, test the extracted game without the converter or a browser installed.
- Keep an attached GLB opaque to the model. For an offline web import load `assets/agent-glb.js` and `assets/hero.glb.js` before the game script. Call `await AgentGLB.load('assets/hero.glb')` and use its scene and clips. For a native target trace the original asset through its loader or build conversion to the mesh and animation drawn by the target process. Decode embedded resources only. Retain the existing mesh until loading and the first draw succeed.
- Anchor the feet to the projected tile in CSS pixels. Separate root movement from animation. Advance the animation mixer while moving, freeze or blend to idle on arrival, and reset on retry. Test turning, jump, camera rotation, reduced motion and missing WebGL. Verify a changing skeleton pose and actual rendered pixels on the board. A file name or a loading flag alone proves neither.
- For native Vulkan, follow the [offscreen rendering and presentation checks](examples/vulkan-checks.md). Keep browser fallbacks independently testable.
- For material selection, interpolation and fallback checks, open the built-in `3d-game-shading` methodology.
- Common defects: inverted normals on non-uniform scale (missing inverse-transpose normal matrix), z-fighting from overly tight `near` plane (`0.001`), double gamma encoding, and leaked GPU buffers on tab/window resize.
- Combine with [Photorealistic Graphics (PBR)](../photorealistic-graphics-pbr/METHODOLOGY.md) or [Rendering Techniques](../rendering-techniques-and-optimization/METHODOLOGY.md) for shading implementation.
