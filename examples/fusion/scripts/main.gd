extends Node3D
## Mine Ring: presentation, keyboard input and Korean HUD around scripts/rules.gd (real time)
## and scripts/turns.gd (simultaneous turns).

const Rules := preload("res://scripts/rules.gd")
const Turns := preload("res://scripts/turns.gd")
const Pawn := preload("res://scripts/pawn.gd")
const Fracture := preload("res://scripts/fracture.gd")
const Blood := preload("res://scripts/blood.gd")
const LUNA_MODEL := "res://assets/luna.glb"
const SORA_MODEL := "res://assets/sora.glb"
const LUNA_COLOR := Color(0.35, 0.85, 1.0)
const SORA_COLOR := Color(1.0, 0.65, 0.25)
const NUMBER_COLORS: Array[Color] = [
	Color(0.55, 0.6, 0.68), Color(0.55, 0.85, 1.0), Color(0.55, 1.0, 0.6), Color(1.0, 0.9, 0.3),
	Color(1.0, 0.6, 0.25), Color(1.0, 0.4, 0.4), Color(1.0, 0.4, 0.8), Color.WHITE, Color.WHITE]
const MOVE_KEYS := {
	KEY_W: Vector2i(0, -1), KEY_UP: Vector2i(0, -1), KEY_S: Vector2i(0, 1), KEY_DOWN: Vector2i(0, 1),
	KEY_A: Vector2i(-1, 0), KEY_LEFT: Vector2i(-1, 0), KEY_D: Vector2i(1, 0), KEY_RIGHT: Vector2i(1, 0)}
const ARROWS := {Vector2i(0, -1): "▲", Vector2i(0, 1): "▼", Vector2i(-1, 0): "◀", Vector2i(1, 0): "▶"}
const ACT_NAMES := {"": "미정", "wait": "대기", "move": "이동", "shove": "밀치기", "flag": "깃발"}
const TURN_MOVE := 0.4  # Both fighters travel together for this long in simultaneous mode.

var rules := Rules.new()
var font := SystemFont.new()
var camera: Camera3D
var luna: Node3D
var sora: Node3D
var fracture: Node3D
var blood: Node3D
var tiles := {}
var numbers := {}
var materials := {}
var flags := {}
var effects: Array[Node3D] = []
var front_marker: Label3D
var danger_marker: Label3D
var luna_info: Label
var sora_info: Label
var controls_info: Label
var rule_info: Label
var title_info: Label
var message: Label
var banner: PanelContainer
var banner_text: Label
var result_panel: PanelContainer  # Bottom-left, off the board, so the deciding cells stay visible.
var result_text: Label
var shake := 0.0
var clock := 0.0
var gate_open := false  # False until fracture preparation is done; restarts keep it open.
# Simultaneous mode. Real time is the default; M switches and restarts. R keeps the mode.
var simultaneous := false
var turn := 0
var pick := {"act": "", "dir": Vector2i(0, -1)}  # The player's editable, unconfirmed choice.
var ai_plan := {}  # Computed at turn start from public data, before any player preview.
var ai_intent := {}  # Sora's committed choice. Empty while she commits after the player.
var turn_busy := 0.0  # Input is dropped while a resolved turn is still playing.
# Wall-clock timings printed to the console for the external cold-start check.
var last_tick := 0
var prep_started := 0
var prep_worst_frame := 0
var prep_worst_step := 0
var probe_frames := 0
var probe_label := ""


func _ready() -> void:
	font.font_names = PackedStringArray(["Malgun Gothic", "맑은 고딕", "Noto Sans CJK KR", "sans-serif"])
	_build_world()
	_build_hud()
	luna = Pawn.new()
	add_child(luna)
	luna.setup(LUNA_MODEL, 1.3, LUNA_COLOR, false, "루나", font)
	sora = Pawn.new()
	add_child(sora)
	sora.setup(SORA_MODEL, 1.3, SORA_COLOR, true, "소라(AI)", font)
	fracture = Fracture.new()
	add_child(fracture)
	blood = Blood.new()
	add_child(blood)
	restart()
	fracture.prepare(luna)
	fracture.prepare(sora)


func world(c: Vector2i) -> Vector3:
	return Vector3(c.x - 3, 0.0, c.y - 3)


func direction(d: Vector2i) -> Vector3:
	return Vector3(d.x, 0.0, d.y)


