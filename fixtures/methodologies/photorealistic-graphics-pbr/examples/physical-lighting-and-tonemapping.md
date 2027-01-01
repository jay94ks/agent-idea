# Physical Lighting & Tone Mapping

Back to [Photorealistic Graphics & PBR](../METHODOLOGY.md).

## Lighting & Exposure Flow
1. **Key-to-Fill Ratio**: Establish realistic contrast (e.g., daylight sun ~10:1 over sky fill; overcast ~2:1; moody interior ~12:1).
2. **Inverse-Square Falloff**: Use `1 / max(d*d, minDist*minDist)` for point/spot lights with smooth windowing to `0` at `range`.
3. **EV100 Exposure**: Convert aperture `N`, shutter `t`, ISO `S` into linear exposure multiplier before tone mapping.
4. **Tone Mapping Choice**:
   - **AgX**: Preserves saturated highlight roll-off cleanly (strong default for photorealistic & bright emissive scenes).
   - **ACES Filmic**: High cinematic contrast; watch out for slight hue skew in intense blues/reds.
5. **Post-Tone Dithering**: Apply subtle `±0.5/255` blue-noise or triangular dither to eliminate sky/shadow banding.

Shader implementation: [PBR GGX Shader](../files/pbr-ggx-shader.glsl).
