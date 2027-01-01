extends RefCounted
## Resumable bake + cut of a posed pawn into ~15 capped fragments, in the pawn's `body` space.
## begin(pawn) reads the pose once; step(job, usec) until true; then read job.fragments.
## Every GDScript loop is split into small units so step() can yield between them. Single engine
## calls (surface_get_arrays, triangulate_polygon, add_surface_from_arrays) cannot be split.
## Adapted from fighter/scripts/mesh_slicer.gd, skinning.gd and slice_caps.gd.

const TARGET := 15
const MIN_FRAGMENTS := 14
const MAX_ATTEMPTS := 80
const CHUNK := 64           # Vertices, triangles, segments or links handled per unit of work.
const WELD := 0.0005
const GAP := 0.04

class Pool:
	var pos := PackedVector3Array()
	var nrm := PackedVector3Array()
	var uv := PackedVector2Array()
	var col := PackedColorArray()
	var tng := PackedFloat32Array()  # 4 per vertex
	var groups: Array = []           # {material, uv, color, tangent}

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

	## Edge/plane intersection. Endpoints are ordered by position so UV seams agree.
	func cut(a: int, b: int, origin: Vector3, normal: Vector3) -> int:
		if pos[b] < pos[a]:
			var swap := a
			a = b
			b = swap
		var da: float = (pos[a] - origin).dot(normal)
		var db: float = (pos[b] - origin).dot(normal)
		var f: float = clampf(da / (da - db), 0.0, 1.0)
		var ta := Vector3(tng[a * 4], tng[a * 4 + 1], tng[a * 4 + 2])
		var tb := Vector3(tng[b * 4], tng[b * 4 + 1], tng[b * 4 + 2])
		return add(pos[a].lerp(pos[b], f), nrm[a].lerp(nrm[b], f).normalized(), uv[a].lerp(uv[b], f),
			col[a].lerp(col[b], f), ta.lerp(tb, f).normalized(), tng[a * 4 + 3])


## Bounds of a piece, grown as its triangles are added (no full rescan later).
class Bounds:
	var box := AABB()
	var empty := true

	func add(p: Vector3) -> void:
		if empty:
			box = AABB(p, Vector3.ZERO)
			empty = false
		else:
			box = box.expand(p)