## Also the mode-change reset: drops pending choices, bursts, debris and blood.
func restart() -> void:
	rules.reset()
	fracture.clear()  # Before placing: drops debris and pending bursts, shows both pawns.
	blood.clear()
	flags.clear()
	for effect in effects:
		if is_instance_valid(effect):
			effect.queue_free()
	effects.clear()
	shake = 0.0
	turn = 0
	turn_busy = 0.0
	_begin_turn()
	luna.place(world(rules.luna), direction(rules.luna_facing))
	sora.place(world(rules.sora), direction(rules.sora_facing))
	banner.visible = false
	_show_mode_text()
	result_panel.visible = false
	_show_start_message()
	_refresh()


func _begin_turn() -> void:
	ai_plan = Turns.ai_choose(Turns.snapshot(rules, flags))
	# Private commitment alternates: Sora first on turns 1, 3, 5…, Luna first on 2, 4, 6…
	ai_intent = ai_plan.duplicate() if sora_commits_first() else {}
	pick = {"act": "", "dir": rules.luna_facing}


func sora_commits_first() -> bool:
	return turn % 2 == 0


## Turn input stays closed until the playback ended and every survivor is visible again.
func turn_locked() -> bool:
	return turn_busy > 0.0 or fracture.recovering()


func _show_mode_text() -> void:
	if simultaneous:
		title_info.text = "지뢰 링 · 동시이동"
		controls_info.text = "WASD/방향키: 이동 선택\nShift+방향: 방향 수정\nSpace: 밀치기 선택\nF: 깃발 선택\nX: 대기 선택\nEnter: 확정\nM: 실시간 모드\nR: 재시작 · Esc: 종료"
		rule_info.text = "숫자 = 둘레 8칸의\n남은 지뢰 수\n\n두 선택을 동시에 실행\n같은 칸·자리 교환:\n둘 다 제자리\n맞밀치기: 상쇄\n지뢰를 밟으면 피해\u00a01\n동시 KO: 무승부\n30턴: 체력 판정"
	else:
		title_info.text = "지뢰 링 · 실시간"
		controls_info.text = "WASD / 방향키: 이동\nShift+방향: 제자리 회전\nSpace: 앞의 상대 밀치기\nF: 앞 칸에 깃발\nM: 동시이동 모드\nR: 재시작 · Esc: 종료"
		rule_info.text = "숫자 = 둘레 8칸의\n남은 지뢰 수\n\n추리한 지뢰로\n상대를 밀치면\n피해\u00a01\n\n터진 지뢰는 사라집니다.\n소라는 지뢰를 피해 걷고,\n밀리면 밟습니다."


func _show_start_message() -> void:
	if simultaneous:
		message.text = "행동을 고르고 Enter로 확정하세요. 이번 턴은 소라가 먼저 정했습니다."
	else:
		message.text = "첫 키를 누르면 시작합니다. 소라는 6초 뒤에 움직입니다."


## Shared pre-play gate for every mode: no gameplay input, match clock or AI until it opens.
## Returns true while gameplay may run. R, M and Esc are handled before it.
func _pass_gate() -> bool:
	if gate_open:
		return true
	if fracture.is_ready():
		gate_open = true
		print("timing: prep_total_ms=%d prep_worst_frame_ms=%d prep_worst_step_ms=%d" % [
			(Time.get_ticks_usec() - prep_started) / 1000, prep_worst_frame / 1000, prep_worst_step / 1000])
		banner.visible = false
		_show_start_message()
		return true
	return false


func _show_preparation() -> void:
	var percent := int(floor(fracture.progress() * 100.0))
	banner.visible = true
	banner_text.text = "파쇄 효과 준비 중… %d%%\n잠시만 기다려 주세요" % percent
	message.text = "준비가 끝나면 조작할 수 있습니다. R: 초기화 · Esc: 종료"


func _unhandled_input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if key == null or not key.pressed or key.echo:
		return
	var code: Key = key.physical_keycode if key.physical_keycode != KEY_NONE else key.keycode
	if code == KEY_R:
		restart()
		return
	if code == KEY_M:
		simultaneous = not simultaneous
		restart()
		return
	if code == KEY_ESCAPE:
		get_tree().quit()
		return
	# Keys pressed during preparation are dropped, not queued.
	if not _pass_gate() or rules.result != "":
		return
	if simultaneous:
		_turn_input(code, key.shift_pressed)
		return
	if MOVE_KEYS.has(code):
		rules.luna_move(MOVE_KEYS[code], key.shift_pressed)
	elif code == KEY_SPACE:
		rules.luna_shove()
	elif code == KEY_F and rules.hold <= 0.0:  # The fracture pause blocks flags too.
		var front := rules.luna + rules.luna_facing
		if Rules.inside(front) and not rules.opened.has(front) and not rules.blasted.has(front):
			if flags.has(front):
				flags.erase(front)
			else:
				flags[front] = true
	else:
		return
	_consume_events()
	_refresh()


