extends Node3D
## Loads one GLB fighter, normalizes it and drives its Skeleton3D from cached rests.
## Model space: +X forward, +Y up, -Z left. Node chain: self(yaw) > tilt > scaler > offset > model.

const Skinning = preload("res://scripts/skinning.gd")
const Cleanup = preload("res://scripts/mesh_cleanup.gd")
const Poses = preload("res://scripts/poses.gd")
const LIMBS = {
	"L_Upperarm": "L_Forearm", "L_Forearm": "L_Hand", "R_Upperarm": "R_Forearm", "R_Forearm": "R_Hand",
	"L_Thigh": "L_Calf", "L_Calf": "L_Foot", "R_Thigh": "R_Calf", "R_Calf": "R_Foot"}
# Parent-first order.
const ORDER = ["Hip", "Spine02", "Head",
	"L_Upperarm", "L_Forearm", "L_Hand", "R_Upperarm", "R_Forearm", "R_Hand",
	"L_Thigh", "L_Calf", "L_Foot", "R_Thigh", "R_Calf", "R_Foot"]

var skeleton: Skeleton3D
var tilt: Node3D
var scaler: Node3D
var bones = {}
var rest_global = {}
var rest_dir = {}
var current = {}
var skel_xf = Transform3D.IDENTITY
var skel_q = Quaternion.IDENTITY
var model_scale = 1.0
var rest_ankle = 0.0
var down_lift = 0.0

func setup(scene: PackedScene, height: float) -> bool:
	tilt = Node3D.new()
	scaler = Node3D.new()
	var offset = Node3D.new()
	add_child(tilt)
	tilt.add_child(scaler)
	scaler.add_child(offset)
	var model = scene.instantiate()
	offset.add_child(model)
	var found = model.find_children("*", "Skeleton3D", true, false)
	if found.is_empty():
		push_error("No Skeleton3D in " + scene.resource_path)
		return false
	skeleton = found[0]
	skel_xf = _relative(skeleton, offset)
	skel_q = skel_xf.basis.get_rotation_quaternion()
	for bone_name in ORDER:
		var index = skeleton.find_bone(bone_name)
		if index < 0:
			push_error("Missing bone %s in %s" % [bone_name, scene.resource_path])
			continue
		bones[bone_name] = index
		rest_global[bone_name] = skeleton.get_bone_global_rest(index).basis.get_rotation_quaternion()
	for bone_name in LIMBS:
		if bones.has(bone_name) and skeleton.find_bone(LIMBS[bone_name]) >= 0:
			var from = skeleton.get_bone_global_rest(bones[bone_name]).origin
			var to = skeleton.get_bone_global_rest(skeleton.find_bone(LIMBS[bone_name])).origin
			rest_dir[bone_name] = (to - from).normalized()
	var removed = 0
	if scene.resource_path.ends_with("sora.glb"):
		for mesh in Skinning.instances(model):
			removed += Cleanup.clean(mesh)
	_normalize(model, offset, height, removed > 0)
	_measure_down()
	return true

func _normalize(model: Node, offset: Node3D, height: float, cleaned: bool) -> void:
	var low = INF
	var high = -INF
	for i in skeleton.get_bone_count():
		var y = (skel_xf * skeleton.get_bone_global_rest(i).origin).y
		low = min(low, y)
		high = max(high, y)
	var mesh_low = INF
	var mesh_high = -INF
	for mesh in model.find_children("*", "MeshInstance3D", true, false):
		var xf = _relative(mesh, offset)
		if cleaned:
			# The rebuilt AABB still counts unreferenced vertices, so measure used ones.
			for p in Skinning.points(mesh, true, 1):
				var y = (xf * p).y
				mesh_low = min(mesh_low, y)
				mesh_high = max(mesh_high, y)
		else:
			var box = xf * mesh.get_aabb()
			mesh_low = min(mesh_low, box.position.y)
			mesh_high = max(mesh_high, box.end.y)
	var bone_height = high - low
	# Trust mesh bounds only when they agree roughly with the skeleton.
	if mesh_high - mesh_low > bone_height * 0.7 and mesh_high - mesh_low < bone_height * 2.0:
		low = mesh_low
		high = mesh_high
	var hip = Vector3.ZERO
	if bones.has("Hip"):
		hip = skel_xf * skeleton.get_bone_global_rest(bones["Hip"]).origin
	model_scale = height / max(high - low, 0.01)
	scaler.scale = Vector3.ONE * model_scale
	offset.position = Vector3(-hip.x, -low, -hip.z)
	rest_ankle = _lowest_ankle()
	print("rig hip=", hip, " height=", high - low, " scale=", model_scale)

