extends Node3D
## Base of main.gd: hit resolution, match results and the execution sequence.

const MeshSlicer = preload("res://scripts/mesh_slicer.gd")
const Hazard = preload("res://scripts/hazard.gd")
const Shredder = preload("res://scripts/shredder.gd")

var hazard: Node3D
var shredder = Shredder.new()
var luna_debris: Node3D
var screams: Node  # screams.gd, created by main.gd.

var stage: Node3D
var luna: Node3D
var sora: Node3D
var hud: CanvasLayer
var debris: Node3D
var mode = "fight"  # fight, prompt, execution, shred, result
var time_left = 60.0
var prompt_left = 0.0
var hitstop = 0.0
var note = ""
var note_left = 0.0
var phase = ""
var phase_t = 0.0
var struck = false
var axis = Vector3.RIGHT

func _separate() -> void:
	var gap = sora.position - luna.position
	var length = gap.length()
	var direction = gap / length if length > 0.01 else Vector3.RIGHT
	var fix = 0.0
	if length < 0.8:
		fix = (0.8 - length) * 0.5
	elif length > 6.0:
		fix = (6.0 - length) * 0.5
	luna.position -= direction * fix
	sora.position += direction * fix

func _resolve(sim: float) -> void:
	_apply(luna.poll_hit(sora))
	if sora.hp <= 0:
		mode = "prompt"
		prompt_left = 3.0
		sora.set_state("dazed")
		return
	_apply(sora.poll_hit(luna))
	if luna.hp <= 0:
		_finish_loss("패배…")
		return
	time_left -= sim
	if time_left <= 0.0:
		time_left = 0.0
		if luna.hp > sora.hp:
			_normal_win()
		elif luna.hp < sora.hp:
			_finish_loss("시간 종료 — 패배")
		else:
			mode = "result"
			hud.message("시간 종료 — 무승부", "R 재대전")

func _apply(event: Dictionary) -> void:
	if event.is_empty():
		return
	_apply_hit(event)

## Runs after _resolve(), so a knockout or time-out in the same frame wins. The first contact
## fixes who is caught: the match leaves "fight", so nobody is added later.
func _check_hazard() -> void:
	var caught: Array = hazard.detect([luna, sora])
	if caught.is_empty():
		return
	var entries: Array = []
	var survivor: Node3D = null
	for fighter in [luna, sora]:
		if not caught.has(fighter):
			survivor = fighter
		elif fighter == luna:
			entries.append({"name": "luna", "fighter": luna, "debris": luna_debris})
		else:
			entries.append({"name": "sora", "fighter": sora, "debris": debris})
	mode = "shred"
	hitstop = 0.0
	note_left = 0.0
	shredder.start(stage, entries, survivor)
	if not stage.reduced:
		for entry in entries:
			screams.play(entry["name"])
	hud.message("")

func _run_shred(delta: float) -> void:
	var finished: bool = shredder.update(delta)
	var survivor: Node3D = shredder.survivor
	if finished:
		mode = "result"
		if survivor != null:
			survivor.set_state("win")
		var titles = {"draw": "공멸 · 무승부", "luna_win": "승리!", "sora_win": "패배…"}
		hud.message(titles[shredder.outcome()], "R 재대전")
	if survivor != null:
		survivor.tick(delta, sora if survivor == luna else luna)
		shredder.hold_survivor()
	_update_debris(delta)

## With one fighter shredded, the pieces keep clear of the survivor.
func _update_debris(sim: float) -> void:
	var keep: Vector3 = luna.position
	if shredder.survivor != null:
		keep = shredder.survivor.position
	debris.update(sim, keep)
	luna_debris.update(sim, keep)

## Training only: sets positions. The normal detection decides everything else on the next frame.
func _place_for_test(key: int) -> void:
	var tangent: Vector3 = Vector3.UP.cross(Hazard.DIR)
	var luna_spot: Vector3 = Hazard.CENTER
	var sora_spot: Vector3 = Hazard.CENTER
	if key == KEY_1:
		sora_spot = Hazard.DIR * 1.5
	elif key == KEY_2:
		luna_spot = Hazard.DIR * 1.5
	else:
		luna_spot = Hazard.CENTER - tangent * 0.45
		sora_spot = Hazard.CENTER + tangent * 0.45
	luna.position = luna_spot
	sora.position = sora_spot
	for fighter in [luna, sora]:
		fighter.set_state("idle")
		fighter.knockback = Vector3.ZERO
		fighter.combo = 0
		fighter.hit_done = true
	luna.face(sora_spot - luna_spot)
	sora.face(luna_spot - sora_spot)
	hitstop = 0.0  # Hitstop would hold back the next check.