## Edits the preview; nothing on the board changes until Enter.
func _turn_input(code: Key, shift: bool) -> void:
	if turn_locked():
		return
	if MOVE_KEYS.has(code):
		pick["dir"] = MOVE_KEYS[code]
		if not shift:
			pick["act"] = "move"
	elif code == KEY_SPACE:
		pick["act"] = "shove"
	elif code == KEY_F:
		pick["act"] = "flag"
	elif code == KEY_X:
		pick["act"] = "wait"
	elif (code == KEY_ENTER or code == KEY_KP_ENTER) and pick["act"] != "":
		_run_turn()
	else:
		return
	_refresh()


func _run_turn() -> void:
	var luna_intent := pick.duplicate()
	if ai_intent.is_empty():
		ai_intent = ai_plan.duplicate()  # Precomputed at turn start; never reads luna_intent.
	var sora_intent := ai_intent.duplicate()
	var outcome: Dictionary = Turns.resolve(rules, flags, luna_intent, sora_intent)
	turn += 1
	rules.result = Turns.judge(rules, turn)
	var intents := {"luna": luna_intent, "sora": sora_intent}
	var notes: Array[String] = []
	turn_busy = TURN_MOVE + 0.1
	for who in ["luna", "sora"]:
		var is_luna: bool = who == "luna"
		var actor: Node3D = luna if is_luna else sora
		var other: Node3D = sora if is_luna else luna
		var title := "루나" if is_luna else "소라"
		var cell: Vector2i = rules.luna if is_luna else rules.sora
		actor.face(direction(rules.luna_facing if is_luna else rules.sora_facing))
		if outcome["moved"][who]:
			actor.travel(world(cell), TURN_MOVE)
		if intents[who]["act"] == "shove" and not outcome["cancelled"]:
			actor.strike()
		if outcome["shoved"][who] or outcome["rope"][who]:
			other.strike()
			actor.hurt()
			notes.append("%s %s" % [title, "로프(피해 없음)" if outcome["rope"][who] else "밀려남"])
		if outcome["hits"].has(who):
			var spot: Vector2i = outcome["hits"][who]
			var delay := TURN_MOVE
			var hp: int = rules.luna_hp if is_luna else rules.sora_hp
			actor.hurt()
			fracture.burst(actor, world(spot), delay, Rules.BLAST_HOLD - delay - 0.05, hp <= 0)
			notes.append("%s 지뢰 %s 피해\u00a01" % [title, Rules.cell_name(spot)])
			turn_busy = Rules.BLAST_HOLD
			_probe("hit")
	if outcome["cancelled"]:
		notes.append("맞밀치기 상쇄")
	if outcome["bumped"]:
		notes.append("이동 충돌")
	message.text = "%d턴: %s" % [turn, "동시에 실행했습니다." if notes.is_empty() else " · ".join(notes)]
	_begin_turn()
	if rules.result == "":
		message.text += " · 다음 턴 선확정: %s" % ("소라" if sora_commits_first() else "루나")


func _process(delta: float) -> void:
	clock += delta
	var now := Time.get_ticks_usec()
	var frame := now - last_tick if last_tick > 0 else 0  # Length of the previous frame.
	last_tick = now
	if probe_frames > 0:
		probe_frames -= 1
		print("timing: %s frame_ms=%d" % [probe_label, frame / 1000])
	if not _pass_gate():
		if prep_started == 0:
			prep_started = now
		else:
			prep_worst_frame = maxi(prep_worst_frame, frame)
		var began := Time.get_ticks_usec()
		fracture.prepare_step()
		prep_worst_step = maxi(prep_worst_step, Time.get_ticks_usec() - began)
		_refresh()
		_show_preparation()
		return
	var step := minf(delta, 0.1)  # A one-off stall must not swallow the blast pause.
	if simultaneous:
		turn_busy = maxf(turn_busy - step, 0.0)
	else:
		rules.tick(step)
		_consume_events()
	_refresh()
	for spot in fracture.update(step):
		_explode(spot)
		# Mines fire once, so the spot identifies exactly one victim's burst.
		for entry in fracture.active:
			if entry["burst"] and entry["spot"] == spot:
				blood.burst(entry["victim"], spot, entry["lethal"], entry["id"])
		_probe("burst")
	for rest in fracture.rests:
		blood.settle(rest["victim"], rest["points"], rest["lethal"], rest["id"])
	blood.update(step)
	shake = maxf(shake - delta, 0.0)
	camera.h_offset = sin(clock * 60.0) * shake * 0.25
	camera.v_offset = cos(clock * 47.0) * shake * 0.18


