# Camera & Projection Math Checklist

Back to [3D Renderer Architecture](../METHODOLOGY.md).

- **Right-Handed Convention (WebGL / Three.js)**: Forward is `-Z`, Up is `+Y`, Right is `+X`.
- **Near/Far Precision**: Keep `near` as large as practical (e.g., `0.1` instead of `0.001`) or use **reversed-Z floating-point depth** (`near → 1.0`, `far → 0.0`) on WebGPU/Vulkan/WebGL2 with `EXT_clip_control`.
- **Normal Matrix**: Transform surface normals by `transpose(inverse(mat3(model)))` when non-uniform scaling is allowed.
- **Resize Invariant**: Update `aspect = width / Math.max(height, 1)` and resize all dependent offscreen HDR/depth targets together.

See pass target relationships in [Frame Graph Spec](../files/frame-graph-spec.json).
