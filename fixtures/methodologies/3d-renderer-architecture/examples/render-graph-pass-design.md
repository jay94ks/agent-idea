# Render Graph Pass Design

Back to [3D Renderer Architecture](../METHODOLOGY.md).

## Canonical Pass Order (HDR Linear Pipeline)
1. **Depth / G-Buffer Prepass** *(optional)* — populates depth & normals for culling, SSAO, and zero overdraw.
2. **Shadow Map Pass** — renders opaque casters into directional cascade/spot shadow atlases.
3. **Opaque HDR Lighting Pass** — evaluates direct lights + IBL into `RGBA16F` scene color.
4. **Transparent / Volumetrics Pass** — reads scene depth (soft particles/fog), sorts back-to-front, writes HDR color.
5. **Post-Process & Tone Mapping** — bloom mip chain → exposure → ACES/AgX tone map → sRGB output.
6. **UI / Gizmo Overlay** — crisp un-tonemapped overlay after tone mapping.

Machine-readable starter spec: [Frame Graph Spec](../files/frame-graph-spec.json).
