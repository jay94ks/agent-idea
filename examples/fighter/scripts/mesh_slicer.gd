extends RefCounted
## Cuts the posed body under `root` into 12-16 capped fragments. Read-only on the source.
## slice(root) -> {ok, reason, fragments, cuts, cap_triangles, ms}
## fragment    -> {mesh, position, points, cap_triangles}
## Vertices are skinned once into world space; fragment meshes are relative to `position`.

const Skinning = preload("res://scripts/skinning.gd")
const SliceCaps = preload("res://scripts/slice_caps.gd")

const TARGET = 14
const MIN_FRAGMENTS = 12
const MAX_FRAGMENTS = 16
const FULL_ROUNDS = 3
const MAX_ATTEMPTS = 40
const PLANE_EPSILON = 0.00001
const MIN_SIDE_SHARE = 0.05
const CAP_GROUP = 0

## Shared vertex pool. Pieces only hold indices into it, one index list per group.
class Pool:
	var pos := PackedVector3Array()
	var nrm := PackedVector3Array()
	var uv := PackedVector2Array()
	var col := PackedColorArray()
	var tng := PackedFloat32Array() # tangents, 4 per vertex
	var groups: Array = [] # {material, normal, uv, color, tangent}

	func add(p: Vector3, n: Vector3, t: Vector2, c: Color, tg: Vector3, w: float) -> int:
		pos.append(p)
		nrm.append(n)
		uv.append(t)
		col.append(c)
		tng.append(tg.x)
		tng.append(tg.y)
		tng.append(tg.z)
		tng.append(w)
		return pos.size() - 1

	## Intersection on edge a-b. Endpoints are ordered by position, so triangles that
	## share an edge (also across UV seams) compute exactly the same point.
	func cut(a: int, b: int, origin: Vector3, normal: Vector3) -> int:
		if pos[b] < pos[a]:
			var swap = a
			a = b
			b = swap
		var da: float = (pos[a] - origin).dot(normal)
		var db: float = (pos[b] - origin).dot(normal)
		var f: float = clampf(da / (da - db), 0.0, 1.0)
		var ta = Vector3(tng[a * 4], tng[a * 4 + 1], tng[a * 4 + 2])
		var tb = Vector3(tng[b * 4], tng[b * 4 + 1], tng[b * 4 + 2])
		return add(pos[a].lerp(pos[b], f), nrm[a].lerp(nrm[b], f).normalized(),
			uv[a].lerp(uv[b], f), col[a].lerp(col[b], f), ta.lerp(tb, f).normalized(), tng[a * 4 + 3])

static func slice(root: Node3D) -> Dictionary:
	var job: Dictionary = begin(root)
	while not step(job, 1000000000):
		pass
	return job["result"]

## Resumable form of slice(). The pose (instance transforms and bone matrices) is read here.
## Call step() until it returns true, then read job["result"].
static func begin(root: Node3D) -> Dictionary:
	var started: int = Time.get_ticks_usec()
	var rng = RandomNumberGenerator.new()
	rng.seed = 20270102
	var job = {"result": {}, "stage": "gather", "usec": 0, "rng": rng, "pool": null,
		"sources": [], "source": 0, "surface": {}, "body": [PackedInt32Array()], "triangles": 0,
		"pieces": [], "next": [], "round": 0, "index": 0, "tries": 0, "attempts": 0, "cuts": 0,
		"fragments": [], "cap_total": 0}
	if root == null or not is_instance_valid(root) or not root.is_inside_tree():
		job["result"] = _fail("root is missing or not in the tree", 0)
		return job
	var pool = Pool.new()
	pool.groups.append({"material": _cap_material(), "normal": true, "uv": true, "color": false, "tangent": false})
	job["pool"] = pool
	var instances: Array = Skinning.instances(root)
	if root is MeshInstance3D:
		instances.append(root)
	for instance in instances:
		var mesh: Mesh = instance.mesh
		if mesh == null:
			continue
		var matrices: Array = Skinning.binds(instance, false)
		var world: Transform3D = instance.global_transform
		for surface in mesh.get_surface_count():
			if mesh is ArrayMesh and (mesh as ArrayMesh).surface_get_primitive_type(surface) != Mesh.PRIMITIVE_TRIANGLES:
				continue
			job["sources"].append({"mesh": mesh, "surface": surface, "matrices": matrices,
				"world": world, "material": instance.get_active_material(surface)})
	job["usec"] = Time.get_ticks_usec() - started
	return job

## Works for about budget_usec (one unit of work may exceed it). True when finished.
static func step(job: Dictionary, budget_usec: int) -> bool:
	if not job["result"].is_empty():
		return true
	var started: int = Time.get_ticks_usec()
	while job["result"].is_empty():
		match job["stage"]:
			"gather":
				_step_gather(job)
			"round":
				_step_round(job)
			"extra":
				_step_extra(job)
			_:
				_step_build(job)
		if Time.get_ticks_usec() - started >= budget_usec:
			break
	job["usec"] += Time.get_ticks_usec() - started
	if job["result"].is_empty():
		return false
	job["result"]["ms"] = int(job["usec"] / 1000.0)
	return true

