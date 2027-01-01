# PBR Material Calibration Reference

Back to [Photorealistic Graphics & PBR](../METHODOLOGY.md).

## Practical Metallic-Roughness Ranges (Linear)

| Material | `baseColor` (Linear) | `metallic` | `roughness` | Notes |
|---|---|---|---|---|
| Matte plaster / painted wall | `0.45 – 0.65` | `0.0` | `0.75 – 0.92` | `F0 = 0.04` dielectric |
| Charcoal / dark rubber | `0.02 – 0.05` | `0.0` | `0.60 – 0.88` | Never pure `0.0` |
| Polished plastic / ceramic | `0.10 – 0.80` | `0.0` | `0.08 – 0.25` | Strong Fresnel grazing |
| Brushed aluminum / steel | `0.55 – 0.92` | `1.0` | `0.25 – 0.45` | Colored `F0`, zero diffuse |
| Aged wood | `0.08 – 0.25` | `0.0` | `0.55 – 0.85` | Add normal + subtle AO |
| Gold | `[1.00, 0.77, 0.34]` | `1.0` | `0.10 – 0.35` | Tinted specular only |

Use these values when testing [PBR GGX Shader](../files/pbr-ggx-shader.glsl) in a look-dev neutral rig.
