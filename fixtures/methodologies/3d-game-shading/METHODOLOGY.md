---
name: 3d-game-shading
title: 3D Game Shading and Material Selection
description: Choose and verify real-time shading for playable 3D scenes. Compare flat, Gouraud, Phong, Lambert, Blinn-Phong, toon ramps, PBR, baked lighting and hybrid materials across WebGL and software fallbacks.
tags: [3d, game, shading, shaders, lighting, materials, toon, pbr, webgl, vulkan, 셰이딩, 쉐이딩]
recommendedRoles: [coordinator, executor, reviewer]
---

# 3D Game Shading and Material Selection

Start with the action the player must read at gameplay distance. A tile must keep its state visible while the camera turns. A metal tool should catch a moving highlight. Those surfaces can use different materials under the same key light.

## 1. Separate geometry, lighting and output

1. Capture a fixed camera, a moving camera and the smallest supported viewport. Name the clues that must survive backlight, character overlap and reduced quality.
2. Choose where to evaluate lighting. **Flat shading** uses one face normal and preserves facets. **Gouraud shading** interpolates vertex lighting and may miss a tight highlight inside a large triangle. **Phong shading** interpolates normals and renormalizes them per fragment. The choice of specular model is independent of this interpolation choice.
3. Use one coordinate space for the unit normal `N`, direction toward the light `L` and direction toward the eye `V`. Transform normals with the inverse transpose of the linear transform for nonuniform scaling. Check mirrored winding and tangent handedness separately. See [Basic Lighting](https://learnopengl.com/Lighting/Basic-Lighting).
4. For light transport, decode sRGB color textures, keep scalar masks and normals as data, accumulate in linear space, then tone map HDR and encode for display once. For a hand-authored display palette, keep the palette mapping explicit and separate from physical light calculations. See [Linear and HDR rendering](https://learnopengl.com/PBR/Lighting).

## 2. Pick a response for each surface

| Surface and intent | Start with | Key check |
|---|---|---|
| Clue labels, reticles, map icons | Unlit color with a contrasting edge | State remains legible across bright and dark cells |
| Low-poly tiles or terrain | Flat normal and Lambert cosine, optionally quantized into a palette | Rotate the camera under a fixed light. Tile faces retain their assigned bands |
| Matte curved props | Per-fragment Lambert diffuse with sky fill | The terminator moves smoothly when the light moves |
| Plastic, polished tokens | Blinn-Phong with a broad highlight on the lit side | Increase the exponent to narrow the lobe. Inspect distant sparkle |
| Cel characters | Two or three diffuse bands, tinted shadows, masked rim and a restrained specular accent | Eyes, silhouettes and team colors remain distinct in motion |
| Metal, stone, wet equipment | Metallic-roughness PBR with GGX and environment lighting | Compare a roughness ramp and a metal/dielectric pair at fixed exposure |
| Static rooms with moving actors | Baked indirect light on static geometry, probes for actors and dynamic key visibility | Avoid counting a baked direct light twice. Watch for changes at probe boundaries |

For normalized directions, use `max(dot(N,L),0)` for the Lambert angular factor. For Blinn-Phong, form the half vector from `L + V` only when its length is nonzero. Gate specular on a lit, visible face. A shadow map supplies visibility, while a shading ramp supplies the response to light direction. They answer different questions. See [Blinn-Phong](https://learnopengl.com/Advanced-Lighting/Advanced-Lighting) and [PBR theory](https://learnopengl.com/PBR/Theory).

## 3. Build one testable material at a time

- For a moving anime-style character, use the [skinned character and fracture study](examples/character-cut-surfaces.md). Check lighting in the playing camera before tuning the portrait view.
- Follow the [material comparison exercise](examples/material-comparison.md). Start with normals, then diffuse, visibility, specular and finally post-processing. Keep a debug view for each term.
- Use the [GLSL ES lighting helpers](files/game-shading.glsl) for a controllable ramp, Lambert and Blinn-Phong. The functions expect linear RGB and normalized, nonzero directions. Display conversion belongs to the caller.
- See the [miner case study](examples/miner-shading.md) for a shared flat-shading path and an inexpensive fallback. For detailed BRDF calibration or outlines, look up the built-in packages `photorealistic-graphics-pbr` and `stylized-and-visual-expression-techniques`.

## 4. Review at gameplay scale

When comparing WebGL and Vulkan, use the paired experiment in `methodology.photorealistic-graphics-pbr` at `examples/pbr-to-anime.md`. Capture both the smooth and art-directed responses in each API. Isolate pixels belonging to the same material and exclude unlit overlays from lighting comparisons.

Record renderer, viewport, pixel ratio, camera, light, seed and material settings. Capture close, distant and grazing views. Compare the same interaction on the fallback. Report differences in clue readability, flicker and highlight stability. Measure CPU and GPU frame times separately when available, with the same scene and warm-up. Label missing hardware or timings as untested.