## Plane segments -> welded loops -> triangles (3 points each, in `out`). Resumable.
class Caps:
	var segments: Array
	var origin: Vector3
	var normal: Vector3
	var out: Array = []
	var phase := 0
	var at := 0
	var ids := {}
	var points: Array = []
	var links: Array = []
	var starts: Array = []
	var loops: Array = []
	var open: Array = []
	var chain: Array = []
	var node := -1  # -1: not walking a chain.

	func _init(from_segments: Array, from_origin: Vector3, from_normal: Vector3) -> void:
		segments = from_segments
		origin = from_origin
		normal = from_normal

	## One bounded unit of work; true when `out` is complete.
	func step() -> bool:
		match phase:
			0:
				_weld()
			1:
				var stop := mini(at + CHUNK, links.size())
				for i in range(at, stop):
					if links[i].size() % 2 == 1:
						starts.append(i)
				at = stop
				if at >= links.size():
					starts.append_array(range(links.size()))
					at = 0
					phase = 2
			2:
				_walk()
			3:
				_stitch()
			_:
				if at >= loops.size():
					return true
				_triangulate(loops[at])
				at += 1
		return false

	func _weld() -> void:
		var end := mini(at + CHUNK * 2, segments.size() - segments.size() % 2)
		for i in range(at, end, 2):
			var ends := [0, 0]
			for k in 2:
				var key := Vector3i((segments[i + k] / WELD).round())
				if not ids.has(key):
					ids[key] = points.size()
					points.append(segments[i + k])
					links.append({})
				ends[k] = ids[key]
			if ends[0] != ends[1]:
				links[ends[0]][ends[1]] = true
				links[ends[1]][ends[0]] = true
		at = end
		if at >= segments.size() - segments.size() % 2:
			at = 0
			phase = 1

	func _walk() -> void:
		for unit in CHUNK:
			if node < 0:
				if at >= starts.size():
					at = 0
					phase = 3
					return
				var start: int = starts[at]
				if links[start].is_empty():
					at += 1
					continue
				node = start
				chain = [points[start]]
				continue
			var first: int = starts[at]
			var closed := false
			if not links[node].is_empty():
				var next: int = links[node].keys()[0]
				links[node].erase(next)
				links[next].erase(node)
				node = next
				if node != first:
					chain.append(points[node])
					continue
				closed = true
			(loops if closed else open).append(chain)
			node = -1

	## Joins one open chain to its nearest neighbour, or accepts it as a loop.
	func _stitch() -> void:
		if open.is_empty():
			phase = 4
			return
		var current: Array = open.pop_back()
		var tail: Vector3 = current.back()
		var found := -1
		var reverse := false
		var nearest: float = minf(GAP, tail.distance_to(current[0]))
		for i in open.size():
			var head: float = tail.distance_to(open[i][0])
			var last: float = tail.distance_to(open[i].back())
			if minf(head, last) < nearest:
				nearest = minf(head, last)
				found = i
				reverse = last < head
		if found >= 0:
			var other: Array = open[found]
			if reverse:
				other.reverse()
			open.remove_at(found)
			current.append_array(other)
			open.append(current)
			return
		var length := 0.0
		for i in range(1, current.size()):
			length += current[i].distance_to(current[i - 1])
		var gap: float = tail.distance_to(current[0])
		if gap <= GAP or gap <= length * 0.5:
			loops.append(current)

	func _triangulate(loop: Array) -> void:
		var u := normal.cross(Vector3.UP if absf(normal.y) < 0.9 else Vector3.RIGHT).normalized()
		var v := normal.cross(u)
		var flat := PackedVector2Array()
		var solid: Array = []
		for p in loop:
			var q: Vector3 = p - normal * (p - origin).dot(normal)
			var point := Vector2(q.dot(u), q.dot(v))
			if flat.is_empty() or flat[flat.size() - 1].distance_to(point) > WELD:
				flat.append(point)
				solid.append(q)
		if flat.size() < 3:
			return
		var index := Geometry2D.triangulate_polygon(flat)
		if not index.is_empty():
			for i in index:
				out.append(solid[i])
			return
		var center := Vector3.ZERO  # Self-touching loop: fan around the centroid.
		for p in solid:
			center += p
		center /= float(solid.size())
		for i in solid.size():
			out.append_array([center, solid[i], solid[(i + 1) % solid.size()]])


## Vertex data of the fragment surface being assembled.
class Surface:
	var remap := {}
	var vertex := PackedVector3Array()
	var normal := PackedVector3Array()
	var uv := PackedVector2Array()
	var color := PackedColorArray()
	var tangent := PackedFloat32Array()
	var index := PackedInt32Array()


static func begin(pawn: Node3D) -> Dictionary:
	var rng := RandomNumberGenerator.new()
	rng.seed = hash(pawn.model_path)
	var pool := Pool.new()
	var cap := StandardMaterial3D.new()
	cap.albedo_color = Color(0.72, 0.03, 0.04)
	cap.roughness = 0.6
	cap.emission_enabled = true
	cap.emission = Color(0.25, 0.0, 0.0)
	cap.cull_mode = BaseMaterial3D.CULL_DISABLED
	pool.groups.append({"material": cap, "uv": false, "color": false, "tangent": false})
	var sources: Array = []
	for instance in pawn.meshes:
		var mesh: Mesh = instance.mesh
		if mesh == null:
			continue
		var xf := Transform3D.IDENTITY
		var walk: Node = instance
		while walk != null and walk != pawn.body:
			if walk is Node3D:
				xf = walk.transform * xf
			walk = walk.get_parent()
		var matrices := _binds(instance)
		for surface in mesh.get_surface_count():
			if mesh is ArrayMesh and mesh.surface_get_primitive_type(surface) != Mesh.PRIMITIVE_TRIANGLES:
				continue
			sources.append({"mesh": mesh, "surface": surface, "matrices": matrices, "xf": xf,
				"material": instance.get_active_material(surface)})
	return {"pool": pool, "rng": rng, "sources": sources, "source": 0, "load": {}, "body": [[]],
		"body_bounds": Bounds.new(), "pieces": [], "bounds": [], "split": {}, "attempts": 0,
		"stage": "gather", "build": {}, "fragments": [], "done": false, "cap_triangles": 0}


