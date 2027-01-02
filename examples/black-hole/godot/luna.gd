extends Node3D
## Original GLB rig for connected samples; cut its rest surface for released halves.
const Tidal = preload("res://tidal.gd")
const PATH := "res://assets/luna.glb"
# Detail-only gap exaggeration. Never feed the rendered spacing into Tidal.
const GAP_HALF_GAIN_METRES := 4.0e-6
const MAX_EXTRA_GAP_RATIO := 0.40
const GEL_FULL_GAP_METRES := 5.0e-6 # illustrative appearance scale, not a failure threshold
const FACE := Vector3.RIGHT # imported face/toes +X; side silhouette ±Z
const PROFILE := Vector3.BACK
var source: MeshInstance3D
var skeleton: Skeleton3D
var mount: Node3D
var original: Node3D
var error := ""
var neutral := AABB()
var pieces: Array[Node3D] = []
var cut_meshes: Array[MeshInstance3D] = []
var gels: Array[MeshInstance3D] = []
var gel_rest_scales: Array[Vector3] = []
var materials: Array[StandardMaterial3D] = []
var original_colors: Array[Color] = []
var shape := Vector3.ONE
var extent := Vector3.ONE
var sample_x := -1.0
var sample: Tidal.Sample
var gap_ratio := 0.0 # rendered gap divided by rendered height of one piece
var gel_mix := 0.0
var display_center := 1.0 # normalized spacing, including any optical exaggeration

func fail(reason: String) -> void:
	error = "루나 로드 실패: " + reason
	push_error(error)
	if mount != null:
		mount.hide()

func _ready() -> void:
	var packed := load(PATH) as PackedScene
	if packed == null:
		fail("luna.glb 가져오기를 확인하세요")
		return
	original = packed.instantiate() as Node3D
	if original == null:
		fail("GLB 장면의 루트가 Node3D가 아닙니다")
		return
	mount = Node3D.new()
	add_child(mount)
	mount.add_child(original)
	var meshes := original.find_children("*", "MeshInstance3D", true, false)
	var rigs := original.find_children("*", "Skeleton3D", true, false)
	if meshes.size() != 1 or rigs.size() != 1:
		fail("단일 스킨 메시와 스켈레톤 필요")
		return
	source = meshes[0] as MeshInstance3D
	skeleton = rigs[0] as Skeleton3D
	if source.mesh == null or source.skin == null or skeleton.get_bone_count() != 65:
		fail("스킨/뼈 구성이 예상과 다릅니다")
		return
	for node in original.find_children("*", "AnimationPlayer", true, false):
		(node as AnimationPlayer).stop()
	skeleton.reset_bone_poses()
	var transform_rest := mount.global_transform.affine_inverse() * source.global_transform
	neutral = transform_rest * source.mesh.get_aabb()
	if neutral.size.y <= 0.0001:
		fail("유효한 Y 방향 높이가 없습니다")
		return
	var height: float = neutral.size.y
	var pivot: Vector3 = neutral.get_center()
	# Keep the imported hierarchy and the baked cut in the same normalized frame.
	var normalize_rest := Transform3D(Basis.IDENTITY.scaled(Vector3.ONE / height), -pivot / height)
	original.transform = normalize_rest * original.transform
	extent = neutral.size / height
	var vertex_count := 0
	var index_count := 0
	var textured := false
	for s in range(source.mesh.get_surface_count()):
		var data: Array = source.mesh.surface_get_arrays(s)
		var vertices: PackedVector3Array = data[Mesh.ARRAY_VERTEX]
		vertex_count += vertices.size()
		if data[Mesh.ARRAY_INDEX] != null:
			var indices: PackedInt32Array = data[Mesh.ARRAY_INDEX]
			index_count += indices.size()
		var base := source.get_active_material(s) as StandardMaterial3D
		if base == null:
			fail("GLB 표준 재질을 읽을 수 없습니다")
			return
		textured = textured or base.albedo_texture != null
		var mat := base.duplicate() as StandardMaterial3D
		materials.append(mat)
		original_colors.append(mat.albedo_color)
		source.set_surface_override_material(s, mat)
	if vertex_count != 4049 or index_count != 16281 or not textured:
		fail("정점·인덱스 수 또는 원본 텍스처가 예상과 다릅니다")
		return
	make_halves(normalize_rest * transform_rest)
	if pieces.size() != 2:
		fail("분리 표면을 구성하지 못했습니다")

# Clip a textured triangle to each half in normalized radial coordinates.
func clip(poly: Array[Vector3], side: float) -> Array[Vector3]:
	var result: Array[Vector3] = []
	for i in range(0, poly.size(), 3):
		var j := (i + 3) % poly.size()
		var a := poly[i].y * side
		var b := poly[j].y * side
		if a >= 0.0:
			result.append_array([poly[i], poly[i + 1], poly[i + 2]])
		if (a < 0.0 and b > 0.0) or (a > 0.0 and b < 0.0):
			var f := a / (a - b)
			for k in range(3):
				result.append(poly[i + k].lerp(poly[j + k], f))
	return result

