extends "res://scripts/match_rules.gd"
## Setup, input and frame loop. All timing is explicit (no Engine.time_scale, tweens
## or timers), so reset_match() is the only reset path needed.

const Fighter = preload("res://scripts/fighter.gd")
const Stage = preload("res://scripts/stage.gd")
const Hud = preload("res://scripts/hud.gd")
const Ai = preload("res://scripts/ai.gd")
const Debris = preload("res://scripts/debris.gd")
const Screams = preload("res://scripts/screams.gd")
const LUNA = preload("res://assets/luna.glb")
const SORA = preload("res://assets/sora.glb")

var ai = Ai.new()
var paused = false
var training = false

func _ready() -> void:
	stage = Stage.new()
	add_child(stage)
	stage.build()
	debris = Debris.new()
	add_child(debris)
	luna_debris = Debris.new()
	add_child(luna_debris)
	hazard = Hazard.new()
	add_child(hazard)
	hazard.build()
	screams = Screams.new()
	add_child(screams)
	screams.build()
	luna = Fighter.new()
	sora = Fighter.new()
	add_child(luna)
	add_child(sora)
	var luna_ok = luna.setup(LUNA)
	var sora_ok = sora.setup(SORA)
	hud = Hud.new()
	add_child(hud)
	hud.build()
	if not (luna_ok and sora_ok):
		hud.message("모델을 불러오지 못했습니다", "Godot 출력 창의 오류를 확인하세요")
		set_process(false)
		set_process_unhandled_input(false)
		return
	reset_match()

func reset_match() -> void:
	mode = "fight"
	paused = false
	time_left = 60.0
	prompt_left = 0.0
	hitstop = 0.0
	note_left = 0.0
	phase = ""
	phase_t = 0.0
	struck = false
	axis = Vector3.RIGHT
	ai.reset()
	debris.clear()
	luna_debris.clear()
	screams.stop()
	shredder.reset()
	hazard.reset()
	luna.rig.scale = Vector3.ONE
	sora.rig.scale = Vector3.ONE
	luna.reset(Vector3(-1.4, 0, 0), Vector3.RIGHT)
	sora.reset(Vector3(1.4, 0, 0), Vector3.LEFT)
	stage.reset()
	stage.update(0.0, 0.0, luna.position, sora.position, true)
	hazard.update(0.0, stage.camera.position, false)
	hud.message("")
	_refresh()

func _unhandled_input(event: InputEvent) -> void:
	if not (event is InputEventKey and event.pressed and not event.echo):
		return
	var key = event.physical_keycode
	if key == KEY_R:
		reset_match()
	elif key == KEY_P:
		paused = not paused
		screams.set_paused(paused)
	elif key == KEY_B:
		stage.reduced = not stage.reduced
		if stage.reduced:
			screams.stop()
	elif key == KEY_T:
		training = not training
		ai.reset()
	elif not paused:
		if mode == "fight" and key in [KEY_J, KEY_K, KEY_L]:
			luna.try_attack("punch" if key == KEY_J else ("heavy" if key == KEY_K else "kick"))
		elif mode == "fight" and training and key in [KEY_1, KEY_2, KEY_3]:
			_place_for_test(key)
		elif mode == "prompt" and key == KEY_E:
			_start_execution()
		elif mode == "prompt" and key == KEY_ESCAPE:
			_normal_win()
		elif mode == "execution" and key == KEY_ESCAPE:
			_impact()
			luna.position = sora.position - axis * 1.05
			luna.face(axis)
			_end_execution()
	_refresh()

func _held(key: Key) -> float:
	return 1.0 if Input.is_physical_key_pressed(key) else 0.0

func _process(delta: float) -> void:
	shredder.frame_time = delta
	delta = min(delta, 0.05)
	if paused:
		return
	var sim = delta
	if hitstop > 0.0:
		hitstop -= delta
		sim = 0.0
	note_left -= delta
	luna.wants_guard = false
	sora.wants_guard = false
	luna.move = Vector2.ZERO
	sora.move = Vector2.ZERO
	if mode == "fight":
		luna.move = Vector2(_held(KEY_D) - _held(KEY_A), _held(KEY_S) - _held(KEY_W))
		luna.wants_guard = Input.is_physical_key_pressed(KEY_SPACE)
	elif mode == "prompt":
		prompt_left -= delta
		if prompt_left <= 0.0:
			_normal_win()
	elif mode == "execution":
		sim = _run_execution(delta)
	if mode == "shred":
		_run_shred(delta)
	elif sim > 0.0:
		if mode == "fight" and not training:
			ai.think(sim, sora, luna)
		luna.tick(sim, sora)
		sora.tick(sim, luna)
		# After a shredder event nothing may push the survivor.
		if not shredder.used:
			_separate()
		shredder.hold_survivor()
		if mode == "fight":
			_resolve(sim)
		if mode == "fight":
			_check_hazard()
		_update_debris(sim)
	stage.update(delta, sim, luna.position, sora.position)
	hazard.update(delta, stage.camera.position, mode == "shred")
	_refresh()

func _refresh() -> void:
	hud.refresh(luna.hp, sora.hp, time_left)
	if mode == "prompt":
		hud.message("지금 E — 처형!", "남은 시간 %.1f초" % max(prompt_left, 0.0))
	var status = ""
	if paused:
		status = "일시정지 — P 계속 · R 재대전"
	elif note_left > 0.0:
		status = note
	else:
		if training:
			status = "훈련 모드 (AI 정지)  "
		if stage.reduced:
			status += "효과 줄임"
	hud.status(status)
