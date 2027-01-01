extends SceneTree
## Deterministic checks through the real scene: key events, turn playback and effect updates.
## Run from the project folder:  godot --headless --path . -s tools/fixtures.gd
## Prints "FIXTURES PASS" (exit 0) or one "FAIL:" line per broken expectation (exit 1).
## Only the "forced" cases overwrite rules state and Sora's choice; the rest use keys alone.

const Turns := preload("res://scripts/turns.gd")
const STEP := 0.096  # Uneven-frame case: the turn timer ends one step before the survivor returns.

var game: Node3D
var failures := 0
var peak_drops := 0
var peak_stains := 0


func _initialize() -> void:
	_run()


func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		print("FAIL: ", what)


func key(code: Key, shift: bool = false) -> void:
	var event := InputEventKey.new()
	event.physical_keycode = code
	event.shift_pressed = shift
	event.pressed = true
	game._unhandled_input(event)


func step(count: int = 1) -> void:
	for i in count:
		game._process(STEP)
		peak_drops = maxi(peak_drops, game.blood.drops.size())
		peak_stains = maxi(peak_stains, game.blood.stains.size())


## Plays until input reopens; every Enter attempted on the way must be ignored.
func finish_turn(what: String) -> void:
	var at: int = game.turn
	for i in 100:
		if not game.turn_locked():
			break
		key(KEY_X)
		key(KEY_ENTER)
		check(game.turn == at, what + ": input accepted during playback or recovery")
		step()
	check(not game.turn_locked(), what + ": turn never unlocked")


## A fresh simultaneous match (M toggles, so leave the mode first if already in it).
func fresh() -> void:
	if game.simultaneous:
		key(KEY_R)
	else:
		key(KEY_M)


## Forced setup: positions, HP and Sora's plan. Directions are (column, row) steps.
func forced(luna: Vector2i, sora: Vector2i, luna_hp: int, sora_hp: int, sora_act: String, sora_dir: Vector2i) -> void:
	fresh()
	game.rules.luna = luna
	game.rules.sora = sora
	game.rules.luna_hp = luna_hp
	game.rules.sora_hp = sora_hp
	game.luna.place(game.world(luna), Vector3.RIGHT)
	game.sora.place(game.world(sora), Vector3.LEFT)
	game.ai_plan = {"act": sora_act, "dir": sora_dir}
	game.ai_intent = game.ai_plan.duplicate()  # Turn 1: Sora commits first.


func clean(what: String) -> void:
	check(game.blood.drops.is_empty() and game.blood.stains.is_empty(), what + ": blood left")
	check(game.fracture.active.is_empty(), what + ": fracture left")
	check(game.luna.visible and game.sora.visible, what + ": fighter hidden")
	check(game.turn == 0 and game.rules.result == "" and not game.turn_locked(), what + ": turn state left")


func _run() -> void:
	await process_frame
	root.size = Vector2i(1280, 720)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	for i in 20000:
		if game.gate_open:
			break
		await process_frame
	check(game.gate_open, "preparation did not finish")
	if game.gate_open:
		game.set_process(false)  # From here on time advances only through step().
		_commit_order()
		_keyboard_dual_hit()
		_forced_hits()
		_forced_conflicts()
		_resets()
		_impacts()
		await _layout()
		await _clue_clearance()
	print("peak drops=%d stains=%d" % [peak_drops, peak_stains])
	check(peak_drops <= 24 and peak_stains <= 16, "blood cap exceeded")
	print("FIXTURES PASS" if failures == 0 else "FIXTURES FAIL %d" % failures)
	quit(0 if failures == 0 else 1)


func _commit_order() -> void:
	fresh()
	var plan: Dictionary = game.ai_plan.duplicate()
	check(game.ai_intent == plan, "turn 1: Sora should commit first")
	key(KEY_W)
	key(KEY_D, true)
	key(KEY_SPACE)
	check(game.ai_plan == plan and game.ai_intent == plan, "preview changed Sora's choice")
	key(KEY_X)
	key(KEY_ENTER)
	finish_turn("commit order")
	check(game.ai_intent.is_empty(), "turn 2: Sora must not be committed before Luna")
	plan = game.ai_plan.duplicate()
	key(KEY_W)
	check(game.ai_plan == plan and game.ai_intent.is_empty(), "turn 2: preview reached Sora")
	key(KEY_X)
	key(KEY_ENTER)
	finish_turn("commit order 2")
	check(game.ai_intent == game.ai_plan, "turn 3: Sora should commit first")


