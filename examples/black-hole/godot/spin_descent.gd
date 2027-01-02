extends Node3D
## Fictional co-moving reconstruction; render mappings never feed the solver.
const Capture = preload("res://capture.gd")
const Luna = preload("res://luna.gd")
const Lens = preload("res://lens.gdshader")
const Tracking = preload("res://tracking.gd")
const Interior = preload("res://internal.gd")
const DURATION := 32.0

class Patch:
	var ids := Vector3i.ZERO
	var p := PackedVector3Array()
	var uv := PackedVector2Array()

var history := Capture.new()
var lens: ShaderMaterial
var skin := MeshInstance3D.new()
var gel := MultiMesh.new()
var gel_node := MultiMeshInstance3D.new()
var paths := ImmediateMesh.new()
var path_mat := StandardMaterial3D.new()
var coating := StandardMaterial3D.new()
var patches: Array[Patch] = []
var points := PackedVector3Array()
var display_axial_span := .65
var neck_mesh := ImmediateMesh.new()
var neck_edges := PackedInt32Array()
var remnant_sites := PackedInt32Array()
var remnant_writes: Array[Transform3D] = []
var remnant_sample := Vector2(-1, -1)
var interior := Interior.new()
var view_mode := 0
var live_faces := 0
var active_signals := 0
var live_fragments := 0
var signal_sites := PackedByteArray()
var hole := Vector3.ZERO
var frame_index := -1
var frame_mix := -1.0
var frame_x := Capture.X0
var physical_mass := 10.0
var camera: Camera3D
var start_degree := PackedInt32Array()
var signal_anchor := -1
var signal_region := PackedInt32Array()
const SIGNAL_REGIONS := 8
var cursor := 0.0
var paused := true

func setup(actor: Luna, observer: Camera3D, optical: ShaderMaterial) -> void:
	camera = observer
	lens = optical
	add_child(skin)
	add_child(gel_node)
	add_child(interior)
	interior.hide()
	var neck_node := MeshInstance3D.new()
	neck_node.mesh = neck_mesh
	add_child(neck_node)
	var beacon := MeshInstance3D.new()
	beacon.mesh = paths
	add_child(beacon)
	path_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	path_mat.vertex_color_use_as_albedo = true
	var lamp := OmniLight3D.new()
	lamp.position = Vector3(-2, 1.4, -2)
	lamp.omni_range = 16.0
	lamp.light_energy = 2.8
	lamp.light_color = Color("ffad82")
	add_child(lamp)
	var cool := DirectionalLight3D.new()
	cool.rotation_degrees = Vector3(20, 135, 25)
	cool.light_color = Color("84bffe")
	cool.light_energy = 1.25
	add_child(cool)
	if actor.source == null or not actor.error.is_empty():
		return
	var baked := actor.mount.global_transform.affine_inverse() * actor.source.global_transform
	# This GLB has a single textured material; sample every indexed triangle.
	coating = actor.materials[0].duplicate() as StandardMaterial3D
	coating.cull_mode = BaseMaterial3D.CULL_DISABLED
	coating.roughness = .59
	skin.material_override = coating
	populate(history, actor.source.mesh, baked, patches)
	var orb := SphereMesh.new()
	orb.radial_segments = 10
	orb.rings = 5
	gel.transform_format = MultiMesh.TRANSFORM_3D
	gel.use_colors = true
	gel.mesh = orb
	gel.instance_count = history.rest.size()
	gel_node.multimesh = gel
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.roughness = .78
	mat.metallic = .02
	mat.rim_enabled = true
	mat.rim = .18
	mat.emission_enabled = true
	mat.emission = Color("536da7")
	mat.emission_energy_multiplier = .12
	gel_node.material_override = mat
	rebuild(10.0)

