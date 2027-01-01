extends Node3D
## Stage shredder: machine visuals and the instant-contact zone test.
## The animation advances only through update(), so pause and reset are exact.

const DIR = Vector3(0.737277, 0.0, -0.675590)  # 317.5 degrees, between two flame pillars
const CENTER = Vector3(0.737277 * 3.45, 0.0, -0.675590 * 3.45)
const RADIUS = 1.15  # Shared by the zone test and the floor ring.

var clock = 0.0
var housing: Node3D
var rollers: Array = []
var saws: Array = []
var ring_material: StandardMaterial3D
var lamp_material: StandardMaterial3D
var lamp: OmniLight3D

func reset() -> void:
	clock = 0.0
	for node in rollers + saws:
		node.rotation = Vector3.ZERO
	_paint(false)

func is_inside(fighter: Node3D) -> bool:
	var gap: Vector3 = fighter.position - CENTER
	return Vector2(gap.x, gap.z).length() <= RADIUS

## Every fighter touching the zone now. The caller leaves the fight on the first non-empty result.
func detect(fighters: Array) -> Array:
	var inside: Array = []
	for fighter in fighters:
		if is_inside(fighter):
			inside.append(fighter)
	return inside

## grinding is true while the machine works on caught fighters.
func update(delta: float, camera_position: Vector3, grinding: bool) -> void:
	clock += delta
	var speed = 14.0 if grinding else 3.0
	for i in rollers.size():
		rollers[i].rotate_object_local(Vector3.RIGHT, delta * speed * (1.0 if i == 0 else -1.0))
	for i in saws.size():
		saws[i].rotate_object_local(Vector3.BACK, delta * speed * (0.6 if i == 0 else -0.6))
	housing.visible = camera_position.dot(DIR) <= 4.4
	_paint(grinding)

## Idle is a bright amber hazard marking; grinding pulses red.
func _paint(alert: bool) -> void:
	var color = Color(1.0, 0.45, 0.02)
	var energy = 1.6
	if alert:
		color = Color(1.0, 0.04, 0.02)
		energy = 2.0 + sin(clock * 14.0) * 1.4
	for material in [ring_material, lamp_material]:
		material.albedo_color = color
		material.emission = color
		material.emission_energy_multiplier = energy
	lamp.light_color = color
	lamp.light_energy = energy if alert else 0.3

func build() -> void:
	var steel = _material(Color(0.32, 0.34, 0.38), 0.35, 0.8)
	var dark = _material(Color(0.03, 0.03, 0.035), 0.9, 0.2)
	var yellow = _material(Color(0.9, 0.65, 0.04), 0.6, 0.1)
	ring_material = _material(Color.WHITE, 0.5, 0.0)
	ring_material.emission_enabled = true
	lamp_material = _material(Color.WHITE, 0.5, 0.0)
	lamp_material.emission_enabled = true

	# Local X runs along the arena edge and local Z points outward.
	var frame = Node3D.new()
	frame.transform = Transform3D(Basis(Vector3.UP.cross(DIR), Vector3.UP, DIR), CENTER)
	add_child(frame)
	var torus = TorusMesh.new()
	torus.inner_radius = RADIUS - 0.04
	torus.outer_radius = RADIUS
	torus.rings = 72
	var ring = _part(frame, torus, ring_material, Vector3(0, 0.01, 0))
	ring.scale = Vector3(1.0, 0.3, 1.0)
	_box(frame, Vector3(1.5, 0.004, 1.1), dark, Vector3(0, 0.002, 0))
	# The floor is solid: rollers sit low so teeth protrude at most about 0.05.
	for side in [-1.0, 1.0]:
		var roller = Node3D.new()
		roller.position = Vector3(0, -0.07, 0.24 * side)
		frame.add_child(roller)
		rollers.append(roller)
		var shaft = CylinderMesh.new()
		shaft.top_radius = 0.085
		shaft.bottom_radius = 0.085
		shaft.height = 1.4
		var body = _part(roller, shaft, steel, Vector3.ZERO)
		body.rotation.z = PI * 0.5
		for i in 9:
			for k in 6:
				var angle = TAU * k / 6.0 + i * 0.5
				var tooth = _box(roller, Vector3(0.05, 0.045, 0.045), steel,
					Vector3(-0.62 + i * 0.155, cos(angle) * 0.09, sin(angle) * 0.09))
				tooth.rotation.x = angle
	for i in 8:
		_box(frame, Vector3(0.025, 0.02, 1.1), steel, Vector3(-0.72 + i * 0.205, 0.035, 0))

	housing = Node3D.new()
	housing.position = Vector3(0, 0, 1.75)
	frame.add_child(housing)
	_box(housing, Vector3(2.1, 1.7, 0.45), dark, Vector3(0, 0.25, 0))
	for i in 10:
		_box(housing, Vector3(0.21, 0.14, 0.47), yellow if i % 2 == 0 else dark, Vector3(-0.945 + i * 0.21, 1.17, 0))
	for side in [-1.0, 1.0]:
		var saw = Node3D.new()
		saw.position = Vector3(0.5 * side, 0.58, -0.27)
		housing.add_child(saw)
		saws.append(saw)
		var disc = CylinderMesh.new()
		disc.top_radius = 0.38
		disc.bottom_radius = 0.38
		disc.height = 0.05
		var plate = _part(saw, disc, steel, Vector3.ZERO)
		plate.rotation.x = PI * 0.5
		for k in 12:
			var angle = TAU * k / 12.0
			var tooth = _box(saw, Vector3(0.1, 0.1, 0.05), steel, Vector3(cos(angle) * 0.4, sin(angle) * 0.4, 0))
			tooth.rotation.z = angle + 0.5
		_box(saw, Vector3(0.12, 0.12, 0.1), yellow, Vector3.ZERO)
	var bulb = SphereMesh.new()
	bulb.radius = 0.09
	bulb.height = 0.18
	_part(housing, bulb, lamp_material, Vector3(0, 1.32, 0))
	lamp = OmniLight3D.new()
	lamp.position = Vector3(0, 1.45, -0.3)
	lamp.omni_range = 4.0
	housing.add_child(lamp)
	_paint(false)

func _material(color: Color, roughness: float, metallic: float) -> StandardMaterial3D:
	var material = StandardMaterial3D.new()
	material.albedo_color = color
	material.roughness = roughness
	material.metallic = metallic
	return material

func _part(parent: Node3D, mesh: Mesh, material: Material, spot: Vector3) -> MeshInstance3D:
	var node = MeshInstance3D.new()
	node.mesh = mesh
	node.material_override = material
	node.position = spot
	parent.add_child(node)
	return node

func _box(parent: Node3D, size: Vector3, material: Material, spot: Vector3) -> MeshInstance3D:
	var mesh = BoxMesh.new()
	mesh.size = size
	return _part(parent, mesh, material, spot)
