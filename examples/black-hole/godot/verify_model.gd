extends SceneTree

const Model = preload("res://model.gd")
const Tidal = preload("res://tidal.gd")
const Tracking = preload("res://tracking.gd")
const Net = preload("res://material_transport.gd")
const NullSky = preload("res://null_sky.gd")
const Capture = preload("res://capture.gd")
const Main = preload("res://main.tscn")
const Descent = preload("res://descent.gd")
const Internal = preload("res://internal.gd")
const EVENT_REFERENCE: Dictionary[float, float] = {2.0: 0.731, 4.0: 1.462, 100.0: 20.724}
var failures := 0

func expect(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		printerr(message)

func reference(x: float, start: float) -> float:
	var dx := (start - x) / 100000.0
	var sum := 0.0
	for i in range(100000):
		var root := sqrt(x + (float(i) + 0.5) * dx)
		sum += root / (1.0 - 1.0 / root)
	return dx * sum

func check_tides() -> void:
	for mass: float in [10.0, 4e6]:
		for start: float in [1.001, 2.0, 4.0, 100.0]:
			var tide := Tidal.new(mass, start)
			var fine := Tidal.new(mass, start, Tidal.STEPS * 2)
			var initial := tide.sample(start)
			expect(initial.center_scale == 1.0 and initial.center_rate == 0.0 and initial.across() == 1.0 and not initial.broken, "initial rest state")
			for x: float in [minf(start, 1.01), 1.0, 0.99, 0.20, Model.STOP]:
				var a := tide.sample(x)
				var b := fine.sample(x)
				expect(a.broken == b.broken, "resolution-dependent failure class")
				expect(absf(a.center_scale - b.center_scale) < 0.001 * maxf(1.0, b.center_scale), "center convergence")
				expect(absf(a.piece_scale - b.piece_scale) < 0.001 * maxf(1.0, b.piece_scale), "shape convergence")
				expect(absf(a.center_rate - b.center_rate) < 0.002 * maxf(1.0, absf(b.center_rate)), "rate convergence")
			var end := tide.sample(Model.STOP)
			print("mass=%.0f start=%.3f event=%.8f end D=%.8f L=%.8f gap=%.8f" % [mass, start, tide.event_x, end.center_scale, end.piece_scale, end.gap()])
			if mass == 4e6:
				expect(tide.event_x < 0.0 and not end.broken and end.piece_scale < 1.003, "supermassive intact case")
				continue
			var e := tide.event_x
			if EVENT_REFERENCE.has(start):
				expect(absf(e - EVENT_REFERENCE[start]) < 0.001, "independent event reference at start=%.3f" % start)
			expect(e > Model.STOP and e < start and absf(e / fine.event_x - 1.0) < 0.001, "failure crossing convergence")
			var release_time := tide.elapsed(start, e)
			var end_time := tide.elapsed(start, Model.STOP)
			expect(release_time > 0.0 and release_time < end_time, "failure proper time outside fall interval")
			var pre := tide.sample(e * (1.0 + 1e-8))
			var post := tide.sample(e * (1.0 - 1e-8))
			expect(not pre.broken and post.broken, "failure bracket")
			expect(absf(pre.center_scale - post.center_scale) < 1e-6 and absf(post.center_scale - Tidal.LIMIT) < 1e-6, "position continuity")
			expect(absf(pre.center_rate - post.center_rate) < 1e-6 * absf(post.center_rate), "velocity continuity")
			expect(absf(pre.piece_scale - post.piece_scale) < 1e-6 and absf(pre.piece_rate - post.piece_rate) < 1e-6 * absf(post.piece_rate), "piece shape/rate continuity")
			expect(post.gap() < 1e-10 and absf(post.center_rate - post.piece_rate) < 1e-6 * absf(post.center_rate), "gap opened with an impulse")
			var halfway := tide.sample(sqrt(e * Model.STOP))
			expect(end.broken and end.gap() > halfway.gap() and halfway.gap() > post.gap() and end.across() < 1.0 and end.center_rate > post.center_rate, "detached relative motion")
	var near := Tidal.new(10.0, 2.0)
	var far := Tidal.new(10.0, 100.0)
	expect(near.event_x < 1.0 and far.event_x > 1.0, "failure improperly tied to horizon")
	var gap := near.sample(Model.STOP).gap()
	var fine_gap := Tidal.new(10.0, 2.0, Tidal.STEPS * 2).sample(Model.STOP).gap()
	expect(near.event_x > 0.730 and near.event_x < 0.732, "default failure radius changed")
	expect(gap > 5.8e-6 and gap < 6.0e-6 and absf(gap - fine_gap) < 0.02e-6, "default physical gap benchmark/convergence")
	expect(near.sample(0.20).gap() > 0.0 and near.sample(0.20).gap() < gap, "default gap did not grow")

func check_material() -> void:
	var d := Tracking.displacement(1e8, PI)
	var e := Tracking.displacement(-5e7, PI)
	expect(absf(d / 2e-30 - 1.0) < 1e-6 and absf(e / -1e-30 - 1.0) < 1e-6, "signed microscopic peaks")
	expect(Tracking.displacement(0.0, PI) == 0.0 and Tracking.displacement(1e8, 0.0) == 0.0, "zero gradient/phase")
	var a := Tracking.gradient(Model.rs(10), 1.0)
	var b := Tracking.gradient(Model.rs(10), 0.5)
	var c := Tracking.gradient(Model.rs(4e6), 1.0)
	expect(absf(Tracking.displacement(b, PI) / Tracking.displacement(a, PI) - 8.0) < 1e-6 and c < a * 1e-10, "microscopic scale comparisons")
	var orbit := Tidal.new(10, 2)
	var history := Net.new(orbit)
	var intact := orbit.sample(1.0)
	for edge: Vector2i in Net.LINKS:
		expect(absf(Net.strain(edge, orbit.sample(2.0))) < 1e-7 and Net.connected(edge, false), "rest lengths/topology")
	var seed := PackedFloat64Array()
	seed.resize(Net.REST.size())
	seed[6] = 1.0
	var normal := Net.relax(seed, intact, 1.0, 0.25, false)
	var weakened := Net.relax(seed, intact, 1.0, 0.25, false, 6)
	expect(normal[4] > weakened[4] and weakened[4] == 0.0, "edge perturbation did not affect downstream sample")
	var detached := orbit.sample(0.2)
	expect(Net.relax(seed, detached, 1.0, 0.25, false)[4] == 0.0, "transport crossed the severed path")
	var full_warp := Net.deformation(intact)
	var perturbed_warp := Net.deformation(intact, 6)
	expect(Net.warp(0.08, full_warp) != Net.warp(0.08, perturbed_warp), "edge strain did not affect display warp")
	for table: Array[PackedFloat64Array] in [history.normal, history.distributed]:
		for frame in table:
			for value in frame:
				expect(is_finite(value) and value >= 0 and value <= 1, "unbounded material transport")
	expect(history.activity(history.cut_time, false) == history.activity(history.cut_time, true), "H changed release boundary state")
	var residual := history.activity(history.span, false)
	var islands := history.activity(history.span, true)
	expect(islands[1] > residual[1] and islands[10] > residual[10], "both isolated sources must sustain activity")

func check_optics() -> void:
	for row: Array in [[2.0,30.50621,65.489012],[1.5,35.26439,63.231824],[1.0,42.10345,59.911817],[.2,65.42362,45.946828],[.05,77.32572,34.441685]]:
		var x: float = row[0]
		var v := 1.0 / sqrt(x)
		var analytic := acos((6.75*v + x*(x-1.5)*sqrt(1.0+3.0/x))/(x*x+6.75*v*v))
		var edge := NullSky.shadow(x)
		var a := NullSky.trace(x, PI*.5)
		var b := NullSky.trace(x, PI*.5, .04)
		print("sky x=%.3f alpha=%.8f phi=%.8f fine=%.8f work=%d/%d" % [x, rad_to_deg(edge), rad_to_deg(a[1]), rad_to_deg(b[1]), int(a[2]), int(b[2])])
		expect(absf(rad_to_deg(edge)-float(row[1])) < .01 and absf(rad_to_deg(edge-analytic)) < .01, "shadow benchmark")
		for ray in [a,b]:
			expect(int(ray[0]) == NullSky.SKY and absf(rad_to_deg(ray[1])-float(row[2])) < .01, "null ray benchmark/refinement")
		expect(int(NullSky.trace(x, edge-.00025)[0]) == NullSky.CAPTURE and int(NullSky.trace(x, edge+.00025)[0]) == NullSky.SKY, "critical bracket")
		expect(int(NullSky.trace(x, 0)[0]) == NullSky.CAPTURE and NullSky.trace(x, PI)[1] == 0.0, "radial limits")
	expect(not NullSky.escapes(.2, .20) and NullSky.trace(2.0, deg_to_rad(33.0))[3] == 1.0, "nonpositive energy or turning branch")
	expect(absf(NullSky.trace(1.00001, PI*.5)[1]-NullSky.trace(.99999, PI*.5)[1]) < .0001, "optical horizon continuity")
	var direction := NullSky.source(PI/3.0, PI/2.0)
	expect(absf(direction.x) < 1e-6 and absf(direction.y-sqrt(3.0)/2.0) < 1e-6 and absf(direction.z-.5) < 1e-6, "off-axis azimuth")

func check_transport_refinement() -> void:
	for mass: float in [10.0, 4e6]:
		for start: float in [2.0, 4.0, 100.0]:
			var orbit := Tidal.new(mass, start)
			var a := Net.new(orbit)
			var b := Net.new(orbit, Net.CELLS, 16)
			var residual := 0.0
			for x: float in [1.0, .40, .20, Model.STOP]:
				var t := orbit.elapsed(start, x)
				for islands: bool in [false, true]:
					var coarse := a.activity(t, islands)
					var fine := b.activity(t, islands)
					for i in range(coarse.size()):
						residual = maxf(residual, absf(coarse[i]-fine[i]))
				if mass == 4e6:
					expect(a.activity(t, false) == a.activity(t, true), "H affected intact control")
			print("transport %.0f/%.0f residual %.8f" % [mass,start,residual])
			expect(residual <= .02, "proper-time transport refinement")

func check_capture() -> void:
	for row: Array in [[1.0, 2.979400, 2.371922], [.05, 3.305486, 4.395938]]:
		var x: float = row[0]
		var a := Capture.orbit(x)
		var b := Capture.orbit(x, Capture.STEPS * 2)
		print("capture x=%.2f s=%.10f phi=%.10f refined=(%.10f, %.10f)" % [x, a[0], a[1], b[0], b[1]])
		for j in range(2):
			expect(absf(a[j] - float(row[j+1])) <= 1e-5 and absf(a[j]-b[j]) <= 1e-5, "capture benchmark/refinement")
	var p := Vector3(.1, .21, -.16)
	expect(Capture.tide(.7, .1, p).distance_to(Capture.tide(.7, .9, p)) > .1, "tide did not rotate")

func _initialize() -> void:
	var samples: Array[float] = [1.5, 1.1, 1.01]
	var expected: Array[float] = [2.762642, 7.024241, 11.856247]
	for i in range(samples.size()):
		var x: float = samples[i]
		var u := reference(x, 2.0)
		var got := Model.arrival(x, 2.0)
		var inv := Model.received(u, 2.0)
		print("x=%.3f midpoint=%.10f closed=%.10f inverse=%.10f" % [x, u, got, inv])
		expect(absf(u - expected[i]) < 1e-5 and absf(u - got) < 1e-5, "arrival mismatch")
		expect(absf(inv - x) < 1e-5, "inverse mismatch")
	for s: float in [1.001, 2.0, 4.0, 100.0]:
		expect(Model.arrival(s, s) == 0.0 and Model.display_clock(s, s) == 0.0 and Model.received(0.0, s) == s, "start mismatch")
		var last_u := -1.0
		var last_emit: float = s
		for x: float in [s, (s + 1.0) * 0.5, 1.00000001, 1.0, 0.99, 0.2, Model.STOP]:
			var u := Model.display_clock(x, s)
			var e := Model.received(u, s)
			expect(is_finite(u) and u > last_u and 1.0 < e and e <= last_emit, "display/causality mismatch")
			last_u = u
			last_emit = e
		expect(Model.arrival(1.00000001, s) > Model.arrival((s + 1.0) * 0.5, s), "near-horizon ordering")
		expect(is_inf(Model.arrival(1.0, s)) and is_inf(Model.arrival(Model.STOP, s)), "non-exterior arrival")
		expect(Model.received(1e4, s) > 1.0, "representable exterior inverse clamp")
	for sample: Array in [[10.0, 65.7e-6, 2.06e8], [4e6, 26.3, 0.00129]]:
		var mass: float = sample[0]
		var rs := Model.rs(mass)
		var t := Model.time_unit(rs)
		var a := Model.tide(1.0, rs)
		print("mass=%.0f horizon time=%.10f s tide=%.10f m/s²" % [mass, t, a])
		expect(absf(t / float(sample[1]) - 1.0) < 0.01 and absf(a / float(sample[2]) - 1.0) < 0.01, "horizon benchmark")
		var stop_time := Model.p(Model.STOP) * t
		expect(stop_time > 0.0 and stop_time < t, "positive cutoff")
		var elapsed := Tidal.new(mass, 2.0).elapsed(2.0, Model.STOP)
		expect(absf(elapsed / (t * (pow(2.0, 1.5) - pow(Model.STOP, 1.5))) - 1.0) < 1e-12, "proper time mapping")
	check_tides()
	check_material()
	check_optics()
	check_transport_refinement()
	check_capture()
	check_internal_model.call_deferred()

func check_internal_model() -> void:
	var scene := Main.instantiate() as Descent
	root.add_child(scene)
	var spin := scene.spin
	var h := spin.history
	var inside := spin.interior
	expect(not h.frames.is_empty() and not inside.parts.is_empty(), "internal model lacks posed GLB samples")
	if not h.frames.is_empty():
		var end := h.frames.size()-1
		var first_release := end
		var last_release := -1
		var released := 0
		var delayed := 0
		var end_motion := 0.0
		var max_strain := 0.0
		var drift := 0.0
		var marks := PackedInt32Array([0,0,0])
		var matched_delta := 0.0
		var mixed_samples := 0
		var first_releases := PackedInt32Array([end+1,end+1,end+1])
		var last_releases := PackedInt32Array([-1,-1,-1])
		var regional_strain: Dictionary[String, float] = {}
		var released_by_frame := PackedInt32Array()
		released_by_frame.resize(end+1)
		for part in inside.parts:
			var rest := inside.local_pose(part, h, 0, 0.0)
			expect(rest.is_equal_approx(part.rest) and part.ids.z >= 0, "initial internal pose/registration differs")
			var stronger := inside.release_index(part, h, 2.0)
			var intact := inside.release_index(part, h, 1.0, true)
			expect(intact == -1 and (part.release >= 0 or stronger < 0), "invalid stronger/intact control")
			if part.release < 0:
				continue
			released += 1
			var kind := 0 if part.soft else (1 if part.joint else 2)
			marks[kind] += 1
			first_releases[kind] = mini(first_releases[kind], part.release)
			last_releases[kind] = maxi(last_releases[kind], part.release)
			released_by_frame[part.release] += 1
			expect(stronger < 0 or stronger >= part.release, "stronger support failed sooner")
			delayed += int(stronger < 0 or stronger > part.release)
			first_release = mini(first_release, part.release)
			last_release = maxi(last_release, part.release)
			var a := inside.local_pose(part, h, maxi(part.release, end-35), 0.0)
			var b := inside.local_pose(part, h, end, 0.0)
			var owner := part.ids.x
			expect(b.origin.distance_to(h.frames[end].p[owner]) < .04 and b.basis.x.length() <= .065 and b.basis.y.length() <= .065 and b.basis.z.length() <= .065, "terminal local remnant spans beyond owner")
			end_motion = maxf(end_motion, a.origin.distance_to(b.origin))
			var f := h.frames[part.release]
			var r := h.rest[part.ids.y]-h.rest[owner]
			var d := f.p[part.ids.y]-f.p[owner]
			var strain := (d-r).length()/r.length()
			max_strain = maxf(max_strain, strain)
			regional_strain[part.label] = maxf(regional_strain.get(part.label, 0.0), strain)
			for k in range(1, end+1):
				var frame := h.frames[k]
				if k < part.release:
					expect(frame.component[owner] == frame.component[part.ids.y] and frame.component[owner] == frame.component[part.ids.z] and frame.degree[owner] > 0, "supported part crosses disconnected components")
				else:
					var local := inside.local_pose(part, h, k, .5)
					var owner_position := frame.p[owner].lerp(h.frames[mini(end,k+1)].p[owner], .5)
					expect(local.origin.distance_to(owner_position) < .04 and maxf(local.basis.x.length(), maxf(local.basis.y.length(), local.basis.z.length())) <= .065, "released geometry does not stay within its moving owner envelope")
			if part.soft:
				drift = maxf(drift, ((b.origin-h.frames[end].p[owner])-(a.origin-h.frames[maxi(part.release,end-35)].p[owner])).length())
				# Hold geometry, triad, history, and sample fixed; change only response class.
				var rigid := Internal.Part.new()
				rigid.rest = part.rest
				rigid.ids = part.ids
				rigid.inverse = part.inverse
				rigid.release = part.release
				for k in range(1, part.release):
					var soft_pose := inside.local_pose(part, h, k, 0.0)
					var rigid_pose := inside.local_pose(rigid, h, k, 0.0)
					for axis in range(3):
						var rest_length := part.rest.basis[axis].length()
						if rest_length <= .0001:
							continue
						var soft_change := absf(soft_pose.basis[axis].length()/rest_length - 1.0)
						var rigid_change := absf(rigid_pose.basis[axis].length()/rest_length - 1.0)
						matched_delta = maxf(matched_delta, soft_change-rigid_change)
		var running := 0
		for count in released_by_frame:
			running += count
			mixed_samples += int(running > 0 and running < inside.parts.size())
		for kind in range(3):
			if marks[kind] > 0:
				var first := first_releases[kind]
				var last := last_releases[kind]
				print("internal class=%d count=%d first_s=[%.9f,%.9f] last_s=[%.9f,%.9f]" % [kind, marks[kind], h.frames[first-1].s, h.frames[first].s, h.frames[last-1].s, h.frames[last].s])
		print("internal regional release strain=%s matched soft-minus-rigid=%.8f mixed samples=%d" % [regional_strain, matched_delta, mixed_samples])
		expect(matched_delta > .0001 and mixed_samples > 0 and marks[2] > 0, "missing differential deformation or mixed supported/released interval")
		print("internal releases soft/joint/rigid=%s first=%d last=%d delayed=%d max_strain=%.6f relative_drift=%.6f end_motion=%.6f" % [str(marks), first_release, last_release, delayed, max_strain, drift, end_motion])
		expect(first_release < last_release and released == inside.parts.size() and marks[0] > 0 and marks[1] > 0 and delayed > 0 and end_motion > .0001 and drift > .000001, "missing staged release, strength sensitivity or moving debris")
		var u := (first_release+.01)/float(end)
		scene.scrub(u)
		var f := h.frames[spin.frame_index]
		var positions := f.p.duplicate()
		var velocities := f.v.duplicate()
		var links := f.links.duplicate()
		var components := f.component.duplicate()
		var loads := f.load.duplicate()
		var writes := inside.writes.duplicate()
		scene.set_spin_inside(1)
		expect(f == h.frames[spin.frame_index] and f.p == positions and f.v == velocities and f.links == links and f.component == components and f.load == loads and writes == inside.writes, "interior presentation changed the matched physical sample")
		scene.scrub(1.0)
		scene.restart()
		scene.scrub(u)
		expect(f == h.frames[spin.frame_index] and f.p == positions and f.v == velocities and f.links == links and f.component == components and writes == inside.writes, "internal replay changed physical or display history")
	scene.queue_free()
	print("PASS" if failures == 0 else "FAIL (%s)" % failures)
	quit(0 if failures == 0 else 1)
