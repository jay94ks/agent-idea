extends RefCounted
## Deterministic match logic. No nodes, no randomness. Cells are Vector2i(column, row).
## Adapted from miner/game.js (neighbors, exact counts, zero flood-fill, safe start) and
## from fighter/scripts/match_rules.gd (hit events, result locking, full reset).

const SIZE := 7
const DIRS: Array[Vector2i] = [Vector2i(0, -1), Vector2i(-1, 0), Vector2i(1, 0), Vector2i(0, 1)]
const MINES: Array[Vector2i] = [
	Vector2i(1, 0), Vector2i(1, 2), Vector2i(1, 4), Vector2i(3, 3), Vector2i(3, 4),
	Vector2i(4, 2), Vector2i(4, 3), Vector2i(4, 6), Vector2i(5, 5)]
const LUNA_START := Vector2i(1, 5)
const SORA_START := Vector2i(5, 1)
const MAX_HP := 3

const GRACE := 6.0      # Sora waits this long after the first key.
const STEP := 1.6       # Seconds between Sora's steps.
const ARRIVE := 0.4     # Pause between arriving next to Luna and the windup.
const WINDUP := 2.4     # Telegraph before Sora's shove lands.
const RECOVER := 2.4    # Sora is open after a shove or a miss.
const STUN := 2.0       # Sora is open after being shoved.
const MOVE_LOCK := 0.28
const SHOVE_COOLDOWN := 1.0
const HURT_LOCK := 0.6
const TIME_LIMIT := 150.0  # Counted from the first key; stops corner camping.
const BLAST_HOLD := 1.7    # Match freezes while a surviving victim is shattered.

var mines := {}
var opened := {}
var blasted := {}
var luna := LUNA_START
var sora := SORA_START
var luna_facing := Vector2i(0, -1)
var sora_facing := Vector2i(0, 1)
var luna_hp := MAX_HP
var sora_hp := MAX_HP
var started := false
var elapsed := 0.0
var sora_phase := "idle"  # idle, windup, recover
var sora_timer := GRACE
var luna_lock := 0.0
var shove_cd := 0.0
var hold := 0.0
var result := ""  # "", "win", "lose"
var events: Array[Dictionary] = []


func reset() -> void:
	mines.clear()
	opened.clear()
	blasted.clear()
	events.clear()
	for m in MINES:
		mines[m] = true
	luna = LUNA_START
	sora = SORA_START
	luna_facing = Vector2i(0, -1)
	sora_facing = Vector2i(0, 1)
	luna_hp = MAX_HP
	sora_hp = MAX_HP
	started = false
	elapsed = 0.0
	sora_phase = "idle"
	sora_timer = GRACE
	luna_lock = 0.0
	shove_cd = 0.0
	hold = 0.0
	result = ""
	reveal(luna)
	reveal(sora)


static func inside(c: Vector2i) -> bool:
	return c.x >= 0 and c.y >= 0 and c.x < SIZE and c.y < SIZE


static func cell_name(c: Vector2i) -> String:
	return "%s%d" % ["ABCDEFG"[c.x], c.y + 1]


static func adjacent(a: Vector2i, b: Vector2i) -> bool:
	return absi(a.x - b.x) + absi(a.y - b.y) == 1


func neighbors(c: Vector2i) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	for y in range(-1, 2):
		for x in range(-1, 2):
			var n := c + Vector2i(x, y)
			if (x != 0 or y != 0) and inside(n):
				out.append(n)
	return out


func count(c: Vector2i) -> int:
	var total := 0
	for n in neighbors(c):
		if mines.has(n):
			total += 1
	return total


func reveal(cell: Vector2i) -> void:
	var queue: Array[Vector2i] = [cell]
	while not queue.is_empty():
		var c: Vector2i = queue.pop_back()
		if opened.has(c) or mines.has(c):
			continue
		opened[c] = true
		if count(c) == 0:
			queue.append_array(neighbors(c))


## Luna turns toward dir and steps if the cell is free. turn_only never steps.
func luna_move(dir: Vector2i, turn_only: bool = false) -> void:
	if result != "" or hold > 0.0:
		return
	started = true
	if luna_lock > 0.0:
		return
	luna_facing = dir
	var to := luna + dir
	if turn_only or not inside(to) or to == sora:
		events.append({"type": "turn", "who": "luna"})
		return
	luna = to
	luna_lock = MOVE_LOCK
	events.append({"type": "move", "who": "luna"})
	_land("luna")


