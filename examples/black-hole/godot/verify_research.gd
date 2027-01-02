extends SceneTree
## Run: godot --headless --path godot --script res://verify_research.gd
const P = preload("res://research_physics.gd")
var failures := 0
var app: Node
var view: Node

func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		printerr("FAIL: " + what)

func key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	root.push_input(event)

func settle() -> void:
	for i in range(4):
		await process_frame

func _initialize() -> void:
	run()

func run() -> void:
	app = load("res://main.tscn").instantiate()
	root.add_child(app)
	await settle()
	view = app.get("research")
	if view == null:
		printerr("FAIL: research view missing (script load or setup error)")
		quit(1)
		return
	check_model()
	await check_visibility()
	for size: Vector2i in [Vector2i(800, 500), Vector2i(1152, 720)]:
		root.size = size
		await settle()
		await check_layout(str(size))
	print("verify_research: %d failure(s)" % failures)
	quit(1 if failures > 0 else 0)

func check_model() -> void:
	app.select_view(5)
	for d in range(4, 12):
		view.d = d
		for zero: bool in [false, true]:
			view.zero = zero
			for cursor: float in [0.0, 0.5, 1.0]:
				view.cursor = cursor
				view.present()
				var x: float = P.radius(d, lerpf(P.remaining(d, P.START), P.remaining(d, P.STOP), cursor))
				var l: Vector2 = P.deviation(d, x, zero)
				check(is_equal_approx(view.x, x), "D=%d radius" % d)
				check(view.lattice.scale.is_equal_approx(Vector3(l.x, l.y, l.y)), "D=%d deviation" % d)
				var ideal: Vector2 = Vector2.ZERO if zero else P.eigen(d, x)
				var sensor: Vector2 = Vector2.ZERO if zero else P.sensor(d, x)
				var expected := "이상 → 센서  방사 %+.2f → %+.2f  |  횡 %+.2f → %+.2f (rₕ⁻²)" % [ideal.x, sensor.x, ideal.y, sensor.y]
				check(view.detail_text.text == expected, "D=%d sensor text" % d)
	view.zero = false
	app.select_view(6)
	for early: bool in [true, false]:
		if view.early != early:
			view.change_choice()
		var expected: P.Encounter = P.encounter(early)
		for pair: Array in [[view.signal_dot, view.case_data.incoming, expected.incoming], [view.reply_dot, view.case_data.reply, expected.reply]]:
			var ray: P.Ray = pair[2]
			check(is_equal_approx(pair[1].start, ray.start) and is_equal_approx(pair[1].end, ray.end) and pair[1].hit == ray.hit, "path data early=%s" % early)
			if ray.start >= 0.0:
				var t: float = (ray.start + ray.end) * 0.5
				view.cursor = t / P.until_limit(P.OBSERVER)
				view.present()
				check(pair[0].visible and pair[0].position.is_equal_approx(view.map_radius(ray.at(t))), "path dot early=%s" % early)
	app.exit_research()