## Poses the body fully down once and measures how far it must be raised to rest on the floor.
## A low percentile is used so that a single outlying vertex cannot lift the whole body.
func _measure_down() -> void:
	apply_pose(Poses.get_pose("down", 0.0, 0.0, 0.0), 1.0)
	var heights = []
	for mesh in Skinning.instances(self):
		var xf = _relative(mesh, self)
		for p in Skinning.points(mesh, false, 4):
			heights.append((xf * p).y)
	if not heights.is_empty():
		heights.sort()
		down_lift = clampf(-heights[int(heights.size() * 0.005)], -0.4, 0.6)
	print("rig down lift=", snapped(down_lift, 0.001), " samples=", heights.size())
	reset_pose()

func _relative(node: Node3D, stop: Node) -> Transform3D:
	var xf = Transform3D.IDENTITY
	var walk: Node = node
	while walk != null and walk != stop:
		if walk is Node3D:
			xf = walk.transform * xf
		walk = walk.get_parent()
	return xf

func _lowest_ankle() -> float:
	var low = INF
	for bone_name in ["L_Foot", "R_Foot"]:
		if bones.has(bone_name):
			low = min(low, (skel_xf * skeleton.get_bone_global_pose(bones[bone_name]).origin).y)
	return 0.0 if low == INF else low

## Pose keys: limb bones = direction in model space; Hip/Spine02/Head/Hand/Foot = euler degrees;
## "tilt" = degrees of falling backward. weight 1 snaps, smaller values blend.
func apply_pose(target: Dictionary, weight: float) -> void:
	if skeleton == null:
		return
	for key in target:
		current[key] = lerp(current[key], target[key], weight) if current.has(key) else target[key]
	for bone_name in ORDER:
		if not bones.has(bone_name):
			continue
		var index = bones[bone_name]
		var parent = skeleton.get_bone_parent(index)
		var parent_pose = Quaternion.IDENTITY
		var parent_rest = Quaternion.IDENTITY
		if parent >= 0:
			parent_pose = skeleton.get_bone_global_pose(parent).basis.get_rotation_quaternion()
			parent_rest = skeleton.get_bone_global_rest(parent).basis.get_rotation_quaternion()
		var local: Quaternion
		if LIMBS.has(bone_name):
			if not current.has(bone_name) or not rest_dir.has(bone_name):
				continue
			var wanted = (skel_xf.basis.inverse() * current[bone_name]).normalized()
			local = parent_pose.inverse() * Quaternion(rest_dir[bone_name], wanted) * rest_global[bone_name]
		else:
			var degrees: Vector3 = current.get(bone_name, Vector3.ZERO)
			var delta = Quaternion.from_euler(degrees * (PI / 180.0))
			delta = skel_q.inverse() * delta * skel_q
			# Feet stay level with the floor; the others follow their parent.
			var base = parent_pose if bone_name.ends_with("Foot") else parent_rest
			local = base.inverse() * delta * rest_global[bone_name]
		skeleton.set_bone_pose_rotation(index, local.normalized())
	var fall: float = current.get("tilt", 0.0)
	tilt.rotation.z = deg_to_rad(fall)
	var grounded = (rest_ankle - _lowest_ankle()) * model_scale
	var down_amount = clamp(fall / 90.0, 0.0, 1.0)
	tilt.position.y = down_amount * down_lift
	scaler.position.y = grounded * (1.0 - down_amount)

func reset_pose() -> void:
	current.clear()
	if skeleton != null:
		skeleton.reset_bone_poses()
		tilt.rotation = Vector3.ZERO
		tilt.position = Vector3.ZERO
		scaler.position = Vector3.ZERO

func bone_world(bone_name: String) -> Vector3:
	if skeleton == null or not bones.has(bone_name):
		return global_position + Vector3.UP
	return skeleton.global_transform * skeleton.get_bone_global_pose(bones[bone_name]).origin
