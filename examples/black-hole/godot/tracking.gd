extends Node3D
## Production scene geometry for the accompanying camera only.
const Net = preload("res://material_transport.gd")
const Tidal = preload("res://tidal.gd")
const Luna = preload("res://luna.gd")
const Model = preload("res://model.gd")
const Surface = preload("res://tracking_surface.gdshader")
const D0 := 1e-10
const OMEGA2 := 1e28
var history: Net
var network: Node3D
var inset: Node3D
var fragments: Array[MeshInstance3D] = []
var tear := 0.0
var nodes: Array[MeshInstance3D] = []
var edges: Array[MeshInstance3D] = []
var pulses: Array[MeshInstance3D] = []
var atoms: Array[MeshInstance3D] = []
var bonds: Array[MeshInstance3D] = []
var layers: Array[Array] = [[], []]
var phase := 0.0
var radial := 0.0
var transverse := 0.0
var values := PackedFloat64Array()
var bands := PackedFloat32Array()

static func gradient(rs: float, x: float) -> float:
	return Model.C * Model.C / (rs * rs * x * x * x)

static func displacement(a: float, phi: float) -> float:
	var s := sin(phi * 0.5)
	return 2.0 * a * D0 * s * s / (OMEGA2 - a)

static func magnify(d: float) -> float:
	return 0.42 * signf(d) * log(1.0 + absf(d) / 1e-32) / (8.0 + log(1.0 + absf(d) / 1e-32))

static func display_shape(s: Tidal.Sample) -> Vector3:
	var stretch := 1.0 - exp(-maxf(0.0, s.piece_scale - 1.0))
	var opening := 1.0 - exp(-s.gap() / 1.5e-6)
	return Vector3(1.0 - .25 * stretch, 1.0 + .48 * stretch, 1.0 + .48 * stretch + .72 * opening)

func lit(node: MeshInstance3D, glow: Color, energy: float) -> void:
	var mat := node.material_override as StandardMaterial3D
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL
	mat.roughness = .27
	mat.emission_enabled = true
	mat.emission = glow
	mat.emission_energy_multiplier = energy

