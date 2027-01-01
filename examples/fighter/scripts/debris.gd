extends Node3D
## Shows the slicer's fragments and moves them until they rest on the floor (y = 0).
## Advanced only by update(), so pause and slow motion follow the match's own timing.

const Fighter = preload("res://scripts/fighter.gd")
const GRAVITY = 9.8
const SETTLE_TIME = 3.0  # Simulation seconds after which a piece is put down regardless.
const LUNA_CLEAR = 0.45  # Fragment centers are kept this far (horizontally) from Luna.

var pieces: Array = []  # {node, vertices, points, radius, velocity, spin_axis, spin, age, done}
var avoid = true  # Keep pieces away from the point given to update().

## Creates one node per fragment. Returns false, leaving nothing behind, if any is unusable.
func spawn(fragments: Array, push: Vector3, seed_value: int = 20270102, avoid_point: bool = true) -> bool:
	clear()
	avoid = avoid_point
	var center = Vector3.ZERO
	for f in fragments:
		center += f["position"] / float(fragments.size())
	var rng = RandomNumberGenerator.new()
	rng.seed = seed_value
	for f in fragments:
		var mesh: ArrayMesh = f["mesh"]
		var vertices = PackedVector3Array()
		if mesh != null:
			for surface in mesh.get_surface_count():
				vertices.append_array(mesh.surface_get_arrays(surface)[Mesh.ARRAY_VERTEX])
		if vertices.is_empty():
			clear()
			return false
		var radius = 0.0
		for p in vertices:
			radius = max(radius, p.length())
		var points: PackedVector3Array = f.get("points", PackedVector3Array())
		if points.is_empty():
			points = vertices
		var node = MeshInstance3D.new()
		node.mesh = mesh
		node.position = f["position"]
		add_child(node)
		var out: Vector3 = node.position - center
		out = out.normalized() if out.length() > 0.01 else Vector3.UP
		var velocity = out * rng.randf_range(1.0, 2.2) + push * rng.randf_range(0.6, 1.8)
		velocity.y += rng.randf_range(1.0, 2.6)
		var spin_axis = Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1))
		spin_axis = spin_axis.normalized() if spin_axis.length() > 0.01 else Vector3.RIGHT
		var piece = {"node": node, "vertices": vertices, "points": points, "radius": radius,
			"velocity": velocity, "spin_axis": spin_axis, "spin": rng.randf_range(3.0, 9.0),
			"age": 0.0, "done": false}
		_keep_inside(piece)
		node.position.y = max(node.position.y, -_lowest(piece, "vertices"))
		pieces.append(piece)
	return not pieces.is_empty()

func clear() -> void:
	pieces.clear()
	for child in get_children():
		remove_child(child)
		child.queue_free()

## luna_position is where Luna stands now; pieces are pushed out of a circle around her.
func update(delta: float, luna_position: Vector3) -> void:
	for piece in pieces:
		if piece["done"]:
			continue
		var node: MeshInstance3D = piece["node"]
		var velocity: Vector3 = piece["velocity"]
		piece["age"] += delta
		velocity.y -= GRAVITY * delta
		node.position += velocity * delta
		node.basis = (Basis(piece["spin_axis"], piece["spin"] * delta) * node.basis).orthonormalized()
		var pushed: bool = _keep_clear(piece, luna_position) if avoid else _keep_inside(piece)
		if pushed:
			velocity.x = 0.0
			velocity.z = 0.0
		var touching = false
		# Support points are enough while moving; every vertex is scanned only when settling.
		if node.position.y < piece["radius"]:
			var low = _lowest(piece, "points")
			if node.position.y + low <= 0.0:
				touching = true
				node.position.y = -low
				if velocity.y < 0.0:
					velocity.y = -velocity.y * 0.25
					if velocity.y < 0.5:
						velocity.y = 0.0
				velocity.x *= 0.7
				velocity.z *= 0.7
				piece["spin"] *= 0.6
		piece["velocity"] = velocity
		var calm: bool = touching and velocity.length() < 0.15 and piece["spin"] < 0.3
		if calm or piece["age"] >= SETTLE_TIME:
			node.position.y = -_lowest(piece, "vertices")
			piece["done"] = true

## Height of the lowest of the piece's "points" or "vertices" relative to the node origin
## under its current rotation.
func _lowest(piece: Dictionary, key: String) -> float:
	var b: Basis = piece["node"].basis
	var row = Vector3(b.x.y, b.y.y, b.z.y)
	var low = INF
	for p in piece[key]:
		low = min(low, row.dot(p))
	return low

## Holds the piece's center within the fighters' arena. Returns true if it had to.
func _keep_inside(piece: Dictionary) -> bool:
	var node: MeshInstance3D = piece["node"]
	var flat = Vector2(node.position.x, node.position.z)
	if flat.length() <= Fighter.ARENA_LIMIT:
		return false
	flat = flat.limit_length(Fighter.ARENA_LIMIT)
	node.position = Vector3(flat.x, node.position.y, flat.y)
	return true

## Pushes the piece's center out of Luna's circle and keeps it in the arena.
## Returns true if it had to move the piece.
func _keep_clear(piece: Dictionary, luna_position: Vector3) -> bool:
	var node: MeshInstance3D = piece["node"]
	var luna = Vector2(luna_position.x, luna_position.z)
	var flat = Vector2(node.position.x, node.position.z)
	var moved = false
	if flat.distance_to(luna) < LUNA_CLEAR:
		var away: Vector2 = flat - luna
		away = away.normalized() if away.length() > 0.001 else Vector2.RIGHT
		flat = luna + away * LUNA_CLEAR
		node.position = Vector3(flat.x, node.position.y, flat.y)
		moved = true
	if _keep_inside(piece):
		moved = true
		flat = Vector2(node.position.x, node.position.z)
		# Luna at the arena edge: the clamp can lead back into her circle, so go inward.
		if flat.distance_to(luna) < LUNA_CLEAR:
			flat = luna - luna.normalized() * LUNA_CLEAR
			node.position = Vector3(flat.x, node.position.y, flat.y)
	return moved