## Prints the length of the next two frames, which contain the work just triggered.
func _probe(label: String) -> void:
	probe_label = label
	probe_frames = 2


func _consume_events() -> void:
	for event in rules.events:
		var who: String = event["who"]
		var actor: Node3D = luna if who == "luna" else sora
		var other: Node3D = sora if who == "luna" else luna
		var cell: Vector2i = rules.luna if who == "luna" else rules.sora
		match event["type"]:
			"move":
				actor.travel(world(cell), 0.25 if who == "luna" else 0.4)
				actor.face(direction(rules.luna_facing if who == "luna" else rules.sora_facing))
			"turn":
				actor.face(direction(rules.luna_facing))
			"threat":
				sora.face(direction(rules.sora_facing))
				message.text = "위험! 소라가 밀치기를 준비합니다. 옆으로 피하고 반격하세요."
			"whiff":
				actor.strike()
				message.text = "루나의 헛손질!" if who == "luna" else "회피 성공! 지금 소라에게 빈틈이 있습니다."
			"shoved":
				other.strike()
				actor.hurt()
				actor.travel(world(cell), 0.3)
				message.text = "소라를 밀쳤습니다! 지뢰가 없던 칸입니다." if who == "sora" else "루나가 밀려났습니다!"
			"rope":
				other.strike()
				actor.hurt()
				message.text = "%s가 로프에 막혔습니다. 로프는 피해가 없습니다." % ("루나" if who == "luna" else "소라")
			"blast":
				var spot: Vector2i = event["cell"]
				_probe("hit")
				actor.hurt()
				# Burst when the visual hop or shove slide reaches the mine cell.
				var delay: float = (1.0 - actor.travel_t) * actor.travel_time
				fracture.burst(actor, world(spot), delay, Rules.BLAST_HOLD - delay - 0.05,
					rules.luna_hp <= 0 or rules.sora_hp <= 0)
				flags.erase(spot)
				message.text = "%s에서 지뢰 폭발! %s 체력 -1. 주변 숫자가 갱신됩니다." % [
					Rules.cell_name(spot), "루나" if who == "luna" else "소라"]
			"timeout":
				message.text = "시간 종료! 남은 체력으로 판정합니다."
	rules.events.clear()


