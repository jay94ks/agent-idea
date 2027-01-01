# Shadow & Global Illumination Recipes

Back to [Rendering Techniques & Optimization](../METHODOLOGY.md).

## Shadows
- **Cascaded Shadow Maps (CSM)**: Use 3–4 logarithmic-linear blended cascades with **texel snapping** to stop shimmering when the camera moves.
- **Biasing**: Combine constant small depth bias with **normal-offset bias** to prevent both shadow acne and peter-panning.
- **Softness**: 9-tap/16-tap rotated Poisson PCF with blue-noise angle jitter, or PCSS for contact-hardening penumbrae.

## Indirect Lighting & AO
- **Static + Dynamic Hybrid**: Bake high-quality lightmaps/SH probes for static architecture; blend probe irradiance + specular parallax-corrected cubemaps for moving actors.
- **Contact Grounding**: Pair **GTAO** (or SSAO with bilateral blur) with short screen-space contact shadows to eliminate floating objects.
- **Real-Time GI**: When dynamic time-of-day is required, prefer probe grids (DDGI) or screen-space diffuse GI fallback with temporal accumulation.

Clustered light pass starter: [Clustered Light Pass](../files/clustered-light-pass.wgsl).
