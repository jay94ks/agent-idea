extends Node3D
## One fighter: movement, attack phases, combo, guard/counter and damage.

const Rig = preload("res://scripts/rig.gd")
const Poses = preload("res://scripts/poses.gd")
const ARENA_LIMIT = 4.5
const ATTACKS = {
	"punch": {"startup": 0.12, "active": 0.08, "recovery": 0.22, "range": 1.25, "damage": 6, "stun": 0.3, "knock": 1.0},
	"heavy": {"startup": 0.28, "active": 0.1, "recovery": 0.36, "range": 1.35, "damage": 13, "stun": 0.5, "knock": 2.6},
	"kick": {"startup": 0.2, "active": 0.1, "recovery": 0.3, "range": 1.55, "damage": 10, "stun": 0.4, "knock": 2.0}}

var rig: Node3D
var hp = 100
var state = "idle"
var state_t = 0.0
var time = 0.0
var gait = 0.0
var move = Vector2.ZERO  # x: toward opponent, y: sidestep toward camera side
var wants_guard = false
var guard_time = 0.0
var guard_cooldown = 0.0
var counter_armed = false
var counter_bonus = 0.0
var stun = 0.0
var hit_done = false
var landed = false
var queued = ""
var combo = 0
var attack_dir = Vector3.RIGHT
var knockback = Vector3.ZERO
var amount = 0.0

func setup(scene: PackedScene) -> bool:
	rig = Rig.new()
	add_child(rig)
	return rig.setup(scene, 1.75)

func reset(spot: Vector3, facing: Vector3) -> void:
	position = spot
	hp = 100
	state = "idle"
	state_t = 0.0
	time = 0.0
	gait = 0.0
	move = Vector2.ZERO
	wants_guard = false
	guard_time = 0.0
	guard_cooldown = 0.0
	counter_armed = false
	counter_bonus = 0.0
	stun = 0.0
	hit_done = false
	landed = false
	queued = ""
	combo = 0
	knockback = Vector3.ZERO
	amount = 0.0
	attack_dir = facing
	face(facing)
	rig.visible = true
	rig.reset_pose()
	rig.apply_pose(Poses.get_pose("idle", 0.0, 0.0, 0.0), 1.0)

func face(direction: Vector3, weight: float = 1.0) -> void:
	if direction.length() > 0.01:
		rotation.y = lerp_angle(rotation.y, atan2(-direction.z, direction.x), weight)

func forward() -> Vector3:
	return Vector3(cos(rotation.y), 0, -sin(rotation.y))

func can_act() -> bool:
	return state in ["idle", "move", "guard"]

func set_state(next: String) -> void:
	state = next
	state_t = 0.0
	queued = ""

func try_attack(kind: String) -> bool:
	if ATTACKS.has(state):
		if combo < 3:
			queued = kind  # Used only if the current swing connects.
		return false
	if not can_act():
		return false
	combo = 0
	_start_attack(kind)
	return true

func _start_attack(kind: String) -> void:
	set_state(kind)
	hit_done = false
	landed = false
	combo += 1
	attack_dir = forward()

func tick(delta: float, opponent: Node3D) -> void:
	time += delta
	state_t += delta
	guard_cooldown = max(guard_cooldown - delta, 0.0)
	counter_bonus = max(counter_bonus - delta, 0.0)
	var toward = opponent.position - position
	toward.y = 0.0
	toward = toward.normalized() if toward.length() > 0.01 else forward()
	if can_act():
		_control(delta, toward)
	elif ATTACKS.has(state):
		_advance_attack()
	elif state == "hit" and state_t >= stun:
		set_state("idle")
	position += knockback * delta
	knockback = knockback.move_toward(Vector3.ZERO, 9.0 * delta)
	var flat = Vector2(position.x, position.z).limit_length(ARENA_LIMIT)
	position = Vector3(flat.x, 0.0, flat.y)
	var rate = 7.0 if state == "down" else 20.0
	rig.apply_pose(Poses.get_pose(state, amount, gait, time), 1.0 - exp(-rate * delta))

func _control(delta: float, toward: Vector3) -> void:
	face(toward, 1.0 - exp(-14.0 * delta))
	if wants_guard:
		if state != "guard":
			set_state("guard")
			guard_time = 0.0
			counter_armed = guard_cooldown <= 0.0
		else:
			guard_time += delta
		return
	if state == "guard":
		guard_cooldown = 0.45
	var step = (toward * move.x * 2.4 + toward.cross(Vector3.UP) * move.y * 2.2) * delta
	position += step
	gait += step.length() * 5.5
	var next = "move" if move.length() > 0.1 else "idle"
	if state != next:
		set_state(next)

func _advance_attack() -> void:
	var spec = ATTACKS[state]
	var active_end = spec.startup + spec.active
	if state_t < spec.startup * 0.65:
		amount = -1.0
	elif state_t < active_end:
		amount = 1.0
	else:
		amount = 1.0 - clamp((state_t - active_end) / spec.recovery, 0.0, 1.0)
		if landed and queued != "" and combo < 3:
			_start_attack(queued)
		elif state_t >= active_end + spec.recovery:
			set_state("idle")

## Returns {} unless this swing connects now. A swing connects at most once.
func poll_hit(opponent: Node3D) -> Dictionary:
	if not ATTACKS.has(state) or hit_done or opponent.state == "down":
		return {}
	var spec = ATTACKS[state]
	if state_t < spec.startup or state_t > spec.startup + spec.active + 0.02:
		return {}
	var gap = opponent.position - position
	var ahead = gap.dot(attack_dir)
	if ahead <= 0.0 or ahead > spec.range or abs(gap.dot(attack_dir.cross(Vector3.UP))) > 0.45:
		return {}  # Out of range or evaded by a sidestep.
	hit_done = true
	var event = opponent.receive(spec, self, attack_dir)
	event["kind"] = state
	landed = event.result == "hit"
	return event

func receive(spec: Dictionary, attacker: Node3D, direction: Vector3) -> Dictionary:
	var point = position + Vector3(0, 1.25, 0) - direction * 0.2
	var event = {"result": "hit", "damage": 0, "dir": direction, "point": point}
	if state == "guard" and forward().dot(-direction) > 0.3:
		if counter_armed and guard_time <= 0.2:
			counter_armed = false
			counter_bonus = 1.2
			attacker.stagger(0.8)
			event.result = "counter"
		else:
			hp = max(hp - 1, 1)
			knockback = direction * spec.knock * 0.6
			event.result = "guard"
		return event
	var damage = spec.damage
	if attacker.counter_bonus > 0.0:
		damage = int(damage * 1.5)
		attacker.counter_bonus = 0.0
	hp = max(hp - damage, 0)
	event.damage = damage
	stagger(spec.stun)
	knockback = direction * spec.knock
	return event

func stagger(duration: float) -> void:
	set_state("hit")
	stun = duration
	combo = 0

func knock_down(direction: Vector3) -> void:
	set_state("down")
	knockback = direction * 1.4
