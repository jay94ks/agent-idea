extends Node3D
## Circular arena, night lighting, side camera and blood effects. No tweens or timers:
## everything advances through update(), so pause and reset are exact.

const FLAME = Color(1.0, 0.3, 0.1)

var reduced = false
var camera: Camera3D
var flames = []
var drops = []
var marks = []
var shake_power = 0.0
var clock = 0.0
var shot = []  # [position, look_at] while a cinematic shot is active
var look = Vector3(0, 0.95, 0)
var drop_mesh: SphereMesh
var mark_mesh: CylinderMesh

func build() -> void:
	var env = Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.015, 0.02, 0.06)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.25, 0.3, 0.5)
	env.ambient_light_energy = 0.6
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.glow_enabled = true
	var world = WorldEnvironment.new()
	world.environment = env
	add_child(world)
	_sun(Vector3(-48, -30, 0), Color(0.45, 0.6, 1.0), 1.4, true)
	_sun(Vector3(-22, 165, 0), Color(0.6, 0.75, 1.0), 1.1, false)  # rim light from behind
	_cylinder(5.0, 0.4, Vector3(0, -0.2, 0), _material(Color(0.12, 0.12, 0.17), 0.75))
	_cylinder(30.0, 0.2, Vector3(0, -0.7, 0), _material(Color(0.03, 0.03, 0.06), 1.0))
	var ring = MeshInstance3D.new()
	var torus = TorusMesh.new()
	torus.inner_radius = 4.75
	torus.outer_radius = 4.9
	ring.mesh = torus
	ring.material_override = _material(Color(0.6, 0.12, 0.05), 0.5)
	add_child(ring)
	for degrees in [200, 245, 295, 340]:
		var angle = deg_to_rad(degrees)
		var spot = Vector3(cos(angle), 0, sin(angle)) * 5.6
		_cylinder(0.18, 1.4, spot + Vector3(0, 0.5, 0), _material(Color(0.08, 0.05, 0.05), 0.8))
		var fire = _material(FLAME, 1.0)
		fire.emission_enabled = true
		fire.emission = FLAME
		fire.emission_energy_multiplier = 3.0
		_cylinder(0.24, 0.3, spot + Vector3(0, 1.35, 0), fire)
		var lamp = OmniLight3D.new()
		lamp.position = spot + Vector3(0, 1.7, 0)
		lamp.light_color = FLAME
		lamp.omni_range = 9.0
		lamp.shadow_enabled = true
		add_child(lamp)
		flames.append(lamp)
	var moon = MeshInstance3D.new()
	var ball = SphereMesh.new()
	ball.radius = 1.4
	ball.height = 2.8
	moon.mesh = ball
	var glow = _material(Color(0.7, 0.8, 1.0), 1.0)
	glow.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	moon.material_override = glow
	moon.position = Vector3(-9, 7, -20)
	add_child(moon)
	camera = Camera3D.new()
	camera.fov = 40.0
	add_child(camera)
	camera.current = true
	drop_mesh = SphereMesh.new()
	drop_mesh.radius = 0.028
	drop_mesh.height = 0.056
	var blood = _material(Color(0.65, 0.0, 0.015), 0.4)
	blood.emission_enabled = true
	blood.emission = Color(0.25, 0.0, 0.0)
	drop_mesh.material = blood
	mark_mesh = CylinderMesh.new()
	mark_mesh.top_radius = 0.07
	mark_mesh.bottom_radius = 0.07
	mark_mesh.height = 0.006
	mark_mesh.material = _material(Color(0.35, 0.0, 0.01), 0.3)

func _sun(degrees: Vector3, color: Color, energy: float, shadows: bool) -> void:
	var light = DirectionalLight3D.new()
	light.rotation_degrees = degrees
	light.light_color = color
	light.light_energy = energy
	light.shadow_enabled = shadows
	add_child(light)

func _material(color: Color, roughness: float) -> StandardMaterial3D:
	var material = StandardMaterial3D.new()
	material.albedo_color = color
	material.roughness = roughness
	return material

func _cylinder(radius: float, height: float, spot: Vector3, material: Material) -> void:
	var node = MeshInstance3D.new()
	var mesh = CylinderMesh.new()
	mesh.top_radius = radius
	mesh.bottom_radius = radius
	mesh.height = height
	mesh.radial_segments = 64
	node.mesh = mesh
	node.material_override = material
	node.position = spot
	add_child(node)

## Blood flies along the direction of the blow.
func spray(point: Vector3, direction: Vector3, count: int) -> void:
	if reduced:
		count = int(count / 4.0)
	for i in count:
		var node = _spawn(drop_mesh, point)
		var velocity = direction * randf_range(1.2, 4.2)
		velocity += Vector3(randf_range(-0.6, 0.6), randf_range(0.2, 2.4), randf_range(-0.6, 0.6))
		drops.append({"node": node, "velocity": velocity})

func _spawn(mesh: Mesh, spot: Vector3) -> MeshInstance3D:
	var node = MeshInstance3D.new()
	node.mesh = mesh
	node.position = spot
	add_child(node)
	return node

func shake(power: float) -> void:
	shake_power = max(shake_power, power * (0.25 if reduced else 1.0))

func reset() -> void:
	for drop in drops:
		drop.node.queue_free()
	for mark in marks:
		mark.queue_free()
	drops.clear()
	marks.clear()
	shake_power = 0.0
	shot = []
	camera.h_offset = 0.0
	camera.v_offset = 0.0

## real drives camera and flames; sim drives blood (scaled by slow motion, 0 while frozen).
func update(real: float, sim: float, left: Vector3, right: Vector3, snap: bool = false) -> void:
	clock += real
	for i in flames.size():
		flames[i].light_energy = 2.4 + sin(clock * 11.0 + i * 2.1) * 0.35
	for i in range(drops.size() - 1, -1, -1):
		var drop = drops[i]
		drop.velocity.y -= 9.8 * sim
		drop.node.position += drop.velocity * sim
		if drop.node.position.y <= 0.012:
			var spot = drop.node.position
			spot.y = 0.004 + randf() * 0.004
			if Vector2(spot.x, spot.z).length() < 5.0:
				var mark = _spawn(mark_mesh, spot)
				mark.rotation.y = atan2(-drop.velocity.z, drop.velocity.x)
				mark.scale = Vector3(randf_range(1.0, 2.4), 1.0, randf_range(0.5, 1.1))
				marks.append(mark)
			drop.node.queue_free()
			drops.remove_at(i)
	while marks.size() > 220:
		marks.pop_front().queue_free()
	var axis = right - left
	axis.y = 0.0
	var span = axis.length()
	axis = axis / span if span > 0.05 else Vector3.RIGHT
	var middle = (left + right) * 0.5
	var goal = middle + axis.cross(Vector3.UP) * clamp(span * 0.9 + 2.5, 4.3, 8.0) + Vector3(0, 1.35, 0)
	var target = middle + Vector3(0, 0.95, 0)
	if not shot.is_empty():
		goal = shot[0]
		target = shot[1]
	var weight = 1.0 if snap else 1.0 - exp(-7.0 * real)
	camera.position = camera.position.lerp(goal, weight)
	look = look.lerp(target, weight)
	camera.look_at(look, Vector3.UP)
	camera.h_offset = randf_range(-1.0, 1.0) * shake_power
	camera.v_offset = randf_range(-1.0, 1.0) * shake_power
	shake_power = move_toward(shake_power, 0.0, real * 0.5)
