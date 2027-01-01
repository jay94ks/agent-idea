---
name: photorealistic-graphics-pbr
title: Photorealistic Graphics & Physically Based Rendering (PBR)
description: Achieve believable photorealistic rendering through energy-conserving metallic-roughness BRDFs, calibrated material albedos, physical light units, IBL, and filmic tone mapping (ACES/AgX).
tags: [pbr, photorealism, shaders, lighting, graphics, tonemapping]
recommendedRoles: [coordinator, executor, reviewer]
---

# Photorealistic Graphics & Physically Based Rendering (PBR)

Use this methodology when realism, material fidelity, physically plausible light response, and consistent lighting across environments matter.

## Phase 1 — Analysis & Physical Calibration
1. Choose a **single consistent PBR workflow** (Metallic-Roughness recommended: `baseColor`, `metallic`, `roughness`, `normal`, `ao`, `emissive`).
2. Audit texture color spaces: `baseColor`/`emissive` are **sRGB**; `metallic`, `roughness`, `normal`, `ao` are **linear**.
3. Calibrate real-world reference ranges — see [PBR Material Calibration](./examples/pbr-material-calibration.md).

## Phase 2 — Problem Decomposition
1. **Direct Analytic Lighting**: Cook-Torrance microfacet BRDF (**GGX/Trowbridge-Reitz** NDF, **Smith** height-correlated geometry masking, **Schlick** Fresnel) — starter shader in [PBR GGX Shader](./files/pbr-ggx-shader.glsl).
2. **Image-Based Lighting (IBL)**: Diffuse irradiance cubemap + specular prefiltered mip chain + split-sum BRDF LUT (`kS`, `kD` energy conservation).
3. **Physical Exposure & Camera Response**: Sun/sky/area light ratios in physical units (lux/lumens/cd) + camera EV100 exposure + ACES/AgX tone mapping — see [Physical Lighting & Tone Mapping](./examples/physical-lighting-and-tonemapping.md).
4. **Surface Micro-Detail**: Tangent-space normal mapping (MikkTSpace), detail normals, specular anti-aliasing (Toksvig / geometric roughness clamp), clearcoat/anisotropy only where justified.

## Phase 3 — Phased Implementation
For a stylized game, keep the direct-light result as a comparison mode. Follow [From physical lighting to anime materials](./examples/pbr-to-anime.md) before adding post-processing.

1. Validate shaders on a **standard look-dev scene**: chrome sphere (`metallic=1, roughness=0.05`), matte gray ball (`albedo=0.18`), dielectric roughness ramp (`0.1`→`0.9`), and Macbeth chart.
2. Verify **energy conservation** (a white furnace test must not gain brightness or show glowing dark rims).
3. Add HDR environment map, local reflection probes, shadow penumbrae, contact AO, and subtle optical bloom.

## Phase 4 — Verification & Pitfalls
- Avoid pitch-black albedo (`< 0.02` sRGB 30) or clipped pure white (`> 0.90` sRGB 243); charcoal is ~`0.04` linear, fresh snow ~`0.80` linear.
- Clamp `roughness >= 0.04` to avoid zero-variance GGX specular fireflies.
- Do not skip tone mapping — raw linear clamping destroys highlight hue and turns bright colors neon.
