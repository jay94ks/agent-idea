extends RefCounted
## Finds stray geometry far from the skeleton and removes it from a runtime copy of the
## mesh. The GLB is never written. Anything that is not clearly stray is kept.
## All thresholds are fractions of the skeleton height.

const Skinning = preload("res://scripts/skinning.gd")
const DETACHED_FAR = 0.12  # a separate component this far from every bone
const ATTACHED_FAR = 0.28  # connected geometry well beyond clothing distance
const THIN_RADIUS = 0.05
const LONG_LINE = 0.2
const MAX_SHARE = 0.05

## Returns the number of triangles removed from the instance's runtime mesh.
static func clean(instance: MeshInstance3D) -> int:
	var skeleton = Skinning.skeleton_of(instance)
	var source = instance.mesh as ArrayMesh
	var matrices = Skinning.binds(instance, true)
	if source == null or matrices.is_empty() or source.get_blend_shape_count() > 0:
		print("rig cleanup: ", instance.name, " skipped (no skin or unsupported mesh)")
		return 0
	var height = _skeleton_height(skeleton)
	var segments = _segments(skeleton)
	var weld = {}
	var spots = PackedVector3Array()
	var surfaces = []  # arrays per surface
	var tris = []  # [surface, Vector3i of welded ids, source indices]
	for s in source.get_surface_count():
		var arrays: Array = source.surface_get_arrays(s)
		surfaces.append(arrays)
		if source.surface_get_primitive_type(s) != Mesh.PRIMITIVE_TRIANGLES:
			continue
		var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
		var per = Skinning.weights_per_vertex(arrays, matrices)
		var ids = {}
		var index = Skinning.indices(arrays)
		for i in range(0, index.size() - 2, 3):
			var triple = Vector3i.ZERO
			for k in 3:
				var v: int = index[i + k]
				if not ids.has(v):
					var p: Vector3 = vertices[v]
					if per > 0:
						p = Skinning.blend(arrays, v, per, matrices) * p
					var key = Vector3i((p / (height * 0.001)).round())
					if not weld.has(key):
						weld[key] = spots.size()
						spots.append(p)
					ids[v] = weld[key]
				triple[k] = ids[v]
			tris.append([s, triple, Vector3i(index[i], index[i + 1], index[i + 2])])
	if tris.is_empty():
		return 0
	var distance = PackedFloat32Array()
	for p in spots:
		var best = INF
		for segment in segments:
			var near: Vector3 = Geometry3D.get_closest_point_to_segment(p, segment[0], segment[1])
			best = min(best, p.distance_to(near))
		distance.append(best / height)

	var all_ids = range(tris.size())
	var components = _clusters(tris, all_ids)
	var main_size = 0
	for group in components:
		main_size = max(main_size, group.size())
	var candidates = []  # [kind, triangle ids]
	var taken = {}
	for group in components:
		if group.size() == main_size:
			continue
		var nearest = INF
		for t in group:
			for k in 3:
				nearest = min(nearest, distance[tris[t][1][k]])
		if nearest > DETACHED_FAR:
			candidates.append(["detached", group])
			for t in group:
				taken[t] = true
	var far = []
	for t in tris.size():
		var ids: Vector3i = tris[t][1]
		if not taken.has(t) and max(distance[ids.x], max(distance[ids.y], distance[ids.z])) > ATTACHED_FAR:
			far.append(t)
	for group in _clusters(tris, far):
		candidates.append(["attached", group])

	var drop = {}
	for candidate in candidates:
		var group: Array = candidate[1]
		var points = []
		var box = AABB(spots[tris[group[0]][1].x], Vector3.ZERO)
		var center = Vector3.ZERO
		var reach = 0.0
		for t in group:
			for k in 3:
				var id: int = tris[t][1][k]
				points.append(spots[id])
				box = box.expand(spots[id])
				center += spots[id]
				reach = max(reach, distance[id])
		center /= points.size()
		var a = _farthest(points, center)
		var b = _farthest(points, a)
		var radius = 0.0
		for p in points:
			radius = max(radius, p.distance_to(Geometry3D.get_closest_point_to_segment(p, a, b)))
		var share = float(group.size()) / tris.size()
		var length = a.distance_to(b)
		var stray = share < MAX_SHARE and radius < THIN_RADIUS * height \
			and (candidate[0] == "detached" or length > LONG_LINE * height)
		if stray:
			for t in group:
				drop[t] = true
		print("rig cleanup: ", candidate[0], " tris=", group.size(), " extent=", box.size,
			" at=", box.position, " bone_distance=", snapped(reach * height, 0.001),
			" radius=", snapped(radius, 0.001), " -> ", "removed" if stray else "kept (ambiguous)")
	print("rig cleanup: ", instance.name, " candidates=", candidates.size(), " removed_tris=",
		drop.size(), " of ", tris.size(), " skeleton_height=", snapped(height, 0.001))
	if not drop.is_empty():
		_rebuild(instance, source, surfaces, tris, drop)
	return drop.size()