## One matrix per skin bind for the current pose. Empty means unskinned.
static func _binds(instance: MeshInstance3D) -> Array:
	var out: Array = []
	var node: Node = instance.get_node_or_null(instance.skeleton)
	if node == null:
		node = instance.get_parent()
	var skeleton := node as Skeleton3D
	var skin: Skin = instance.skin
	if skin == null or skeleton == null:
		return out
	for i in skin.get_bind_count():
		var bone: int = skin.get_bind_bone(i)
		if bone < 0:
			bone = skeleton.find_bone(skin.get_bind_name(i))
		out.append(skeleton.get_bone_global_pose(bone) * skin.get_bind_pose(i) if bone >= 0 else Transform3D.IDENTITY)
	return out


## Runs units until the budget is spent; overshoot is at most one unit.
static func step(job: Dictionary, budget_usec: int) -> bool:
	var started := Time.get_ticks_usec()
	while not job["done"]:
		match job["stage"]:
			"gather":
				_gather(job)
			"cut":
				_cut(job)
			_:
				_build(job)
		if Time.get_ticks_usec() - started >= budget_usec:
			break
	return job["done"]


## 0..1, never decreasing. Stage weights are display estimates, not time estimates.
static func progress(job: Dictionary) -> float:
	if job["done"]:
		return 1.0
	match job["stage"]:
		"gather":
			var part := 0.0
			var load_state: Dictionary = job["load"]
			if not load_state.is_empty():
				var total: int = load_state["arrays"][Mesh.ARRAY_VERTEX].size()
				part = 0.8 * load_state["v"] / maxf(total, 1.0) + 0.2 * load_state["t"] / maxf(load_state["index"].size(), 1.0)
			return 0.4 * (job["source"] + part) / maxf(job["sources"].size(), 1.0)
		"cut":
			return 0.4 + 0.4 * (job["pieces"].size() - 1) / float(TARGET - 1)
		_:
			return 0.8 + 0.2 * job["fragments"].size() / maxf(job["pieces"].size(), 1.0)


