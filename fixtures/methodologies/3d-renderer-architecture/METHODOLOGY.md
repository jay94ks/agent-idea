---
name: 3d-renderer-architecture
title: 3D Renderer Architecture & Pipeline Design
description: Design and implement real-time 3D renderers (WebGL/WebGPU/Vulkan/Three.js) with explicit coordinate conventions, frame/render graphs, resource lifetime management, and GPU profiling.
tags: [3d, renderer, webgl, webgpu, graphics, math]
recommendedRoles: [coordinator, executor, reviewer]
---

# 3D Renderer Architecture & Pipeline Design

Use this methodology when building custom 3D engines, interactive WebGL/WebGPU viewports, scene viewers, or rendering subsystems.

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
- Common defects: inverted normals on non-uniform scale (missing inverse-transpose normal matrix), z-fighting from overly tight `near` plane (`0.001`), double gamma encoding, and leaked GPU buffers on tab/window resize.
- Combine with [Photorealistic Graphics (PBR)](../photorealistic-graphics-pbr/METHODOLOGY.md) or [Rendering Techniques](../rendering-techniques-and-optimization/METHODOLOGY.md) for shading implementation.
