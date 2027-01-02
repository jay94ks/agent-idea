extends RefCounted
## Hypothetical effective material network, not anatomy. Metres before display mapping.
const Tidal = preload("res://tidal.gd")
const CELLS := 240
const REST := [Vector3(.045, -.44, -.065), Vector3(-.032, -.44, .065), Vector3(-.042, -.24, -.075), Vector3(.073, -.24, .075), Vector3(.080, -.08, -.11), Vector3(-.056, -.08, .11), Vector3(-.062, .08, -.16), Vector3(.080, .08, .16), Vector3(.102, .25, -.11), Vector3(-.052, .25, .11), Vector3(.046, .43, -.037), Vector3(-.039, .43, .037), Vector3(0, -.24, 0), Vector3(0, .25, 0)]
const LINKS := [Vector2i(0,2), Vector2i(1,3), Vector2i(2,3), Vector2i(2,4), Vector2i(3,5), Vector2i(4,5), Vector2i(4,6), Vector2i(5,7), Vector2i(6,7), Vector2i(6,8), Vector2i(7,9), Vector2i(8,9), Vector2i(8,10), Vector2i(9,11), Vector2i(10,11), Vector2i(2,12), Vector2i(3,12), Vector2i(8,13), Vector2i(9,13)]
var times := PackedFloat64Array()
var normal: Array[PackedFloat64Array] = []
var distributed: Array[PackedFloat64Array] = []
var cut_time := INF
var span := 1.0

static func position_m(p: Vector3, s: Tidal.Sample) -> Vector3:
	var y := p.y * 2.0 * s.piece_scale
	if s.broken:
		y += signf(p.y) * s.gap() * 0.5
	return Vector3(p.x * 2.0 * s.across(), y, p.z * 2.0 * s.across())

static func connected(edge: Vector2i, broken: bool) -> bool:
	return not broken or half(edge.x) == half(edge.y)

static func half(i: int) -> int:
	return 0 if i < 6 or i == 12 else 1

static func band(i: int) -> int:
	return (1 if i == 12 else 4) if i >= 12 else i >> 1

static func strain(edge: Vector2i, s: Tidal.Sample) -> float:
	return position_m(REST[edge.x], s).distance_to(position_m(REST[edge.y], s)) / (2.0 * REST[edge.x].distance_to(REST[edge.y])) - 1.0

static func relax(prev: PackedFloat64Array, s: Tidal.Sample, step: float, phase: float, island_sources: bool, weakened: int = -1) -> PackedFloat64Array:
	var sum := PackedFloat64Array()
	sum.resize(REST.size())
	var weights := sum.duplicate()
	for i in range(LINKS.size()):
		var e: Vector2i = LINKS[i]
		if not connected(e, s.broken) or i == weakened:
			continue
		var w := exp(-4.5 * absf(strain(e, s)))
		sum[e.x] += w * prev[e.y]
		sum[e.y] += w * prev[e.x]
		weights[e.x] += w
		weights[e.y] += w
	var out := prev.duplicate()
	for i in range(REST.size()):
		# Convex exchange with slack self weight: loss of conductance reduces transport.
		var mixed := prev[i] + step * 0.55 * (sum[i] - weights[i] * prev[i]) / 4.0
		var active := (not s.broken and i == 10) or (s.broken and island_sources and (i == 1 or i == 10))
		var source := (0.55 + 0.45 * sin(phase * TAU * 13.0 + float(i))) if active else 0.0
		var loss := (1.0 - exp(-step * 0.055))
		out[i] = lerpf(mixed * (1.0 - loss), source, step * 0.82 if active else 0.0)
	return out

func _init(tidal: Tidal, cells: int = CELLS, substeps: int = 8) -> void:
	span = tidal.elapsed(tidal.start, 0.05)
	if tidal.event_x > 0.0:
		cut_time = tidal.elapsed(tidal.start, tidal.event_x)
	# A log-radius grid resolves late infall; insert release exactly as a cell boundary.
	for i in range(cells + 1):
		var x := tidal.start * pow(0.05 / tidal.start, float(i) / cells)
		times.append(tidal.elapsed(tidal.start, x))
	if cut_time < INF:
		times.append(cut_time)
		times.sort()
	var a := PackedFloat64Array()
	a.resize(REST.size())
	a.fill(0.32)
	var b := a.duplicate()
	normal.append(a)
	distributed.append(b)
	for i in range(1, times.size()):
		# Uniform proper-time subdivisions of each event-bracketed knot interval.
		var dt := (times[i] - times[i-1]) / substeps
		for j in range(substeps):
			var mid := times[i-1] + (j + .5) * dt
			var x := pow(lerpf(pow(tidal.start, 1.5), pow(0.05, 1.5), mid / span), 2.0 / 3.0)
			var s := tidal.sample(x)
			var scale_time := (span - cut_time) if s.broken else minf(span, cut_time)
			var step := 1.0 - exp(-130.0 * dt / maxf(1e-15, scale_time))
			var phase := (mid - cut_time) / scale_time if s.broken else mid / scale_time
			a = relax(a, s, step, phase, false)
			b = relax(b, s, step, phase, true)
		normal.append(a)
		distributed.append(b)

func activity(t: float, islands: bool) -> PackedFloat64Array:
	var table := distributed if islands else normal
	var hi := clampi(times.bsearch(t), 1, times.size() - 1)
	var lo := hi - 1
	var blend := clampf((t - times[lo]) / maxf(1e-20, times[hi] - times[lo]), 0.0, 1.0)
	var result := table[lo].duplicate()
	for i in range(result.size()):
		result[i] = lerpf(result[i], table[hi][i], blend)
	return result

static func deformation(s: Tidal.Sample, weakened: int = -1) -> PackedFloat32Array:
	# Each rest-height band has a bounded radial correction derived from incident
	# bond lengths. H changes only activity, never this geometry.
	var bands := PackedFloat32Array()
	bands.resize(6)
	for i in range(LINKS.size()):
		var e: Vector2i = LINKS[i]
		if i == weakened or not connected(e, s.broken):
			continue
		var stiffness := .78 + .10 * (i % 5) # illustrative heterogeneous material
		var distortion := clampf(strain(e, s), -1.0, 2.0) * 0.07 * stiffness
		bands[band(e.x)] += distortion
		bands[band(e.y)] += distortion
	return bands

static func warp(y: float, bands: PackedFloat32Array) -> float:
	return y * (1.0 + correction_at(y, bands))

static func correction_at(y: float, bands: PackedFloat32Array) -> float:
	var u := clampf((absf(y) - 0.08) / 0.36 * 2.0, 0.0, 2.0)
	var j := mini(int(u), 1)
	var i := 3 + j if y >= 0.0 else 2 - j
	var k := i + 1 if y >= 0.0 else i - 1
	return lerpf(bands[i], bands[k], smoothstep(0.0, 1.0, u - j))

static func surface(p: Vector3, bands: PackedFloat32Array, tear: float) -> Vector3:
	var stress := correction_at(p.y, bands)
	var twist := stress * sin(11.0 * p.y) * 1.8
	var wrinkle := 1.0 + .36 * stress * sin(35.0 * p.y + 17.0 * p.z)
	var tooth := tear * exp(-32.0 * absf(p.y)) * .026 * sin(46.0 * p.z + 18.0 * p.x)
	return Vector3((cos(twist)*p.x - sin(twist)*p.z)*wrinkle, warp(p.y, bands) + tooth, (sin(twist)*p.x + cos(twist)*p.z)*wrinkle)
