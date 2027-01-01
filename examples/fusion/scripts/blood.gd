extends Node3D
## Mine-hit spray and board stains. Advanced only by update(); no timers, tweens or RNG,
## so clear() cancels everything at once.

const MAX_DROPS := 24
const MAX_STAINS := 16   # Two fatal victims x PER_HIT, so fatal marks always fit.
const PER_HIT := 8       # 3 at the impact, up to 5 beside settled shards.
const RADIUS := 0.07
const SAFE_X := 0.27     # Clue/flag glyphs span about +-0.15 around the tile centre line.
const EDGE_X := 0.38
const DROP_LIFE := 0.5
const FADE := 4.0
const ALPHA := 0.85

var drops: Array = []
var stains: Array = []   # Oldest first.


## Board position of a stain near p: inside p's tile (clamped to the ring), beside the clue.
static func safe_spot(p: Vector3) -> Vector3:
	var cx := clampf(roundf(p.x), -3.0, 3.0)
	var cz := clampf(roundf(p.z), -3.0, 3.0)
	var dx := p.x - cx
	var side := -1.0 if dx < 0.0 else 1.0
	return Vector3(cx + side * clampf(absf(dx), SAFE_X, EDGE_X), 0.006, cz + clampf(p.z - cz, -EDGE_X, EDGE_X))


func burst(victim: Node3D, spot: Vector3, fatal: bool, impact: int) -> void:
	for i in 12:
		var angle := TAU * i / 12.0
		while drops.size() >= MAX_DROPS:
			drops.pop_front()["node"].queue_free()
		var node := _mesh(0.035, 0.07, Color(0.8, 0.02, 0.04, 1.0))
		node.position = spot + Vector3(0, 0.6, 0)
		drops.append({"node": node, "age": 0.0,
			"velocity": Vector3(cos(angle) * (0.8 + 0.3 * (i % 3)), 1.2 + 0.4 * (i % 2), sin(angle) * (0.8 + 0.3 * (i % 3)))})
	for offset in [Vector3(-0.33, 0, -0.28), Vector3(0.33, 0, -0.05), Vector3(-0.33, 0, 0.25)]:
		_stain(victim, spot + offset, fatal, impact)


## Called with the shards' actual positions when they settle (fatal) or just before the
## survivor is restored; that impact's marks start fading from this call.
func settle(victim: Node3D, points: Array, fatal: bool, impact: int) -> void:
	var step := maxi(points.size() / (PER_HIT - 3), 1)
	for i in mini(points.size() / step, PER_HIT - 3):
		_stain(victim, points[i * step], fatal, impact)
	if not fatal:
		for stain in stains:
			if stain["impact"] == impact:
				stain["fading"] = true


func _stain(victim: Node3D, p: Vector3, fatal: bool, impact: int) -> void:
	if stains.size() >= MAX_STAINS:
		var oldest := -1
		for i in stains.size():
			if not stains[i]["fatal"]:
				oldest = i
				break
		if oldest < 0:
			return
		stains[oldest]["node"].queue_free()
		stains.remove_at(oldest)
	var node := _mesh(RADIUS, 0.004, Color(0.6, 0.0, 0.03, ALPHA))
	node.position = safe_spot(p)
	stains.append({"node": node, "victim": victim, "impact": impact, "fatal": fatal, "fading": false, "age": 0.0})


func _mesh(radius: float, height: float, color: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mesh := CylinderMesh.new()
	mesh.top_radius = radius
	mesh.bottom_radius = radius
	mesh.height = height
	mesh.radial_segments = 10
	node.mesh = mesh
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	node.material_override = material
	add_child(node)
	return node


func update(delta: float) -> void:
	for drop in drops.duplicate():
		drop["age"] += delta
		var velocity: Vector3 = drop["velocity"]
		velocity.y -= 9.8 * delta
		drop["velocity"] = velocity
		drop["node"].position += velocity * delta
		if drop["age"] >= DROP_LIFE or drop["node"].position.y <= 0.02:
			drop["node"].queue_free()
			drops.erase(drop)
	for stain in stains.duplicate():
		if not stain["fading"]:
			continue
		stain["age"] += delta
		if stain["age"] >= FADE:
			stain["node"].queue_free()
			stains.erase(stain)
		else:
			stain["node"].material_override.albedo_color.a = ALPHA * (1.0 - stain["age"] / FADE)


func clear() -> void:
	for item in drops + stains:
		item["node"].visible = false
		item["node"].queue_free()
	drops.clear()
	stains.clear()