static func _gather(job: Dictionary) -> void:
	var pool: Pool = job["pool"]
	var load_state: Dictionary = job["load"]
	if load_state.is_empty():
		if job["source"] >= job["sources"].size():
			if job["body"].size() < 2:
				job["done"] = true  # No geometry: no fragments (never substituted by proxies).
				return
			job["pieces"] = [job["body"]]
			job["bounds"] = [job["body_bounds"]]
			job["stage"] = "cut"
			return
		var info: Dictionary = job["sources"][job["source"]]
		var arrays: Array = info["mesh"].surface_get_arrays(info["surface"])
		var count: int = arrays[Mesh.ARRAY_VERTEX].size()
		var index = arrays[Mesh.ARRAY_INDEX]
		if index == null or index.size() == 0:
			index = range(count)
		var per := 0
		if not info["matrices"].is_empty() and arrays[Mesh.ARRAY_BONES] != null and arrays[Mesh.ARRAY_WEIGHTS] != null:
			per = int(arrays[Mesh.ARRAY_BONES].size() / maxi(count, 1))
		pool.groups.append({"material": info["material"], "uv": arrays[Mesh.ARRAY_TEX_UV] != null,
			"color": arrays[Mesh.ARRAY_COLOR] != null, "tangent": arrays[Mesh.ARRAY_TANGENT] != null})
		job["body"].append([])
		job["load"] = {"arrays": arrays, "index": index, "per": per, "base": pool.pos.size(), "v": 0, "t": 0}
		return
	var src: Dictionary = job["sources"][job["source"]]
	var data: Array = load_state["arrays"]
	var vertices: PackedVector3Array = data[Mesh.ARRAY_VERTEX]
	var v: int = load_state["v"]
	if v < vertices.size():
		var end := mini(v + CHUNK, vertices.size())
		var per: int = load_state["per"]
		var matrices: Array = src["matrices"]
		for i in range(v, end):
			var skin := Transform3D.IDENTITY
			if per > 0:
				var bones: PackedInt32Array = data[Mesh.ARRAY_BONES]
				var weights: PackedFloat32Array = data[Mesh.ARRAY_WEIGHTS]
				var x := Vector3.ZERO
				var y := Vector3.ZERO
				var z := Vector3.ZERO
				var o := Vector3.ZERO
				var total := 0.0
				for k in per:
					var weight: float = weights[i * per + k]
					var bone: int = bones[i * per + k]
					if weight <= 0.0 or bone >= matrices.size():
						continue
					var m: Transform3D = matrices[bone]
					x += m.basis.x * weight
					y += m.basis.y * weight
					z += m.basis.z * weight
					o += m.origin * weight
					total += weight
				if total > 0.0001:
					skin = Transform3D(Basis(x / total, y / total, z / total), o / total)
			var xf: Transform3D = src["xf"] * skin
			var normal := Vector3.UP
			if data[Mesh.ARRAY_NORMAL] != null:
				normal = (xf.basis * data[Mesh.ARRAY_NORMAL][i]).normalized()
			var tangent := Vector3.RIGHT
			var sign_w := 1.0
			if data[Mesh.ARRAY_TANGENT] != null:
				var t: PackedFloat32Array = data[Mesh.ARRAY_TANGENT]
				tangent = (xf.basis * Vector3(t[i * 4], t[i * 4 + 1], t[i * 4 + 2])).normalized()
				sign_w = t[i * 4 + 3]
			var uv := Vector2.ZERO
			if data[Mesh.ARRAY_TEX_UV] != null:
				uv = data[Mesh.ARRAY_TEX_UV][i]
			var color := Color.WHITE
			if data[Mesh.ARRAY_COLOR] != null:
				color = data[Mesh.ARRAY_COLOR][i]
			pool.add(xf * vertices[i], normal, uv, color, tangent, sign_w)
		load_state["v"] = end
		return
	var indices = load_state["index"]
	var t_at: int = load_state["t"]
	var stop := mini(t_at + CHUNK * 3, indices.size() - indices.size() % 3)
	var list: Array = job["body"][job["body"].size() - 1]
	var bounds: Bounds = job["body_bounds"]
	for i in range(t_at, stop):
		var id: int = int(load_state["base"]) + int(indices[i])
		list.append(id)
		bounds.add(pool.pos[id])
	load_state["t"] = stop
	if stop >= indices.size() - indices.size() % 3:
		job["load"] = {}
		job["source"] += 1


static func _triangle_count(piece: Array) -> int:
	var total := 0
	for list in piece:
		total += list.size() / 3
	return total


static func _put(pool: Pool, list: Array, bounds: Bounds, ids: Array) -> void:
	for id in ids:
		list.append(id)
		bounds.add(pool.pos[id])