## One split per call, over FULL_ROUNDS passes with up to 3 tries per piece.
static func _step_round(job: Dictionary) -> void:
	if job["round"] >= FULL_ROUNDS:
		job["stage"] = "extra"
		return
	var pieces: Array = job["pieces"]
	if job["index"] >= pieces.size():
		job["pieces"] = job["next"]
		job["next"] = []
		job["index"] = 0
		job["round"] += 1
		return
	var piece: Array = pieces[job["index"]]
	var halves: Array = []
	if job["tries"] < 3 and job["attempts"] < MAX_ATTEMPTS:
		job["tries"] += 1
		job["attempts"] += 1
		halves = _try_split(job["pool"], piece, job["rng"])
		if halves.is_empty() and job["tries"] < 3 and job["attempts"] < MAX_ATTEMPTS:
			return
	if halves.is_empty():
		job["next"].append(piece)
	else:
		job["next"].append_array(halves)
		job["cuts"] += 1
	job["index"] += 1
	job["tries"] = 0

## Last round: split the largest remaining piece until the target count.
static func _step_extra(job: Dictionary) -> void:
	var pool: Pool = job["pool"]
	var rng: RandomNumberGenerator = job["rng"]
	var pieces: Array = job["pieces"]
	if pieces.size() < TARGET and job["attempts"] < MAX_ATTEMPTS:
		job["attempts"] += 1
		var largest = 0
		var best = -1.0
		for i in pieces.size():
			# A small random factor lets another piece win after a rejected plane.
			var score: float = _area(pool, pieces[i]) * rng.randf_range(0.8, 1.2)
			if score > best:
				best = score
				largest = i
		var halves: Array = _try_split(pool, pieces[largest], rng)
		if halves.is_empty():
			return
		pieces[largest] = halves[0]
		pieces.append(halves[1])
		job["cuts"] += 1
		return
	if pieces.size() < MIN_FRAGMENTS or pieces.size() > MAX_FRAGMENTS:
		job["result"] = _fail("fragment count outside the required range", job["cuts"])
		return
	job["stage"] = "build"
	job["index"] = 0

## One fragment mesh per call.
static func _step_build(job: Dictionary) -> void:
	var pieces: Array = job["pieces"]
	if job["index"] < pieces.size():
		var fragment: Dictionary = _build(job["pool"], pieces[job["index"]])
		if fragment.is_empty():
			job["result"] = _fail("a fragment mesh could not be built", job["cuts"])
			return
		job["cap_total"] += int(fragment["cap_triangles"])
		job["fragments"].append(fragment)
		job["index"] += 1
		return
	if job["cap_total"] <= 0:
		job["result"] = _fail("no cap triangles were produced", job["cuts"])
		return
	job["result"] = {"ok": true, "reason": "", "fragments": job["fragments"], "cuts": job["cuts"],
		"cap_triangles": job["cap_total"], "ms": 0}

static func _fail(reason: String, cuts: int) -> Dictionary:
	return {"ok": false, "reason": reason, "fragments": [], "cuts": cuts, "cap_triangles": 0, "ms": 0}

static func _cap_material() -> StandardMaterial3D:
	var material = StandardMaterial3D.new()
	material.albedo_color = Color(0.35, 0.0, 0.02)
	material.roughness = 0.9
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	return material