static func populate(target: Capture, source: Mesh, baked: Transform3D, output: Array[Patch]) -> void:
	for surface in range(source.get_surface_count()):
		var data := source.surface_get_arrays(surface)
		var p: PackedVector3Array = data[Mesh.ARRAY_VERTEX]
		var tex: PackedVector2Array = data[Mesh.ARRAY_TEX_UV]
		var idx: PackedInt32Array = data[Mesh.ARRAY_INDEX]
		for j in range(0, idx.size(), 3):
			var patch := Patch.new()
			for k in range(3):
				patch.p.append(baked * p[idx[j+k]])
				patch.uv.append(tex[idx[j+k]])
			var area := (patch.p[1]-patch.p[0]).cross(patch.p[2]-patch.p[0]).length() * .5
			if area < 1e-12:
				continue
			for k in range(3):
				patch.ids[k] = target.site(patch.p[k], area/3.0, output.size())
			for edge: Vector2i in [Vector2i(0,1), Vector2i(1,2), Vector2i(2,0)]:
				target.link(patch.ids[edge.x], patch.ids[edge.y])
			output.append(patch)
	target.finish_sites()

func rebuild(mass: float) -> void:
	physical_mass = mass
	history.build(mass)
	frame_index = -1
	remnant_sites.clear()
	remnant_writes.clear()
	remnant_sample = Vector2(-1, -1)
	live_fragments = 0
	gel.visible_instance_count = 0
	if not history.frames.is_empty():
		if interior.parts.is_empty():
			interior.register(history)
		interior.prepare(history, mass)
		start_degree = history.frames[0].degree
		signal_region.resize(history.rest.size())
		signal_anchor = -1
		var best := INF
		for j in range(history.rest.size()):
			var p := history.rest[j]
			# Fixed rest-body bins: upper/lower, two halves across each local axis.
			signal_region[j] = int(p.x >= 0.0) + 2*int(p.y >= 0.0) + 4*int(p.z >= 0.0)
			if history.frames[0].component[j] == history.frames[0].primary and p.length_squared() < best:
				best = p.length_squared()
				signal_anchor = j

static func progress_for(x: float) -> float:
	return clampf(log(Capture.X0 / x) / Capture.SPAN, 0.0, 1.0)

func mapped(q: Vector3, phi: float, u: float, opening: float) -> Vector3:
	# Only a display map: fold the stretching axis into a spiral around the
	# actual scene origin. Preserve the original metric in the opening shot.
	var plane := Capture.axes(phi)
	var rel := plane.transposed() * q
	var f := smoothstep(.04, .86, opening)
	# One continuous scale for the whole frame: pointwise tanh had driven
	# widely separated late sites to the same two saturated endpoints.
	var axial := rel.x / maxf(display_axial_span, absf(rel.x))
	var angle := phi + 1.85 * axial + .24 * tanh(rel.z)
	var r := center_at(phi, u).slide(Vector3.UP).length() * exp(.59 * axial)
	var arc := Capture.axes(angle).x * r
	arc.y = .48 * axial + .55 * tanh(rel.y) + .25 * sin(angle)
	return (center_at(phi, u) + q * 3.35).lerp(arc, f)

func center_at(phi: float, u: float) -> Vector3:
	var r := lerpf(4.2, 1.65, pow(clampf((u-.24)/.76, 0.0, 1.0), 1.45))
	return Basis(Vector3.UP, -phi) * Vector3(r, 0, 0) + Vector3(0, .65 * sin(phi*.8), 0)

