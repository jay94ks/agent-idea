extends RefCounted
## CPU skinning. Results are in the MeshInstance3D's local space, so callers apply
## that node's transform exactly once.

static func instances(root: Node) -> Array:
	return root.find_children("*", "MeshInstance3D", true, false)

static func skeleton_of(instance: MeshInstance3D) -> Skeleton3D:
	var node: Node = instance.get_node_or_null(instance.skeleton)
	if node == null:
		node = instance.get_parent()
	return node as Skeleton3D

## One matrix per skin bind, for the current pose or for the rest pose. Empty = unskinned.
static func binds(instance: MeshInstance3D, rest: bool) -> Array:
	var out = []
	var skeleton = skeleton_of(instance)
	var skin: Skin = instance.skin
	if skin == null or skeleton == null:
		return out
	for i in skin.get_bind_count():
		var bone: int = skin.get_bind_bone(i)
		if bone < 0:
			bone = skeleton.find_bone(skin.get_bind_name(i))
		if bone < 0:
			out.append(Transform3D.IDENTITY)
			continue
		var pose: Transform3D = skeleton.get_bone_global_rest(bone) if rest else skeleton.get_bone_global_pose(bone)
		out.append(pose * skin.get_bind_pose(i))
	return out

## Weighted bind matrix of one vertex (4 or 8 weights per vertex).
static func blend(arrays: Array, vertex: int, per: int, matrices: Array) -> Transform3D:
	var bones: PackedInt32Array = arrays[Mesh.ARRAY_BONES]
	var weights: PackedFloat32Array = arrays[Mesh.ARRAY_WEIGHTS]
	var x = Vector3.ZERO
	var y = Vector3.ZERO
	var z = Vector3.ZERO
	var origin = Vector3.ZERO
	var total = 0.0
	for k in per:
		var weight: float = weights[vertex * per + k]
		if weight <= 0.0:
			continue
		var bone: int = bones[vertex * per + k]
		if bone >= matrices.size():
			continue
		var m: Transform3D = matrices[bone]
		x += m.basis.x * weight
		y += m.basis.y * weight
		z += m.basis.z * weight
		origin += m.origin * weight
		total += weight
	if total < 0.0001:
		return Transform3D.IDENTITY
	return Transform3D(Basis(x / total, y / total, z / total), origin / total)

static func weights_per_vertex(arrays: Array, matrices: Array) -> int:
	if matrices.is_empty() or arrays[Mesh.ARRAY_BONES] == null or arrays[Mesh.ARRAY_WEIGHTS] == null:
		return 0
	var count: int = arrays[Mesh.ARRAY_VERTEX].size()
	return int(arrays[Mesh.ARRAY_BONES].size() / max(count, 1))

## Triangle indices of a surface, also for non-indexed surfaces.
static func indices(arrays: Array) -> PackedInt32Array:
	var index = arrays[Mesh.ARRAY_INDEX]
	if index != null and index.size() > 0:
		return index
	var out = PackedInt32Array()
	for i in arrays[Mesh.ARRAY_VERTEX].size():
		out.append(i)
	return out

## Skinned positions of used vertices only, sampled every `stride`-th one.
static func points(instance: MeshInstance3D, rest: bool, stride: int) -> PackedVector3Array:
	var out = PackedVector3Array()
	if instance.mesh == null:
		return out
	var matrices = binds(instance, rest)
	for surface in instance.mesh.get_surface_count():
		var arrays: Array = instance.mesh.surface_get_arrays(surface)
		var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
		var per = weights_per_vertex(arrays, matrices)
		var used = {}
		for i in indices(arrays):
			used[i] = true
		var n = 0
		for i in used:
			n += 1
			if n % stride != 0:
				continue
			if per > 0:
				out.append(blend(arrays, i, per, matrices) * vertices[i])
			else:
				out.append(vertices[i])
	return out