static func _rebuild(instance: MeshInstance3D, source: ArrayMesh, surfaces: Array, tris: Array, drop: Dictionary) -> void:
	var copy = ArrayMesh.new()
	for s in source.get_surface_count():
		var arrays: Array = surfaces[s]
		if source.surface_get_primitive_type(s) == Mesh.PRIMITIVE_TRIANGLES:
			var index = PackedInt32Array()
			for t in tris.size():
				if tris[t][0] == s and not drop.has(t):
					for k in 3:
						index.append(tris[t][2][k])
			if index.is_empty():
				continue  # the whole surface was stray
			arrays[Mesh.ARRAY_INDEX] = index
		var flags = source.surface_get_format(s) & Mesh.ARRAY_FLAG_USE_8_BONE_WEIGHTS
		copy.add_surface_from_arrays(source.surface_get_primitive_type(s), arrays, [], {}, flags)
		var override = instance.get_surface_override_material(s)
		copy.surface_set_material(copy.get_surface_count() - 1,
			override if override != null else source.surface_get_material(s))
	for s in instance.get_surface_override_material_count():
		instance.set_surface_override_material(s, null)
	instance.mesh = copy

## Groups of triangle ids that share welded vertices.
static func _clusters(tris: Array, ids: Array) -> Array:
	var parent = {}
	for t in ids:
		var v: Vector3i = tris[t][1]
		var root = _find(parent, v.x)
		parent[_find(parent, v.y)] = root
		parent[_find(parent, v.z)] = root
	var groups = {}
	for t in ids:
		var root = _find(parent, tris[t][1].x)
		if not groups.has(root):
			groups[root] = []
		groups[root].append(t)
	return groups.values()

static func _find(parent: Dictionary, i: int) -> int:
	if not parent.has(i):
		parent[i] = i
	while parent[i] != i:
		parent[i] = parent[parent[i]]
		i = parent[i]
	return i

static func _farthest(points: Array, from: Vector3) -> Vector3:
	var best = from
	var best_distance = -1.0
	for p in points:
		var d = from.distance_squared_to(p)
		if d > best_distance:
			best_distance = d
			best = p
	return best

static func _skeleton_height(skeleton: Skeleton3D) -> float:
	var low = INF
	var high = -INF
	for i in skeleton.get_bone_count():
		var y = skeleton.get_bone_global_rest(i).origin.y
		low = min(low, y)
		high = max(high, y)
	return max(high - low, 0.01)

## Bone segments in rest pose; links from a root bone (often at floor level) are ignored.
static func _segments(skeleton: Skeleton3D) -> Array:
	var out = []
	for i in skeleton.get_bone_count():
		var parent = skeleton.get_bone_parent(i)
		if parent >= 0 and skeleton.get_bone_parent(parent) >= 0:
			out.append([skeleton.get_bone_global_rest(parent).origin, skeleton.get_bone_global_rest(i).origin])
		elif parent >= 0:
			var spot = skeleton.get_bone_global_rest(i).origin
			out.append([spot, spot])
	return out