func primitive(parent: Node3D, mesh: Mesh, color: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = color
	node.material_override = mat
	node.mesh = mesh
	parent.add_child(node)
	return node

func ball(parent: Node3D, color: Color) -> MeshInstance3D:
	var mesh := SphereMesh.new()
	mesh.radial_segments = 16
	mesh.rings = 8
	return primitive(parent, mesh, color)

func rod(parent: Node3D, color: Color) -> MeshInstance3D:
	var mesh := CylinderMesh.new()
	mesh.radial_segments = 8
	return primitive(parent, mesh, color)

func segment(node: MeshInstance3D, a: Vector3, b: Vector3, width: float) -> void:
	var direction := b - a
	var axis := direction.normalized() if direction.length_squared() > 1e-14 else Vector3.UP
	var seed := Vector3.FORWARD if absf(axis.z) < 0.90 else Vector3.RIGHT
	var u := axis.cross(seed).normalized()
	node.transform = Transform3D(Basis(u * width, axis * (direction.length() * 0.5), u.cross(axis) * width), (a + b) * 0.5)

func pigment(node: MeshInstance3D, color: Color) -> void:
	(node.material_override as StandardMaterial3D).albedo_color = color

func setup(actor: Luna, orbit: Tidal) -> void:
	history = Net.new(orbit)
	network = Node3D.new()
	actor.add_child(network)
	for _i in Net.REST:
		nodes.append(ball(network, Color.WHITE))
	for _i in Net.LINKS:
		edges.append(rod(network, Color.WHITE))
		pulses.append(ball(network, Color.WHITE))
	for _i in range(8):
		var shard := ball(network, Color("518ca6"))
		lit(shard, Color("81caff"), .14)
		fragments.append(shard)
	inset = Node3D.new()
	add_child(inset)
	var backing := QuadMesh.new()
	backing.size = Vector2(2.0, 1.48)
	primitive(inset, backing, Color("11243b")).position.z = -.32
	var corners := [Vector3(-1,-.74,-.32), Vector3(1,-.74,-.32), Vector3(1,.74,-.32), Vector3(-1,.74,-.32)]
	for i in range(4):
		segment(rod(inset, Color("5996b1")), corners[i], corners[(i+1)%4], .024)
	for i in range(2):
		var color := Color("ffad60") if i == 0 else Color("57eaff")
		bonds.append(rod(inset, color.darkened(.24)))
		lit(bonds[-1], color, .12)
		for _j in range(2):
			var atom := ball(inset, color)
			atom.scale = Vector3.ONE * .23
			lit(atom, color, .12)
			atoms.append(atom)
	if not actor.error.is_empty():
		return
	for i in range(2):
		var cut := actor.cut_meshes[i]
		cut.extra_cull_margin = 2.0
		for j in range(cut.mesh.get_surface_count()):
			var base := cut.mesh.surface_get_material(j) as StandardMaterial3D
			var mat := ShaderMaterial.new()
			mat.shader = Surface
			mat.set_shader_parameter("tex", base.albedo_texture)
			mat.set_shader_parameter("tint", base.albedo_color)
			mat.set_shader_parameter("rest_center", (i - 0.5) * 0.5)
			layers[i].append(mat)

func clear(actor: Luna) -> void:
	hide()
	network.hide()
	for cut in actor.cut_meshes:
		cut.material_override = null
		for j in range(cut.mesh.get_surface_count()):
			cut.set_surface_override_material(j, null)
	for i in range(actor.gels.size()):
		var gel := actor.gels[i]
		gel.scale = actor.gel_rest_scales[i]
		var mat := gel.material_override as StandardMaterial3D
		mat.roughness = .34
		mat.emission_enabled = false
		mat.emission = Color.BLACK
		mat.emission_energy_multiplier = 1.0
	phase = 0.0
	radial = 0.0
	transverse = 0.0
	values.clear()

func present(actor: Luna, camera: Camera3D, orbit: Tidal, x: float, islands: bool, safe: Rect2) -> void:
	if not actor.error.is_empty():
		return
	var s := orbit.sample(x)
	var t := orbit.elapsed(orbit.start, x)
	var show_t := clampf(t / history.span, 0.0, 1.0)
	var after := clampf((t - history.cut_time) / (history.span - history.cut_time), 0.0, 1.0) if s.broken else 0.0
	var warmth := 1.0 - smoothstep(.32, 1.55, x)
	show()
	network.show()
	actor.show()
	actor.present(x, s, 1.0, 0.0)
	# Display-only early magnification of an otherwise microscopic opening.
	var shape := display_shape(s)
	var opening := shape.z - shape.y
	actor.display_center = shape.z
	actor.gap_ratio = opening / shape.y
	tear = smoothstep(0.0, .18, opening)
	bands = Net.deformation(s)
	# Keep the display warp continuous at the macro release boundary: severed
	# incident terms fade over the opening, while transport severs immediately.
	if s.broken and opening < 0.20:
		var connected_sample := Tidal.Sample.new()
		connected_sample.piece_scale = s.piece_scale
		var continuous := Net.deformation(connected_sample)
		for i in range(bands.size()):
			bands[i] = lerpf(continuous[i], bands[i], smoothstep(0.0, .20, opening))
	var low := Vector3(bands[2], bands[1], bands[0])
	var high := Vector3(bands[3], bands[4], bands[5])
	# Use both UV-preserving baked GLB cuts while tracking, joined exactly before release.
	actor.mount.hide()
	for i in range(2):
		var part := actor.pieces[i]
		var cut := actor.cut_meshes[i]
		part.show()
		part.scale = Vector3(shape.x, shape.y, shape.x)
		part.position.y = (i - .5) * actor.display_center * .5
		var gel := actor.gels[i]
		gel.scale = Vector3(maxf(.56, gel.scale.x), .46, maxf(.49, gel.scale.z))
		lit(gel, Color("75cafd"), .16)
		cut.transparency = 0.0
		for j in range(layers[i].size()):
			var mat: ShaderMaterial = layers[i][j]
			mat.set_shader_parameter("low", low)
			mat.set_shader_parameter("high", high)
			mat.set_shader_parameter("warmth", warmth)
			mat.set_shader_parameter("opacity", 1.0 - actor.gel_mix)
			mat.set_shader_parameter("tear", tear)
			cut.set_surface_override_material(j, mat)
	# Geometry endpoints use the same mapping as the shader. During the physical
	# gel blend, contract them onto the remnant so nothing floats off the body.
	values = history.activity(t, islands)
	for i in range(nodes.size()):
		var rest: Vector3 = Net.REST[i]
		var half := Net.half(i)
		var center := (half - .5) * .5
		var q := Net.surface(rest, bands, tear) - Vector3.UP * center
		var gel_extent := actor.gels[half].scale
		q = q.lerp(Vector3(rest.x * .45, clampf(q.y, -.15, .15), clampf(q.z, -gel_extent.z * .30, gel_extent.z * .30)), actor.gel_mix)
		# A slim viewing-side offset keeps the paths legible on the textured surface.
		q.x += lerpf(.095, gel_extent.x * .51, actor.gel_mix) if i < 12 else 0.0
		nodes[i].position = actor.pieces[half].transform * q
		nodes[i].visible = i < 12 and values[i] > .003
		nodes[i].scale = Vector3.ONE * lerpf(.018, .064, sqrt(values[i]))
		pigment(nodes[i], Color("193445").lerp(Color("fff0ab"), sqrt(values[i])))
	for i in range(edges.size()):
		var e: Vector2i = Net.LINKS[i]
		var open := Net.connected(e, s.broken)
		var level := sqrt(maxf(values[e.x], values[e.y]))
		edges[i].visible = open and level > .055 and e.y < 12
		pulses[i].visible = edges[i].visible and level > .08
		if not open:
			continue
		var a := nodes[e.x].position
		var b := nodes[e.y].position
		var stress := absf(Net.strain(e, s))
		var conductance := exp(-4.5 * stress)
		var transfer := conductance * absf(values[e.x] - values[e.y])
		segment(edges[i], a, b, (.017 + .026 * level) / (1.0 + minf(1.5, stress)))
		pigment(edges[i], Color("243643").lerp(Color("61eddf").lerp(Color("ff9364"), clampf(stress, 0, 1)), level))
		var clock := after if s.broken else show_t
		var flow := fposmod(clock * (8.0 if s.broken else 15.0) / (1.0 + stress) - e.y * .13, 1.0)
		pulses[i].position = b.lerp(a, flow) if not s.broken or e.x >= 6 else a.lerp(b, flow)
		pulses[i].scale = Vector3.ONE * (lerpf(.038, .088, level) * (.72 + .28 * sqrt(transfer)))
		pigment(pulses[i], Color("fff2b5") if not s.broken or e.x >= 6 else Color("8bfada"))
	for i in range(fragments.size()):
		var shard := fragments[i]
		var half := i % 2
		var direction := 2.0 * half - 1.0
		var failed: Vector2i = Net.LINKS[6 + (i >> 1) % 2]
		var stress := clampf(absf(Net.strain(failed, s)), 0.0, 2.0)
		var drift := opening * (.22 + stress * .1)
		var angle := i * 2.39996
		shard.visible = s.broken and tear > .04
		shard.position = actor.pieces[half].transform * Vector3(cos(angle) * (.11 + drift), -direction * (.19 + drift * .35), sin(angle) * (.11 + drift))
		shard.rotation = Vector3(angle, drift * 4.0, angle * drift)
		shard.scale = Vector3(.100, .060, .075) * tear * (.65 + .10 * i)
	phase = TAU * fposmod(-log(x / orbit.start) * 1.27, 1.0)
	var field := gradient(orbit.rs, x)
	radial = displacement(field, phase)
	transverse = displacement(-field * .5, phase)
	var radial_center := Vector3(-.48, 0, .045)
	var lateral_center := Vector3(.39, 0, .045)
	for i in range(2):
		var center := radial_center if i == 0 else lateral_center
		var direction := Vector3(.10, .85, .42).normalized() if i == 0 else Vector3(.86, .13, -.49).normalized()
		var size := .68 + magnify(radial if i == 0 else transverse)
		atoms[2*i].position = center - direction * size * .5
		atoms[2*i+1].position = center + direction * size * .5
		segment(bonds[i], atoms[2*i].position, atoms[2*i+1].position, .049)
	var screen_point := safe.position + safe.size * Vector2(.82, .47)
	var depth := 4.0
	var world := camera.project_position(screen_point, depth)
	var world_scale := camera.project_position(screen_point + Vector2(minf(safe.size.x * .105, safe.size.y * .34), 0), depth).distance_to(world)
	inset.global_transform = Transform3D(camera.global_basis.scaled(Vector3.ONE * world_scale), world)
