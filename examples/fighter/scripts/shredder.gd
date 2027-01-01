extends RefCounted
## One shredder event: grip, slice preparation, swap and log. Advanced only by update().
## An entry is {name, fighter, debris}. Survivors are never touched here.

const MeshSlicer = preload("res://scripts/mesh_slicer.gd")
const Hazard = preload("res://scripts/hazard.gd")

const GRIP = 0.35
const TIMEOUT = 4.0
const BUDGET_USEC = 8000
const SQUEEZE = Vector3(0.88, 0.94, 0.88)

var stage: Node3D
var entries: Array = []
var survivor: Node3D = null
var survivor_spot = Vector3.ZERO  # Ground position at the trigger.
var used = false  # True from the trigger until reset.
var done = false
var t = 0.0
var prep_t = 0.0
var frames = 0
var max_step_usec = 0
var spray_t = 0.0
var frame_time = 0.0  # Uncapped frame delta, set by main.gd; paused frames never arrive.

func reset() -> void:
	entries = []
	survivor = null
	used = false
	done = false
	t = 0.0
	prep_t = 0.0
	frames = 0
	max_step_usec = 0
	spray_t = 0.0

func start(stage_node: Node3D, caught: Array, other: Node3D) -> void:
	reset()
	stage = stage_node
	used = true
	survivor = other
	entries = caught
	var tangent: Vector3 = Vector3.UP.cross(Hazard.DIR)
	# Two bodies keep to their own sides so that they stay apart.
	var first_side = 1.0
	if entries.size() == 2 and (entries[0]["fighter"].position - entries[1]["fighter"].position).dot(tangent) < 0.0:
		first_side = -1.0
	for i in entries.size():
		var entry: Dictionary = entries[i]
		var fighter: Node3D = entry["fighter"]
		fighter.hp = 0
		_halt(fighter, "dazed")
		var side = 0.0
		if entries.size() == 2:
			side = first_side if i == 0 else -first_side
		entry["side"] = side
		entry["from"] = fighter.position
		entry["to"] = Hazard.CENTER + tangent * side * 0.45
		entry["job"] = {}
	if not stage.reduced:
		for entry in entries:
			stage.spray(entry["fighter"].position + Vector3(0, 0.2, 0), -Hazard.DIR * 0.4, 8)
		stage.shake(0.03)
	if survivor != null:
		_halt(survivor, "idle")
		survivor_spot = survivor.position
	_aim()

## Cancels any attack and knockback.
func _halt(fighter: Node3D, state: String) -> void:
	fighter.set_state(state)
	fighter.knockback = Vector3.ZERO
	fighter.move = Vector2.ZERO
	fighter.wants_guard = false
	fighter.combo = 0
	fighter.hit_done = true

## Undoes the arena clamp of Fighter.tick(): _separate() may have left the survivor just past it.
func hold_survivor() -> void:
	if survivor != null:
		survivor.position = survivor_spot

## Both caught: looks outward from the arena side. With a survivor: looks side-on at the line from
## the survivor to a point just behind the zone center, backing off so that both ends and the machine
## fit the 40 degree vertical (16:9) view. The side away from DIR keeps the housing shown.
func _aim() -> void:
	if survivor == null:
		stage.shot = [Hazard.CENTER - Hazard.DIR * 4.2 + Vector3(0, 1.9, 0), Hazard.CENTER + Vector3(0, 0.7, 0)]
		return
	var anchor: Vector3 = Hazard.CENTER + Hazard.DIR
	var span: Vector3 = anchor - survivor_spot
	span.y = 0.0
	var distance: float = max(4.2, (span.length() * 0.5 + 1.5) / 0.6)
	var side: Vector3 = span.cross(Vector3.UP).normalized()
	if side.dot(Hazard.DIR) > 0.001:
		side = -side
	var middle: Vector3 = (anchor + survivor_spot) * 0.5
	middle.y = 0.7
	stage.shot = [middle + side * distance + Vector3(0, 1.2 + (distance - 4.2) * 0.4, 0), middle]

