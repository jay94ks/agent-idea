# Shading Pipeline Tradeoffs

Back to [Rendering Techniques & Optimization](../METHODOLOGY.md).

| Pipeline | Strengths | Weaknesses | Best Fit |
|---|---|---|---|
| **Forward** | Simple, native MSAA, flexible per-object materials & transparency | `O(fragments × lights)` cost | Web/mobile, stylized games, low light count |
| **Forward+ (Clustered)** | Native MSAA + handles hundreds of lights + transparents cleanly | Requires depth prepass + compute/cluster cull | Modern PBR games, Three.js/WebGPU, VR |
| **Deferred** | Decouples geometry from lighting; fast with many opaque lights | High G-Buffer bandwidth, no native MSAA, separate forward pass for transparency | Dense indoor/night scenes with heavy dynamic lighting |

See light cluster indexing skeleton: [Clustered Light Pass](../files/clustered-light-pass.wgsl).