## Splits the piece with the longest extent: plane choice, triangles, caps, commit.
static func _cut(job: Dictionary) -> void:
	var pool: Pool = job["pool"]
	var rng: RandomNumberGenerator = job["rng"]
	var pieces: Array = job["pieces"]
	var split: Dictionary = job["split"]
	if split.is_empty():
		if pieces.size() >= TARGET or job["attempts"] >= MAX_ATTEMPTS:
			job["stage"] = "build"
			if pieces.size() < MIN_FRAGMENTS:
				push_warning("fracture: only %d fragments" % pieces.size())
			return
		job["attempts"] += 1
		var chosen := 0
		var best := -1.0
		var chosen_box := AABB()
		for i in pieces.size():
			var box: AABB = job["bounds"][i].box
			# Jitter lets another piece win after a rejected plane.
			var score: float = box.size.length() * rng.randf_range(0.85, 1.15)
			if score > best:
				best = score
				chosen = i
				chosen_box = box
		var axis := chosen_box.size.max_axis_index()
		var normal := Vector3.ZERO
		normal[axis] = 1.0
		normal = (normal + Vector3(rng.randf_range(-0.4, 0.4), rng.randf_range(-0.4, 0.4), rng.randf_range(-0.4, 0.4))).normalized()
		var origin := chosen_box.get_center()
		origin[axis] += chosen_box.size[axis] * rng.randf_range(-0.12, 0.12)
		var front: Array = []
		var back: Array = []
		for g in pool.groups.size():
			front.append([])
			back.append([])
		job["split"] = {"piece": chosen, "origin": origin, "normal": normal, "front": front, "back": back,
			"front_bounds": Bounds.new(), "back_bounds": Bounds.new(),
			"segments": [], "edges": {}, "g": 0, "t": 0, "caps": null, "cap_at": 0}
		return
	if split["caps"] != null:
		_cap_split(job)
		return
	var source: Array = pieces[split["piece"]]
	var g: int = split["g"]
	if g >= source.size():
		# Reject slivers; the source piece stays and another plane is tried.
		if mini(_triangle_count(split["front"]), _triangle_count(split["back"])) < 8:
			job["split"] = {}
		else:
			split["caps"] = Caps.new(split["segments"], split["origin"], split["normal"])
		return
	var list: Array = source[g]
	var t: int = split["t"]
	var end := mini(t + CHUNK * 3, list.size())
	var o: Vector3 = split["origin"]
	var n: Vector3 = split["normal"]
	var edges: Dictionary = split["edges"]
	var front_list: Array = split["front"][g]
	var back_list: Array = split["back"][g]
	var front_bounds: Bounds = split["front_bounds"]
	var back_bounds: Bounds = split["back_bounds"]
	for i in range(t, end, 3):
		var tri := [list[i], list[i + 1], list[i + 2]]
		var d := [(pool.pos[tri[0]] - o).dot(n), (pool.pos[tri[1]] - o).dot(n), (pool.pos[tri[2]] - o).dot(n)]
		if d[0] >= 0.0 and d[1] >= 0.0 and d[2] >= 0.0:
			_put(pool, front_list, front_bounds, tri)
		elif d[0] < 0.0 and d[1] < 0.0 and d[2] < 0.0:
			_put(pool, back_list, back_bounds, tri)
		else:
			var a: Array = []
			var b: Array = []
			var ends: Array = []
			for k in 3:
				var j := (k + 1) % 3
				var inside: bool = d[k] >= 0.0
				(a if inside else b).append(tri[k])
				if inside != (d[j] >= 0.0):
					var key := Vector2i(mini(tri[k], tri[j]), maxi(tri[k], tri[j]))
					if not edges.has(key):
						edges[key] = pool.cut(tri[k], tri[j], o, n)
					var x: int = edges[key]
					a.append(x)
					b.append(x)
					ends.append(pool.pos[x])
			for k in range(1, a.size() - 1):
				_put(pool, front_list, front_bounds, [a[0], a[k], a[k + 1]])
			for k in range(1, b.size() - 1):
				_put(pool, back_list, back_bounds, [b[0], b[k], b[k + 1]])
			if ends.size() == 2:
				split["segments"].append_array(ends)
	split["t"] = end
	if end >= list.size():
		split["g"] = g + 1
		split["t"] = 0


