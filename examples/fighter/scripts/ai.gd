extends RefCounted
## Sora's controller: approach, attack, short combos, guard and sidestep.

var rng = RandomNumberGenerator.new()
var decide = 0.6
var guard_left = 0.0
var step_left = 0.0
var step_sign = 1.0
var seen_swing = false

func reset() -> void:
	rng.randomize()
	decide = 0.6
	guard_left = 0.0
	step_left = 0.0
	seen_swing = false

func think(delta: float, me: Node3D, foe: Node3D) -> void:
	decide -= delta
	guard_left -= delta
	step_left -= delta
	var gap = me.position.distance_to(foe.position)
	var swinging = me.ATTACKS.has(foe.state)
	# React once per swing, so the defence can be beaten.
	if swinging and not seen_swing and gap < 2.0:
		var roll = rng.randf()
		if roll < 0.35:
			guard_left = 0.45
		elif roll < 0.5:
			step_left = 0.25
			step_sign = 1.0 if rng.randf() < 0.5 else -1.0
	seen_swing = swinging
	me.wants_guard = guard_left > 0.0
	me.move = Vector2.ZERO
	if step_left > 0.0:
		me.move.y = step_sign
	elif gap > 1.15:
		me.move.x = 1.0 if gap > 1.6 else 0.7
	elif gap < 0.85:
		me.move.x = -0.6
	# Continue a connected swing into a second hit.
	if me.ATTACKS.has(me.state) and me.landed and me.queued == "" and rng.randf() < delta * 7.0:
		me.try_attack("punch" if me.combo < 2 else "kick")
	if decide <= 0.0 and me.can_act() and not me.wants_guard:
		decide = rng.randf_range(0.45, 1.0)
		if gap < 1.35:
			var roll = rng.randf()
			me.try_attack("punch" if roll < 0.5 else ("kick" if roll < 0.75 else "heavy"))
