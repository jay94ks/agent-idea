---
name: rendering-techniques-and-optimization
title: Rendering Techniques & Real-Time Optimization
description: Select and implement real-time rendering techniques (Forward+, Deferred, CSM/PCSS shadows, SSAO/GI, TAA/MSAA, LOD, instancing) guided by measurable GPU/CPU frame profiling.
tags: [rendering, optimization, shadows, gi, shaders, performance]
recommendedRoles: [coordinator, executor, reviewer]
---

# Rendering Techniques & Real-Time Optimization

Use this methodology when choosing a rendering architecture, scaling scene complexity or light counts, or fixing frame-time bottlenecks.

## Phase 1 — Analysis & Bottleneck Identification
1. Never optimize blind: measure **CPU submit time**, **GPU pass timings**, **overdraw**, **VRAM bandwidth**, and **draw call count**.
2. Classify the scene: many lights? dense transparency? huge open terrain? mobile/integrated GPU?
3. Compare pipeline architectures in [Shading Pipeline Tradeoffs](./examples/shading-pipeline-tradeoffs.md).

## Phase 2 — Problem Decomposition
1. **Light Management**: Tiled/clustered light culling (`Forward+`) for scenes with dozens to thousands of dynamic lights — starter kernel in [Clustered Light Pass](./files/clustered-light-pass.wgsl).
2. **Shadows & Indirect Lighting**: Cascaded Shadow Maps (CSM), contact shadows, SSAO/GTAO, irradiance probes/baked lightmaps — recipes in [Shadow & GI Recipes](./examples/shadow-and-gi-recipes.md).
3. **Anti-Aliasing & Resolution Scaling**: MSAA (crisp geometry/VR), TAA/FSR/DLSS (temporal stability on specular edges), dynamic resolution scaling.
4. **Geometry & Batching**: Frustum/occlusion culling, GPU instancing, HLOD/LOD transitions, texture mipmaps + compression (BC7/ASTC/BasisU).

## Phase 3 — Phased Implementation
1. Establish a **repeatable benchmark camera path** and baseline frame time (`p50`/`p95`).
2. Add one technique at a time behind a runtime toggle so visual quality and ms cost can be A/B compared.
3. Optimize the largest millisecond consumer first (usually shadow cascades, high-resolution post-processing, or transparent overdraw).

## Phase 4 — Verification & Pitfalls
- Watch for shadow acne vs peter-panning (normal-offset bias scales with texel world size), TAA ghosting (clamped YCoCg neighborhood + motion vectors), and shader compilation hitches (pre-warm pipelines).