## Skins up to 64 triangles of the current surface into the pool.
static func _step_gather(job: Dictionary) -> void:
	var surface: Dictionary = job["surface"]
	if surface.is_empty():
		if job["source"] >= job["sources"].size():
			if job["triangles"] <= 0:
				job["result"] = _fail("no triangle geometry under root", 0)
				return
			job["pieces"] = [job["body"]]
			job["stage"] = "round"
			return
		var info: Dictionary = job["sources"][job["source"]]
		var loaded: Array = info["mesh"].surface_get_arrays(info["surface"])
		if loaded[Mesh.ARRAY_VERTEX] == null or loaded[Mesh.ARRAY_VERTEX].is_empty() or Skinning.indices(loaded).size() < 3:
			job["source"] += 1
			return
		job["surface"] = {"arrays": loaded, "index": Skinning.indices(loaded),
			"per": Skinning.weights_per_vertex(loaded, info["matrices"]), "remap": {},
			"list": PackedInt32Array(), "t": 0}
		return
	var pool: Pool = job["pool"]
	var source_info: Dictionary = job["sources"][job["source"]]
	var matrices: Array = source_info["matrices"]
	var world: Transform3D = source_info["world"]
	var mirrored: bool = world.basis.determinant() < 0.0
	var arrays: Array = surface["arrays"]
	var vertices: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	var index: PackedInt32Array = surface["index"]
	var normals = arrays[Mesh.ARRAY_NORMAL]
	var uvs = arrays[Mesh.ARRAY_TEX_UV]
	var colors = arrays[Mesh.ARRAY_COLOR]
	var tangents = arrays[Mesh.ARRAY_TANGENT]
	var per: int = surface["per"]
	var remap: Dictionary = surface["remap"]
	var list: PackedInt32Array = surface["list"]
	var first: int = surface["t"]
	var last: int = mini(first + 64 * 3, index.size() - 2)
	for t in range(first, last, 3):
		for k in 3:
			var source: int = index[t + k]
			if not remap.has(source):
				var local = Transform3D.IDENTITY
				if per > 0:
					local = Skinning.blend(arrays, source, per, matrices)
				# The instance transform is applied here and nowhere else.
				var p: Vector3 = world * (local * vertices[source])
				var basis: Basis = world.basis * local.basis
				var n = Vector3.UP
				if normals != null:
					n = (basis * normals[source]).normalized()
				var uv = Vector2.ZERO
				if uvs != null:
					uv = uvs[source]
				var color = Color.WHITE
				if colors != null:
					color = colors[source]
				var tg = Vector3.RIGHT
				var w = 1.0
				if tangents != null:
					tg = (basis * Vector3(tangents[source * 4], tangents[source * 4 + 1], tangents[source * 4 + 2])).normalized()
					w = tangents[source * 4 + 3]
					if mirrored:
						w = -w
				remap[source] = pool.add(p, n, uv, color, tg, w)
		var a: int = remap[index[t]]
		var b: int = remap[index[t + 1]]
		var c: int = remap[index[t + 2]]
		list.append(a)
		list.append(c if mirrored else b)
		list.append(b if mirrored else c)
	surface["list"] = list
	surface["t"] = first + 64 * 3
	if surface["t"] < index.size() - 2:
		return
	pool.groups.append({"material": source_info["material"], "normal": normals != null,
		"uv": uvs != null, "color": colors != null, "tangent": tangents != null and normals != null})
	job["body"].append(list)
	job["triangles"] += int(list.size() / 3.0)
	job["surface"] = {}
	job["source"] += 1

## Surface area without caps.
static func _area(pool: Pool, piece: Array) -> float:
	var total = 0.0
	for g in range(1, piece.size()):
		var list: PackedInt32Array = piece[g]
		for t in range(0, list.size(), 3):
			var a: Vector3 = pool.pos[list[t]]
			total += (pool.pos[list[t + 1]] - a).cross(pool.pos[list[t + 2]] - a).length() * 0.5
	return total

static func _bounds(pool: Pool, piece: Array) -> AABB:
	var box = AABB()
	var first = true
	for list in piece:
		for i in list:
			if first:
				box = AABB(pool.pos[i], Vector3.ZERO)
				first = false
			else:
				box = box.expand(pool.pos[i])
	return box

## One tilted plane across the longest axis. Returns [front, back] or [] if rejected.
static func _try_split(pool: Pool, piece: Array, rng: RandomNumberGenerator) -> Array:
	var box: AABB = _bounds(pool, piece)
	var normal = Vector3.ZERO
	normal[box.get_longest_axis_index()] = 1.0
	normal += Vector3(rng.randf_range(-0.35, 0.35), rng.randf_range(-0.35, 0.35), rng.randf_range(-0.35, 0.35))
	normal = normal.normalized()
	var origin: Vector3 = box.get_center() + normal * box.get_longest_axis_size() * rng.randf_range(-0.08, 0.08)

	var front: Array = []
	var back: Array = []
	var segments = PackedVector3Array() # pairs of points on the plane
	var cache = {}
	for g in piece.size():
		var list: PackedInt32Array = piece[g]
		var front_list = PackedInt32Array()
		var back_list = PackedInt32Array()
		for t in range(0, list.size(), 3):
			var d = [0.0, 0.0, 0.0]
			for k in 3:
				var distance: float = (pool.pos[list[t + k]] - origin).dot(normal)
				d[k] = 0.0 if absf(distance) < PLANE_EPSILON else distance
			var front_poly: Array = []
			var back_poly: Array = []
			var on_plane: Array = []
			for k in 3:
				var a: int = list[t + k]
				var b: int = list[t + (k + 1) % 3]
				var da: float = d[k]
				var db: float = d[(k + 1) % 3]
				if da >= 0.0:
					front_poly.append(a)
				if da <= 0.0:
					back_poly.append(a)
				if da == 0.0:
					on_plane.append(a)
				if da * db < 0.0:
					var key = Vector2i(mini(a, b), maxi(a, b))
					if not cache.has(key):
						cache[key] = pool.cut(a, b, origin, normal)
					var x: int = cache[key]
					front_poly.append(x)
					back_poly.append(x)
					on_plane.append(x)
			var above: bool = d[0] > 0.0 or d[1] > 0.0 or d[2] > 0.0
			var below: bool = d[0] < 0.0 or d[1] < 0.0 or d[2] < 0.0
			# Boundary segments are taken from the front side only, so each appears once.
			if above and on_plane.size() == 2:
				segments.append(pool.pos[on_plane[0]])
				segments.append(pool.pos[on_plane[1]])
			if above or not below: # coplanar triangles go to the front
				for k in range(1, front_poly.size() - 1):
					front_list.append(front_poly[0])
					front_list.append(front_poly[k])
					front_list.append(front_poly[k + 1])
			if below:
				for k in range(1, back_poly.size() - 1):
					back_list.append(back_poly[0])
					back_list.append(back_poly[k])
					back_list.append(back_poly[k + 1])
		front.append(front_list)
		back.append(back_list)

	var whole: float = _area(pool, piece)
	if whole <= 0.0 or _area(pool, front) < whole * MIN_SIDE_SHARE or _area(pool, back) < whole * MIN_SIDE_SHARE:
		return []
	var cap: PackedVector3Array = SliceCaps.triangles(segments, origin, normal)
	_add_cap(pool, front, cap, -normal)
	_add_cap(pool, back, cap, normal)
	return [front, back]

