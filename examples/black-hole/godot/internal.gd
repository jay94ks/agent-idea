extends Node3D
## One-way schematic, in normalized posed-mesh coordinates (+X anterior).
const Capture = preload("res://capture.gd")
const SOFT_LIMIT := .25
const BONE_LIMIT := .62
const JOINT_LIMIT := .37
const SOFT_RESPONSE := .76
const RIGID_RESPONSE := .10

class Part:
	var label: String
	var rest: Transform3D
	var soft: bool
	var joint: bool
	var ids := Vector3i(-1, -1, -1)
	var inverse := Basis.IDENTITY
	var release := -1
	var node: MeshInstance3D

var parts: Array[Part] = []
var bounds: AABB
var writes: Array[Transform3D] = []
var owners := PackedInt32Array()
var sample := Vector2(-1, -1)

func section(h: Capture, y: float, side: float = 0.0) -> AABB:
	var box := AABB()
	var found := false
	var best := INF
	var fallback := bounds.get_center()
	for p in h.rest:
		if side != 0.0 and p.z * side < bounds.get_center().z * side:
			continue
		var dy := absf(p.y-y)
		if dy < best:
			best = dy
			fallback = p
		if dy > h.cell * .69:
			continue
		box = box.expand(p) if found else AABB(p, Vector3.ZERO)
		found = true
	return box if found else AABB(fallback, Vector3.ONE * .03)

func piece(label: String, p: Vector3, size: Vector3, tint: String, soft: bool, joint: bool = false, axis: Basis = Basis.IDENTITY, form: int = 0) -> void:
	var part := Part.new()
	part.label = label
	part.rest = Transform3D(axis * Basis.from_scale(size), p)
	part.soft = soft
	part.joint = joint
	part.node = MeshInstance3D.new()
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(tint)
	material.roughness = .76 if soft else .55
	material.emission_enabled = true
	material.emission = Color(tint)
	material.emission_energy_multiplier = .19
	if form == 1:
		var bone := CapsuleMesh.new()
		bone.radius = .17
		bone.height = 1.0
		bone.radial_segments = 12
		bone.rings = 4
		part.node.mesh = bone
	elif form == 2:
		var liver := PrismMesh.new()
		liver.left_to_right = .68
		part.node.mesh = liver
	else:
		var bulb := SphereMesh.new()
		bulb.radial_segments = 16
		bulb.rings = 8
		if form == 3:
			bulb.is_hemisphere = true
		part.node.mesh = bulb
	part.node.material_override = material
	add_child(part.node)
	parts.append(part)

func rod(label: String, a: Vector3, b: Vector3, width: float, tint: String, soft: bool = false) -> void:
	var d := b-a
	if d.length_squared() > 1e-8:
		piece(label, (a+b)*.5, Vector3(width, d.length(), width), tint, soft, false, Basis(Quaternion(Vector3.UP, d.normalized())), 1)

