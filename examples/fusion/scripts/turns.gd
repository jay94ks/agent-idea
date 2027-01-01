extends RefCounted
## Simultaneous mode: pure turn logic on a rules.gd instance. An intent is
## {"act": "wait" | "move" | "shove" | "flag", "dir": cardinal Vector2i}.

const Rules := preload("res://scripts/rules.gd")
const ROUND_LIMIT := 30  # After this many turns: more HP wins, equal HP draws.


## Public turn-start information, copied by value. It deliberately holds no mine data.
static func snapshot(rules: Rules, flags: Dictionary) -> Dictionary:
	var clues := {}
	for c in rules.opened:
		clues[c] = rules.count(c)
	return {"luna": rules.luna, "sora": rules.sora, "clues": clues,
		"blasted": rules.blasted.duplicate(), "flags": flags.duplicate()}


## Sora's choice. It can only read the snapshot, so it cannot see mines or the player's preview.
static func ai_choose(snap: Dictionary) -> Dictionary:
	var me: Vector2i = snap["sora"]
	var foe: Vector2i = snap["luna"]
	var clues: Dictionary = snap["clues"]
	var blasted: Dictionary = snap["blasted"]
	var flags: Dictionary = snap["flags"]
	# Cells proven to be mines: a clue equal to its number of closed neighbours.
	var known := {}
	for c in clues:
		var closed: Array[Vector2i] = []
		for y in range(-1, 2):
			for x in range(-1, 2):
				var n: Vector2i = c + Vector2i(x, y)
				if Rules.inside(n) and not clues.has(n) and not blasted.has(n):
					closed.append(n)
		if closed.size() == int(clues[c]):
			for n in closed:
				known[n] = true
	# Adjacent and the cell behind Luna is closed (possible mine): shove.
	var toward := foe - me
	if Rules.adjacent(me, foe):
		var behind := foe + toward
		if Rules.inside(behind) and not clues.has(behind) and not blasted.has(behind):
			return {"act": "shove", "dir": toward}
	var best := {"act": "wait", "dir": Vector2i(0, 1)}
	var best_score := float(absi(toward.x) + absi(toward.y))
	for d in Rules.DIRS:
		var to: Vector2i = me + d
		if not Rules.inside(to) or to == foe:
			continue
		var risk := 0.0
		if known.has(to):
			risk = 100.0
		elif flags.has(to):
			risk = 2.0
		elif not clues.has(to) and not blasted.has(to):
			risk = 0.5
		var score := absi(foe.x - to.x) + absi(foe.y - to.y) + risk
		if score < best_score:
			best_score = score
			best = {"act": "move", "dir": d}
	return best


## Resolves both intents from the turn-start state; neither actor has priority.
static func resolve(rules: Rules, flags: Dictionary, luna_intent: Dictionary, sora_intent: Dictionary) -> Dictionary:
	var start := {"luna": rules.luna, "sora": rules.sora}
	var intent := {"luna": luna_intent, "sora": sora_intent}
	var other := {"luna": "sora", "sora": "luna"}
	var target := {}
	var valid_shove := {}
	var toggles := {}  # A set, so two toggles of one cell count once.
	for who in start:
		var at: Vector2i = start[who]
		var dir: Vector2i = intent[who]["dir"]
		var act: String = intent[who]["act"]
		target[who] = at + dir if act == "move" and Rules.inside(at + dir) else at
		valid_shove[who] = act == "shove" and at + dir == start[other[who]]
	var cancelled: bool = valid_shove["luna"] and valid_shove["sora"]
	var shoved := {"luna": false, "sora": false}
	var rope := {"luna": false, "sora": false}
	if not cancelled:
		for who in start:
			if not valid_shove[who]:
				continue
			var victim: String = other[who]
			var to: Vector2i = start[victim] + intent[who]["dir"]
			rope[victim] = not Rules.inside(to)
			shoved[victim] = Rules.inside(to)
			target[victim] = to if Rules.inside(to) else start[victim]
	for who in start:
		var overridden: bool = shoved[who] or rope[who]
		var front: Vector2i = start[who] + intent[who]["dir"]
		if intent[who]["act"] == "flag" and not overridden and Rules.inside(front) \
				and not rules.opened.has(front) and not rules.blasted.has(front):
			toggles[front] = true
	# Collisions: same destination, then swap, then walking into a stationary fighter.
	var bumped := false
	if target["luna"] == target["sora"] and target["luna"] != start["luna"] and target["sora"] != start["sora"]:
		bumped = true
		target = start.duplicate()
	elif target["luna"] == start["sora"] and target["sora"] == start["luna"]:
		bumped = true
		target = start.duplicate()
	else:
		var luna_blocked: bool = target["luna"] == start["sora"] and target["sora"] == start["sora"]
		var sora_blocked: bool = target["sora"] == start["luna"] and target["luna"] == start["luna"]
		if luna_blocked:
			target["luna"] = start["luna"]
		if sora_blocked:
			target["sora"] = start["sora"]
		bumped = luna_blocked or sora_blocked
	for c in toggles:
		if flags.has(c):
			flags.erase(c)
		else:
			flags[c] = true
	rules.started = true
	rules.luna = target["luna"]
	rules.sora = target["sora"]
	if intent["luna"]["act"] != "wait":
		rules.luna_facing = intent["luna"]["dir"]
	if intent["sora"]["act"] != "wait":
		rules.sora_facing = intent["sora"]["dir"]
	# Decide both hits against the same mine set before consuming or recounting anything.
	var hits := {}
	for who in start:
		if target[who] != start[who] and rules.mines.has(target[who]):
			hits[who] = target[who]
	for who in hits:
		rules.mines.erase(hits[who])
		rules.blasted[hits[who]] = true
	if hits.has("luna"):
		rules.luna_hp -= 1
	if hits.has("sora"):
		rules.sora_hp -= 1
	rules.reveal(rules.luna)
	rules.reveal(rules.sora)
	for open_cell in rules.opened.keys():
		if rules.count(open_cell) == 0:
			for n in rules.neighbors(open_cell):
				rules.reveal(n)
	for c in flags.keys():
		if rules.opened.has(c) or rules.blasted.has(c):
			flags.erase(c)
	return {"hits": hits, "shoved": shoved, "rope": rope, "cancelled": cancelled, "bumped": bumped,
		"moved": {"luna": target["luna"] != start["luna"], "sora": target["sora"] != start["sora"]}}


## Called once per resolved turn, after both hits are applied.
static func judge(rules: Rules, turn: int) -> String:
	var over: bool = rules.luna_hp <= 0 or rules.sora_hp <= 0 or turn >= ROUND_LIMIT
	if not over:
		return ""
	if rules.luna_hp == rules.sora_hp:
		return "draw"
	return "win" if rules.luna_hp > rules.sora_hp else "lose"
