extends RefCounted
## Fixed log-radius replay; positions are in rest body heights, velocities in
## heights per s=c*tau/rs. Basis: orbit-plane radial, normal, tangent (right handed).
## This is a rotating principal-axis convention, not parallel transport.
const ELL := 1.92
const X0 := 2.0
const STOP := 0.05
const SPAN := 3.6888794541139363 # ln(40)
const STEPS := 720
const CELL := 0.085

class Frame:
	var x: float
	var s: float
	var phi: float
	var pose: Basis
	var p: PackedVector3Array
	var v: PackedVector3Array
	var component: PackedInt32Array
	var degree: PackedInt32Array
	var links: PackedByteArray
	var load: PackedFloat64Array
	var largest := 1.0
	var primary := -1
	var total := 0.0
	var essential := true

var rest := PackedVector3Array()
var weights := PackedFloat64Array()
var triangles := PackedInt32Array() # first contributing imported triangle per site
var edges: Array[Vector2i] = []
var edge_ids: Dictionary = {}
var frames: Array[Frame] = []
var breaks: Array[Vector3i] = [] # edge id, before and after frame id
var rebreaks: Array[Vector3i] = [] # before frame, after frame, detached parent root
var secondary := 0
var total_weight := 0.0
var work := 0
var cell := CELL
var voxel: Dictionary = {}

static func integrand(u: float, phase: bool) -> float:
	var x := X0 * exp(-u)
	var dt := x / sqrt((x*x - ELL*ELL*x + ELL*ELL)/(x*x*x))
	return dt * ELL/(x*x) if phase else dt

static func increment(u: float, du: float, phase: bool) -> float:
	return du * (integrand(u, phase) + 4.0 * integrand(u + du * 0.5, phase) + integrand(u + du, phase)) / 6.0

static func orbit(x: float, steps: int = STEPS) -> PackedFloat64Array:
	var h := log(X0 / x) / steps
	var result := PackedFloat64Array([0.0, 0.0])
	for i in range(steps):
		result[0] += increment(i*h, h, false)
		result[1] += increment(i*h, h, true)
	return result

static func axes(phi: float) -> Basis:
	return Basis(Vector3.UP, -phi)

static func tide(x: float, phi: float, offset: Vector3) -> Vector3:
	var principal := axes(phi)
	var angular := 3.0 * ELL * ELL / (x*x)
	return principal * ((principal.transposed() * offset) * Vector3(2.0 + angular, -1.0, -1.0 - angular)) / (2.0*x*x*x)

func site(p: Vector3, area: float, triangle: int) -> int:
	var key := Vector3i(floori(p.x/cell), floori(p.y/cell), floori(p.z/cell))
	if not voxel.has(key):
		voxel[key] = rest.size()
		rest.append(Vector3.ZERO)
		weights.append(0.0)
		triangles.append(triangle)
	var i: int = voxel[key]
	rest[i] += p * area
	weights[i] += area
	return i

func link(a: int, b: int) -> void:
	if a == b:
		return
	var pair := Vector2i(mini(a,b), maxi(a,b))
	if not edge_ids.has(pair):
		edge_ids[pair] = edges.size()
		edges.append(pair)

func finish_sites() -> void:
	for i in range(rest.size()):
		rest[i] /= weights[i]
		total_weight += weights[i]
	for i in range(rest.size()):
		for j in range(i):
			if rest[i].distance_squared_to(rest[j]) < 2.1 * cell * cell:
				link(i, j)

static func find(parent: PackedInt32Array, i: int) -> int:
	while i != parent[i]:
		i = parent[i]
	return i

func connectivity(f: Frame) -> void:
	var n := rest.size()
	f.component.resize(n)
	f.degree.resize(n)
	var totals := PackedFloat64Array()
	totals.resize(n)
	for i in range(n):
		f.component[i] = i
	for j in range(edges.size()):
		if f.links[j] == 0:
			continue
		var e := edges[j]
		f.degree[e.x] += 1
		f.degree[e.y] += 1
		var a := find(f.component, e.x)
		var b := find(f.component, e.y)
		if a != b:
			f.component[maxi(a,b)] = mini(a,b)
	f.largest = 0.0
	f.total = 0.0
	for i in range(n):
		f.component[i] = find(f.component, i)
		totals[f.component[i]] += weights[i]
		f.total += weights[i]
		var fraction := totals[f.component[i]] / total_weight
		if fraction > f.largest:
			f.largest = fraction
			f.primary = f.component[i]
	f.essential = f.largest >= 0.78

func record_rebreaks(before: Frame, after: Frame, k: int) -> void:
	# Compare partitions by stable site ID, not equality of root labels across time.
	var first_child := PackedInt32Array()
	first_child.resize(rest.size())
	first_child.fill(-1)
	for i in range(rest.size()):
		var parent := before.component[i]
		if parent == before.primary or first_child[parent] == -2:
			continue
		if first_child[parent] < 0:
			first_child[parent] = after.component[i]
		elif first_child[parent] != after.component[i]:
			rebreaks.append(Vector3i(k-1, k, parent))
			first_child[parent] = -2
	secondary = rebreaks.size()

