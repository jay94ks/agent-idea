extends RefCounted
## Geometric units: radii / h, times / (h/c), eigenvalues * h².
const START := 1.25
const STOP := 0.76
const DEAD_BAND := 0.75
const RANGE := 12.0
const LAG := 0.07
const OBSERVER := 0.94
const PROBE := 0.82
const LIMIT := 0.25
const REACTION := 0.025

static func remaining(d: int, x: float) -> float:
	return 2.0 * pow(x, 0.5 * (d - 1)) / (d - 1)

static func radius(d: int, s: float) -> float:
	return pow(maxf(0.0, 0.5 * (d - 1) * s), 2.0 / (d - 1))

static func eigen(d: int, x: float) -> Vector2:
	var n := float(d - 3)
	var transverse := -0.5 * n / pow(x, n + 2.0)
	return Vector2(-(n + 1.0) * transverse, transverse)

static func deviation(d: int, x: float, zero: bool = false) -> Vector2:
	if zero:
		return Vector2.ONE
	var q := remaining(d, x) / remaining(d, START)
	var m := float(d - 1)
	var a := -float(d - 3) / m
	var b := 2.0 * (d - 2) / m
	var c := 2.0 / m
	var e := float(d - 3) / m
	var radial := (b * pow(q, a) - a * pow(q, b)) / (b - a)
	var transverse := (e * pow(q, c) - c * pow(q, e)) / (e - c) if d != 5 else sqrt(q) * (1.0 - 0.5 * log(q))
	return Vector2(radial, transverse)

static func drive(v: float) -> float:
	return signf(v) * minf(RANGE, maxf(0.0, absf(v) - DEAD_BAND))

static func sensor(d: int, x: float, steps: int = 128) -> Vector2:
	var s := remaining(d, START)
	var dt := (s - remaining(d, x)) / float(steps)
	var decay := exp(-dt / LAG)
	var y := Vector2.ZERO
	for i in range(steps):
		var v := eigen(d, radius(d, s - (float(i) + 0.5) * dt))
		y = y * decay + Vector2(drive(v.x), drive(v.y)) * (1.0 - decay)
	return y

static func fall(start: float, t: float) -> float:
	return radius(4, remaining(4, start) - t)

static func until_limit(start: float) -> float:
	return remaining(4, start) - remaining(4, LIMIT)

static func slope(x: float, direction: float) -> float:
	return direction - 1.0 / sqrt(maxf(x, LIMIT * 0.5))

class Ray:
	var start := -1.0
	var end := -1.0
	var hit := false
	var times := PackedFloat64Array()
	var xs := PackedFloat64Array()

	func at(t: float) -> float:
		if times.is_empty():
			return 0.0
		var hi := clampi(times.bsearch(t), 1, times.size() - 1) if times.size() > 1 else 0
		if hi == 0:
			return xs[0]
		return lerpf(xs[hi-1], xs[hi], clampf(inverse_lerp(times[hi-1], times[hi], t), 0.0, 1.0))

static func trace(t0: float, x0: float, target: float, direction: float, step: float) -> Ray:
	var ray := Ray.new()
	ray.start = t0
	var t := t0
	var x := x0
	var bound := until_limit(target)
	ray.times.append(t)
	ray.xs.append(x)
	while t < bound and x > LIMIT:
		var dt := minf(step, bound - t)
		var next_x := x + dt * slope(x + 0.5 * dt * slope(x, direction), direction)
		var old_gap := (fall(target, t) - x) * direction
		var new_gap := (fall(target, t + dt) - next_x) * direction
		var f := 1.0 if next_x >= LIMIT else clampf(inverse_lerp(x, next_x, LIMIT), 0.0, 1.0)
		if old_gap > 0.0 and new_gap <= 0.0:
			var hit_f := old_gap / (old_gap - new_gap)
			if hit_f <= f:
				f = hit_f
				ray.hit = true
		t += f * dt
		x = lerpf(x, next_x, f)
		ray.times.append(t)
		ray.xs.append(x)
		if ray.hit or f < 1.0:
			break
	ray.end = t
	return ray

class Encounter:
	var incoming: Ray
	var reply: Ray

static func encounter(early: bool, step: float = 0.00025) -> Encounter:
	var result := Encounter.new()
	var emission := 0.025 if early else until_limit(PROBE) - 0.008
	result.incoming = trace(emission, fall(PROBE, emission), OBSERVER, 1.0, step)
	result.reply = Ray.new()
	var t0 := result.incoming.end + REACTION
	if result.incoming.hit and t0 < until_limit(PROBE):
		result.reply = trace(t0, fall(OBSERVER, t0), PROBE, -1.0, step)
	return result