func check_visibility() -> void:
	for mode in range(1, 5):
		for experiment: int in [5, 6]:
			app.select_view(mode)
			await settle()
			var camera: Camera3D = app.camera
			var before := camera.transform
			var fov := camera.fov
			var clear := RenderingServer.get_default_clear_color()
			key(KEY_5 if experiment == 5 else KEY_6)
			check(view.mode == experiment and view.visible and view.upper.visible and view.lower.visible, "enter %d from %d" % [experiment, mode])
			for node: Variant in [app.legacy_upper, app.legacy_lower, app.spin_hud, app.spin, app.detail, app.guides, app.sky_lamp]:
				check(not node.visible, "residual visual in mode %d from %d" % [experiment, mode])
			check(app.sky_dome.visible == (experiment == 5), "sky in mode %d" % experiment)
			key(KEY_SPACE)
			var start: float = view.cursor
			view.tick(0.5)
			check(view.cursor > start, "tick in mode %d" % experiment)
			if experiment == 5:
				key(KEY_L)
				check(not app.sky_dome.visible, "no-photon sky")
				key(KEY_L)
			else:
				key(KEY_H)
				view.scrub(1.0)
				key(KEY_N)
				check(view.phase == 1 and not view.interior.visible and not view.shell.visible, "empty transition")
				key(KEY_N)
				check(view.phase == 2 and view.shell.visible, "unverified expansion")
			key(KEY_1 + mode - 1)
			check(view.mode == 0 and not view.visible and not view.upper.visible and not view.lower.visible, "leave %d to %d" % [experiment, mode])
			check(app.sky_dome.visible and RenderingServer.get_default_clear_color() == clear, "sky restore %d" % mode)
			check(camera.transform.is_equal_approx(before) and is_equal_approx(camera.fov, fov), "camera restore %d" % mode)
			check(app.spin_hud.visible == (mode == 4) and app.legacy_upper.visible == (mode != 4), "HUD restore %d" % mode)
	app.select_view(1)
	app.toggle_detail()
	app.select_view(5)
	app.select_view(6)
	app.exit_research()
	check(app.detail.visible, "detail restore")
	app.toggle_detail()
	for experiment: int in [5, 6]:
		var buttons := app.find_children("Research%d" % experiment, "Button", true, false)
		check(buttons.size() == 2, "entry buttons %d" % experiment)
		for item: Button in buttons:
			app.select_view(1)
			item.pressed.emit()
			check(view.mode == experiment, "button enters %d" % experiment)
			view.back_button.pressed.emit()
			check(view.mode == 0, "back button leaves %d" % experiment)

func inside(node: Node, label: String) -> void:
	if node is Control and node.is_visible_in_tree():
		var rect: Rect2 = node.get_global_rect()
		check(root.get_visible_rect().grow(0.5).encloses(rect), "%s clipped: %s %s" % [label, node, rect])
		var need: Vector2 = node.get_combined_minimum_size()
		check(rect.size.x + 0.5 >= need.x and rect.size.y + 0.5 >= need.y, "%s squeezed: %s" % [label, node])
		if node is Label:
			check(node.get_visible_line_count() >= node.get_line_count(), "%s text cut: %s" % [label, node.text])
	for child in node.get_children():
		inside(child, label)

func check_layout(label: String) -> void:
	for mode in range(1, 7):
		app.select_view(mode)
		if mode == 5:
			view.d = 11
			view.light = false
			view.present()
		if mode == 6 and not view.hypothesis:
			view.change_secondary()
		await settle()
		inside(app.overlay, "%s mode %d" % [label, mode])
		if mode >= 5:
			check(view.upper.get_global_rect().end.y < view.lower.get_global_rect().position.y, label + " research panels overlap")
			await check_subject("%s mode %d" % [label, mode])
		elif mode < 4:
			check(app.legacy_upper.get_global_rect().end.y < app.legacy_lower.get_global_rect().position.y, label + " legacy panels overlap")
	app.select_view(4)

# Projected 3D geometry (not Control bounds) must not sit behind a panel.
func check_subject(label: String) -> void:
	var states: Array = [[4, 0.0, 0], [4, 1.0, 0], [11, 0.0, 0], [11, 1.0, 0]]
	if view.mode == 6:
		states = [[4, 0.0, 0], [4, 1.0, 0], [4, 1.0, 2]]
	for state: Array in states:
		view.d = state[0]
		view.cursor = state[1]
		view.phase = state[2]
		view.present()
		await settle()
		var area: Rect2 = view.free_band().grow(8.0)
		var seen := 0
		for mesh: MeshInstance3D in view.find_children("*", "MeshInstance3D", true, false):
			if not mesh.is_visible_in_tree():
				continue
			seen += 1
			var box := mesh.get_aabb()
			for i in range(8):
				var at: Vector2 = app.camera.unproject_position(mesh.global_transform * box.get_endpoint(i))
				if not area.has_point(at):
					check(false, "%s subject outside free area %s: %s not in %s" % [label, state, at, area])
					break
		check(seen > 0, label + " no subject geometry")
	view.phase = 0
	view.present()