func build(mass: float, can_break: bool = true, steps: int = STEPS, tilt: float = .54, spin: float = 1.0) -> void:
	frames.clear()
	breaks.clear()
	rebreaks.clear()
	secondary = 0
	work = 0
	var n := rest.size()
	if n == 0:
		return
	var links := PackedByteArray()
	links.resize(edges.size())
	links.fill(1)
	var damage := PackedFloat64Array()
	damage.resize(edges.size())
	var strengths := PackedFloat64Array()
	for j in range(edges.size()):
		var e := edges[j]
		var center := (rest[e.x] + rest[e.y]) * .5
		strengths.append(lerpf(.16, .51, .5 + .5*sin(center.y*13.0 + center.z*17.0 + center.x*9.0)) * lerpf(.82, 1.28, float(posmod(j*47, 101))/100.0))
	var p := rest.duplicate()
	var v := PackedVector3Array()
	v.resize(n)
	var s := 0.0
	var phi := 0.0
	var h := SPAN / steps
	var rotation_axis := Vector3(.62,.51,.59).normalized()
	# Physical tide scales as 1/mass². At 10 solar the assumed modal spring
	# frequency is 9 per s; the stiff large-mass response uses a modal
	# equilibrium filter below, rather than explicitly stepping its fast waves.
	var ratio := mass / 10.0
	var stiffness := 81.0 * ratio * ratio
	var accel := PackedVector3Array()
	accel.resize(n)
	var norm := PackedFloat64Array()
	norm.resize(n)
	for e in edges:
		norm[e.x] += 1.0
		norm[e.y] += 1.0
	for k in range(steps + 1):
		var f := Frame.new()
		f.x = X0 * exp(-k*h)
		f.s = s
		f.phi = phi
		f.pose = Basis(rotation_axis, spin*s*1.78) * Basis(Vector3.BACK, tilt) * Basis(Vector3.UP, -1.06)
		f.p = p.duplicate()
		f.v = v.duplicate()
		f.links = links.duplicate()
		f.load = damage.duplicate()
		connectivity(f)
		if k > 0 and not breaks.is_empty() and breaks.back().z == k:
			record_rebreaks(frames[k-1], f, k)
		frames.append(f)
		if k == steps:
			break
		var ds := increment(k*h, h, false)
		var dphi := increment(k*h, h, true)
		var x_mid := f.x * exp(-.5*h)
		var phase := phi + .5*dphi
		var pose := Basis(rotation_axis, spin*(s+.5*ds)*1.78) * Basis(Vector3.BACK, tilt) * Basis(Vector3.UP, -1.06)
		var inverse := pose.transposed()
		var center := Vector3.ZERO
		for i in range(n):
			center += p[i] * weights[i]
		center /= total_weight
		for i in range(n):
			accel[i] = inverse * tide(x_mid, phase, pose * (p[i]-center))
			if ratio > 10.0:
				# Adiabatic intact limit for this stiff control only.
				var equilibrium := rest[i] + accel[i]/stiffness
				var next := p[i].lerp(equilibrium, 1.0-exp(-ds*9.0*ratio))
				v[i] = (next-p[i])/ds
				p[i] = next
		if ratio <= 10.0:
			for j in range(edges.size()):
				if links[j] == 0:
					continue
				var e := edges[j]
				var zero := rest[e.y] - rest[e.x]
				var d := p[e.y] - p[e.x]
				var length := maxf(zero.length(), .0001)
				var strain := (d-zero).length()/length
				var demand := (inverse * tide(x_mid, phase, pose*d)).length() / (stiffness * length)
				damage[j] += ds * maxf(0.0, strain + .19*demand - .07)
				# Retain interval forces up to the cached release boundary. At
				# that boundary only topology changes; the next step inherits p,v.
				if can_break and (damage[j] > strengths[j]*.36 or strain + .28*demand > 2.25*strengths[j]):
					links[j] = 0
					breaks.append(Vector3i(j, k, k+1))
				var force := stiffness*(d-zero) + 4.5*(v[e.y]-v[e.x])
				accel[e.x] += force / norm[e.x]
				accel[e.y] -= force / norm[e.y]
			for i in range(n):
				v[i] += accel[i] * ds
				p[i] += v[i] * ds
		work += n + edges.size()
		s += ds
		phi += dphi

func surface_connected(f: Frame, ids: Vector3i) -> bool:
	if f.degree[ids.x] == 0 or f.degree[ids.y] == 0 or f.degree[ids.z] == 0:
		return false
	for e: Vector2i in [Vector2i(ids.x,ids.y),Vector2i(ids.y,ids.z),Vector2i(ids.z,ids.x)]:
		if e.x != e.y and f.links[edge_ids[Vector2i(mini(e.x,e.y),maxi(e.x,e.y))]] == 0:
			return false
	return true

func extension(f: Frame, j: int) -> float:
	var e := edges[j]
	return f.p[e.x].distance_to(f.p[e.y]) / maxf(.0001, rest[e.x].distance_to(rest[e.y]))

## Effective display radius only. Material constants are not inferred.
func neck_width(f: Frame, j: int) -> float:
	if f.links[j] == 0:
		return 0.0
	return .056 / (sqrt(maxf(1.0, extension(f, j))) * (1.0 + 4.0*f.load[j]))
