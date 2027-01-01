extends RefCounted
## Pose data. Limb entries are directions (+X forward, +Y up, -Z left); others are euler degrees.
## Spine: -Z leans forward, +Y brings the right shoulder forward. tilt falls backward.

static func base(time: float) -> Dictionary:
	var breath = sin(time * 3.0)
	return {
		"Hip": Vector3.ZERO, "Spine02": Vector3(0, -12, -7 + breath * 1.5), "Head": Vector3(0, 8, 2),
		"L_Upperarm": Vector3(0.4, -0.85, -0.3), "L_Forearm": Vector3(0.75, 0.6 + breath * 0.05, 0.15),
		"R_Upperarm": Vector3(0.15, -0.92, 0.32), "R_Forearm": Vector3(0.65, 0.7 + breath * 0.05, -0.2),
		"L_Hand": Vector3.ZERO, "R_Hand": Vector3.ZERO,
		"L_Thigh": Vector3(0.3, -1, -0.15), "L_Calf": Vector3(-0.02, -1, -0.08),
		"R_Thigh": Vector3(-0.15, -1, 0.18), "R_Calf": Vector3(-0.4, -1, 0.1),
		"L_Foot": Vector3.ZERO, "R_Foot": Vector3.ZERO, "tilt": 0.0}

## amount: 0 = stance, 1 = full extension, negative = wind-up. phase = walk cycle in radians.
static func get_pose(state: String, amount: float, phase: float, time: float) -> Dictionary:
	var pose = base(time)
	match state:
		"move":
			var step = sin(phase)
			var lift = cos(phase)
			pose["L_Thigh"] = Vector3(0.15 + step * 0.45, -1, -0.12)
			pose["L_Calf"] = Vector3(step * 0.45 - max(lift, 0.0) * 0.65, -1, -0.06)
			pose["R_Thigh"] = Vector3(0.05 - step * 0.45, -1, 0.14)
			pose["R_Calf"] = Vector3(-0.1 - step * 0.45 - max(-lift, 0.0) * 0.65, -1, 0.06)
			pose["Spine02"] = Vector3(0, -12 + step * 7.0, -10)
			pose["L_Upperarm"] = Vector3(0.35 - step * 0.2, -0.85, -0.3)
			pose["R_Upperarm"] = Vector3(0.15 + step * 0.2, -0.9, 0.32)
		"guard":
			_merge(pose, {
				"Spine02": Vector3(0, 0, -16), "Head": Vector3(0, 0, -8),
				"L_Upperarm": Vector3(0.7, -0.55, -0.1), "L_Forearm": Vector3(0.2, 1, 0.4),
				"R_Upperarm": Vector3(0.7, -0.55, 0.1), "R_Forearm": Vector3(0.2, 1, -0.4),
				"L_Thigh": Vector3(0.55, -1, -0.2), "L_Calf": Vector3(-0.25, -1, -0.08),
				"R_Thigh": Vector3(0.05, -1, 0.25), "R_Calf": Vector3(-0.7, -1, 0.1)})
		"punch":
			_attack(pose, amount, {
				"L_Upperarm": Vector3(-0.35, -0.8, -0.35), "L_Forearm": Vector3(0.7, 0.45, 0.0),
				"Spine02": Vector3(0, 8, -4)}, {
				"L_Upperarm": Vector3(1, 0.03, 0.05), "L_Forearm": Vector3(1, 0.05, 0.08),
				"Spine02": Vector3(0, -30, -12), "L_Thigh": Vector3(0.5, -1, -0.15)})
		"heavy":
			_attack(pose, amount, {
				"R_Upperarm": Vector3(-0.8, -0.35, 0.5), "R_Forearm": Vector3(0.3, 0.75, 0.3),
				"Spine02": Vector3(0, -48, 2)}, {
				"R_Upperarm": Vector3(1, 0.05, -0.1), "R_Forearm": Vector3(1, -0.02, -0.15),
				"L_Upperarm": Vector3(-0.4, -0.8, -0.4), "Spine02": Vector3(0, 48, -20),
				"Hip": Vector3(0, 18, 0), "L_Thigh": Vector3(0.65, -1, -0.15),
				"L_Calf": Vector3(0.05, -1, -0.08), "R_Thigh": Vector3(-0.5, -1, 0.18)})
		"kick":
			_attack(pose, amount, {
				"R_Thigh": Vector3(0.75, -0.6, 0.15), "R_Calf": Vector3(-0.6, -0.8, 0.05),
				"Spine02": Vector3(0, -15, 6)}, {
				"R_Thigh": Vector3(1, 0.05, 0.05), "R_Calf": Vector3(1, 0.15, 0.0),
				"Spine02": Vector3(0, 10, 24), "Hip": Vector3(0, 20, 8),
				"L_Thigh": Vector3(0.02, -1, -0.1), "L_Calf": Vector3(-0.08, -1, -0.05),
				"L_Upperarm": Vector3(0.5, -0.5, -0.7), "R_Upperarm": Vector3(-0.6, -0.6, 0.5)})
		"smash":
			# Finishing blow: both fists raised high, then driven down through the opponent.
			_attack(pose, amount, {
				"L_Upperarm": Vector3(-0.15, 1, -0.3), "L_Forearm": Vector3(-0.5, 0.85, 0.15),
				"R_Upperarm": Vector3(-0.15, 1, 0.3), "R_Forearm": Vector3(-0.5, 0.85, -0.15),
				"Spine02": Vector3(0, 0, 24), "Head": Vector3(0, 0, 10)}, {
				"L_Upperarm": Vector3(1, -0.15, -0.1), "L_Forearm": Vector3(0.85, -0.5, 0.1),
				"R_Upperarm": Vector3(1, -0.15, 0.1), "R_Forearm": Vector3(0.85, -0.5, -0.1),
				"Spine02": Vector3(0, 0, -38), "L_Thigh": Vector3(0.75, -1, -0.2),
				"L_Calf": Vector3(-0.15, -1, -0.08), "R_Thigh": Vector3(-0.4, -1, 0.2)})
		"hit", "dazed":
			var sway = sin(time * 4.0) * (1.0 if state == "dazed" else 0.0)
			var forward = state == "dazed"
			_merge(pose, {
				"Spine02": Vector3(sway * 9.0, -5, -20 if forward else 26),
				"Head": Vector3(sway * 8.0, 0, -18 if forward else 22),
				"L_Upperarm": Vector3(0.1 if forward else -0.4, -1, -0.45),
				"L_Forearm": Vector3(0.25, -1, -0.2),
				"R_Upperarm": Vector3(0.1 if forward else -0.4, -1, 0.45),
				"R_Forearm": Vector3(0.25, -1, 0.2),
				"L_Thigh": Vector3(0.35, -1, -0.15), "R_Calf": Vector3(-0.55, -1, 0.1)})
		"down":
			_merge(pose, {
				"Spine02": Vector3(0, 10, 4), "Head": Vector3(15, 0, -6),
				"L_Upperarm": Vector3(0.1, -0.3, -1), "L_Forearm": Vector3(0.15, 0.3, -1),
				"R_Upperarm": Vector3(0.1, -0.6, 0.8), "R_Forearm": Vector3(0.3, -0.4, 0.9),
				"L_Thigh": Vector3(0.45, -1, -0.25), "L_Calf": Vector3(-0.3, -1, -0.15),
				"R_Thigh": Vector3(0.05, -1, 0.25), "R_Calf": Vector3(0.0, -1, 0.15),
				"tilt": 88.0})
		"win":
			_merge(pose, {
				"Spine02": Vector3(0, 0, 5), "Head": Vector3(0, 0, 8),
				"R_Upperarm": Vector3(0.15, 0.8, 0.5), "R_Forearm": Vector3(0.05, 1, -0.1),
				"L_Upperarm": Vector3(0.0, -1, -0.35), "L_Forearm": Vector3(0.3, -0.9, 0.2)})
	return pose

static func _merge(pose: Dictionary, changes: Dictionary) -> void:
	for key in changes:
		pose[key] = changes[key]

static func _attack(pose: Dictionary, amount: float, windup: Dictionary, strike: Dictionary) -> void:
	var goal = strike if amount >= 0.0 else windup
	var weight = clamp(abs(amount), 0.0, 1.0)
	for key in goal:
		pose[key] = lerp(pose[key], goal[key], weight)