func present(progress: float, distributed: bool, alternate: bool) -> void:
	if history.frames.is_empty():
		return
	var at := progress * (history.frames.size()-1)
	var i := floori(at)
	var t := at-i
	var a := history.frames[i]
	var b := history.frames[mini(i+1, history.frames.size()-1)]
	var phi := lerpf(a.phi,b.phi,t)
	var pose := a.pose.slerp(b.pose,t)
	frame_x = Capture.X0 * exp(-progress * Capture.SPAN)
	var opening := 1.0 - lerpf(a.largest, b.largest, t)
	if frame_index != i or frame_mix != t:
		frame_index = i
		frame_mix = t
		points.resize(history.rest.size())
		live_fragments = 0
		remnant_sites.clear()
		remnant_writes.clear()
		remnant_sample = Vector2(i, t)
		display_axial_span = .65
		var radial := Capture.axes(phi).x
		for j in range(points.size()):
			var world := pose * a.p[j].lerp(b.p[j], t)
			display_axial_span = maxf(display_axial_span, absf(world.dot(radial)))
		var slot := 0
		for j in range(points.size()):
			var pos := a.p[j].lerp(b.p[j],t)
			points[j] = mapped(pose * pos, phi, progress, opening)
			if start_degree[j] <= 0:
				continue
			# Never paint a fragment over the still connected skin. Individual
			# detached sites carry local solid material, not historical trails.
			if a.degree[j] != 0:
				continue
			var vel := a.v[j].lerp(b.v[j],t)
			var tangent := pose * vel
			if tangent.length_squared() < 1e-8:
				tangent = Capture.axes(phi).x
			var step := tangent.normalized() * .035
			var direction := mapped(pose*pos + step, phi, progress, opening) - mapped(pose*pos - step, phi, progress, opening)
			var basis := Basis.IDENTITY
			if direction.length_squared() > 1e-8:
				basis = Basis(Quaternion(Vector3.UP, direction.normalized()))
			var size := clampf(sqrt(history.weights[j]) * .43, .012, .043)
			var length := clampf(size * 5.0 + direction.length() * 2.7, .16, .58)
			var write := Transform3D(basis * Basis.from_scale(Vector3(size, length, size*.62)), points[j])
			remnant_writes.append(write)
			gel.set_instance_transform(slot, write)
			var tint := Color("638db9").lerp(Color("f2ac87"), .5+.5*sin(j*2.39996))
			gel.set_instance_color(slot, tint)
			slot += 1
			remnant_sites.append(j)
			live_fragments += 1
		gel.visible_instance_count = slot
		update_surface(a, b, t, pose, phi, progress, opening)
		update_necks(a)
		interior.present(history, i, t, func(p: Vector3) -> Vector3:
			return mapped(pose * p, phi, progress, opening))
	fit(phi, progress, alternate)
	update_signal(a, progress, distributed)

func show_internal(mode: int) -> void:
	view_mode = mode
	interior.view(mode)
	skin.transparency = .88 if mode != 0 else 0.0

func update_surface(a: Capture.Frame, b: Capture.Frame, t: float, pose: Basis, phi: float, u: float, opening: float) -> void:
	var vertices := PackedVector3Array()
	var uv := PackedVector2Array()
	var normals := PackedVector3Array()
	live_faces = 0
	for patch in patches:
		if not history.surface_connected(a, patch.ids):
			continue
		var q := PackedVector3Array()
		for k in range(3):
			var j := patch.ids[k]
			var p := a.p[j].lerp(b.p[j],t) + patch.p[k] - history.rest[j]
			q.append(mapped(pose * p, phi, u, opening))
		var normal := (q[2]-q[0]).cross(q[1]-q[0]).normalized()
		for k in range(3):
			vertices.append(q[k])
			normals.append(normal)
			uv.append(patch.uv[k])
		live_faces += 1
	if vertices.is_empty():
		skin.mesh = null
		return
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uv
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	skin.mesh = mesh

func update_necks(f: Capture.Frame) -> void:
	neck_mesh.clear_surfaces()
	neck_edges.clear()
	for j in range(history.edges.size()):
		if f.links[j] == 0 or history.extension(f, j) < 1.22:
			continue
		var edge := history.edges[j]
		var a := points[edge.x]
		var b := points[edge.y]
		var axis := (b - a).normalized()
		if axis.is_zero_approx():
			continue
		if neck_edges.is_empty():
			neck_mesh.surface_begin(Mesh.PRIMITIVE_TRIANGLES, gel_node.material_override)
		neck_edges.append(j)
		var e := axis.cross(Vector3.UP if absf(axis.y) < .9 else Vector3.RIGHT).normalized()
		var g := axis.cross(e)
		var radius := history.neck_width(f, j) * 1.6
		for k in range(6):
			var t0 := TAU * k / 6.0
			var t1 := TAU * (k + 1) / 6.0
			var n0 := e * cos(t0) + g * sin(t0)
			var n1 := e * cos(t1) + g * sin(t1)
			for end in [Vector2i(0,0), Vector2i(1,0), Vector2i(1,1), Vector2i(0,0), Vector2i(1,1), Vector2i(0,1)]:
				var n := n0 if end.y == 0 else n1
				neck_mesh.surface_set_color(Color("d78d75"))
				neck_mesh.surface_set_normal(n)
				neck_mesh.surface_add_vertex((a if end.x == 0 else b) + n * radius)
	if not neck_edges.is_empty():
		neck_mesh.surface_end()