func register(h: Capture) -> void:
	bounds = AABB(h.rest[0], Vector3.ZERO)
	for p in h.rest:
		bounds = bounds.expand(p)
	var by := bounds.position.y
	var dy := bounds.size.y
	var head := section(h, by + .86*dy)
	var chest := section(h, by + .64*dy)
	var belly := section(h, by + .51*dy)
	var hips := section(h, by + .43*dy)
	var hc := head.get_center()
	var cc := chest.get_center()
	var bc := belly.get_center()
	var pc := hips.get_center()
	var w := minf(chest.size.z*.50, chest.size.x*.88)
	var ivory := "eddfbe"
	piece("brain", hc + Vector3(.012, .018, 0), Vector3(head.size.x*.49, dy*.105, head.size.z*.49), "bc92c6", true)
	piece("skull", hc - Vector3(head.size.x*.15, .012, 0), Vector3(head.size.x*.60, dy*.13, head.size.z*.68), ivory, false, false, Basis(Vector3.BACK, PI*.5), 3)
	for side: float in [-1.0, 1.0]:
		piece("lung", cc + Vector3(0, 0, side*w*.28), Vector3(chest.size.x*.47, dy*.145, w*.41), "75adc3", true, false, Basis(Vector3.RIGHT, side*.14))
	piece("heart", cc + Vector3(chest.size.x*.18, -dy*.026, w*.08), Vector3(chest.size.x*.36, dy*.069, w*.29), "cc596e", true, false, Basis(Vector3.RIGHT, -.40))
	piece("liver", bc + Vector3(.01, dy*.047, -w*.17), Vector3(belly.size.x*.46, dy*.059, w*.47), "bc754b", true, false, Basis(Vector3.RIGHT, -.20), 2)
	piece("stomach", bc + Vector3(.013, dy*.022, w*.22), Vector3(belly.size.x*.47, dy*.063, w*.34), "e3ae6a", true, false, Basis(Vector3.RIGHT, .62))
	for i in range(5):
		var center := bc + Vector3(belly.size.x*.14, -dy*(.01+.014*i), 0)
		rod("intestine", center + Vector3(0, 0, -w*.25), center + Vector3(0, dy*.012*float(1-2*(i%2)), w*.25), w*.30, "dc9e83", true)
	for i in range(8):
		var y := by + dy*(.45+.033*i)
		var s := section(h, y)
		piece("vertebra", Vector3(lerpf(s.position.x, s.end.x, .25), y, lerpf(pc.z, hc.z, float(i)/7.0)), Vector3(dy*.046, dy*.030, dy*.045), ivory, false, true)
	for side: float in [-1.0, 1.0]:
		for i in range(3):
			var y := cc.y + dy*(.048-.04*i)
			var prev := Vector3(cc.x-chest.size.x*.24, y, cc.z)
			for j in range(1, 5):
				var angle := PI*float(j)/5.0
				var next := Vector3(cc.x-chest.size.x*.24*cos(angle), y-dy*.018*sin(angle), cc.z+side*w*.61*sin(angle))
				rod("rib", prev, next, dy*.035, ivory)
				prev = next
		rod("pelvis", pc + Vector3(-.02, -.016, side*w*.06), pc + Vector3(0, .019, side*w*.40), dy*.14, ivory)
		limb(h, side, true, dy, by, pc, cc, w, ivory)
		limb(h, side, false, dy, by, pc, cc, w, ivory)
	for part in parts:
		bind_local(part, h)

func limb(h: Capture, side: float, arm: bool, dy: float, by: float, pc: Vector3, cc: Vector3, w: float, tint: String) -> void:
	var pts := PackedVector3Array()
	for i in range(3):
		var level: float = [ .69, .53, .39 ][i] if arm else [ .42, .23, .07 ][i]
		var s := section(h, by+dy*level, side)
		var z := s.get_center().z
		if arm:
			var rim := s.end.z if side > 0.0 else s.position.z
			z = lerpf(cc.z, rim, .77 if i == 0 else .86)
		elif i == 0:
			z = pc.z + side*w*.34
		# Use the local surface cluster rather than the full slice's depth.
		var nearest := INF
		var x := s.get_center().x
		for p in h.rest:
			var error := Vector2(p.y-by-dy*level, p.z-z).length_squared()
			if error < nearest:
				nearest = error
				x = lerpf(s.get_center().x, p.x, .55)
		pts.append(Vector3(x, by+dy*level, z))
		piece("limb joint", pts[i], Vector3.ONE*dy*(.04 if arm else .056), tint, false, true)
		if i > 0:
			rod("arm" if arm else "leg", pts[i-1].lerp(pts[i], .05), pts[i-1].lerp(pts[i], .95), dy*(.069 if arm else .095), tint)

func bind_local(part: Part, h: Capture) -> void:
	var f := h.frames[0]
	var ids := Vector3i(-1,-1,-1)
	for k in range(3):
		var best := INF
		for j in range(h.rest.size()):
			if f.degree[j] == 0 or j == ids.x or j == ids.y:
				continue
			if k > 0 and f.component[j] != f.component[ids.x]:
				continue
			if k == 2 and (h.rest[ids.y]-h.rest[ids.x]).cross(h.rest[j]-h.rest[ids.x]).length() < .001:
				continue
			var d := h.rest[j].distance_squared_to(part.rest.origin)
			if d < best:
				best = d
				ids[k] = j
		if ids[k] < 0:
			break
	part.ids = ids
	if ids.z >= 0:
		part.inverse = triad(h.rest[ids.y]-h.rest[ids.x], h.rest[ids.z]-h.rest[ids.x]).inverse()

static func triad(a: Vector3, b: Vector3) -> Basis:
	return Basis(a, b, a.cross(b).normalized() * sqrt(a.length()*b.length()))

static func demand(h: Capture, f: Capture.Frame, ids: Vector3i, edge: int, mass: float = 10.0) -> float:
	if ids.z < 0:
		return 0.0
	var r := h.rest[ids.y]-h.rest[ids.x]
	var d := f.p[ids.y]-f.p[ids.x]
	var strain := (d-r).length()/maxf(r.length(), .001)
	var tide := Capture.tide(f.x, f.phi, f.pose*d).length()/maxf(.001, r.length()) / (81.0*pow(mass/10.0, 2.0))
	return .48*strain + .12*minf(3.0, tide) + (1.4*f.load[edge] if edge >= 0 else 0.0)

