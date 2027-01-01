---
name: stylized-and-visual-expression-techniques
title: Stylized Shading & Visual Expression Techniques
description: Craft expressive non-photorealistic (NPR), anime/cel, painterly, and subculture aesthetics with controlled value hierarchy, tinted shadows, crisp silhouettes, rim lights, and expressive motion.
tags: [npr, stylized, cel-shading, anime, expression, color]
recommendedRoles: [coordinator, executor, reviewer]
---

# Stylized Shading & Visual Expression Techniques

Use this methodology when designing expressive visual identity — cel/anime shading, indie illustration, watercolor/painterly looks, tactile UI, or readable character-centric scenes.

## Phase 1 — Analysis & Art Direction Anchor
1. Define a **3-point style anchor**: (a) silhouette readability rule, (b) value & hue hierarchy (e.g., 60% calm background / 30% mid-value structure / 10% high-contrast focal accent), and (c) shading language (stepped cel bands, soft ramp, halftone, hatch, or gouache).
2. Avoid "gray mud shadows": shift shadows in **hue and temperature** (e.g., cool violet/blue shadows under warm daylight key; warm peach/amber shadow transitions on skin).

## Phase 2 — Problem Decomposition
1. **Lighting Bands & Rim**: Stepped smoothstep diffuse ramp + hue-shifted shadow color + view-dependent Fresnel rim — starter shader in [Toon & Outline Shader](./files/toon-outline-shader.glsl).
2. **Line Art & Silhouettes**: Inverted-hull extruded outlines (with vertex-color width control & camera-distance clamping) and/or Sobel depth/normal edge pass — see [Stylized Shading & Outlines](./examples/stylized-shading-and-outlines.md).
3. **Color, Atmosphere & Motion**: Fog tinting for figure-ground separation, expressive character state swaps, subtle idle breathing/sparkle motion — see [Color, Value & Motion Polish](./examples/color-value-and-motion-polish.md).

## Phase 3 — Phased Implementation
1. Verify silhouettes and **grayscale value test** first (actors must pop against backgrounds without color).
2. Build stylized ramp & outline material with artist-tunable parameters (`shadowThreshold`, `shadowSoftness`, `shadowTint`, `rimPower`, `outlineWidth`).
3. Layer surface personality: MatCap accents, stylized hair anisotropic ring, subtle screen-space halftone/paper grain, and expressive UI frames.

## Phase 4 — Verification & Pitfalls
- Compare hard and softened ramps on a moving character using the `3d-game-shading` material exercise. Preserve the silhouette and visible clues at the smallest gameplay scale.
- Common defects: harsh jagged flickering outlines at distance (missing width clamp or mip filtering), washed-out focal characters competing with overly busy backgrounds, and pure black (`#000000`) outlines instead of dark warm/cool ink hues.