func _refresh() -> void:
	for c in tiles:
		var tone := "closed"
		if rules.blasted.has(c):
			tone = "blasted"
		elif rules.opened.has(c):
			tone = "open"
		var label: Label3D = numbers[c]
		label.text = ""
		label.modulate = Color.WHITE
		if tone == "open":
			var n: int = rules.count(c)
			label.text = str(n)
			label.modulate = NUMBER_COLORS[n]
		elif tone == "blasted":
			label.text = "✕"
			label.modulate = Color(1.0, 0.45, 0.2)
		elif flags.has(c):
			label.text = "⚑"
			label.modulate = Color(1.0, 0.35, 0.35)
		if rules.result != "" and rules.mines.has(c):
			label.text = "●"
			label.modulate = Color(1.0, 0.25, 0.25)
		tiles[c].material_override = materials[tone]

	# The marker sits on the far part of its tile; clues sit on the near part.
	var front := rules.luna + rules.luna_facing
	front_marker.visible = rules.result == "" and Rules.inside(front)
	front_marker.position = world(front) + Vector3(0, 0.1, -0.3)
	front_marker.text = "▲앞"
	if simultaneous:
		var aim: Vector2i = rules.luna + pick["dir"]
		var shown: Vector2i = rules.luna if pick["act"] == "wait" else aim
		front_marker.visible = rules.result == "" and not turn_locked()
		front_marker.position = world(shown) + Vector3(0, 0.1, -0.3)
		front_marker.text = ("" if pick["act"] == "wait" else ARROWS[pick["dir"]]) + ("방향" if pick["act"] == "" else ACT_NAMES[pick["act"]])
	var threat: bool = rules.sora_phase == "windup" and rules.result == ""
	var landing: Vector2i = rules.threat_landing()
	danger_marker.visible = threat
	if threat:
		var target := rules.sora + rules.sora_facing
		if Rules.inside(target):
			tiles[target].material_override = materials["danger"]
		if Rules.inside(landing):
			tiles[landing].material_override = materials["danger"]
		danger_marker.position = world(landing) + Vector3(0, 0.75 + sin(clock * 9.0) * 0.08, 0)

	sora.pose = "windup" if threat else "idle"
	luna.pose = "idle"
	if rules.result != "":
		var verdict := "승리! 루나가 링을 지배했습니다."
		if rules.result == "win":
			luna.pose = "win"
			sora.pose = "down"
		elif rules.result == "lose":
			verdict = "패배… 소라가 이겼습니다."
			luna.pose = "down"
			sora.pose = "win"
		else:
			verdict = "무승부!"
			luna.pose = "down" if rules.luna_hp <= 0 else "idle"
			sora.pose = "down" if rules.sora_hp <= 0 else "idle"
		result_panel.visible = true
		result_text.text = verdict + "\nR 키: 즉시 재시작"

	if simultaneous:
		luna_info.text = "● 루나 (당신)\n체력 %s\n위치 %s · 주변 지뢰 %d\n방향 %s · %s\n선택: %s" % [
			_hearts(rules.luna_hp), Rules.cell_name(rules.luna), rules.count(rules.luna), ARROWS[pick["dir"]],
			Rules.cell_name(rules.luna + pick["dir"]) if Rules.inside(rules.luna + pick["dir"]) else "로프",
			ACT_NAMES[pick["act"]]]
		sora_info.text = "■ 소라 (AI)\n체력 %s\n위치 %s · 주변 지뢰 %d\n%s\n턴 %d / %d" % [
			_hearts(rules.sora_hp), Rules.cell_name(rules.sora), rules.count(rules.sora),
			"루나 확정 후 선택" if ai_intent.is_empty() else "선택 완료 (비공개)", turn, Turns.ROUND_LIMIT]
		return
	var state := "빈틈 (반격 기회)" if rules.sora_phase == "recover" else "접근 중"
	if not rules.started or rules.elapsed < Rules.GRACE:
		state = "관찰 중"
	if threat:
		state = "⚠ 밀치기 %.1f초 전" % maxf(rules.sora_timer, 0.0)
	var ahead := Rules.cell_name(front) if Rules.inside(front) else "로프"
	var push := "앞에 상대 없음"
	if front == rules.sora:
		var behind := front + rules.luna_facing
		push = "Space → 소라를 %s(으)로" % (Rules.cell_name(behind) if Rules.inside(behind) else "로프")
	luna_info.text = "● 루나 (당신)\n체력 %s\n위치 %s · 주변 지뢰 %d\n바라보는 칸 %s\n%s" % [
		_hearts(rules.luna_hp), Rules.cell_name(rules.luna), rules.count(rules.luna), ahead, push]
	sora_info.text = "■ 소라 (AI)\n체력 %s\n위치 %s · 주변 지뢰 %d\n%s\n남은 시간 %d초" % [
		_hearts(rules.sora_hp), Rules.cell_name(rules.sora), rules.count(rules.sora), state,
		int(ceil(maxf(Rules.TIME_LIMIT - rules.elapsed, 0.0)))]


func _hearts(hp: int) -> String:
	return "♥".repeat(maxi(hp, 0)) + "♡".repeat(Rules.MAX_HP - maxi(hp, 0))


func _explode(spot: Vector3) -> void:
	shake = 0.5
	var blast := MeshInstance3D.new()
	var sphere := SphereMesh.new()
	sphere.radius = 0.3
	sphere.height = 0.6
	blast.mesh = sphere
	var material := _material(Color(1.0, 0.55, 0.1, 0.85), true)
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	blast.material_override = material
	blast.position = spot + Vector3(0, 0.35, 0)
	add_child(blast)
	effects.append(blast)
	var tween := blast.create_tween()
	tween.tween_property(blast, "scale", Vector3.ONE * 2.0, 0.3)
	tween.parallel().tween_property(material, "albedo_color:a", 0.0, 0.3)
	tween.tween_callback(blast.queue_free)


func _material(color: Color, unshaded: bool = false) -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.albedo_color = color
	material.roughness = 0.85
	if unshaded:
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	return material


func _label3d(text: String, size: int, spot: Vector3, color: Color = Color.WHITE) -> Label3D:
	var label := Label3D.new()
	label.text = text
	label.font = font
	label.font_size = size
	label.outline_size = 16
	label.pixel_size = 0.006
	label.modulate = color
	label.position = spot
	label.rotation.x = -PI * 0.5
	add_child(label)
	return label