## Builds the cut loops, adds both cap faces in chunks, then replaces the source piece.
static func _cap_split(job: Dictionary) -> void:
	var pool: Pool = job["pool"]
	var split: Dictionary = job["split"]
	var caps: Caps = split["caps"]
	if split["cap_at"] == 0 and not caps.step():
		return
	var front: Array = split["front"]
	var back: Array = split["back"]
	var normal: Vector3 = split["normal"]
	var at: int = split["cap_at"]
	var end := mini(at + CHUNK * 3, caps.out.size())
	for i in range(at, end, 3):
		_add_cap(pool, front[0], split["front_bounds"], caps.out[i], caps.out[i + 1], caps.out[i + 2], -normal)
		_add_cap(pool, back[0], split["back_bounds"], caps.out[i], caps.out[i + 1], caps.out[i + 2], normal)
	split["cap_at"] = end
	if end < caps.out.size():
		return
	var piece: int = split["piece"]
	job["pieces"][piece] = front
	job["pieces"].append(back)
	job["bounds"][piece] = split["front_bounds"]
	job["bounds"].append(split["back_bounds"])
	job["split"] = {}


static func _add_cap(pool: Pool, list: Array, bounds: Bounds, a: Vector3, b: Vector3, c: Vector3, outward: Vector3) -> void:
	# Godot front faces are clockwise.
	if (c - a).cross(b - a).dot(outward) < 0.0:
		var swap := b
		b = c
		c = swap
	for p in [a, b, c]:
		list.append(pool.add(p, outward, Vector2.ZERO, Color.WHITE, Vector3.RIGHT, 1.0))
		bounds.add(p)


## Assembles fragment meshes, CHUNK triangles per call. Vertices are relative to the fragment centre.
static func _build(job: Dictionary) -> void:
	var pool: Pool = job["pool"]
	var at: int = job["fragments"].size()
	if at >= job["pieces"].size():
		job["done"] = true
		job["pool"] = null
		job["pieces"] = []
		job["bounds"] = []
		job["body"] = []
		job["sources"] = []
		return
	var piece: Array = job["pieces"][at]
	var center: Vector3 = job["bounds"][at].box.get_center()
	var build: Dictionary = job["build"]
	if build.is_empty():
		build = {"mesh": ArrayMesh.new(), "points": PackedVector3Array(), "g": 0, "i": 0, "surface": Surface.new()}
		job["build"] = build
	var g: int = build["g"]
	if g >= piece.size():
		job["fragments"].append({"mesh": build["mesh"], "center": center, "points": build["points"]})
		job["build"] = {}
		return
	var list: Array = piece[g]
	var surface: Surface = build["surface"]
	var from: int = build["i"]
	var end := mini(from + CHUNK * 3, list.size())
	for k in range(from, end):
		var i: int = list[k]
		if not surface.remap.has(i):
			surface.remap[i] = surface.vertex.size()
			surface.vertex.append(pool.pos[i] - center)
			surface.normal.append(pool.nrm[i])
			surface.uv.append(pool.uv[i])
			surface.color.append(pool.col[i])
			for c in 4:
				surface.tangent.append(pool.tng[i * 4 + c])
		surface.index.append(surface.remap[i])
	build["i"] = end
	if end < list.size():
		return
	if not list.is_empty():
		var group: Dictionary = pool.groups[g]
		var mesh: ArrayMesh = build["mesh"]
		var arrays: Array = []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = surface.vertex
		arrays[Mesh.ARRAY_NORMAL] = surface.normal
		arrays[Mesh.ARRAY_INDEX] = surface.index
		if group["uv"]:
			arrays[Mesh.ARRAY_TEX_UV] = surface.uv
		if group["color"]:
			arrays[Mesh.ARRAY_COLOR] = surface.color
		if group["tangent"]:
			arrays[Mesh.ARRAY_TANGENT] = surface.tangent
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		mesh.surface_set_material(mesh.get_surface_count() - 1, group["material"])
		if g == 0:
			job["cap_triangles"] += surface.index.size() / 3
		var points: PackedVector3Array = build["points"]
		var stride := maxi(surface.vertex.size() / 24, 1)
		for i in range(0, surface.vertex.size(), stride):
			points.append(surface.vertex[i])
		build["points"] = points
	build["g"] = g + 1
	build["i"] = 0
	build["surface"] = Surface.new()
