extends Node3D
## A visible fighter built from one attached GLB. Model space: +X forward, +Y up.
## Skeleton normalization and limb aiming are adapted from fighter/scripts/rig.gd.

const LIMBS := {
	"L_Upperarm": "L_Forearm", "R_Upperarm": "R_Forearm", "L_Forearm": "L_Hand", "R_Forearm": "R_Hand",
	"L_Thigh": "L_Calf", "R_Thigh": "R_Calf"}
const ORDER := ["L_Upperarm", "L_Forearm", "R_Upperarm", "R_Forearm", "L_Thigh", "R_Thigh"]

var model_path := ""
var yaw: Node3D
var body: Node3D
var skeleton: Skeleton3D
var skel_basis := Basis.IDENTITY
var meshes: Array = []
var flash_material: StandardMaterial3D
var from := Vector3.ZERO
var target := Vector3.ZERO
var travel_t := 1.0
var travel_time := 0.25
var strike_t := 0.0
var hurt_t := 0.0
var pose := "idle"  # idle, windup, down, win
var clock := 0.0


func setup(path: String, height: float, color: Color, square: bool, title: String, font: Font) -> void:
	model_path = path
	yaw = Node3D.new()
	body = Node3D.new()
	add_child(yaw)
	yaw.add_child(body)
	var model := _load_model(path)
	if model == null:
		push_error("Could not load fighter model " + path)
	else:
		_attach(model, height)
		print("pawn model bound: ", title, " <- ", path)
	_marker(color, square)
	var label := Label3D.new()
	label.text = ("■ " if square else "● ") + title
	label.font = font
	# Narrow enough that names one column apart stay clear at equal height; rows then
	# separate front-to-back neighbours. Raising one name breaks the latter.
	label.font_size = 36
	label.outline_size = 12
	label.pixel_size = 0.005
	label.modulate = color
	label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	label.no_depth_test = true
	label.render_priority = 3
	label.outline_render_priority = 2
	label.position.y = height + 0.28
	# A floating name draws over the clues of the row behind in both modes, so it is never shown.
	# The node stays for the name spacing checks; the side panel and floor marker identify fighters.
	label.visible = false
	add_child(label)


## Uses the imported scene; parses the same GLB directly if the editor has not imported it.
func _load_model(path: String) -> Node3D:
	if ResourceLoader.exists(path):
		var scene := load(path) as PackedScene
		if scene != null:
			return scene.instantiate() as Node3D
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	if document.append_from_file(path, state) != OK:
		return null
	return document.generate_scene(state) as Node3D


func _attach(model: Node3D, height: float) -> void:
	var scaler := Node3D.new()
	var offset := Node3D.new()
	body.add_child(scaler)
	scaler.add_child(offset)
	offset.add_child(model)
	meshes = model.find_children("*", "MeshInstance3D", true, false)
	var found := model.find_children("*", "Skeleton3D", true, false)
	var low := INF
	var high := -INF
	var hip := Vector3.ZERO
	if not found.is_empty():
		skeleton = found[0]
		var skel_xf := _relative(skeleton, offset)
		skel_basis = skel_xf.basis.orthonormalized()
		for i in skeleton.get_bone_count():
			var y: float = (skel_xf * skeleton.get_bone_global_rest(i).origin).y
			low = minf(low, y)
			high = maxf(high, y)
		var hip_index := skeleton.find_bone("Hip")
		if hip_index >= 0:
			hip = skel_xf * skeleton.get_bone_global_rest(hip_index).origin
	var mesh_low := INF
	var mesh_high := -INF
	for mesh in meshes:
		var box: AABB = _relative(mesh, offset) * mesh.get_aabb()
		mesh_low = minf(mesh_low, box.position.y)
		mesh_high = maxf(mesh_high, box.end.y)
	# Stray vertices can inflate mesh bounds, so they must roughly agree with the bones.
	var bone_height := high - low
	if skeleton == null or (mesh_high - mesh_low > bone_height * 0.7 and mesh_high - mesh_low < bone_height * 2.0):
		low = mesh_low
		high = mesh_high
	scaler.scale = Vector3.ONE * (height / maxf(high - low, 0.01))
	offset.position = Vector3(-hip.x, -low, -hip.z)
	flash_material = StandardMaterial3D.new()
	flash_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	flash_material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	flash_material.albedo_color = Color(1.0, 0.15, 0.1, 0.65)


func _relative(node: Node3D, stop: Node) -> Transform3D:
	var xf := Transform3D.IDENTITY
	var walk: Node = node
	while walk != null and walk != stop:
		if walk is Node3D:
			xf = walk.transform * xf
		walk = walk.get_parent()
	return xf


func _marker(color: Color, square: bool) -> void:
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	if square:
		for i in 4:
			var bar := MeshInstance3D.new()
			var box := BoxMesh.new()
			box.size = Vector3(0.86, 0.04, 0.07)
			bar.mesh = box
			bar.material_override = material
			bar.rotation.y = PI * 0.5 * i
			bar.position = Vector3(0, 0.05, 0.4).rotated(Vector3.UP, PI * 0.5 * i)
			add_child(bar)
	else:
		var ring := MeshInstance3D.new()
		var torus := TorusMesh.new()
		torus.inner_radius = 0.38
		torus.outer_radius = 0.46
		ring.mesh = torus
		ring.material_override = material
		ring.position.y = 0.05
		add_child(ring)


