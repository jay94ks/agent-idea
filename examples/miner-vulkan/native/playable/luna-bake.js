/* Build-time only. Shared by the offline converter and browser regression. */
globalThis.bakeLuna = async function bakeLuna(source) {
  const require = (ok, reason) => { if (!ok) throw Error(reason); };
  const dv = new DataView(source);
  require(source.byteLength === 217500 && dv.getUint32(0, true) === 0x46546c67 &&
    dv.getUint32(4, true) === 2 && dv.getUint32(8, true) === source.byteLength &&
    dv.getUint32(16, true) === 0x4e4f534a, 'Expected the original 217500-byte Luna GLB');
  const binHead = 20 + dv.getUint32(12, true);
  require(binHead + 8 <= source.byteLength && dv.getUint32(binHead + 4, true) === 0x004e4942 &&
    binHead + 8 + dv.getUint32(binHead, true) === source.byteLength, 'Invalid Luna GLB chunks');
  const original = JSON.parse(new TextDecoder().decode(new Uint8Array(source, 20, binHead - 20)));
  require(['EXT_meshopt_compression', 'KHR_mesh_quantization'].every(e => original.extensionsUsed?.includes(e)),
    'Expected Luna meshopt compression and quantization');
  const T = globalThis.AgentGLB;
  require(T && typeof T.load === 'function', 'Missing local AgentGLB decoder');
  const { scene, animations, parser } = await T.load('assets/luna.glb');
  // AgentGLB may load the embedded sidecar rather than fetch the file. Compare
  // its parsed source and original compressed BIN before accepting any result.
  // Three annotates node and mesh definitions while marking joints/skins.
  const authored = (key, value) => key === 'isBone' || key === 'isSkinnedMesh' ? undefined : value;
  require(parser?.getDependency && JSON.stringify(parser.json, authored) === JSON.stringify(original, authored),
    'Luna sidecar JSON differs from the source GLB');
  const decodedSource = new Uint8Array(await parser.getDependency('buffer', 0));
  const bin = new Uint8Array(source, binHead + 8);
  require(bin.length === decodedSource.length && bin.every((b, i) => b === decodedSource[i]),
    'Luna sidecar BIN differs from the source GLB');
  require(animations?.some(a => a.duration > 0 && a.tracks.length), 'Luna walk clip missing');

  const json = { asset: { version: '2.0', generator: 'StarlightMiner Luna bake v1' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }],
    buffers: [], bufferViews: [], accessors: [], materials: [], textures: [], images: [] };
  const chunks = [], images = new Map();
  let length = 0, vertices = 0, indices = 0, skinned = false;
  function view(bytes, target) {
    const index = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, target });
    chunks.push({ offset: length, bytes });
    length = (length + bytes.byteLength + 3) & ~3;
    return index;
  }
  function accessor(values, width, index = false) {
    const i = json.accessors.length;
    const bytes = new Uint8Array(values.length * 4);
    const out = new DataView(bytes.buffer);
    values.forEach((n, k) => {
      require(Number.isFinite(n) && (index || Math.abs(n) <= 1e6), 'Invalid Luna vertex attribute');
      if (index) out.setUint32(k * 4, n, true); else out.setFloat32(k * 4, n, true);
    });
    const a = { bufferView: view(bytes, index ? 34963 : 34962), componentType: index ? 5125 : 5126,
      count: values.length / width, type: ['SCALAR', 'VEC2', 'VEC3'][width - 1] };
    if (!index && width === 3) {
      a.min = [0, 1, 2].map(k => Math.min(...values.filter((_, i) => i % 3 === k)));
      a.max = [0, 1, 2].map(k => Math.max(...values.filter((_, i) => i % 3 === k)));
    }
    json.accessors.push(a);
    return i;
  }
  scene.updateMatrixWorld(true);
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    skinned ||= !!mesh.isSkinnedMesh;
    const g = mesh.geometry;
    const mat = mesh.material;
    require(!Array.isArray(mat) && mat?.map?.image && mat.color, 'Expected textured Luna primitive');
    const association = parser.associations.get(mat);
    // GLTFLoader may clone the material to enable primitive-specific flags;
    // its texture association remains the authoritative base color source.
    const texIndex = parser.associations.get(mat.map)?.textures ??
      original.materials[association?.materials]?.pbrMetallicRoughness?.baseColorTexture?.index;
    const imageIndex = original.textures[texIndex]?.source;
    const image = original.images[imageIndex];
    require(image?.mimeType === 'image/jpeg', 'Expected embedded JPEG Luna base color');
    if (!images.has(imageIndex)) {
      const j = original.bufferViews[image.bufferView], offset = j?.byteOffset ?? 0;
      require(j?.buffer === 0 && Number.isInteger(offset) && Number.isInteger(j.byteLength) &&
        offset >= 0 && j.byteLength >= 4 && j.byteLength <= bin.length - offset, 'Invalid Luna JPEG view');
      const jpeg = bin.subarray(offset, offset + j.byteLength);
      require(jpeg[0] === 255 && jpeg[1] === 216 && jpeg.at(-2) === 255 && jpeg.at(-1) === 217,
        'Invalid embedded Luna JPEG');
      const bitmap = mat.map.image;
      require(bitmap.width > 0 && bitmap.height > 0, 'Luna JPEG was not decoded');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, 64, 64);
      const rgba = ctx.getImageData(0, 0, 64, 64).data;
      const colors = new Set();
      for (let i = 0; i < rgba.length; i += 4) colors.add((rgba[i] << 16) | (rgba[i+1] << 8) | rgba[i+2]);
      require(colors.size > 16, 'Luna JPEG lacks color variation');
      const slot = json.textures.length;
      images.set(imageIndex, slot);
      json.images.push({ bufferView: view(jpeg), mimeType: 'image/jpeg' });
      json.textures.push({ source: slot });
    }
    const position = g.attributes.position, normal = g.attributes.normal;
    const uv = g.attributes[mat.map.channel ? `uv${mat.map.channel}` : 'uv'];
    require(position?.count > 0 && position.count <= 4049 && normal?.count === position.count &&
      uv?.count === position.count && g.index?.count > 0 && g.index.count <= 16281 &&
      g.index.count % 3 === 0, 'Invalid Luna triangle attributes');
    const p = new T.Vector3(), n = p.clone(), q = p.clone(), coord = mat.map.offset.clone();
    const ps = [], ns = [], us = [], is = [];
    if (mat.map.matrixAutoUpdate) mat.map.updateMatrix();
    for (let i = 0; i < position.count; ++i) {
      mesh.getVertexPosition(i, p);
      // Transform the normal as a direction through the static rigid joint
      // blend, then apply the mesh-world inverse-transpose. Native shading
      // still uses geometric face normals to preserve the original look.
      n.set(normal.getX(i), normal.getY(i), normal.getZ(i));
      if (mesh.isSkinnedMesh) {
        q.set(position.getX(i), position.getY(i), position.getZ(i)).add(n);
        mesh.applyBoneTransform(i, q);
        n.copy(q.sub(p));
      }
      // Cross two transformed tangents to obtain the inverse-transposed normal
      // without requiring another export from the AgentGLB wrapper.
      const world = mesh.matrixWorld;
      const e = world.elements;
      const x = n.x, y = n.y, z = n.z;
      n.set((e[5]*e[10]-e[6]*e[9])*x+(e[9]*e[2]-e[10]*e[1])*y+(e[1]*e[6]-e[2]*e[5])*z,
        (e[6]*e[8]-e[4]*e[10])*x+(e[10]*e[0]-e[8]*e[2])*y+(e[2]*e[4]-e[0]*e[6])*z,
        (e[4]*e[9]-e[5]*e[8])*x+(e[8]*e[1]-e[9]*e[0])*y+(e[0]*e[5]-e[1]*e[4])*z);
      if (world.determinant() < 0) n.negate();
      require(n.lengthSq() > 0, 'Invalid Luna vertex normal');
      n.normalize();
      p.applyMatrix4(world);
      // Authoring convention: Luna faces +X, native zero heading is +Z.
      ps.push(-p.z, p.y, p.x);
      ns.push(-n.z, n.y, n.x);
      coord.set(uv.getX(i), uv.getY(i));
      mat.map.transformUv(coord);
      us.push(coord.x, coord.y);
    }
    const mirrored = mesh.matrixWorld.determinant() < 0;
    for (let i = 0; i < g.index.count; ++i) {
      const k = g.index.getX(mirrored && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i);
      require(Number.isInteger(k) && k >= 0 && k < position.count, 'Luna index out of range');
      is.push(k);
    }
    const factor = [mat.color.r, mat.color.g, mat.color.b, mat.opacity];
    require(factor.every(c => Number.isFinite(c) && c >= 0 && c <= 1), 'Invalid Luna base color factor');
    const material = json.materials.length;
    json.materials.push({ pbrMetallicRoughness: { baseColorFactor: factor,
      baseColorTexture: { index: images.get(imageIndex) } } });
    json.meshes[0].primitives.push({ attributes: { POSITION: accessor(ps, 3), NORMAL: accessor(ns, 3),
      TEXCOORD_0: accessor(us, 2) }, indices: accessor(is, 1, true), material });
    vertices += position.count;
    indices += is.length;
  });
  require(skinned && vertices === 4049 && indices === 16281 && images.size > 0 && images.size <= 4,
    `Unexpected Luna bake: vertices=${vertices}, indices=${indices}, JPEGs=${images.size}`);
  json.buffers.push({ byteLength: length });
  const metadata = new TextEncoder().encode(JSON.stringify(json));
  const padded = (metadata.length + 3) & ~3;
  const file = new Uint8Array(28 + padded + length);
  const header = new DataView(file.buffer);
  [0x46546c67, 2, file.length, padded, 0x4e4f534a].forEach((v, i) => header.setUint32(i*4, v, true));
  file.fill(32, 20, 20 + padded);
  file.set(metadata, 20);
  header.setUint32(20 + padded, length, true);
  header.setUint32(24 + padded, 0x004e4942, true);
  for (const { offset, bytes } of chunks) file.set(bytes, 28 + padded + offset);
  return { bytes: Array.from(file), vertices, indices, triangles: indices / 3, jpegs: images.size };
};