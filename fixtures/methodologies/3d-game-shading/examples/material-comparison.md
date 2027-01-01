# Material comparison exercise

Use a sphere, a beveled tile and a flag in one frame. Freeze auto-exposure, light direction, camera and animation. Apply the [shader helpers](../files/game-shading.glsl) to one object at a time.

1. Display `0.5 * N + 0.5` as RGB. A hard-edged tile needs discontinuous normals across creases. A smooth sphere needs continuous normals. Stretch one axis and verify the lit hemisphere stays correctly oriented.
2. Render the diffuse cosine in grayscale. Rotate the light 180 degrees, then restore it and orbit the camera. A world-space Lambert response stays fixed under camera motion.
3. Compare vertex and fragment lighting with one small highlight on a coarse sphere. For Blinn-Phong, try exponents 8 and 64 under identical lighting. Choose the cheaper variant only if the highlight survives motion and distance.
4. Replace diffuse with an authored three-band ramp. A hard threshold works on a flat face. On a smooth cheek, try a positive transition half-width such as 0.02 in cosine units. For adaptive smoothing use `max(0.0001, 0.5 * fwidth(nDotL))` before divergent branches. In WebGL 1 check [OES_standard_derivatives](https://developer.mozilla.org/en-US/docs/Web/API/OES_standard_derivatives) and keep a constant-width variant. For a discrete Three.js gradient map use [MeshToonMaterial filtering](https://threejs.org/docs/pages/MeshToonMaterial.html).
5. For PBR, compare roughness values 0.15, 0.45 and 0.85 under one environment. A rough dielectric retains diffuse color. A metal needs a visible reflection source. Inspect the environment and material channels before adding fill.
6. Re-enable shadow visibility, then ambient occlusion, then tone mapping. If black seams appear, inspect contact shadow bias and whether ambient occlusion was multiplied into direct lighting. If colors look washed out, compare the linear target with the final output for a second sRGB conversion.

Keep a short result for each variant with the smallest readable clue, observed artifact, measured cost and fallback decision. Save matched frames with the same camera. A single still cannot reveal shimmer.