func _keyboard_dual_hit() -> void:
	fresh()
	for i in 4:
		key(KEY_D)
		key(KEY_ENTER)
		if i < 3:
			finish_turn("D x4")
	check(game.turn == 4 and game.rules.luna == Vector2i(5, 5) and game.rules.sora == Vector2i(4, 2), "D x4: cells F6 / E3")
	check(game.rules.luna_hp == 2 and game.rules.sora_hp == 2, "D x4: HP 2 / 2")
	var burst_stains := 0
	for i in 100:
		if not game.turn_locked():
			break
		step()
		if burst_stains == 0:
			burst_stains = game.blood.stains.size()
	check(burst_stains == 6, "D x4: 6 impact stains, got %d" % burst_stains)
	check(game.blood.stains.size() == 16, "D x4: 16 stains at recovery, got %d" % game.blood.stains.size())
	check(game.luna.visible and game.sora.visible, "D x4: both survivors visible")
	step(60)
	check(game.blood.stains.is_empty() and game.blood.drops.is_empty(), "D x4: survivor blood did not fade")


func _forced_hits() -> void:
	# Luna B6 moves up to B5, Sora D3 moves down to D4: both are mines.
	for row in [[1, 1, "draw"], [1, 3, "lose"], [3, 1, "win"], [3, 3, ""]]:
		forced(Vector2i(1, 5), Vector2i(3, 2), row[0], row[1], "move", Vector2i(0, 1))
		key(KEY_W)
		key(KEY_ENTER)
		var name := "dual hit hp %d/%d" % [row[0], row[1]]
		check(game.rules.result == row[2], name + ": verdict " + game.rules.result)
		finish_turn(name)
		step(80)
		check(game.luna.visible == (row[0] > 1) and game.sora.visible == (row[1] > 1), name + ": visibility")
		check(game.blood.stains.is_empty() == (row[0] > 1 and row[1] > 1), name + ": stain persistence")
		for stain in game.blood.stains:
			check(stain["fatal"] and not stain["fading"], name + ": only fatal marks may remain")
		check(game.result_panel.visible == (row[2] != ""), name + ": result panel")


func _forced_conflicts() -> void:
	var b6 := Vector2i(1, 5)
	var c6 := Vector2i(2, 5)
	var right := Vector2i(1, 0)
	var left := Vector2i(-1, 0)
	# [name, Sora cell, Sora act, Sora dir, Luna keys, Luna end, Sora end]
	var rows := [
		["same cell", Vector2i(3, 5), "move", left, [[KEY_D, false]], b6, Vector2i(3, 5)],
		["swap", c6, "move", left, [[KEY_D, false]], b6, c6],
		["follow", c6, "move", right, [[KEY_D, false]], c6, Vector2i(3, 5)],
		["into waiting", c6, "wait", right, [[KEY_D, false]], b6, c6],
		["mutual shove", c6, "shove", left, [[KEY_D, true], [KEY_SPACE, false]], b6, c6],
		["shove overrides move", c6, "move", Vector2i(0, -1), [[KEY_D, true], [KEY_SPACE, false]], b6, Vector2i(3, 5)],
		["shove overrides flag", c6, "flag", Vector2i(0, -1), [[KEY_D, true], [KEY_SPACE, false]], b6, Vector2i(3, 5)],
	]
	for row in rows:
		forced(b6, row[1], 3, 3, row[2], row[3])
		for press in row[4]:
			key(press[0], press[1])
		key(KEY_ENTER)
		check(game.rules.luna == row[5] and game.rules.sora == row[6], row[0] + ": end cells")
		if row[0] == "shove overrides flag":
			check(game.flags.is_empty(), "overridden flag was still placed")
		finish_turn(row[0])
	# Both flag the closed mine B5: one toggle.
	forced(b6, Vector2i(0, 4), 3, 3, "flag", right)
	key(KEY_W, true)
	key(KEY_F)
	key(KEY_ENTER)
	check(game.flags.size() == 1 and game.flags.has(Vector2i(1, 4)), "shared flag toggled once")


func _resets() -> void:
	for code in [KEY_R, KEY_M, KEY_R]:
		for during_fade in [false, true]:
			forced(Vector2i(1, 5), Vector2i(3, 2), 3, 3, "move", Vector2i(0, 1))
			key(KEY_W)
			key(KEY_ENTER)
			if during_fade:
				finish_turn("reset fade")
				step(5)
				check(not game.blood.stains.is_empty(), "no stains to reset during fade")
			else:
				step(6)
				check(not game.blood.drops.is_empty() and not game.luna.visible, "not in flight before reset")
			key(code)
			clean("reset " + ("fade" if during_fade else "flight"))
			step(30)
			clean("stale effect after reset")