## Returns true in the one frame the event ends.
func update(delta: float) -> bool:
	if done or not used:
		return false
	if stage.reduced:
		_fall("reduced effects (B)")
		return true
	if t < GRIP:
		t += delta
		var w: float = clampf(t / GRIP, 0.0, 1.0)
		for entry in entries:
			var fighter: Node3D = entry["fighter"]
			fighter.tick(delta, survivor if survivor != null else fighter)
			fighter.position = entry["from"].lerp(entry["to"], w)
			fighter.rig.scale = Vector3.ONE.lerp(SQUEEZE, w)
		stage.shake(0.03)
		return false
	return _prepare(delta)

## Bodies stay frozen while one slice job per body is stepped within the frame budget.
func _prepare(delta: float) -> bool:
	if frames > 0:
		prep_t += frame_time  # Duration of the previous preparation frame.
	frames += 1
	_grind(delta)
	var started: int = Time.get_ticks_usec()
	var pending = false
	for entry in entries:
		if entry["job"].is_empty():
			entry["job"] = MeshSlicer.begin(entry["fighter"].rig)
		var job: Dictionary = entry["job"]
		var left: int = BUDGET_USEC - (Time.get_ticks_usec() - started)
		if left > 0:
			var step_start: int = Time.get_ticks_usec()
			MeshSlicer.step(job, left)
			max_step_usec = maxi(max_step_usec, Time.get_ticks_usec() - step_start)
		var result: Dictionary = job["result"]
		if result.is_empty():
			pending = true
		elif not result.get("ok", false):
			_fall(str(result.get("reason", "slicer returned no result")))
			return true
	if pending:
		if prep_t > TIMEOUT:
			_fall("preparation timed out")
			return true
		return false
	return _swap(started)

func _grind(delta: float) -> void:
	stage.shake(0.025)
	spray_t -= delta
	if spray_t <= 0.0:
		spray_t = 0.12
		for entry in entries:
			stage.spray(entry["fighter"].position + Vector3(0, 0.2, 0), -Hazard.DIR * 0.4, 8)

## Spawns every fragment set first; the rigs are hidden only when all of them exist.
func _swap(started: int) -> bool:
	var tangent: Vector3 = Vector3.UP.cross(Hazard.DIR)
	for entry in entries:
		var push: Vector3 = (tangent * entry["side"] - Hazard.DIR * 0.8).normalized()
		var seed_value = 20270103 if entry["name"] == "luna" else 20270102
		var fragments: Array = entry["job"]["result"]["fragments"]
		if not entry["debris"].spawn(fragments, push, seed_value, entries.size() == 1):
			_fall("fragment nodes could not be created")
			return true
	var parts = ""
	for entry in entries:
		var fighter: Node3D = entry["fighter"]
		var result: Dictionary = entry["job"]["result"]
		fighter.rig.visible = false
		stage.spray(fighter.position + Vector3(0, 1.0, 0), -Hazard.DIR, 140)
		parts += " | %s fragments=%d cuts=%d cap_triangles=%d ms=%d" % [
			entry["name"], result["fragments"].size(), result["cuts"], result["cap_triangles"], result["ms"]]
	stage.shake(0.17)
	done = true
	var total_ms = int(prep_t * 1000.0 + (Time.get_ticks_usec() - started) / 1000.0)
	print("shredder: victims=%s result=%s%s | prep_frames=%d max_step_ms=%d total_ms=%d" % [
		_names(), outcome(), parts, frames, int(max_step_usec / 1000.0), total_ms])
	return true

## Failure and reduced mode: no fragments, every caught fighter falls whole.
func _fall(reason: String) -> void:
	done = true
	for entry in entries:
		var fighter: Node3D = entry["fighter"]
		entry["debris"].clear()
		entry["job"] = {}
		fighter.rig.visible = true
		fighter.rig.scale = Vector3.ONE
		fighter.knock_down(-Hazard.DIR)
	print("shredder: victims=%s result=%s skipped reason=%s" % [_names(), outcome(), reason])

func _names() -> String:
	var names = PackedStringArray()
	for entry in entries:
		names.append(entry["name"])
	return ",".join(names)

## luna_win, sora_win or draw, from who was caught.
func outcome() -> String:
	if entries.size() == 2:
		return "draw"
	return "sora_win" if entries[0]["name"] == "luna" else "luna_win"