func luna_shove() -> void:
	if result != "" or hold > 0.0:
		return
	started = true
	if luna_lock > 0.0 or shove_cd > 0.0:
		return
	shove_cd = SHOVE_COOLDOWN
	luna_lock = MOVE_LOCK
	if sora != luna + luna_facing:
		events.append({"type": "whiff", "who": "luna"})
		return
	var to := sora + luna_facing
	sora_phase = "recover"
	sora_timer = maxf(STUN, sora_timer if elapsed < GRACE else 0.0)
	if not inside(to):
		events.append({"type": "rope", "who": "sora"})
		return
	sora = to
	events.append({"type": "shoved", "who": "sora"})
	_land("sora")


func tick(delta: float) -> void:
	if not started or result != "":
		return
	if hold > 0.0:
		hold = maxf(hold - delta, 0.0)
		return
	elapsed += delta
	luna_lock = maxf(luna_lock - delta, 0.0)
	shove_cd = maxf(shove_cd - delta, 0.0)
	sora_timer -= delta
	if elapsed >= TIME_LIMIT:
		result = "win" if luna_hp > sora_hp else "lose"  # A tie goes to the home fighter.
		events.append({"type": "timeout", "who": "sora"})
		return
	if sora_timer > 0.0:
		return
	if sora_phase == "windup":
		_sora_release()
	elif adjacent(sora, luna) and inside(luna * 2 - sora):
		_start_windup()
	else:
		sora_phase = "idle"
		sora_timer = STEP
		var path := _best_path()
		if path.size() > 1:
			sora_facing = path[1] - sora
			sora = path[1]
			events.append({"type": "move", "who": "sora"})
			reveal(sora)
			if adjacent(sora, luna):
				sora_timer = ARRIVE
		elif adjacent(sora, luna):
			_start_windup()  # Luna is cornered: no shove into the ring exists.


func _start_windup() -> void:
	sora_phase = "windup"
	sora_facing = luna - sora
	sora_timer = WINDUP
	events.append({"type": "threat", "who": "sora"})


## Cell Sora's telegraphed shove would send Luna to (may be outside the ring).
func threat_landing() -> Vector2i:
	return sora + sora_facing * 2


func _sora_release() -> void:
	sora_phase = "recover"
	sora_timer = RECOVER
	if luna != sora + sora_facing:
		events.append({"type": "whiff", "who": "sora"})
		return
	var to := luna + sora_facing
	if not inside(to):
		events.append({"type": "rope", "who": "luna"})
		return
	luna = to
	luna_lock = HURT_LOCK
	events.append({"type": "shoved", "who": "luna"})
	_land("luna")


func _land(who: String) -> void:
	var c: Vector2i = luna if who == "luna" else sora
	if mines.has(c):
		mines.erase(c)  # A mine fires once; every clue is recounted from the remaining mines.
		blasted[c] = true
		if who == "luna":
			luna_hp -= 1
			luna_lock = HURT_LOCK
		else:
			sora_hp -= 1
		events.append({"type": "blast", "who": who, "cell": c})
		if luna_hp > 0 and sora_hp > 0:
			hold = BLAST_HOLD
	reveal(c)
	# Removing a mine can create new zero cells next to already opened ones.
	for open_cell in opened.keys():
		if count(open_cell) == 0:
			for n in neighbors(open_cell):
				reveal(n)
	if sora_hp <= 0:
		result = "win"
	elif luna_hp <= 0:
		result = "lose"


## Sora knows where the mines are: she never walks onto one and prefers to stand where
## her shove sends Luna into one. Ties follow DIRS order, so matches are reproducible.
func _best_path() -> Array[Vector2i]:
	var path := _search_goals(true)
	return path if not path.is_empty() else _search_goals(false)


func _search_goals(skip_rope: bool) -> Array[Vector2i]:
	var best: Array[Vector2i] = []
	var best_score := 9999
	for d in DIRS:
		var goal := luna - d
		if not inside(goal) or mines.has(goal) or (skip_rope and not inside(luna + d)):
			continue
		var path := _path(sora, goal)
		if path.is_empty():
			continue
		var score := path.size() - 1 + (0 if mines.has(luna + d) else 1)
		if score < best_score:
			best_score = score
			best = path
	return best


func _path(from: Vector2i, goal: Vector2i) -> Array[Vector2i]:
	var previous := {from: from}
	var queue: Array[Vector2i] = [from]
	var head := 0
	while head < queue.size():
		var c := queue[head]
		head += 1
		if c == goal:
			var path: Array[Vector2i] = [c]
			while c != from:
				c = previous[c]
				path.push_front(c)
			return path
		for d in DIRS:
			var n := c + d
			if inside(n) and not mines.has(n) and n != luna and not previous.has(n):
				previous[n] = c
				queue.append(n)
	var none: Array[Vector2i] = []
	return none