## Recovery of one impact must not fade an older impact on the same victim.
func _impacts() -> void:
	game.restart()
	game.blood.burst(game.luna, Vector3.ZERO, false, 901)
	game.blood.burst(game.luna, Vector3(1, 0, 0), false, 902)
	game.blood.settle(game.luna, [], false, 902)
	for stain in game.blood.stains:
		check(stain["fading"] == (stain["impact"] == 902), "impact stains mixed up")
	game.restart()


func _rect(points: Array) -> Rect2:
	var rect := Rect2(game.camera.unproject_position(points[0]), Vector2.ZERO)
	for p in points:
		rect = rect.expand(game.camera.unproject_position(p))
	return rect


func _mesh_rect(label: Label3D) -> Rect2:
	var box := label.get_aabb()
	var points: Array = []
	for i in 8:
		points.append(label.global_transform * box.get_endpoint(i))
	return _rect(points)


## Billboard name glyphs, measured from the font at the pawn's cell.
func _name_rect(pawn: Node3D, cell: Vector2i) -> Rect2:
	for child in pawn.get_children():
		if child is Label3D:
			var size: Vector2 = child.font.get_string_size(child.text, HORIZONTAL_ALIGNMENT_LEFT, -1, child.font_size) * child.pixel_size
			var center: Vector3 = game.world(cell) + Vector3(0, child.position.y, 0)
			var x: Vector3 = game.camera.global_basis.x * size.x * 0.5
			var y: Vector3 = game.camera.global_basis.y * size.y * 0.5
			return _rect([center - x - y, center + x + y, center - x + y, center + x - y])
	return Rect2()


func _layout() -> void:
	await _layout_checks()


## Screen area of a billboard label including its outline, at its actual position.
func _billboard_rect(label: Label3D) -> Rect2:
	var size: Vector2 = label.font.get_string_size(label.text, HORIZONTAL_ALIGNMENT_LEFT, -1, label.font_size)
	size = (size + Vector2.ONE * 2.0 * label.outline_size) * label.pixel_size
	var center := label.global_position
	var x: Vector3 = game.camera.global_basis.x * size.x * 0.5
	var y: Vector3 = game.camera.global_basis.y * size.y * 0.5
	return _rect([center - x - y, center + x + y, center - x + y, center + x - y])


func _name_label(pawn: Node3D) -> Label3D:
	for child in pawn.get_children():
		if child is Label3D:
			return child
	return null


## No visible board name may cover a displayed number; panels and floor markers name the fighters.
func _names_clear(what: String) -> void:
	await process_frame
	await process_frame
	var names := 0
	var clues := 0
	for label in game.find_children("*", "Label3D", true, false):
		if not (label.text.contains("루나") or label.text.contains("소라")):
			continue
		names += 1
		for c in game.numbers:
			var clue: Label3D = game.numbers[c]
			if not clue.text.is_valid_int():
				continue
			clues += 1
			if label.is_visible_in_tree():
				check(not _billboard_rect(label).intersects(_mesh_rect(clue)),
					"%s: name %s covers clue at %s" % [what, label.text, game.Rules.cell_name(c)])
	check(names == 2 and clues > 0, what + ": name clearance check had nothing to compare")
	for row in [[game.luna, game.luna_info, "● 루나", game.LUNA_COLOR, "TorusMesh", 1],
			[game.sora, game.sora_info, "■ 소라", game.SORA_COLOR, "BoxMesh", 4]]:
		var info: Label = row[1]
		check(info.is_visible_in_tree() and info.text.begins_with(row[2]), what + ": panel name " + row[2])
		check(info.get_theme_color("font_color").is_equal_approx(row[3]), what + ": panel color " + row[2])
		var parts := 0
		for child in row[0].get_children():
			if child is MeshInstance3D and child.is_visible_in_tree() and child.mesh.is_class(row[4]) \
					and child.material_override.albedo_color.is_equal_approx(row[3]):
				parts += 1
		check(not row[0].visible or parts == row[5], what + ": floor marker " + row[2])


## Production logic and pawn motion in exact 0.1 s frames.
func _advance(frames: int) -> void:
	for i in frames:
		game._process(0.1)
		game.luna._process(0.1)
		game.sora._process(0.1)