func _apply_hit(event: Dictionary) -> void:
	if event.result == "hit":
		var strong = event.kind == "heavy"
		hitstop = 0.12 if strong else 0.07
		stage.shake(0.09 if strong else 0.045)
		stage.spray(event.point, event.dir, 45 if strong else 22)
		return
	note = "반격!" if event.result == "counter" else "방어"
	note_left = 0.8
	hitstop = 0.12 if event.result == "counter" else 0.04
	stage.shake(0.025)

func _normal_win() -> void:
	mode = "result"
	sora.knock_down((sora.position - luna.position).normalized())
	luna.set_state("win")
	hud.message("승리!", "R 재대전")

func _finish_loss(title: String) -> void:
	mode = "result"
	luna.knock_down((luna.position - sora.position).normalized())
	sora.set_state("win")
	hud.message(title, "R 재대전")

func _start_execution() -> void:
	mode = "execution"
	phase = "approach"
	phase_t = 0.0
	struck = false
	hitstop = 0.0
	axis = (sora.position - luna.position).normalized()
	if axis.length() < 0.5:
		axis = Vector3.RIGHT
	luna.set_state("idle")
	luna.knockback = Vector3.ZERO
	sora.knockback = Vector3.ZERO
	hud.message("", "Esc 건너뛰기")

## Returns the simulation step: slowed during the finishing blow.
func _run_execution(delta: float) -> float:
	phase_t += delta
	var side = axis.cross(Vector3.UP)
	var middle = (luna.position + sora.position) * 0.5
	if phase == "approach":
		luna.move = Vector2(1, 0)
		if luna.position.distance_to(sora.position) <= 1.1 or phase_t > 2.5:
			phase = "raise"
			phase_t = 0.0
			luna.position = sora.position - axis * 1.05
			luna.face(axis)
			luna.set_state("smash")
			luna.amount = -1.0
		return delta
	if phase == "raise":
		stage.shot = [middle + side * 2.4 - axis * 1.3 + Vector3(0, 1.6, 0), middle + Vector3(0, 1.35, 0)]
		if phase_t >= 0.9:
			phase = "blow"
			phase_t = 0.0
		return delta
	stage.shot = [middle + side * 2.9 + Vector3(0, 0.9, 0), middle + Vector3(0, 0.9, 0)]
	if phase_t >= 0.35:
		luna.amount = 1.0
	if phase_t >= 0.65:
		_impact()
	if phase_t >= 2.2:
		_end_execution()
	return delta * 0.25

func _impact() -> void:
	if struck:
		return
	struck = true
	if not stage.reduced:
		screams.play("sora")
	stage.spray(sora.position + Vector3(0, 1.3, 0), axis, 140)
	stage.shake(0.17)
	sora.knock_down(axis)
	_slice_sora()

## Called once, by the execution blow. The dazed pose is still applied at this point.
## The rig is hidden only after the fragment nodes exist; otherwise Sora falls whole.
func _slice_sora() -> void:
	if stage.reduced:
		print("execution slice: skipped reason=reduced effects (B)")
		return
	var result: Dictionary = MeshSlicer.slice(sora.rig)
	if not result.get("ok", false):
		print("execution slice: skipped reason=", result.get("reason", "slicer returned no result"))
		return
	var fragments: Array = result["fragments"]
	if not debris.spawn(fragments, axis):
		print("execution slice: skipped reason=fragment nodes could not be created")
		return
	sora.rig.visible = false
	# The hidden body must not slide on, or the camera would drift after it.
	sora.knockback = Vector3.ZERO
	print("execution slice: fragments=%d cuts=%d cap_triangles=%d ms=%d" % [
		fragments.size(), result["cuts"], result["cap_triangles"], result["ms"]])

func _end_execution() -> void:
	mode = "result"
	stage.shot = []
	luna.set_state("win")
	hud.message("처형 승리!", "R 재대전")