## Appends the cap to one half, wound clockwise as seen from `outward` (Godot front face).
static func _add_cap(pool: Pool, piece: Array, cap: PackedVector3Array, outward: Vector3) -> void:
	var list: PackedInt32Array = piece[CAP_GROUP]
	var u: Vector3 = SliceCaps.plane_axis(outward)
	var v: Vector3 = outward.cross(u)
	for t in range(0, cap.size(), 3):
		var corners = [cap[t], cap[t + 1], cap[t + 2]]
		if (corners[1] - corners[0]).cross(corners[2] - corners[0]).dot(outward) > 0.0:
			corners = [cap[t], cap[t + 2], cap[t + 1]]
		for p in corners:
			list.append(pool.add(p, outward, Vector2(p.dot(u), p.dot(v)), Color.WHITE, u, 1.0))
	piece[CAP_GROUP] = list

static func _build(pool: Pool, piece: Array) -> Dictionary:
	var center: Vector3 = _bounds(pool, piece).get_center()
	var mesh = ArrayMesh.new()
	var relative = PackedVector3Array()
	for g in piece.size():
		var list: PackedInt32Array = piece[g]
		if list.is_empty():
			continue
		var group: Dictionary = pool.groups[g]
		var remap = {}
		var vertices = PackedVector3Array()
		var normals = PackedVector3Array()
		var uvs = PackedVector2Array()
		var colors = PackedColorArray()
		var tangents = PackedFloat32Array()
		var index = PackedInt32Array()
		for i in list:
			if not remap.has(i):
				remap[i] = vertices.size()
				vertices.append(pool.pos[i] - center)
				normals.append(pool.nrm[i])
				uvs.append(pool.uv[i])
				colors.append(pool.col[i])
				for k in 4:
					tangents.append(pool.tng[i * 4 + k])
			index.append(remap[i])
		var arrays: Array = []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = vertices
		arrays[Mesh.ARRAY_INDEX] = index
		if group["normal"]:
			arrays[Mesh.ARRAY_NORMAL] = normals
		if group["uv"]:
			arrays[Mesh.ARRAY_TEX_UV] = uvs
		if group["color"]:
			arrays[Mesh.ARRAY_COLOR] = colors
		if group["tangent"]:
			arrays[Mesh.ARRAY_TANGENT] = tangents
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		mesh.surface_set_material(mesh.get_surface_count() - 1, group["material"])
		relative.append_array(vertices)
	if mesh.get_surface_count() == 0:
		return {}
	return {"mesh": mesh, "position": center, "points": _extremes(relative),
		"cap_triangles": int(piece[CAP_GROUP].size() / 3.0)}

## Farthest vertex along 6 axis and 12 edge directions (at most 18 unique points).
static func _extremes(vertices: PackedVector3Array) -> PackedVector3Array:
	var directions: Array = []
	for x in [-1, 0, 1]:
		for y in [-1, 0, 1]:
			for z in [-1, 0, 1]:
				var steps: int = absi(x) + absi(y) + absi(z)
				if steps == 1 or steps == 2:
					directions.append(Vector3(x, y, z))
	var out = PackedVector3Array()
	for direction in directions:
		var best: Vector3 = vertices[0]
		for p in vertices:
			if p.dot(direction) > best.dot(direction):
				best = p
		if not out.has(best):
			out.append(best)
	return out
