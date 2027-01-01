extends RefCounted
## Cap triangulation for mesh_slicer.gd: plane segments -> loops -> triangles.
## Winding of the returned triangles is arbitrary; the caller orients each side.

const WELD = 0.0005
const GAP = 0.04

static func plane_axis(normal: Vector3) -> Vector3:
	var helper: Vector3 = Vector3.UP if absf(normal.y) < 0.9 else Vector3.RIGHT
	return normal.cross(helper).normalized()

## `segments` holds point pairs. Returns 3 points per triangle, all on the plane.
static func triangles(segments: PackedVector3Array, origin: Vector3, normal: Vector3) -> PackedVector3Array:
	var out = PackedVector3Array()
	for loop in _loops(segments):
		_fill(loop, origin, normal, out)
	return out

## Welds endpoints, walks each edge once and returns closed (or safely closable) loops.
static func _loops(segments: PackedVector3Array) -> Array:
	var ids = {}
	var points = PackedVector3Array()
	var links: Array = [] # node -> {neighbour: true}, unused edges only
	for i in range(0, segments.size() - 1, 2):
		var ends = [0, 0]
		for k in 2:
			var key = Vector3i((segments[i + k] / WELD).round())
			if not ids.has(key):
				ids[key] = points.size()
				points.append(segments[i + k])
				links.append({})
			ends[k] = ids[key]
		if ends[0] != ends[1]:
			links[ends[0]][ends[1]] = true
			links[ends[1]][ends[0]] = true

	# Open chain ends (odd degree) are walked first so chains come out whole.
	var starts: Array = []
	for i in links.size():
		if links[i].size() % 2 == 1:
			starts.append(i)
	for i in links.size():
		starts.append(i)

	var loops: Array = []
	var open: Array = []
	for start in starts:
		while not links[start].is_empty():
			var chain: Array = [points[start]]
			var node: int = start
			# Every step erases one edge, so the walk always ends.
			while not links[node].is_empty():
				var next: int = links[node].keys()[0]
				links[node].erase(next)
				links[next].erase(node)
				node = next
				if node == start:
					break
				chain.append(points[node])
			if node == start:
				loops.append(chain)
			else:
				open.append(chain)

	# Join open chains across small gaps. Each pass removes one chain from `open`.
	while not open.is_empty():
		var chain: Array = open.pop_back()
		var tail: Vector3 = chain[chain.size() - 1]
		var match_index = -1
		var reverse = false
		var nearest: float = minf(GAP, tail.distance_to(chain[0]))
		for i in open.size():
			var head_distance: float = tail.distance_to(open[i][0])
			var end_distance: float = tail.distance_to(open[i][open[i].size() - 1])
			if minf(head_distance, end_distance) < nearest:
				nearest = minf(head_distance, end_distance)
				match_index = i
				reverse = end_distance < head_distance
		if match_index >= 0:
			var other: Array = open[match_index]
			if reverse:
				other.reverse()
			open.remove_at(match_index)
			chain.append_array(other)
			open.append(chain)
			continue
		# No neighbour: close it if the gap is short compared with the chain, else skip.
		var length = 0.0
		for i in range(1, chain.size()):
			length += chain[i].distance_to(chain[i - 1])
		var gap: float = tail.distance_to(chain[0])
		if gap <= GAP or gap <= length * 0.5:
			loops.append(chain)
	return loops

static func _fill(loop: Array, origin: Vector3, normal: Vector3, out: PackedVector3Array) -> void:
	var u: Vector3 = plane_axis(normal)
	var v: Vector3 = normal.cross(u)
	var flat = PackedVector2Array()
	var solid = PackedVector3Array()
	for p in loop:
		var q: Vector3 = p - normal * (p - origin).dot(normal)
		var point = Vector2(q.dot(u), q.dot(v))
		if flat.is_empty() or flat[flat.size() - 1].distance_to(point) > WELD:
			flat.append(point)
			solid.append(q)
	if flat.size() > 1 and flat[0].distance_to(flat[flat.size() - 1]) <= WELD:
		flat.resize(flat.size() - 1)
		solid.resize(solid.size() - 1)
	if flat.size() < 3:
		return
	var index: PackedInt32Array = Geometry2D.triangulate_polygon(flat)
	if not index.is_empty():
		for i in index:
			out.append(solid[i])
		return
	# Fallback for self-touching loops: fan around the centroid.
	var center = Vector3.ZERO
	for p in solid:
		center += p
	center /= float(solid.size())
	for i in solid.size():
		var a: Vector3 = solid[i]
		var b: Vector3 = solid[(i + 1) % solid.size()]
		if (a - center).cross(b - center).length() > 0.0000001:
			out.append(center)
			out.append(a)
			out.append(b)
