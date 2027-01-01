# From physical lighting to anime materials

The same navy coat should look like dyed fabric in both modes. Its brass trim should pick up the key light at a different angle. Reproduce those distinctions before adjusting the shadow color.

## 1. Establish a reference

Start from the [direct-light function](../files/pbr-ggx-shader.glsl). Use normalized surface, view and light vectors in one space. Decode sRGB albedo once. Keep roughness and metallic inputs linear. For the example, perceptual roughness r becomes alpha = r², so the distribution and correlated visibility use alpha² = r⁴. The visibility term already includes the microfacet denominator. Multiplying by another inverse cosine product produces grazing-angle spikes.

Try a slate dielectric with metallic 0 and r = 0.65, then a gold metal with metallic 1 and r = 0.28. These are tuning inputs. Sweep r through 0.2, 0.5 and 0.9 and rotate a single key. Check aligned, grazing and back-facing normals, including a view opposite the light. A blocked key contributes no direct light. Record any ambient term separately. Realistic indirect reflections, occlusion and exposure need independent validation.

## 2. Shape the response

- Keep the reference render selectable. Change diffuse response using two narrow, antialiased transitions in light cosine. Try thresholds 0.12 and 0.62 with a width of 0.04. Pick a cool shadow tint and warm lit tint in linear color. Give the darkest band enough fill to separate hair and cloth.
- Derive a highlight mask from the same specular response. Compress the peak before shaping it. Keep roughness and metallic differences visible. Gate a thin silhouette light by back-light direction and material. Treat extra fill and rim as artistic additions when evaluating energy.
- Keep the texture and skinned normal on a moving character. For cut geometry without UV interpolation, propagate a sampled swatch from the parent triangle. Reserve a separate material for the cap. Keep digits, flags and the selection border readable.
- Apply the same exposure and tone curve to both variants. Encode once. A UNORM output with manual sRGB encoding differs from an sRGB framebuffer with automatic encoding. Document the chosen path.

## 3. Compare the two graphics APIs

Fix the board state, camera, key and material values. Draw the two variants through actual production shaders. Verify that WebGL stayed active and Vulkan submitted commands and copied the image back. Record the physical device and identify any CPU implementation. Account for framebuffer origins before comparing coordinates.

Measure a face, bevel, glint and a protected symbol. Require a changed response on the lit material, stable symbols and identical tile identities. Compare the same normals numerically when projections differ. Reject a duplicated output and a blank frame. Repeat after moving the camera. Report the fallback separately.

Return to the [methodology](../METHODOLOGY.md).