func _box(size: Vector3, spot: Vector3, material: Material) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = size
	node.mesh = mesh
	node.material_override = material
	node.position = spot
	add_child(node)
	return node


func _build_world() -> void:
	var environment := WorldEnvironment.new()
	var settings := Environment.new()
	settings.background_mode = Environment.BG_COLOR
	settings.background_color = Color(0.05, 0.06, 0.1)
	settings.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	settings.ambient_light_color = Color(0.7, 0.75, 0.9)
	settings.ambient_light_energy = 0.7
	environment.environment = settings
	add_child(environment)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-55, 25, 0)
	sun.shadow_enabled = true
	add_child(sun)
	camera = Camera3D.new()
	camera.fov = 45.0
	add_child(camera)
	camera.look_at_from_position(Vector3(0, 9.6, 6.6), Vector3(0, 0, 0.25))
	camera.current = true

	materials = {
		"closed": _material(Color(0.22, 0.27, 0.4)), "open": _material(Color(0.1, 0.12, 0.17)),
		"blasted": _material(Color(0.28, 0.13, 0.08)), "danger": _material(Color(0.85, 0.1, 0.1), true)}
	for y in Rules.SIZE:
		for x in Rules.SIZE:
			var c := Vector2i(x, y)
			tiles[c] = _box(Vector3(0.94, 0.2, 0.94), world(c) + Vector3(0, -0.1, 0), materials["closed"])
			# Kept toward the near edge of the tile so a pawn standing there hides it less.
			numbers[c] = _label3d("", 64, world(c) + Vector3(0, 0.03, 0.22))
	for i in Rules.SIZE:
		_label3d("ABCDEFG"[i], 48, Vector3(i - 3, 0.02, 3.8))
		_label3d(str(i + 1), 48, Vector3(-3.85, 0.02, i - 3))
	var rope := _material(Color(0.9, 0.25, 0.3))
	for side in [-3.55, 3.55]:
		_box(Vector3(7.1, 0.05, 0.05), Vector3(0, 0.18, side), rope)
		_box(Vector3(0.05, 0.05, 7.1), Vector3(side, 0.18, 0), rope)
	front_marker = _label3d("▲앞", 34, Vector3.ZERO, Color(1.0, 0.95, 0.4))
	danger_marker = _label3d("⚠ 위험", 56, Vector3.ZERO, Color(1.0, 0.85, 0.2))
	danger_marker.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	danger_marker.no_depth_test = true
	danger_marker.rotation = Vector3.ZERO


func _panel(layer: CanvasLayer, rect: Rect2, size: int, margin: int = 12) -> Label:
	var panel := PanelContainer.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.08, 0.1, 0.16, 0.92)
	style.set_corner_radius_all(8)
	style.set_content_margin_all(margin)
	panel.add_theme_stylebox_override("panel", style)
	panel.position = rect.position
	panel.size = rect.size
	panel.custom_minimum_size = rect.size
	var label := Label.new()
	label.add_theme_font_override("font", font)
	label.add_theme_font_size_override("font_size", size)
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	panel.add_child(label)
	layer.add_child(panel)
	return label


func _build_hud() -> void:
	var layer := CanvasLayer.new()
	add_child(layer)
	title_info = _panel(layer, Rect2(16, 16, 270, 56), 24)
	luna_info = _panel(layer, Rect2(16, 84, 270, 200), 19)
	sora_info = _panel(layer, Rect2(994, 84, 270, 200), 19)
	# Same color and shape as the fighter's floor marker (● ring, ■ square).
	luna_info.add_theme_color_override("font_color", LUNA_COLOR)
	sora_info.add_theme_color_override("font_color", SORA_COLOR)
	controls_info = _panel(layer, Rect2(16, 300, 270, 250), 17)
	rule_info = _panel(layer, Rect2(994, 300, 270, 250), 17)
	# Starts below the A-G letters (projected bottom about y=640) and holds one line.
	message = _panel(layer, Rect2(80, 660, 1120, 52), 18, 8)
	message.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	banner_text = _panel(layer, Rect2(390, 270, 500, 130), 26)
	banner_text.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	banner = banner_text.get_parent()
	# Left of the near ring corner (about x=322) and above the message bar.
	result_text = _panel(layer, Rect2(16, 560, 256, 92), 17, 8)
	result_text.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	result_panel = result_text.get_parent()
	result_panel.visible = false