## External report: real time, D at 0 s and 0.5 s; at 13.5 s Sora prepares a shove below E5.
func _clue_clearance() -> void:
	var e5 := Vector2i(4, 4)
	key(KEY_M if game.simultaneous else KEY_R)
	await _names_clear("real time reset")
	key(KEY_D)
	_advance(5)
	key(KEY_D)
	_advance(130)
	check(absf(game.rules.elapsed - 13.5) < 0.001, "E5 replay: elapsed %f" % game.rules.elapsed)
	check(game.rules.luna == Vector2i(3, 5) and game.rules.sora == Vector2i(4, 5), "E5 replay: cells D6 / E6")
	check(game.rules.sora_phase == "windup" and game.sora.pose == "windup", "E5 replay: Sora not preparing a shove")
	var clue: Label3D = game.numbers[e5]
	check(clue.is_visible_in_tree() and clue.text == "4", "E5 replay: clue shows '%s'" % clue.text)
	await _names_clear("E5 shove")
	# Control: the replay really puts Sora's name area over E5, so showing it would fail above.
	check(_billboard_rect(_name_label(game.sora)).intersects(_mesh_rect(clue)), "E5 replay: control geometry lost")
	key(KEY_W)  # Luna steps onto the D5 mine, shatters and returns.
	_advance(30)
	check(game.rules.luna_hp == 2 and game.luna.visible and not game.fracture.recovering(), "real time: no recovery")
	await _names_clear("real time recovery")
	key(KEY_R)
	await _names_clear("real time restart")
	# Simultaneous mode: mode switch, the same positions, then a hit, recovery and reset.
	forced(Vector2i(3, 5), Vector2i(4, 5), 3, 3, "shove", Vector2i(-1, 0))
	game.rules.reveal(game.rules.luna)
	game.rules.reveal(game.rules.sora)
	game.rules.reveal(e5)  # Neither occupied cell flood-opens E5; open it before the clearance check.
	game._refresh()
	check(game.numbers[e5].is_visible_in_tree() and game.numbers[e5].text == "4", "simultaneous E5: clue not shown")
	await _names_clear("simultaneous E5")
	forced(Vector2i(1, 5), Vector2i(3, 2), 3, 3, "move", Vector2i(0, 1))
	key(KEY_W)
	key(KEY_ENTER)
	finish_turn("name recovery")
	await _names_clear("simultaneous recovery")
	key(KEY_R)
	await _names_clear("simultaneous reset")
	key(KEY_M)
	await _names_clear("back to real time")


func _layout_checks() -> void:
	key(KEY_R)
	game.numbers[Vector2i(3, 3)].text = "8"
	game.front_marker.text = "▲앞"
	game.front_marker.position = game.world(Vector2i(3, 3)) + Vector3(0, 0.1, -0.3)
	await process_frame
	await process_frame
	var bar: Rect2 = game.message.get_parent().get_global_rect()
	for child in game.get_children():
		if child is Label3D and child.text.length() == 1 and "ABCDEFG".contains(child.text):
			var glyph := _mesh_rect(child)
			print("layout ", child.text, " ", glyph)
			check(glyph.size.y > 0.0 and glyph.end.y <= bar.position.y, child.text + " under the message bar")
	var clue := _mesh_rect(game.numbers[Vector2i(3, 3)])
	var marker := _mesh_rect(game.front_marker)
	print("layout clue ", clue, " marker ", marker)
	check(not clue.intersects(marker), "marker overlaps clue")
	for x in 7:
		for y in 7:
			for d in [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1), Vector2i(1, 1), Vector2i(-1, 1)]:
				var c := Vector2i(x, y)
				if game.Rules.inside(c + d):
					check(not _name_rect(game.luna, c).intersects(_name_rect(game.sora, c + d)),
						"names overlap at %s %s" % [c, d])
	game.result_panel.visible = true
	game.result_text.text = "승리! 루나가 링을 지배했습니다.\nR 키: 즉시 재시작"
	await process_frame
	var panel: Rect2 = game.result_panel.get_global_rect()
	var board := _rect([Vector3(-3.5, 0, -3.5), Vector3(3.5, 0, -3.5), Vector3(-3.5, 0, 3.5), Vector3(3.5, 0, 3.5)])
	print("layout result ", panel, " board ", board)
	check(not panel.intersects(board) and panel.end.y <= bar.position.y, "result panel covers board or bar")
	var longest := "30턴: 루나 밀려남 · 소라 밀려남 · 루나 지뢰 F6 피해\u00a01 · 소라 지뢰 E3 피해\u00a01 · 이동 충돌 · 다음 턴 선확정: 루나"
	var width: float = game.font.get_string_size(longest, HORIZONTAL_ALIGNMENT_LEFT, -1, 18).x
	print("layout longest message width ", width)
	check(width <= bar.size.x - 16.0, "turn message wraps")
