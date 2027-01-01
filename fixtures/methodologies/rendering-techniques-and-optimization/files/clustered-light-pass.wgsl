// Skeleton WGSL clustered light tile index lookup (Forward+)
struct ClusterParams {
  screenSize: vec2<f32>,
  tileSizePx: f32,
  zNear: f32,
  zFar: f32,
  slicesZ: u32,
  tilesX: u32,
  tilesY: u32,
};

@group(1) @binding(0) var<uniform> clusterParams: ClusterParams;
@group(1) @binding(1) var<storage, read> lightCounts: array<u32>;
@group(1) @binding(2) var<storage, read> lightOffsets: array<u32>;
@group(1) @binding(3) var<storage, read> lightIndices: array<u32>;

fn computeClusterIndex(fragPosPx: vec2<f32>, viewDepth: f32) -> u32 {
  let tx = min(u32(fragPosPx.x / clusterParams.tileSizePx), clusterParams.tilesX - 1u);
  let ty = min(u32(fragPosPx.y / clusterParams.tileSizePx), clusterParams.tilesY - 1u);
  let logRatio = log(max(viewDepth, clusterParams.zNear) / clusterParams.zNear) /
                 log(clusterParams.zFar / clusterParams.zNear);
  let tz = min(u32(clamp(logRatio, 0.0, 0.9999) * f32(clusterParams.slicesZ)), clusterParams.slicesZ - 1u);
  return tx + ty * clusterParams.tilesX + tz * clusterParams.tilesX * clusterParams.tilesY;
}