func make_halves(rest: Transform3D) -> void:
	var normal_basis := rest.basis.inverse().transposed()
	for sign: float in [-1.0, 1.0]:
		var center: Vector3 = Vector3.UP * sign * 0.25
		var half := ArrayMesh.new()
		for s in range(source.mesh.get_surface_count()):
			var data: Array = source.mesh.surface_get_arrays(s)
			var p: PackedVector3Array = data[Mesh.ARRAY_VERTEX]
			var normals: PackedVector3Array = data[Mesh.ARRAY_NORMAL]
			var uv: PackedVector2Array = data[Mesh.ARRAY_TEX_UV]
			var idx: PackedInt32Array = data[Mesh.ARRAY_INDEX] if data[Mesh.ARRAY_INDEX] != null else PackedInt32Array()
			if normals.size() != p.size() or uv.size() != p.size():
				return
			var tool := SurfaceTool.new()
			tool.begin(Mesh.PRIMITIVE_TRIANGLES)
			tool.set_material(materials[s])
			var count := 0
			for i in range(0, idx.size() if not idx.is_empty() else p.size(), 3):
				var tri: Array[Vector3] = []
				for k in range(3):
					var vi: int = idx[i + k] if not idx.is_empty() else i + k
					tri.append_array([rest * p[vi], (normal_basis * normals[vi]).normalized(), Vector3(uv[vi].x, uv[vi].y, 0)])
				var clipped := clip(tri, sign)
				for j in range(3, clipped.size() - 3, 3):
					for k: int in [0, j, j + 3]:
						var tex: Vector3 = clipped[k + 2]
						tool.set_uv(Vector2(tex.x, tex.y))
						tool.set_normal(clipped[k + 1].normalized())
						tool.add_vertex(clipped[k] - center)
						count += 1
			if count > 0:
				tool.commit(half)
		if half.get_surface_count() == 0:
			return
		var part := Node3D.new()
		add_child(part)
		pieces.append(part)
		part.hide()
		var cut := MeshInstance3D.new()
		cut.mesh = half
		part.add_child(cut)
		cut_meshes.append(cut)
		var gel := MeshInstance3D.new()
		var oval := SphereMesh.new()
		oval.radius = 0.5
		oval.height = 1.0
		gel.mesh = oval
		var material := StandardMaterial3D.new()
		material.albedo_color = Color("7199ad")
		material.roughness = 0.34
		gel.material_override = material
		gel.scale = Vector3(maxf(0.12, half.get_aabb().size.x), 0.5, maxf(0.10, half.get_aabb().size.z))
		part.add_child(gel)
		gels.append(gel)
		gel_rest_scales.append(gel.scale)

func present(x: float, state: Tidal.Sample, opacity: float, shift: float, stress_view: bool = false) -> void:
	sample_x = x
	sample = state
	if not error.is_empty():
		return
	shape = Vector3(state.across(), state.piece_scale, state.across())
	mount.scale = shape
	mount.visible = not state.broken
	source.transparency = 1.0 - opacity
	for i in range(materials.size()):
		materials[i].albedo_color = original_colors[i].lerp(original_colors[i] * Color("ff765a"), shift * 0.72)
	var physical_gap := state.gap()
	var extra_ratio := MAX_EXTRA_GAP_RATIO * physical_gap / (physical_gap + GAP_HALF_GAIN_METRES) if stress_view else 0.0
	gap_ratio = physical_gap / state.piece_scale + extra_ratio
	display_center = state.center_scale + extra_ratio * state.piece_scale
	# Evaluate on a unit interval: approximate equality of metre-scale edges
	# must not collapse the blend. Keep the gap and polynomial as scalar floats.
	var t: float = clampf(physical_gap / GEL_FULL_GAP_METRES, 0.0, 1.0) if state.broken else 0.0
	gel_mix = t * t * (3.0 - 2.0 * t)
	for i in range(pieces.size()):
		var part := pieces[i]
		part.visible = state.broken
		part.scale = shape
		part.position.y = (float(i) - 0.5) * display_center * 0.5
		cut_meshes[i].visible = gel_mix < 1.0
		cut_meshes[i].transparency = 1.0 - (1.0 - gel_mix) * opacity
		gels[i].visible = gel_mix > 0.0
		gels[i].transparency = 1.0 - gel_mix * opacity
		(gels[i].material_override as StandardMaterial3D).albedo_color = Color("7199ad").lerp(Color("92646b"), shift)

func clear() -> void:
	sample_x = -1.0
	sample = null
	gap_ratio = 0.0
	gel_mix = 0.0
	display_center = 1.0
	hide()

func display_height() -> float:
	return 1.0 if sample == null else (display_center + sample.piece_scale) * 0.5
