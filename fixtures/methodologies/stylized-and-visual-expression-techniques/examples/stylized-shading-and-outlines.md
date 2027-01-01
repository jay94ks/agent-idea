# Stylized Shading & Outlines

Back to [Stylized Shading & Visual Expression Techniques](../METHODOLOGY.md).

## Cel / Anime Shading Recipe
- **2–3 Value Bands**: Crisp `smoothstep(threshold - softness, threshold + softness, NoL)` avoids aliasing while staying graphic.
- **Warm-to-Cool Shadow Shift**: Multiply or tint shadow side with desaturated lavender/slate blue instead of pure darkening.
- **Face Normal Smoothing**: For anime characters, blend facial vertex normals toward a sphere/forward vector so cheek shadows stay clean across angles.
- **Colored Outlines**: Use deep plum, indigo, or sepia ink rather than `#000` so line art harmonizes with local palette.

## Outline Methods
1. **Inverted-Hull Backface Extrusion**: Best per-part control & artist-painted thickness (requires smoothed normals for hard-edged meshes).
2. **Depth + Normal Edge Detection**: Captures sharp interior creases consistently across complex environments.

GLSL starter: [Toon & Outline Shader](../files/toon-outline-shader.glsl).