func face(direction: Vector3) -> void:
	if direction.length() > 0.01:
		yaw.rotation.y = atan2(-direction.z, direction.x)


func place(spot: Vector3, direction: Vector3) -> void:
	position = spot
	from = spot
	target = spot
	travel_t = 1.0
	strike_t = 0.0
	hurt_t = 0.0
	pose = "idle"
	body.position = Vector3.ZERO
	body.rotation = Vector3.ZERO
	body.scale = Vector3.ONE
	face(direction)
	_flash(false)


func travel(spot: Vector3, duration: float) -> void:
	from = position
	target = spot
	travel_time = duration
	travel_t = 0.0


func strike() -> void:
	strike_t = 0.35


func hurt() -> void:
	hurt_t = 0.6


func _flash(on: bool) -> void:
	for mesh in meshes:
		mesh.material_overlay = flash_material if on else null


func _process(delta: float) -> void:
	clock += delta
	travel_t = minf(travel_t + delta / travel_time, 1.0)
	strike_t = maxf(strike_t - delta, 0.0)
	hurt_t = maxf(hurt_t - delta, 0.0)
	position = from.lerp(target, smoothstep(0.0, 1.0, travel_t))
	var walking := travel_t < 1.0
	if walking:
		position.y = sin(travel_t * PI) * 0.22
	var lunge := sin((1.0 - strike_t / 0.35) * PI) if strike_t > 0.0 else 0.0
	body.position = yaw_forward_local() * lunge * 0.35
	var shake := sin(clock * 55.0) * 0.09 * hurt_t
	body.position.z += shake
	body.scale = Vector3(1.0 + hurt_t * 0.25, 1.0 - hurt_t * 0.3, 1.0 + hurt_t * 0.25)
	# Positive Z rotation tips the head backward (-X).
	var lean := 0.0
	if pose == "down":
		lean = 1.45
	elif hurt_t > 0.0:
		lean = hurt_t * 0.8
	elif pose == "windup":
		lean = 0.25
	elif lunge > 0.0:
		lean = -0.3 * lunge
	body.rotation.z = lerpf(body.rotation.z, lean, minf(delta * 14.0, 1.0))
	if pose == "down":
		body.position.y = 0.18
	_flash(hurt_t > 0.0 and fmod(hurt_t, 0.2) > 0.08)
	_pose_limbs(walking, lunge)


func yaw_forward_local() -> Vector3:
	return Vector3.RIGHT  # body is a child of yaw, so +X is already forward.


func _pose_limbs(walking: bool, lunge: float) -> void:
	if skeleton == null:
		return
	var swing := sin(travel_t * TAU) * 0.55 if walking else 0.0
	var dirs := {
		"L_Upperarm": Vector3(-swing * 0.6, -1.0, -0.3), "R_Upperarm": Vector3(swing * 0.6, -1.0, 0.3),
		"L_Forearm": Vector3(0.5, -0.7, -0.1), "R_Forearm": Vector3(0.5, -0.7, 0.1),
		"L_Thigh": Vector3(swing, -1.0, -0.05), "R_Thigh": Vector3(-swing, -1.0, 0.05)}
	if pose == "windup":
		dirs["R_Upperarm"] = Vector3(-0.8, 0.2, 0.4)
		dirs["R_Forearm"] = Vector3(0.2, 1.0, 0.1)
	elif pose == "win":
		dirs["R_Upperarm"] = Vector3(0.1, 1.0, 0.4)
		dirs["R_Forearm"] = Vector3(0.0, 1.0, 0.1)
	if lunge > 0.3:
		for side in ["L", "R"]:
			var z := -0.15 if side == "L" else 0.15
			dirs[side + "_Upperarm"] = Vector3(1.0, 0.0, z)
			dirs[side + "_Forearm"] = Vector3(1.0, 0.1, 0.0)
	for bone_name in ORDER:
		var index := skeleton.find_bone(bone_name)
		var child := skeleton.find_bone(LIMBS[bone_name])
		if index < 0 or child < 0:
			continue
		var rest := skeleton.get_bone_global_rest(index)
		var rest_dir := (skeleton.get_bone_global_rest(child).origin - rest.origin).normalized()
		var wanted: Vector3 = (skel_basis.inverse() * (dirs[bone_name] as Vector3)).normalized()
		var parent := skeleton.get_bone_parent(index)
		var parent_pose := Quaternion.IDENTITY
		if parent >= 0:
			parent_pose = skeleton.get_bone_global_pose(parent).basis.get_rotation_quaternion()
		var local := parent_pose.inverse() * Quaternion(rest_dir, wanted) * rest.basis.get_rotation_quaternion()
		skeleton.set_bone_pose_rotation(index, local.normalized())