func release_index(part: Part, h: Capture, strength: float = 1.0, intact: bool = false, mass: float = 10.0) -> int:
	var ids := part.ids
	if ids.z < 0 or intact:
		return -1
	var edge: int = h.edge_ids.get(Vector2i(mini(ids.x, ids.y), maxi(ids.x, ids.y)), -1)
	var limit := SOFT_LIMIT if part.soft else (JOINT_LIMIT if part.joint else BONE_LIMIT)
	for k in range(1, h.frames.size()):
		var f := h.frames[k]
		if f.component[ids.x] != f.component[ids.y] or f.component[ids.x] != f.component[ids.z] or f.degree[ids.x] == 0:
			return k
		if demand(h, f, ids, edge, mass) > limit*strength:
			return k
	return -1

func prepare(h: Capture, mass: float) -> void:
	for part in parts:
		part.release = release_index(part, h, 1.0, false, mass)
	writes.clear()
	owners.clear()
	sample = Vector2(-1,-1)

func local_pose(part: Part, h: Capture, index: int, t: float) -> Transform3D:
	var a := h.frames[index]
	var b := h.frames[mini(index+1, h.frames.size()-1)]
	var ids := part.ids
	if ids.x < 0:
		return part.rest
	var p := a.p[ids.x].lerp(b.p[ids.x], t)
	if part.release >= 0 and index >= part.release:
		# Freeze shape on the last connected sample, not on the far side
		# of the split where the triad may span independent components.
		var last := local_pose(part, h, part.release-1, 0.0)
		var pre := h.frames[part.release]
		var elapsed := lerpf(a.s, b.s, t)-h.frames[part.release].s
		var drift := (pre.v[ids.y]-pre.v[ids.x]).limit_length(.25) * (.12 if part.soft else .045)
		var remnant := last.origin-h.frames[part.release-1].p[ids.x]
		var settle := exp(-8.0*elapsed)
		# Even immediately after a split, bound the piece by its single owner.
		var radius := lerpf(.034, .064, settle)
		var longest := maxf(last.basis.x.length(), maxf(last.basis.y.length(), last.basis.z.length()))
		return Transform3D(last.basis * minf(1.0, radius/maxf(longest,.001)), p + remnant.limit_length(radius*.45) + drift*minf(elapsed,.15))
	var rotation := Basis.IDENTITY
	var stretch := Vector3.ONE
	if ids.z >= 0:
		# Anchor translation to the owner, but do not interpolate a span
		# into a sample where this part has already lost its support.
		var shape_t := 0.0 if index + 1 == part.release else t
		var anchor := a.p[ids.x].lerp(b.p[ids.x], shape_t)
		var u := a.p[ids.y].lerp(b.p[ids.y],shape_t)-anchor
		var v := a.p[ids.z].lerp(b.p[ids.z],shape_t)-anchor
		if u.cross(v).length() > .0001:
			var local := triad(u,v)*part.inverse
			if local.determinant() > .02:
				rotation = local.orthonormalized()
				var gain := SOFT_RESPONSE if part.soft else RIGID_RESPONSE
				stretch = Vector3.ONE.lerp(Vector3(local.x.length(),local.y.length(),local.z.length()).clamp(Vector3.ONE*.54,Vector3.ONE*1.70),gain)
	var shape := rotation * Basis.from_scale(stretch)
	return Transform3D(shape*part.rest.basis, p + shape*(part.rest.origin-h.rest[ids.x]))

func present(h: Capture, index: int, t: float, map_point: Callable) -> void:
	writes.clear()
	owners.clear()
	sample = Vector2(index,t)
	for part in parts:
		var local := local_pose(part,h,index,t)
		var p: Vector3 = map_point.call(local.origin)
		var axes := Basis.IDENTITY
		for j in range(3):
			var delta: Vector3 = local.basis[j]*.25
			var positive: Vector3 = map_point.call(local.origin+delta)
			var negative: Vector3 = map_point.call(local.origin-delta)
			axes[j] = (positive-negative)*2.0
		var write := Transform3D(axes,p)
		writes.append(write)
		owners.append(h.frames[index].component[part.ids.x] if part.ids.x >= 0 else -1)
		part.node.transform = write

func view(mode: int) -> void:
	visible = mode != 0
	for part in parts:
		part.node.visible = mode != 2 or not part.soft
