extends SceneTree

const Main = preload("res://main.tscn")
const Descent = preload("res://descent.gd")
const Model = preload("res://model.gd")
const Luna = preload("res://luna.gd")
const Tidal = preload("res://tidal.gd")
const NullSky = preload("res://null_sky.gd")
const Capture = preload("res://capture.gd")
const SpinDescent = preload("res://spin_descent.gd")
var failures := 0
var compare_gpu := false

func _initialize() -> void:
	run.call_deferred()

func expect(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		printerr(message)

func run() -> void:
	compare_gpu = DisplayServer.get_name() != "headless" and RenderingServer.get_current_rendering_method() == "forward_plus" and RenderingServer.get_current_rendering_driver_name() == "vulkan"
	print("Vulkan per-slot comparison enabled" if compare_gpu else "GPU unverified: CPU production transforms only (requires windowed Forward+ Vulkan)")
	var scene := Main.instantiate() as Descent
	root.add_child(scene)
	root.size = Vector2i(800, 500)
	await process_frame
	await check_spin(scene)
	await check_internal(scene)
	scene.select_view(3)
	check_tracking(scene)
	await check_tracking_resize(scene)
	check_sky_binding(scene)
	scene.select_view(1)
	scene.toggle_detail()
	await process_frame
	var detail := scene.detail
	expect(scene.actor.error.is_empty() and detail.rig.error.is_empty(), "Luna import rejected")
	expect(scene.actor.source != null and detail.rig.source != null, "missing Luna instance")
	if scene.actor.source == null or detail.rig.source == null or not scene.actor.error.is_empty() or not detail.rig.error.is_empty():
		quit(1)
		return
	expect(scene.actor.source.skin != null and detail.rig.source.skin != null, "original skin missing")
	expect(scene.actor.materials[0] != detail.rig.materials[0], "views share mutable material")
	expect(scene.paused and not scene.inside_view and scene.actor.visible and detail.signal_visible, "default Luna not in exterior")
	expect(detail.rig.sample_x == 2.0 and detail.rig.shape == Vector3.ONE, "weak-field source changed")
	check_axes(scene)
	check_default_split(scene)
	check_exterior_split(scene)
	await check_controls(scene)
	await check_hud_resize(scene)
	for mass: float in [10.0, 4e6]:
		if scene.mass != mass:
			scene.cycle_mass()
		for start: float in [1.001, 2.0, 4.0, 100.0]:
			scene.change_start(start)
			scene.inside_view = true
			scene.refresh()
			check_interpretation(scene, start, true)
			var event := scene.tidal.event_x
			if mass == 4e6:
				expect(event < 0.0, "unexpected release for 4 million solar masses")
			else:
				expect(event > Model.STOP, "light-mass release absent")
			if event > 0.0:
				for factor: float in [1.00000001, 0.99999999, 1.00000001]:
					scene.jump(event * factor)
					check_interpretation(scene, event * factor, true)
					expect(detail.history.text.contains("분리 x=") == (factor < 1.0), "release history bracket/rewind")
			scene.jump(0.20)
			var comparison := interpretation(scene)
			scene.change_start(4.0 if start == 2.0 else 2.0)
			scene.jump(0.20)
			check_interpretation(scene, 0.20, true)
			expect(comparison != interpretation(scene), "changed start left identical display at fixed radius")
			scene.change_start(start)
			scene.jump(0.20)
			expect(comparison == interpretation(scene), "restoring start changed fixed-radius display")
			for x: float in [1.01, 1.0, 0.99, 0.20, Model.STOP, 0.20, 0.99, 1.0, 1.01]:
				scene.jump(x)
				var real_x := minf(x, start)
				var at := scene.cursor
				var shape := detail.rig.shape
				var state := scene.tidal.sample(real_x)
				var position := detail.rig.pieces[1].position
				expect(detail.rig.sample_x == real_x and detail.note.text.contains("수신 영상 아님"), "incorrect local source")
				check_interpretation(scene, real_x, true)
				var before := interpretation(scene)
				expect(detail.rig.mount.visible != state.broken and detail.rig.pieces[1].visible == state.broken, "incorrect topology")
				if not state.broken:
					expect(detail.rig.gap_ratio == 0.0 and detail.rig.gel_mix == 0.0, "intact sample shows exaggerated gap")
					check_layers(detail.rig, 0.0, 1.0, "intact local control")
				expect(absf(shape.y - state.piece_scale) < 1e-5 and absf(shape.x - state.across()) < 1e-6, "mesh shape differs from sample")
				scene._process(0.5)
				scene.cycle_rate()
				expect(scene.cursor == at and detail.rig.shape == shape and detail.rig.pieces[1].position == position, "paused shape/position changed")
				expect(interpretation(scene) == before, "paused/rate interpretation drift")
				var camera_size := detail.camera.size
				detail.turn()
				detail.magnify()
				expect(detail.camera.size >= detail.rig.display_height() and detail.rig.shape == shape, "camera clips or changes state")
				detail.magnify()
				detail.turn()
				expect(is_equal_approx(detail.camera.size, camera_size), "camera round trip drifted")
				scene.inside_view = false
				scene.refresh()
				var emit := Model.received(Model.display_clock(real_x, start), start)
				var relative := clampf(Model.frequency(emit) / Model.frequency(start), 0.0, 1.0)
				var receives := emit > 1.0 and pow(relative, 2.2) > 0.004
				expect(emit > 1.0 and scene.actor.visible == receives and detail.signal_visible == receives, "receiver visibility gate")
				if receives:
					expect(scene.actor.sample_x == emit and detail.rig.sample_x == emit and detail.note.text.contains("외부 방출"), "wrong exterior sample")
					check_interpretation(scene, emit, false)
				else:
					expect(scene.actor.sample == null and detail.rig.sample == null, "stale sample below receiver cutoff")
					check_cleared(scene)
					expect(not scene.readout.text.contains("방출 x"), "hidden emission leaked into exterior HUD")
				scene.inside_view = true
				scene.refresh()
				expect(scene.cursor == at and detail.rig.sample_x == real_x and detail.rig.shape == shape, "view flip changed state")
				expect(interpretation(scene) == before, "switch back changed local interpretation")
			scene.restart()
			expect(scene.paused and scene.cursor == 0.0 and detail.rig.shape == Vector3.ONE, "restart did not restore intact rest state")
			check_interpretation(scene, start, true)
			check_axes(scene)
			scene.toggle_play()
			scene._process(0.10)
			scene.toggle_play()
			var played_x := scene.point_x()
			var played_shape := detail.rig.shape
			var played_copy := interpretation(scene)
			scene.jump(played_x)
			expect(detail.rig.shape == played_shape, "play/seek state mismatch")
			expect(interpretation(scene) == played_copy, "play/seek copy mismatch")
	print("PASS" if failures == 0 else "FAIL (%s)" % failures)
	quit(0 if failures == 0 else 1)

func spin_history(scene: Descent, cell: float) -> Capture:
	var actor := scene.actor
	var result := Capture.new()
	result.cell = cell
	var patches: Array[SpinDescent.Patch] = []
	SpinDescent.populate(result, actor.source.mesh, actor.mount.global_transform.affine_inverse() * actor.source.global_transform, patches)
	return result

func check_spin(scene: Descent) -> void:
	var spin := scene.spin
	var coarse := spin.history
	expect(scene.spin_view and spin.paused and spin.cursor == 0.0 and spin.is_visible_in_tree() and not scene.legacy_upper.visible and not scene.legacy_lower.visible and not scene.detail.visible and not scene.actor.visible, "fresh mode 4 is not paused and uncluttered")
	if coarse.frames.is_empty():
		expect(false, "production capture has no imported surface history")
		return
	var finish := coarse.frames.back() as Capture.Frame
	var first := coarse.frames[0]
	var partial := -1
	for k in range(coarse.frames.size()):
		var f := coarse.frames[k]
		if partial < 0 and f.largest < .74 and f.largest > .08:
			partial = k
		expect(absf(f.total/coarse.total_weight - 1.0) <= 1e-5, "GLB weight drift")
		for j in range(f.p.size()):
			if not f.p[j].is_finite() or not f.v[j].is_finite():
				expect(false, "nonfinite capture material")
				break
	expect(first.largest > .95 and finish.largest < .04 and coarse.secondary > 0 and partial >= 0, "missing progressive GLB fragmentation")
	var release_position_error := 0.0
	for bracket in coarse.breaks:
		var before := coarse.frames[bracket.y]
		var after := coarse.frames[bracket.z]
		var e := coarse.edges[bracket.x]
		for site: int in [e.x, e.y]:
			var expected := before.p[site] + after.v[site]*(after.s-before.s)
			release_position_error = maxf(release_position_error, expected.distance_to(after.p[site]))
		expect(before.links[bracket.x] == 1 and after.links[bracket.x] == 0, "invalid release topology bracket")
	expect(release_position_error < 1e-5, "release boundary position inconsistent with inherited motion")
	var rebreak_id := -1
	for lineage in coarse.rebreaks:
		var before := coarse.frames[lineage.x]
		var after := coarse.frames[lineage.y]
		var child_roots := {}
		for j in range(before.component.size()):
			if before.component[j] == lineage.z:
				child_roots[after.component[j]] = true
		expect(lineage.z != before.primary and child_roots.size() >= 2, "detached parent did not split")
		if rebreak_id < 0:
			rebreak_id = lineage.y
	var at_break := .62
	if not coarse.breaks.is_empty():
		var bracket := coarse.breaks[0]
		at_break = float(bracket.z) / Capture.STEPS
		var after := coarse.frames[bracket.z]
		expect(coarse.frames[bracket.y].links[bracket.x] == 1 and after.links[bracket.x] == 0 and absf(after.x - 1.0) > .001, "bad break bracket or horizon trigger")
	print("capture GLB sites=%d edges=%d work=%d first_u=%.6f partial=%d terminal_weight_fraction=%.8f secondary=%d first_secondary=%d release_position_error=%.12f" % [coarse.rest.size(), coarse.edges.size(), coarse.work, at_break, partial, finish.largest, coarse.secondary, rebreak_id, release_position_error])
	check_connected_narrowing(scene, coarse)
	for target: Vector2i in [Vector2i(1152,720), Vector2i(800,500), Vector2i(1152,720)]:
		root.size = target
		await process_frame
		var old_aim: Vector3
		var late_centers := PackedVector3Array()
		var late_radii := {}
		for u: float in [.38, .55, .82, .92, 1.0]:
			scene.scrub(u)
			check_remnant_writes(spin)
			var f := coarse.frames[spin.frame_index]
			for j in spin.neck_edges:
				expect(f.links[j] != 0 and coarse.neck_width(f, j) > 0.0, "rendered neck spans a broken link")
			print("capture window=%s progress=%.2f faces=%d isolated=%d necks=%d" % [target, u, spin.live_faces, spin.live_fragments, spin.neck_edges.size()])
			if u >= .82:
				var mean := Vector3.ZERO
				var geometry := Rect2()
				var radii := {}
				for slot in range(spin.remnant_sites.size()):
					var tf := spin.remnant_writes[slot]
					var pixel := scene.camera.unproject_position(tf.origin)
					geometry = Rect2(pixel, Vector2.ZERO) if slot == 0 else geometry.expand(pixel)
					mean += tf.origin
					radii[spin.remnant_sites[slot]] = tf.origin.slide(Vector3.UP).length()
				if not late_radii.is_empty():
					var matched := 0
					var inward := 0
					for id in radii:
						if late_radii.has(id):
							matched += 1
							inward += int(float(radii[id]) < float(late_radii[id]) - .01)
					print("capture late window=%s u=%.2f matched=%d inward=%d" % [target, u, matched, inward])
					expect(matched > 40 and inward * 2 > matched, "late matched remnants lack majority inward motion")
				late_radii = radii
				if spin.remnant_sites.size() > 0:
					late_centers.append(mean / spin.remnant_sites.size())
				expect(spin.remnant_sites.size() > 40 and maxf(geometry.size.x, geometry.size.y) > 30.0, "late remnant geometry missing or unresolved")
		if late_centers.size() == 3:
			for k in range(1, 3):
				expect(late_centers[k].slide(Vector3.UP).length() < late_centers[k-1].slide(Vector3.UP).length() - .01 and late_centers[k].distance_to(late_centers[k-1]) > .02, "late material did not move inward in scene coordinates")
		for u: float in [0.0, SpinDescent.progress_for(1.001), SpinDescent.progress_for(1.0), SpinDescent.progress_for(.999), maxf(0.0, at_break - 1.0/Capture.STEPS), at_break, float(maxi(0,partial))/Capture.STEPS, float(maxi(0,rebreak_id))/Capture.STEPS, 1.0]:
			scene.scrub(u)
			check_remnant_writes(spin)
			var pixels := Rect2(scene.camera.unproject_position(spin.points[0]), Vector2.ZERO)
			for p in spin.points:
				pixels = pixels.expand(scene.camera.unproject_position(p))
			var canvas := scene.get_viewport().get_visible_rect()
			expect(canvas.encloses(pixels) and maxf(pixels.size.x, pixels.size.y) > .16 * canvas.size.y, "capture projected subject is clipped or too small")
			if u == 0.0:
				old_aim = scene.optical.get_shader_parameter("capture_aim")
				continue
			if u == 1.0:
				var aim: Vector3 = scene.optical.get_shader_parameter("capture_aim")
				print("capture terminal window=%s start aim=%s end aim=%s delta=%.8f faces=%d isolated=%d" % [target, old_aim, aim, aim.distance_to(old_aim), spin.live_faces, spin.live_fragments])
				expect(aim.distance_to(old_aim) > .03 and spin.live_faces == 0 and spin.live_fragments > 40, "terminal stream or hole offset missing")
				check_stream_projection(scene, finish, pixels, target)
			var positions := spin.points.duplicate()
			var camera_pose := scene.camera.transform
			var local_count := spin.active_signals
			var local_sites := spin.signal_sites.duplicate()
			var material := spin.skin.mesh
			var gel_buffer := spin.gel.buffer
			var writes := spin.remnant_writes.duplicate()
			var ids := spin.remnant_sites.duplicate()
			var necks := spin.neck_edges.duplicate()
			send_key(KEY_H)
			expect(spin.points == positions and spin.skin.mesh == material and spin.gel.buffer == gel_buffer and scene.camera.transform.is_equal_approx(camera_pose), "H changed geometry or camera")
			expect(spin.neck_edges == necks, "H changed live neck topology")
			if u == 1.0:
				expect(spin.active_signals > local_count and spin.signal_sites != local_sites, "distributed end signal absent")
			send_key(KEY_H)
			scene.scrub(0.0)
			scene.scrub(u)
			expect(spin.points == positions and spin.active_signals == local_count and spin.signal_sites == local_sites, "seek/replay drift")
			expect(spin.neck_edges == necks and spin.gel.buffer == gel_buffer, "seek/replay changed necks or remnant material")
			expect(writes == spin.remnant_writes and ids == spin.remnant_sites, "seek/replay changed complete CPU remnant writes")
	scene.restart()
	scene.cycle_rate()
	send_key(KEY_SPACE)
	scene._process(SpinDescent.DURATION * .1)
	send_key(KEY_SPACE)
	var paused_at := spin.cursor
	scene._process(1.0)
	expect(spin.paused and absf(paused_at-.2) < .005 and spin.cursor == paused_at, "mode 4 Space/rate/pause")
	scene.select_view(1)
	expect(not spin.is_visible_in_tree() and not scene.optical.get_shader_parameter("capture"), "capture leaked into exterior")
	scene.select_view(4)
	expect(spin.cursor == paused_at and spin.paused and spin.is_visible_in_tree(), "mode 4 state lost on observer switch")
	scene.scrub(.98)
	send_key(KEY_SPACE)
	scene._process(SpinDescent.DURATION * .03)
	expect(spin.cursor == 1.0 and spin.paused and spin.live_faces == 0, "mode 4 playback did not stop on terminal material")
	scene.restart()
	expect(spin.cursor == 0.0 and spin.paused and spin.live_faces > 0, "mode 4 restart did not restore the surface")
	var comparison := spin_history(scene, Capture.CELL)
	comparison.build(10.0, true, Capture.STEPS*2)
	var fine := comparison.frames.back() as Capture.Frame
	var event_residual := INF
	if not comparison.breaks.is_empty():
		event_residual = absf(at_break - float(comparison.breaks[0].z) / (Capture.STEPS*2))
	print("capture half-step onset delta=%.8f terminal fraction delta=%.8f work=%d" % [event_residual, absf(fine.largest-finish.largest), comparison.work])
	expect(event_residual < .025 and absf(fine.largest-finish.largest) < .03, "capture step nonconvergence")
	comparison.build(10.0, false)
	expect(comparison.breaks.is_empty() and (comparison.frames.back() as Capture.Frame).largest == first.largest, "explicit no-break control disconnected")
	if not coarse.breaks.is_empty():
		# First release: topology differs but dynamics cannot differ until the
		# following step. Compare both endpoints against the matched intact run.
		var first_id := coarse.breaks[0].z
		var intact := comparison.frames[first_id]
		var released := coarse.frames[first_id]
		var dp := 0.0
		var dv := 0.0
		for j in range(released.p.size()):
			dp = maxf(dp, released.p[j].distance_to(intact.p[j]))
			dv = maxf(dv, released.v[j].distance_to(intact.v[j]))
		print("capture first release intact-control dp=%.12f dv=%.12f" % [dp, dv])
		expect(dp < 1e-6 and dv < 1e-6, "first release did not inherit intact position/velocity")
	comparison.build(4e6)
	expect(comparison.breaks.is_empty() and (comparison.frames.back() as Capture.Frame).largest == first.largest, "supermassive control disconnected")
	comparison.build(10.0, true, Capture.STEPS, -.32, .65)
	var match_id := Capture.STEPS / 3
	var baseline := coarse.frames[match_id].p
	var turned := comparison.frames[match_id].p
	expect(baseline[0].distance_to(turned[0]) > .0001, "changed orientation did not change local material motion")
	comparison = spin_history(scene, Capture.CELL*.8)
	comparison.build(10.0)
	print("capture spatial refinement sites=%d work=%d terminal fraction=%.8f first event=%s" % [comparison.rest.size(), comparison.work, (comparison.frames.back() as Capture.Frame).largest, str(comparison.breaks[0] if not comparison.breaks.is_empty() else Vector3i(-1,-1,-1))])
	expect(comparison.rest.size() > coarse.rest.size() and comparison.breaks.size() > 0 and (comparison.frames.back() as Capture.Frame).largest < .04, "capture site refinement lost collapse")

func check_connected_narrowing(scene: Descent, history: Capture) -> void:
	# Look for a three-frame witness on a single stable edge, then exercise
	# real scene presentation on both sides of its release. A missing neck
	# mesh or an empty neck list cannot satisfy this check.
	for event in history.breaks:
		var edge_id := event.x
		for k in range(event.y, 1, -1):
			var a := history.frames[k-2]
			var b := history.frames[k-1]
			var c := history.frames[k]
			var ea := history.extension(a, edge_id)
			var eb := history.extension(b, edge_id)
			var ec := history.extension(c, edge_id)
			if ea < 1.22 or eb <= ea or ec <= eb:
				continue
			var wa := history.neck_width(a, edge_id)
			var wb := history.neck_width(b, edge_id)
			var wc := history.neck_width(c, edge_id)
			if not (wa > wb and wb > wc and wc > 0.0):
				continue
			var distances := PackedFloat32Array()
			var edge := history.edges[edge_id]
			for index in range(k-2, k+1):
				# Sample inside the interval to avoid rounding onto its predecessor.
				scene.scrub((index + .01) / float(history.frames.size()-1))
				expect(scene.spin.frame_index == index and scene.spin.neck_edges.has(edge_id) and scene.spin.neck_mesh.get_surface_count() > 0, "connected witness missing from production mesh")
				distances.append(scene.spin.points[edge.x].distance_to(scene.spin.points[edge.y]))
			if distances[0] >= distances[1] or distances[1] >= distances[2]:
				continue
			scene.scrub(minf(1.0, (event.z + .01) / float(history.frames.size()-1)))
			expect(not scene.spin.neck_edges.has(edge_id), "released narrowing witness still rendered as a live neck")
			print("capture narrowing edge=%d frames=%d..%d release=%d widths=%s scene distances=%s" % [edge_id, k-2, k, event.z, Vector3(wa, wb, wc), distances])
			return
	expect(false, "no connected neck separated and narrowed for three samples before release")

func check_stream_projection(scene: Descent, f: Capture.Frame, bounds: Rect2, target: Vector2i) -> void:
	# Caption-free sample: centroid cross-track deviation of projected sites
	# ordered by simulated radial coordinate, not by screen position.
	var spin := scene.spin
	var radial := Capture.axes(f.phi).x
	var order: Array[int] = []
	var coords := PackedFloat32Array()
	var near := INF
	var far := -INF
	for j in range(f.p.size()):
		order.append(j)
		coords.append(radial.dot(f.pose * f.p[j]))
		var depth := -scene.camera.to_local(spin.points[j]).z
		near = minf(near, depth)
		far = maxf(far, depth)
	order.sort_custom(func(a: int, b: int) -> bool: return coords[a] < coords[b])
	var groups := PackedVector2Array([Vector2.ZERO, Vector2.ZERO, Vector2.ZERO])
	var counts := PackedInt32Array([0, 0, 0])
	for rank in range(order.size()):
		var group := floori(3.0 * rank / order.size())
		groups[group] += scene.camera.unproject_position(spin.points[order[rank]])
		counts[group] += 1
	for i in range(3):
		groups[i] /= maxi(1, counts[i])
	var chord := groups[2] - groups[0]
	var curve := absf(chord.normalized().cross(groups[1] - groups[0]))
	var max_width := 0.0
	var sweep := 0.0
	var previous := Vector3.ZERO
	var vertices: PackedVector3Array = spin.gel.mesh.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	for slot in range(spin.remnant_sites.size()):
		var tf := spin.remnant_writes[slot]
		var center := scene.camera.unproject_position(tf.origin)
		for vertex in vertices:
			max_width = maxf(max_width, 2.0 * center.distance_to(scene.camera.unproject_position(tf * vertex)))
	var remnant_ids := spin.remnant_sites
	for id in order:
		if not remnant_ids.has(id):
			continue
		var direction := spin.points[id].slide(Vector3.UP).normalized()
		if not previous.is_zero_approx():
			sweep += atan2(previous.cross(direction).dot(Vector3.UP), previous.dot(direction))
		previous = direction
	print("capture terminal extent=%.2f px max instance diameter bound=%.2f px signed sweep=%.3f rad" % [chord.length(), max_width, sweep])
	expect(max_width > 1.0 and chord.length() > 2.0 * max_width and absf(sweep) > .5, "terminal remnant mesh lacks resolved thin extent or angular sweep")
	print("capture terminal size=%s extent=%s radial centroid bend=%.3f logical px depth span=%.4f" % [target, bounds.size, curve, far-near])
	expect(near > scene.camera.near and far-near > .01 and chord.length() > 1.0 and curve > .5, "terminal projected stream has no resolved bend/depth")

func check_remnant_writes(spin: SpinDescent) -> void:
	var f := spin.history.frames[spin.frame_index]
	expect(spin.remnant_sample == Vector2(spin.frame_index, spin.frame_mix), "stale CPU remnant sample")
	expect(spin.remnant_writes.size() == spin.remnant_sites.size() and spin.remnant_sites.size() == spin.live_fragments, "CPU remnant slot count")
	var slot := 0
	for id in range(f.degree.size()):
		if f.degree[id] != 0 or spin.start_degree[id] <= 0:
			continue
		if slot >= mini(spin.remnant_sites.size(), spin.remnant_writes.size()):
			expect(false, "missing remnant slot")
			return
		var tf := spin.remnant_writes[slot]
		expect(spin.remnant_sites[slot] == id and tf.is_finite() and tf.origin == spin.points[id] and tf.basis.determinant() > 0.0, "invalid CPU remnant transform/site")
		if compare_gpu:
			var actual := spin.gel.get_instance_transform(slot)
			expect(actual.is_finite() and actual.origin.distance_to(tf.origin) <= .00001 and actual.basis.x.distance_to(tf.basis.x) <= .00001 and actual.basis.y.distance_to(tf.basis.y) <= .00001 and actual.basis.z.distance_to(tf.basis.z) <= .00001, "Vulkan remnant transform mismatch at slot %d" % slot)
		slot += 1
	expect(slot == spin.remnant_sites.size(), "stale CPU remnant slot")
	if compare_gpu:
		expect(spin.gel.visible_instance_count == slot, "Vulkan visible remnant count")

func click_control(control: Control) -> void:
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = control.get_global_rect().get_center()
		event.pressed = down
		root.push_input(event, true)

func check_internal(scene: Descent) -> void:
	var spin := scene.spin
	var inside := spin.interior
	if spin.history.frames.is_empty():
		return
	var partial := .55
	for k in range(spin.history.frames.size()):
		var f := spin.history.frames[k]
		if f.largest < .74 and f.largest > .08:
			partial = (float(k)+.01)/Capture.STEPS
			break
	for size: Vector2i in [Vector2i(1152,720), Vector2i(800,500), Vector2i(1152,720)]:
		root.size = size
		await process_frame
		await process_frame
		var canvas := root.get_visible_rect()
		for u: float in [0.0, partial, .82, .92, 1.0]:
			scene.scrub(u)
			check_remnant_writes(spin)
			var camera_pose := scene.camera.transform
			var writes := inside.writes.duplicate()
			var points := spin.points.duplicate()
			var f := spin.history.frames[spin.frame_index]
			if u == partial:
				send_key(KEY_SPACE)
			var paused := spin.paused
			click_control(scene.spin_inside)
			expect(spin.view_mode == 1 and inside.is_visible_in_tree() and spin.skin.transparency > .8, "internal pointer toggle/cutaway")
			expect(spin.cursor == u and spin.paused == paused and scene.camera.transform == camera_pose and spin.points == points and inside.writes == writes, "internal toggle altered sample, geometry, camera or transport")
			if not paused:
				send_key(KEY_SPACE)
			expect(canvas.encloses(scene.spin_inside.get_global_rect()), "internal control outside canvas")
			expect(inside.parts.size() > 30 and inside.writes.size() == inside.parts.size() and inside.sample == spin.remnant_sample, "missing registered writes or wrong interior sample")
			var max_pixels := 0.0
			var next_frame := spin.history.frames[mini(spin.frame_index+1, spin.history.frames.size()-1)]
			var phi := lerpf(f.phi, next_frame.phi, spin.frame_mix)
			var body_pose := f.pose.slerp(next_frame.pose, spin.frame_mix)
			var opening := 1.0-lerpf(f.largest, next_frame.largest, spin.frame_mix)
			for j in range(inside.parts.size()):
				var part := inside.parts[j]
				var tf := inside.writes[j]
				expect(tf.is_finite() and tf.is_equal_approx(part.node.transform) and part.ids.x >= 0 and inside.owners[j] == f.component[part.ids.x], "invalid interior mesh transform/component")
				if part.node.mesh is CapsuleMesh:
					var local_pose := inside.local_pose(part, spin.history, spin.frame_index, spin.frame_mix)
					# Project paired local half-span endpoints through the production map.
					# The displayed capsule extrapolates this centered secant to its full length.
					var local_a := local_pose * Vector3(0, -.25, 0)
					var local_b := local_pose * Vector3(0, .25, 0)
					var mapped_a := spin.mapped(body_pose*local_a, phi, u, opening)
					var mapped_b := spin.mapped(body_pose*local_b, phi, u, opening)
					var tip_a := part.node.transform * Vector3(0, -.5, 0)
					var tip_b := part.node.transform * Vector3(0, .5, 0)
					expect((tip_b-tip_a).distance_to(2.0*(mapped_b-mapped_a)) <= .00001, "capsule tip span differs from transformed sample endpoints")
					if u == 0.0:
						expect(absf(local_b.distance_to(local_a)*2.0-part.rest.basis.y.length()) <= .00001 and absf(tip_a.distance_to(tip_b)-3.35*part.rest.basis.y.length()) <= .00001, "rest capsule length differs from registered span")
				if u == 0.0:
					expect(inside.bounds.grow(.001).has_point(part.rest.origin), "interior rest center outside posed bounds")
				var center := scene.camera.unproject_position(tf.origin)
				for axis in range(3):
					for sign_value: float in [-.5,.5]:
						var endpoint := tf.origin + tf.basis[axis]*sign_value
						var pixel := scene.camera.unproject_position(endpoint)
						expect(not scene.camera.is_position_behind(endpoint) and canvas.has_point(pixel), "interior endpoint outside camera")
						max_pixels = maxf(max_pixels, center.distance_to(pixel))
			expect(max_pixels > 1.0, "unresolved schematic geometry")
			send_key(KEY_K)
			expect(spin.view_mode == 2 and not inside.parts[0].node.visible, "K did not hide soft parts")
			send_key(KEY_I)
			expect(spin.view_mode == 0 and not inside.visible and spin.skin.transparency == 0.0, "exterior cutaway leaked after I")
			scene.restart()
			check_remnant_writes(spin)
			expect(spin.remnant_sites.is_empty() and spin.remnant_writes.is_empty() and inside.sample == Vector2.ZERO, "restart left active late geometry slots")
			scene.scrub(u)
			expect(inside.writes == writes and spin.points == points, "interior rewind/replay drift")
		send_key(KEY_I)
		send_wheel(MOUSE_BUTTON_WHEEL_UP)
		expect(not inside.is_visible_in_tree(), "internal geometry leaked to exterior observer")
		send_key(KEY_4)
		expect(spin.view_mode == 1 and spin.cursor == 1.0, "return lost mode 4 view or cursor")
		click_control(scene.spin_inside)
		scene.restart()
		expect(spin.cursor == 0.0 and spin.paused and inside.sample == Vector2.ZERO, "internal restart retained stale sample")

func check_tracking(scene: Descent) -> void:
	var t := scene.tracking
	var actor := scene.actor
	expect(scene.tracking_view and not scene.detail.visible and t.is_visible_in_tree() and actor.visible, "default tracking scene is not playable")
	if not actor.error.is_empty() or actor.cut_meshes.size() != 2:
		expect(false, "tracking GLB unavailable: " + actor.error)
		return
	expect(scene.headline.text.begins_with("03 / 루나 추적") and actor.sample != null and actor.sample_x == scene.start_x, "tracking start overwritten by another view")
	var start_camera := scene.camera.transform
	send_key(KEY_SPACE)
	scene._process(4.0)
	send_key(KEY_SPACE)
	expect(scene.paused and scene.point_x() < 2.0 and scene.camera.transform != start_camera, "Space did not move the tracking perspective")
	# A zero-delta playing tick drops the manual override and exposes the
	# underlying slider mapping; a subsequent real tick must advance from it.
	scene.jump(.20)
	var at := scene.cursor
	expect(at > Descent.SPLIT and at < 1.0 and is_equal_approx(scene.seek.value, at) and not scene.play.disabled, "interior jump did not sync the tracking slider")
	send_key(KEY_SPACE)
	scene._process(0.0)
	expect(not scene.paused and absf(scene.point_x() - .20) < 1e-9, "Play resumed from stale cursor after interior jump")
	scene._process(.10)
	expect(scene.cursor > at and scene.point_x() < .20, "interior Play did not continue inward")
	send_key(KEY_SPACE)
	# Render-side binding: real surface override and the exact incident-band uniform.
	for x: float in [1.01, 1.0, .99, .73, .20, Model.STOP]:
		scene.jump(x)
		expect(scene.headline.text.begins_with("03 / 루나 추적") and actor.visible and actor.sample != null and actor.sample_x == x, "tracking actor/HUD did not keep the local sample at x=%s" % x)
		var mat := actor.cut_meshes[1].get_surface_override_material(0) as ShaderMaterial
		expect(mat != null and mat.get_shader_parameter("high") == Vector3(t.bands[3], t.bands[4], t.bands[5]), "transport bands not bound to GLB surface")
		expect(t.atoms[0].position.distance_to(t.atoms[1].position) >= .68 - 1e-6 and t.atoms[2].position.distance_to(t.atoms[3].position) <= .68 + 1e-6, "atom endpoint response has wrong sign")
		for i in range(2):
			var rod := t.bonds[i]
			var a := t.atoms[2*i].position
			var b := t.atoms[2*i+1].position
			expect(rod.transform * Vector3.DOWN == a or (rod.transform * Vector3.DOWN).distance_to(a) < 1e-6, "bond first endpoint")
			expect((rod.transform * Vector3.UP).distance_to(b) < 1e-6, "bond second endpoint")
		if actor.sample != null:
			expect(t.edges[6].visible != actor.sample.broken and (not actor.sample.broken or not t.pulses[6].visible), "cut edge still transmits")
			expect(actor.gel_mix == reference_mix(actor), "tracking altered physical gel curve")
	expect(scene.cursor == 1.0 and scene.seek.value == 1.0 and scene.paused and scene.play.disabled, "tracking terminal jump did not set terminal controls")
	send_key(KEY_SPACE)
	scene._process(.10)
	expect(scene.paused and scene.cursor == 1.0 and scene.point_x() == Model.STOP, "Play advanced past tracking endpoint")
	# At the same late cursor, tracking and first person can use the local
	# sample; the distant receiver cannot. Check the open detail as well.
	scene.toggle_detail()
	expect(scene.detail.signal_visible and scene.detail.rig.sample_x == Model.STOP and scene.detail.note.text.contains("수신 영상 아님"), "tracking detail overwritten at receiver cutoff")
	send_key(KEY_1)
	expect(scene.headline.text.begins_with("01 / 먼 외부") and not actor.visible and actor.sample == null, "late exterior received the tracking sample")
	check_cleared(scene)
	send_key(KEY_3)
	expect(actor.visible and actor.sample_x == Model.STOP and scene.detail.signal_visible and scene.detail.rig.sample_x == Model.STOP, "late tracking sample not restored after exterior cutoff")
	scene.toggle_detail()
	var unchanged := actor.pieces[1].transform
	var baseline := t.values.duplicate()
	var phase := t.phase
	send_key(KEY_H)
	expect(scene.distributed and t.values[1] > baseline[1] and t.values[10] > baseline[10] and actor.pieces[1].transform == unchanged and t.phase == phase, "H did not isolate assumptions from mechanics")
	send_key(KEY_H)
	expect(t.values == baseline, "H toggle not replayable")
	scene.jump(.20)
	scene.jump(Model.STOP)
	expect(t.values == baseline and t.phase == phase and actor.pieces[1].transform == unchanged, "tracking rewind changed endpoints")
	send_key(KEY_1)
	expect(not t.is_visible_in_tree() and not t.network.is_visible_in_tree() and actor.sample == null and actor.cut_meshes[1].get_surface_override_material(0) == null, "tracking leaked into exterior")
	send_wheel(MOUSE_BUTTON_WHEEL_DOWN)
	expect(not t.is_visible_in_tree() and not actor.visible and scene.inside_view, "tracking leaked into first person")
	send_key(KEY_3)
	expect(scene.tracking_view and t.is_visible_in_tree() and t.values == baseline, "3 did not restore tracking")
	send_key(KEY_1)
	scene.tracking_button.pressed.emit()
	expect(scene.tracking_view and not scene.inside_view, "tracking button did not restore view")
	scene.restart()

func check_sky_binding(scene: Descent) -> void:
	scene.select_view(2)
	for x: float in [2.0, 1.5, 1.0, .20, Model.STOP]:
		scene.jump(x)
		var sky := scene.null_sky
		var height := float(root.size.y)
		var edge: float = scene.optical.get_shader_parameter("shadow_edge")
		var v := 1.0/sqrt(x)
		var reference := acos((6.75*v+x*(x-1.5)*sqrt(1.0+3.0/x))/(x*x+6.75*v*v))
		expect(absf(edge-reference)*height/PI <= 2.0, "projected shader edge parameter")
		expect(scene.optical.get_shader_parameter("traced_phi") == sky.texture and sky.unresolved == 0 and not scene.actor.visible, "missing mode 2 solved sky or stale actor")
		for i: int in [24, 64, 128, 224]:
			var theta := NullSky.theta_at(sky.first, float(i)/(NullSky.SAMPLES-1))
			var ray := NullSky.trace(x, theta, .04)
			expect(int(ray[0]) == NullSky.SKY and absf(sky.table.get_pixel(i, 0).r-ray[1]) < deg_to_rad(.01), "uploaded direction sample/refinement")
	scene.select_view(1)
	expect(not scene.optical.get_shader_parameter("infaller") and scene.optical.get_shader_parameter("traced_phi") == null and not scene.actor.visible, "optical state leaked to receiver")
	scene.restart()

func check_tracking_resize(scene: Descent) -> void:
	for target: Vector2i in [Vector2i(1152, 720), Vector2i(800, 500), Vector2i(1152, 720)]:
		root.size = target
		for x: float in [2.0, 1.0, .40, .20, Model.STOP]:
			scene.jump(x)
			for _i in range(3):
				await process_frame
			var inset := scene.tracking.inset
			for corner: Vector3 in [Vector3(-1, -.74, 0), Vector3(1, .74, 0)]:
				expect(scene.safe.has_point(scene.camera.unproject_position(inset.to_global(corner))), "microscope frame outside tracking playfield")
			for endpoint in scene.tracking.nodes:
				expect(scene.safe.has_point(scene.camera.unproject_position(endpoint.global_position)), "tracking network outside playfield")
			if x == Model.STOP:
				for gel in scene.actor.gels:
					var lo := INF
					var hi := -INF
					var vertices: PackedVector3Array = gel.mesh.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
					for vertex in vertices:
						var pixel := scene.camera.unproject_position(gel.to_global(vertex))
						lo = minf(lo, pixel.x)
						hi = maxf(hi, pixel.x)
						expect(scene.safe.has_point(pixel), "core outside playfield")
					var stretch := root.get_stretch_transform().get_scale().x
					expect(gel.is_visible_in_tree() and (hi-lo)*stretch >= 32.0, "terminal projected core below 32 pixels")
			var upper := scene.headline.get_parent().get_parent() as Control
			var lower := scene.seek.get_parent().get_parent() as Control
			var disabled_at_end: BaseButton = scene.play if x == Model.STOP else null
			var canvas := Rect2(Vector2.ZERO, scene.detail.get_parent_area_size())
			for panel: Control in [upper, lower]:
				expect(canvas.encloses(panel.get_global_rect()), "tracking HUD outside logical canvas")
				check_hud_children(panel, panel.get_global_rect(), "tracking HUD", disabled_at_end)
	root.size = Vector2i(800, 500)
	scene.restart()

func check_axes(scene: Descent) -> void:
	var detail := scene.detail
	# The imported landmark direction (+X) was supplied by the Windows GLB probe.
	var front := Vector3.RIGHT
	var to_camera := (scene.camera.global_position - scene.actor.global_position).normalized()
	if scene.actor.visible:
		expect((scene.actor.global_basis * front).normalized().dot(to_camera) > 0.90, "observer not on the face side")
	expect(detail.camera.position.normalized().dot(front) > 0.999 and detail.mode.text.contains("정면"), "detail front axis/label")
	detail.turn()
	expect(absf(detail.camera.position.normalized().dot(Vector3.BACK)) > 0.999 and detail.mode.text.contains("측면"), "detail profile axis/label")
	detail.turn()
	for rig: Luna in [scene.actor, detail.rig]:
		if not rig.visible:
			continue # The hidden exterior rig need not hold the local rest sample.
		var original_in_rig := rig.global_transform.affine_inverse() * rig.source.global_transform
		var bounds := original_in_rig * rig.source.mesh.get_aabb()
		var divided := (rig.pieces[0].transform * rig.cut_meshes[0].mesh.get_aabb()).merge(rig.pieces[1].transform * rig.cut_meshes[1].mesh.get_aabb())
		expect(bounds.position.distance_to(divided.position) < 1e-4 and bounds.size.distance_to(divided.size) < 1e-4, "rest original/cut extents differ")
		for cut: MeshInstance3D in rig.cut_meshes:
			var material := cut.mesh.surface_get_material(0) as StandardMaterial3D
			expect(material != null and material.albedo_texture != null and rig.materials.has(material), "cut lost the original view's textured material")

func check_default_split(scene: Descent) -> void:
	var detail := scene.detail
	var rig := detail.rig
	scene.inside_view = true
	var event := scene.tidal.event_x
	scene.jump(event * (1.0 + 1e-8))
	var before := rig.pieces[1].position.y
	expect(rig.mount.visible and rig.gap_ratio == 0.0, "pre-failure detail is not connected")
	check_layers(rig, 0.0, 1.0, "before release")
	scene.jump(event * (1.0 - 1e-8))
	expect(not rig.mount.visible and rig.cut_meshes[1].visible and rig.gel_mix < 1e-6, "gel popped in at failure")
	expect(detail.note.text.contains("분리 표면"), "released surface label missing")
	expect(absf(rig.pieces[1].position.y - before) < 1e-6, "render centers jumped at failure")
	expect(rig.sample.broken, "release bracket did not cross event")
	var release_mix := rig.gel_mix
	check_layers(rig, reference_mix(rig), 1.0, "after release")
	scene.jump(0.73)
	var tiny_mix := rig.gel_mix
	expect(rig.sample.gap() > 0.0 and rig.sample.gap() < 1e-9, "x=.73 physical gap is not positive sub-nm")
	expect(tiny_mix > release_mix and absf(tiny_mix - 6.85e-12) < 1e-13, "x=.73 lost the tiny positive blend")
	check_layers(rig, reference_mix(rig), 1.0, "tiny positive gap")
	scene.jump(0.20)
	var middle_mix := rig.gel_mix
	expect(middle_mix > 0.01 and middle_mix < 0.99 and rig.cut_meshes[1].visible and rig.gels[1].visible, "missing intermediate gel transition")
	expect(absf(rig.sample.gap() * 1e6 - 2.46619776156) < 1e-4, "x=.20 physical gap drift")
	expect(middle_mix > tiny_mix and absf(middle_mix - 0.4898599464) <= 1e-5, "x=.20 blend drift")
	check_layers(rig, reference_mix(rig), 1.0, "intermediate gap")
	scene.jump(Model.STOP)
	var state := rig.sample
	var end_center := rig.pieces[1].position.y
	var end_gap := float(rig.pieces[1].position.y - rig.pieces[0].position.y) - state.piece_scale * 0.5
	expect(state.gap() > 5.8e-6 and state.gap() < 6.0e-6 and rig.gap_ratio > 0.23 and rig.gap_ratio < 0.25, "default detail separation not enlarged")
	expect(rig.gel_mix == 1.0 and not rig.cut_meshes[1].visible and rig.gels[0].visible and rig.gels[1].visible, "gel remnants not isolated")
	check_layers(rig, 1.0, 1.0, "gel only")
	expect(detail.note.text.contains("물리 틈") and detail.note.text.contains("μm") and detail.note.text.contains("과장") and detail.note.text.contains("젤 외형"), "display exaggeration or gel label missing")
	expect(end_gap / detail.camera.size > 0.08, "front gap less than 8% of viewport height")
	detail.turn()
	expect(end_gap / detail.camera.size > 0.08, "profile gap less than 8% of viewport height")
	detail.turn()
	scene.jump(0.20)
	expect(rig.gel_mix == middle_mix, "reverse seek changed gel blend")
	check_layers(rig, reference_mix(rig), 1.0, "rewind intermediate")
	scene.jump(0.73)
	expect(rig.gel_mix == tiny_mix, "rewind changed tiny blend")
	check_layers(rig, reference_mix(rig), 1.0, "rewind tiny gap")
	scene.jump(event * (1.0 - 1e-8))
	expect(rig.gel_mix == release_mix and rig.sample.broken, "rewind changed release state")
	check_layers(rig, reference_mix(rig), 1.0, "rewind release")
	scene.jump(event * (1.0 + 1e-8))
	expect(not rig.sample.broken, "rewind failed to reconnect original")
	check_layers(rig, 0.0, 1.0, "rewind intact")
	scene.jump(0.73)
	expect(rig.gel_mix == tiny_mix, "replay changed tiny blend")
	check_layers(rig, reference_mix(rig), 1.0, "replay tiny gap")
	scene.jump(0.20)
	expect(rig.gel_mix == middle_mix, "replay changed intermediate blend")
	check_layers(rig, reference_mix(rig), 1.0, "replay intermediate")
	scene.jump(Model.STOP)
	expect(rig.pieces[1].position.y == end_center, "replay changed rendered separation")
	check_layers(rig, 1.0, 1.0, "replay gel only")
	scene.inside_view = false
	scene.refresh()
	expect(not detail.signal_visible and rig.sample == null and rig.gap_ratio == 0.0, "stale local separation after exterior switch")
	scene.restart()

func check_exterior_split(scene: Descent) -> void:
	# At this start the release happens outside; check both production rigs at a
	# visible, delayed exterior sample rather than forcing an interior sample.
	scene.inside_view = false
	scene.change_start(100.0)
	scene.jump(10.0)
	var actor := scene.actor
	var detail := scene.detail
	var state := actor.sample
	var emit := Model.received(Model.display_clock(10.0, 100.0), 100.0)
	expect(actor.visible and detail.signal_visible and state != null and detail.rig.sample != null, "exterior split sample missing")
	if state != null and detail.rig.sample != null:
		check_interpretation(scene, emit, false)
		expect(absf(emit - 10.0) > 1e-4, "delayed fixture indistinguishable from local x")
		expect(emit > 1.0 and emit < scene.tidal.event_x and actor.sample_x == emit and detail.rig.sample_x == emit and state.broken, "not a received exterior split")
		expect(not actor.mount.visible and actor.pieces[0].visible and actor.pieces[1].visible, "exterior actor did not release")
		expect(actor.display_center == state.center_scale and is_equal_approx(actor.gap_ratio, state.gap() / state.piece_scale), "main actor magnified the physical gap")
		expect(state.gap() > 0.0 and detail.rig.gap_ratio > actor.gap_ratio and detail.rig.gel_mix == actor.gel_mix and detail.rig.shape == actor.shape, "detail spacing altered the shared shape or appearance")
		var alpha := pow(clampf(Model.frequency(emit) / Model.frequency(100.0), 0.0, 1.0), 2.2)
		var mix := reference_mix(actor)
		check_layers(actor, mix, alpha, "delayed main")
		check_layers(detail.rig, mix, alpha, "delayed detail")
		expect(absf(actor.shape.y - state.piece_scale) < 1e-5 and absf(actor.shape.x - state.across()) < 1e-6, "delayed main shape differs from physical sample")
		for i in range(2):
			var physical_y := (float(i) - 0.5) * state.center_scale * 0.5
			expect(absf(actor.pieces[i].position.y - physical_y) < 1e-6, "main rendered center differs from physical center")
			expect(detail.rig.pieces[i].scale == actor.pieces[i].scale, "detail spacing changed a half's shape")
			var outwards := -1.0 if i == 0 else 1.0
			expect(outwards * (detail.rig.pieces[i].position.y - actor.pieces[i].position.y) > 0.0, "detail half not offset outwards")
		var visible_copy := interpretation(scene)
		scene.jump(Model.STOP)
		expect(not actor.visible and actor.sample == null, "exterior actor retained cutoff emission")
		check_cleared(scene)
		scene.jump(10.0)
		expect(actor.visible and detail.signal_visible and detail.rig.sample_x == emit, "exterior rewind did not restore delayed emission")
		expect(interpretation(scene) == visible_copy, "exterior rewind changed interpretation of the same emission")
		var gel_scale := actor.gels[1].scale
		var gel_mat := actor.gels[1].material_override
		scene.select_view(3)
		scene.select_view(1)
		expect(actor.gels[1].scale == gel_scale and actor.gels[1].material_override == gel_mat, "tracking gel transform/material contaminated received exterior")
	scene.change_start(2.0)

func reference_mix(rig: Luna) -> float:
	# Independent engine builtin with well-separated edges and a scalar ratio.
	return smoothstep(0.0, 1.0, rig.sample.gap() / 0.000005) if rig.sample.broken else 0.0

func check_layers(rig: Luna, mix: float, intensity: float, label: String) -> void:
	expect(absf(rig.gel_mix - mix) < 1e-12, label + ": mix differs from unit-interval reference")
	var released := rig.sample.broken
	expect(rig.source.is_visible_in_tree() == (not released), label + ": original surface visibility")
	if not released:
		expect(absf(rig.source.transparency - (1.0 - intensity)) < 1e-7, label + ": original transparency")
	for i in range(2):
		var cut := rig.cut_meshes[i]
		var gel := rig.gels[i]
		var half := "%s half %d" % [label, i]
		expect(rig.pieces[i].is_visible_in_tree() == released, half + ": topology")
		expect(cut.is_visible_in_tree() == (released and mix < 1.0), half + ": cut visibility")
		expect(gel.is_visible_in_tree() == (released and mix > 0.0), half + ": gel visibility")
		# Renderer-facing values can quantize away a blend this small; the
		# scalar and visibility assertions above still require the tiny blend.
		expect(absf(cut.transparency - (1.0 - (1.0 - mix) * intensity)) < 1e-7, half + ": cut transparency")
		expect(absf(gel.transparency - (1.0 - mix * intensity)) < 1e-7, half + ": gel transparency")

func check_hud_resize(scene: Descent) -> void:
	var detail := scene.detail
	var upper := scene.headline.get_parent().get_parent() as Control
	var lower := scene.seek.get_parent().get_parent() as Control
	for window_size: Vector2i in [Vector2i(1152, 720), Vector2i(800, 500), Vector2i(1152, 720)]:
		root.size = window_size
		for local: bool in [false, true]:
			scene.inside_view = local
			if scene.mass != (10.0 if local else 4e6):
				scene.cycle_mass()
			scene.change_start(100.0 if local else 2.0)
			# Include the longer terminal headline and the gel-only detail copy.
			for x: float in [0.20 if local else 1.01, Model.STOP]:
				scene.jump(x)
				for _frame in range(3):
					await process_frame # Allow labels, containers and SubViewport to settle.
				var up := upper.get_global_rect()
				var down := lower.get_global_rect()
				var inset := detail.get_global_rect()
				var canvas := Rect2(Vector2.ZERO, detail.get_parent_area_size())
				var label := "%s local=%s x=%.2f" % [window_size, local, x]
				expect(root.size == window_size, label + ": window size not applied")
				expect(inset.position.y - up.end.y >= 7.99 and down.position.y - inset.end.y >= 7.99, label + ": HUD/detail clearance < 8 logical px")
				expect(detail.stage.size.y >= 64, label + ": detail playfield collapsed")
				expect(scene.play.disabled == (x == Model.STOP), label + ": unexpected play button availability")
				var disabled_at_end: BaseButton = scene.play if x == Model.STOP else null
				for frame: Control in [upper, detail, lower]:
					expect(canvas.encloses(frame.get_global_rect()), label + ": HUD frame outside logical canvas")
					check_hud_children(frame, frame.get_global_rect(), label, disabled_at_end)
				check_reading(scene, label)
				print("HUD window=%s logical canvas=%s margins=%.2f/%.2f logical px" % [label, canvas.size, inset.position.y - up.end.y, down.position.y - inset.end.y])
	scene.inside_view = false
	scene.change_start(2.0)
	scene.restart()

func check_hud_children(parent: Control, bounds: Rect2, context: String, disabled_at_end: BaseButton) -> void:
	for node in parent.get_children():
		var control := node as Control
		if control == null or not control.is_visible_in_tree():
			continue
		var label := context + " / " + str(control.name)
		expect(bounds.grow(0.01).encloses(control.get_global_rect()), label + ": control outside its container")
		var minimum := control.get_combined_minimum_size()
		expect(control.size.x + 0.01 >= minimum.x and control.size.y + 0.01 >= minimum.y, label + ": clipped minimum size")
		if control is Label:
			var text := control as Label
			expect(text.get_visible_line_count() == text.get_line_count(), label + ": clipped text lines")
		if control is BaseButton:
			var button := control as BaseButton
			expect(button.disabled == (button == disabled_at_end), label + ": unexpected disabled state")
			if button != disabled_at_end:
				expect(button.mouse_filter != Control.MOUSE_FILTER_IGNORE and button.focus_mode != Control.FOCUS_NONE, label + ": button not accessible")
				button.grab_focus()
				expect(button.has_focus(), label + ": button cannot take focus")
				button.release_focus()
		# SpinBox owns an internal editor; check the SpinBox as one widget.
		if control is Container and not control is ScrollContainer:
			check_hud_children(control, control.get_global_rect(), context, disabled_at_end)

func interpretation(scene: Descent) -> Array[String]:
	var d := scene.detail
	return [d.note.text, d.measures.text, d.history.text, d.hypotheses.text]

func check_cleared(scene: Descent) -> void:
	var d := scene.detail
	expect(not d.signal_visible and not d.rig.visible and d.rig.sample == null, "rig not cleared")
	expect(d.measures.text.is_empty() and d.history.text.is_empty() and d.hypotheses.text.is_empty() and not d.note.text.contains("Δτ"), "dynamic copy not cleared")

func seconds_match(text: String, reference: float) -> bool:
	var parts := text.split(" ", false)
	var scales := {"s": 1.0, "ms": 1e-3, "μs": 1e-6, "ns": 1e-9}
	if parts.size() != 2 or not parts[0].is_valid_float() or not scales.has(parts[1]):
		return false
	var unit: float = scales[parts[1]]
	return absf(parts[0].to_float() * unit - reference) <= 5.01e-7 * unit

func percent_matches(text: String, ratio: float) -> bool:
	var parts := text.trim_suffix("%").split("×10^")
	if not text.ends_with("%") or not parts[0].is_valid_float():
		return false
	var scale := pow(10.0, parts[1].to_int()) if parts.size() == 2 else 1.0
	var half_digit := (5e-5 if parts.size() == 2 else 5e-7) * scale
	return absf(parts[0].to_float() * scale - (ratio - 1.0) * 100.0) <= half_digit * 1.002

func check_interpretation(scene: Descent, x: float, local: bool) -> void:
	var d := scene.detail
	var sample: Tidal.Sample = scene.tidal.sample(x)
	var unit := Model.time_unit(Model.rs(scene.mass))
	var p0 := Model.p(scene.start_x)
	var line := d.note.text.split(" · ")
	var at := 1 if local else 2
	expect(line.size() > at + 1 and line[at].begins_with("x=") and absf(line[at].trim_prefix("x=").to_float() - x) <= 5.01e-10, "displayed radius differs from sample")
	expect(line.size() > at + 1 and line[at + 1].begins_with("Δτ ") and seconds_match(line[at + 1].get_slice(" | ", 0).trim_prefix("Δτ "), unit * (p0 - Model.p(x))), "displayed proper time differs from orbit reference")
	var numbers := d.measures.text.get_slice(" | ", 0).split(" ")
	expect(numbers.size() == 10 and percent_matches(numbers[4], sample.piece_scale) and percent_matches(numbers[9], 1.0 / sqrt(sample.piece_scale)), "displayed strain differs from sample/reference")
	var titles: Array[String] = ["시작"]
	var radii: Array[float] = [scene.start_x]
	var e := scene.tidal.event_x
	if e > 1.0 and x <= e:
		titles.append("분리")
		radii.append(e)
	if local and x <= 1.0:
		titles.append("지평선·기하")
		radii.append(1.0)
	if e > 0.0 and e <= 1.0 and x <= e:
		titles.append("분리")
		radii.append(e)
	var entries := d.history.text.split(" → ")
	expect(entries.size() == titles.size(), "missing or unreached event displayed")
	for i in range(mini(entries.size(), titles.size())):
		var entry := entries[i].split(" (")
		var prefix := titles[i] + " x="
		expect(entry.size() == 2 and entry[0].begins_with(prefix) and absf(entry[0].trim_prefix(prefix).to_float() - radii[i]) <= 5.01e-10 and seconds_match(entry[1].trim_suffix(")"), unit * (p0 - Model.p(radii[i]))), "event order/radius/time")
	var copy := d.hypotheses.text
	expect(copy.contains("대체·복구가 불가하면") and copy.contains("(사망)이 가능") and copy.contains("분산 유지·재생") and copy.contains("기능 지속·회복 가능") and copy.contains("미확인"), "conditional alternatives or uncertainty missing")
	if x < scene.start_x:
		expect(copy.contains("분리만으로" if sample.broken else "보장하지 않는다"), "topology treated as functional verdict")

func check_reading(scene: Descent, label: String) -> void:
	var d := scene.detail
	var reader := d.reading
	var screen := d.stage.get_parent() as Control
	expect(not reader.get_global_rect().intersects(screen.get_global_rect()), label + ": prose overlaps model")
	expect(d.stage.size.x >= 150 and d.camera.size >= d.rig.display_height(), label + ": viewport too narrow or model clips")
	var copy := d.note.get_parent() as Control
	check_hud_children(copy, copy.get_global_rect(), label, null)
	reader.grab_focus()
	expect(reader.has_focus(), label + ": reading pane cannot take keyboard focus")
	reader.scroll_vertical = 0
	var bar := reader.get_v_scroll_bar()
	var end := maxi(0, ceili(bar.max_value - bar.page))
	if end > 0:
		send_key(KEY_END)
		expect(float(reader.scroll_vertical) >= float(end) - 1.0, label + ": reader bottom not reachable")
	reader.scroll_vertical = 0
	reader.release_focus()

func send_key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	root.push_input(event, true)

func send_wheel(code: MouseButton) -> void:
	var event := InputEventMouseButton.new()
	event.button_index = code
	event.position = Vector2(8, 8)
	event.pressed = true
	root.push_input(event, true)

func check_controls(scene: Descent) -> void:
	await process_frame
	send_key(KEY_2)
	expect(scene.inside_view, "2 did not select local")
	send_key(KEY_1)
	expect(not scene.inside_view, "1 did not select exterior")
	send_wheel(MOUSE_BUTTON_WHEEL_DOWN)
	expect(scene.inside_view, "wheel down did not select local")
	send_wheel(MOUSE_BUTTON_WHEEL_UP)
	expect(not scene.inside_view, "wheel up did not select exterior")
	var knob: SpinBox
	for child in scene.detail_button.get_parent().get_children():
		if child is SpinBox:
			knob = child as SpinBox
	expect(knob != null, "start editor missing")
	if knob != null:
		var editor := knob.get_line_edit()
		editor.grab_focus()
		expect(editor.has_focus(), "start editor cannot take focus")
		send_key(KEY_2)
		send_key(KEY_3)
		send_key(KEY_H)
		send_wheel(MOUSE_BUTTON_WHEEL_DOWN)
		expect(not scene.inside_view and not scene.tracking_view and not scene.distributed, "global view control stole editor focus")
		editor.release_focus()
		knob.value = 4.0
		expect(scene.start_x == 4.0 and scene.cursor == 0.0, "SpinBox did not reset timeline")
		knob.value = 2.0
	send_key(KEY_SPACE)
	expect(not scene.paused, "Space did not play")
	send_key(KEY_SPACE)
	expect(scene.paused, "Space did not pause")
	scene.seek.value = 0.9
	expect(is_equal_approx(scene.cursor, 0.9), "seek signal did not update timeline")
	check_cleared(scene)
	scene.detail_button.pressed.emit()
	check_cleared(scene)
	expect(not scene.detail.visible and scene.detail.note.text.is_empty(), "hide kept note")
	scene.detail_button.pressed.emit()
	check_cleared(scene)
	send_key(KEY_2)
	check_interpretation(scene, scene.point_x(), true)
	scene.detail_button.pressed.emit()
	check_cleared(scene)
	expect(not scene.detail.visible and scene.detail.note.text.is_empty(), "hide kept local note")
	scene.detail_button.pressed.emit()
	check_interpretation(scene, scene.point_x(), true)
	scene.restart()
	check_interpretation(scene, 2.0, true)
