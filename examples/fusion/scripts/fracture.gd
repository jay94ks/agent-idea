extends Node3D
## Fragment effects for blasted pawns. Everything is advanced by update(): there are no
## timers, tweens or deferred calls, so clear() cancels every pending phase at once.

const Slicer := preload("res://scripts/slicer.gd")
const SETTLE := 2.2      # Lethal debris is frozen on the board after this long.
const GRAVITY := 9.8
const EDGE := 3.45       # Debris stays inside the ropes.
const WARM_HOLD := 3     # Frames the warm-up meshes stay on screen after the last one is added.

var budget_usec := 12000  # Preparation time per frame, shared by all models.
var cache := {}          # model_path -> slicer job; its fragments are immutable once done.
var active: Array = []   # One independent entry per blast.
var rests: Array = []    # Settled shard positions produced by the latest update().
var next_id := 0         # One id per impact; never reused, even across clear().
var rng := RandomNumberGenerator.new()
var warm_nodes: Array = []  # Near-invisible copies, so first drawing happens behind the gate.
var warm_added := 0
var warm_hold := WARM_HOLD
var warmed := false


## Starts amortized preparation from the pawn's idle pose. Call once per model.
func prepare(pawn: Node3D) -> void:
	if cache.has(pawn.model_path):
		return
	pawn._pose_limbs(false, 0.0)
	cache[pawn.model_path] = Slicer.begin(pawn)
	warmed = false
	warm_hold = WARM_HOLD


## The shared pre-play gate: true once every model is cut and its fragments were drawn once.
func is_ready() -> bool:
	return warmed


## Overall preparation, 0..1, for the progress display.
func progress() -> float:
	if warmed:
		return 1.0
	var total := 0.0
	var fragments := 0
	for job in cache.values():
		total += Slicer.progress(job)
		fragments += job["fragments"].size()
	return 0.95 * total / maxf(cache.size(), 1.0) + 0.05 * warm_added / maxf(fragments, 1.0)


## Advances at most one unfinished job by one frame's budget. Jobs depend only on the model and
## its idle pose, not on the match, so clear() keeps them and finished ones are reused.
func prepare_step() -> void:
	for job in cache.values():
		if not job["done"]:
			Slicer.step(job, budget_usec)
			return
	if not warmed and not cache.is_empty():
		_warm_step()


## Adds one fragment mesh per frame at a tiny scale inside the camera view, which makes the
## renderer upload it and set up its materials. clear() leaves this alone, so R does not restart it.
func _warm_step() -> void:
	var meshes: Array = []
	for job in cache.values():
		for fragment in job["fragments"]:
			meshes.append(fragment["mesh"])
	if warm_added < meshes.size():
		var node := MeshInstance3D.new()
		node.mesh = meshes[warm_added]
		node.transform = Transform3D(Basis.from_scale(Vector3.ONE * 0.001), Vector3(0.0, 0.5, 0.0))
		add_child(node)
		warm_nodes.append(node)
		warm_added += 1
		return
	warm_hold -= 1
	if warm_hold > 0:
		return
	for node in warm_nodes:
		node.queue_free()
	warm_nodes.clear()
	warmed = true


func burst(victim: Node3D, spot: Vector3, delay: float, flight: float, lethal: bool) -> void:
	next_id += 1
	active.append({"id": next_id, "victim": victim, "spot": spot, "delay": delay, "flight": flight, "lethal": lethal,
		"age": 0.0, "burst": false, "pieces": []})


## True while any surviving victim has not been restored yet.
func recovering() -> bool:
	for entry in active:
		if not entry["lethal"]:
			return true
	return false


func clear() -> void:
	for entry in active:
		entry["victim"].visible = true
		for piece in entry["pieces"]:
			piece["node"].visible = false
			piece["node"].queue_free()
	active.clear()
	rests.clear()


## Returns the board spots that burst during this call (for the flash effect).
func update(delta: float) -> Array[Vector3]:
	var bursts: Array[Vector3] = []
	rests.clear()
	prepare_step()
	for entry in active.duplicate():
		if not entry["burst"]:
			entry["delay"] -= delta
			if entry["delay"] <= 0.0:
				# Never finish preparation inside a hit: an unready impact stays queued.
				var job: Dictionary = cache.get(entry["victim"].model_path, {})
				if not job.is_empty() and not job["done"]:
					continue
				_spawn(entry)
				bursts.append(entry["spot"])
			continue
		entry["age"] += delta
		if not entry["lethal"] and entry["age"] >= entry["flight"]:
			_rest(entry)
			for piece in entry["pieces"]:
				piece["node"].queue_free()
			entry["victim"].visible = true
			active.erase(entry)
			continue
		if not entry.get("settled", false):
			var last: bool = entry["lethal"] and entry["age"] >= SETTLE
			for piece in entry["pieces"]:
				_move(piece, minf(delta, 0.05), last)
			entry["settled"] = last
			if last:
				_rest(entry)
	return bursts


func _rest(entry: Dictionary) -> void:
	var points: Array = []
	for piece in entry["pieces"]:
		points.append(piece["node"].position)
	rests.append({"id": entry["id"], "victim": entry["victim"], "points": points, "lethal": entry["lethal"]})


func _spawn(entry: Dictionary) -> void:
	entry["burst"] = true
	var victim: Node3D = entry["victim"]
	var job: Dictionary = cache.get(victim.model_path, {})
	if job.is_empty():
		push_warning("fracture: model was not prepared")
		return
	if job["fragments"].is_empty():
		push_warning("fracture: no fragments for " + victim.model_path)
		return
	var turn := Basis(Vector3.UP, victim.yaw.rotation.y)
	var spot: Vector3 = entry["spot"]
	for fragment in job["fragments"]:
		var node := MeshInstance3D.new()
		node.mesh = fragment["mesh"]
		var offset: Vector3 = turn * fragment["center"]
		node.transform = Transform3D(turn, spot + offset)
		add_child(node)
		var out := Vector3(offset.x, 0.0, offset.z).normalized() + Vector3(rng.randf_range(-0.7, 0.7), 0.0, rng.randf_range(-0.7, 0.7))
		entry["pieces"].append({"node": node, "points": fragment["points"],
			"velocity": out.normalized() * rng.randf_range(0.5, 1.4) + Vector3(0.0, rng.randf_range(1.4, 3.0), 0.0),
			"axis": Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1)).normalized(),
			"spin": rng.randf_range(3.0, 9.0)})
	victim.visible = false


func _move(piece: Dictionary, delta: float, last: bool) -> void:
	var node: MeshInstance3D = piece["node"]
	var velocity: Vector3 = piece["velocity"]
	velocity.y -= GRAVITY * delta
	node.position += velocity * delta
	node.basis = Basis(piece["axis"], piece["spin"] * delta) * node.basis
	node.position.x = clampf(node.position.x, -EDGE, EDGE)
	node.position.z = clampf(node.position.z, -EDGE, EDGE)
	var low := 0.0
	for p in piece["points"]:
		low = minf(low, (node.basis * p).y)
	if node.position.y + low <= 0.005 or last:
		node.position.y = 0.005 - low
		velocity = Vector3(velocity.x * 0.75, absf(velocity.y) * 0.2, velocity.z * 0.75)
		piece["spin"] *= 0.7
	piece["velocity"] = velocity