func fit(phi: float, progress: float, alternate: bool) -> void:
	var bounds := AABB(points[0], Vector3.ZERO)
	for p in points:
		bounds = bounds.expand(p)
	var aim := bounds.get_center().lerp(Vector3.ZERO, .12 + .24 * smoothstep(.25, 1.0, progress))
	var view := Vector3(.30 if alternate else -.34, .51 if alternate else .40, 1).normalized()
	var distance := maxf(4.1, bounds.size.length() * lerpf(1.16, 1.60, smoothstep(.2, .65, progress)) + .65)
	camera.fov = 49.0
	camera.position = aim + view * distance
	camera.look_at(aim)
	# Lens is a display approximation behind the depth-tested material.
	# Project a world origin in the orbit plane, soft-limit to the scenic frame.
	hole = camera.to_local(Vector3.ZERO)
	var offset := Vector2(hole.x, hole.y) / maxf(2.0, -hole.z)
	var bearing := offset.limit_length(.64)
	lens.set_shader_parameter("capture_aim", Vector3(bearing.x,bearing.y,-1).normalized())
	lens.set_shader_parameter("capture_depth", progress)

func update_signal(a: Capture.Frame, progress: float, distributed: bool) -> void:
	paths.clear_surfaces()
	active_signals = 0
	signal_sites.resize(points.size())
	signal_sites.fill(0)
	var levels := PackedFloat64Array()
	levels.resize(SIGNAL_REGIONS)
	levels.fill(1.0)
	var anchor_component := a.component[signal_anchor] if signal_anchor >= 0 else -1
	if not a.essential and not distributed:
		var retained := PackedFloat64Array()
		var initial := PackedFloat64Array()
		retained.resize(SIGNAL_REGIONS)
		initial.resize(SIGNAL_REGIONS)
		for j in range(points.size()):
			var region := signal_region[j]
			initial[region] += history.weights[j] * start_degree[j]
			if a.component[j] == anchor_component:
				retained[region] += history.weights[j] * a.degree[j]
		for r in range(SIGNAL_REGIONS):
			levels[r] = smoothstep(.10, .65, retained[r]/maxf(initial[r], 1e-12))
	paths.surface_begin(Mesh.PRIMITIVE_LINES, path_mat)
	for j in range(history.edges.size()):
		var edge := history.edges[j]
		if a.links[j] == 0 or j % 9 != 0:
			continue
		if not a.essential and not distributed and a.component[edge.x] != anchor_component:
			continue
		var level := minf(levels[signal_region[edge.x]], levels[signal_region[edge.y]])
		if level < .01:
			continue
		var p := points[edge.x]
		var q := points[edge.y]
		var phase := fposmod(progress * 24.0 + j * .137, 1.0)
		paths.surface_set_color(Color(.28,.86,.96) * level)
		paths.surface_add_vertex(p.lerp(q, phase))
		paths.surface_add_vertex(p.lerp(q, minf(1.0, phase+.28)))
		signal_sites[edge.x] = 1
		signal_sites[edge.y] = 1
		active_signals += 1
	# Persistent regional flashes on isolated gel sites, distinct from paths.
	if distributed and not a.essential:
		for j in range(0, points.size(), 3):
			if a.degree[j] != 0:
				continue
			var direction := camera.global_basis.x * (.014 + .046 * pow(.5+.5*sin(progress*95.0+j), 2.0))
			var p := points[j] + camera.global_basis.z * .10
			paths.surface_set_color(Color("8effe2"))
			paths.surface_add_vertex(p-direction)
			paths.surface_add_vertex(p+direction)
			signal_sites[j] = 1
			active_signals += 1
	if active_signals > 0:
		paths.surface_end()
	else:
		# Close the surface even at a signal-free sample (zero-length sentinel).
		paths.surface_add_vertex(Vector3.ZERO)
		paths.surface_add_vertex(Vector3.ZERO)
		paths.surface_end()
