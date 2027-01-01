# Lighting a readable puzzle board

The repository example `examples/miner/scene-3d.js` keeps light fixed in world space. Orbiting the camera changes the view vector. Preserve the shape and meaning of the digits, flags and selection independently of the lighting response.

## Compare the current WebGL and Vulkan materials

1. Use the board basis (right, toward the front, up). The light direction is normalized from (−0.45, 0.35, 0.82), corresponding to (−0.45, 0.82, 0.35) in the game's Y-up world. Use metalness and perceptual roughness of (0.05, 0.62) on raised stone and (0.03, 0.78) on exposed cells.
2. Decode the palette to linear RGB. Evaluate GGX, correlated Smith visibility and Schlick Fresnel. Test the smooth direct response first. For the stylized variant, blend in soft bands over a cosine range of 0.36 to 0.56, tint shadow and light, compress highlights and add grazing light. Apply the same exposure, Reinhard curve and sRGB encoding once to both. Keep unlit ink in display space.
3. In WebGL compare `index.html?shading=pbr` with `index.html?shading=stylized`. Check the active backend, a repeatable board state, silhouette, interior pixel deltas and a view close to grazing. The perspective path sends four clip coordinates, world position, face normal, linear base color and two material parameters, totaling 180 bytes per triangle with 32-bit floats. Profile transfers and shading separately. The intact skinned model uses a dedicated cel shader. Its fragments use explicit exterior, cut and rim materials.
4. In `examples/miner/native/vulkan`, run `make evidence` followed by `make materials`. Check the selected device and both readbacks against the independent flat-face reference. The top-down Vulkan fixture approximates bevels with analytic normals and omits the character. Different projections and palettes preclude direct frame equality.

## Limits of the comparison

Record a separate result for the board material, character skin, fragment exterior, cut surfaces and HUD in each requested renderer. In this example the C++ test produces a PPM. Its material sample count covers only the board. The Windows launcher opens the web game. Neither result establishes that an interactive Vulkan version displays Luna. Check the renderer and actual active model at the moment of impact before attributing an intact fallback character to a shader defect.

## Reproduce the Canvas fallback

1. For a triangle with world positions A, B and C, normalize `cross(B - A, C - A)`. Reject degenerate triangles when preparing geometry. Point the light toward `normalize(vec3(-0.5, 1.0, 0.42))`.
2. Take the signed cosine of the face normal and light. Use the exact comparisons below for the example's display palette. A designer can replace these gains with explicit shadow and light swatches.

| Cosine | Gain |
|---|---|
| At most 0.14 | 0.54 |
| Above 0.14 through 0.70 | 0.79 |
| Above 0.70 | 1.00 |

3. Evaluate the band once per face. The software path rounds the resulting RGB channels to bytes. The earlier flat WebGL version sent four clip coordinates and three color values, 84 bytes per triangle. That optimization assumed constant response across a face.
4. Keep hidden mines visually indistinguishable from other covered cells. Test the selected tile, a flag, a revealed number and a loss at the same camera pose. Compare the center of an unobstructed face with the expected palette for that renderer. Exclude antialiased edges and transparent overlays from color comparisons.
5. In the example, run `node --test scene-3d.test.js`. Open `index.html` and `index.html?renderer=software`, verify the actual backend in `#overlay[data-backend]`, and repeat at 1366×768 and 390×844. Orbit and resize while checking selection and legibility.

A change to a point light, smooth normals, normal mapping or a view-dependent highlight breaks the constant-response assumption. Use the [per-fragment comparison](material-comparison.md) for those materials.

## Canvas seams and picking

Two adjacent triangles with the same color can expose a diagonal seam when each antialiased edge is composited separately. For a convex planar quad with one normal and color, keep its four projected corners together and fill the outline once on Canvas. Split the quad for WebGL and for the two pick triangles. Sort each inlaid selection border at the same depth as its supporting cap. Test that all four corners draw, that the highlighted border survives sorting, and that a click still selects the nearest triangle.

The miner interaction fixture compares the alpha coverage of split and joined faces in matching crops. It also checks visible gold pixels in the production path. A better seam count alone does not establish that picking, occlusion or text contrast survived.
