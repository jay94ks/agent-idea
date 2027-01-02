extends RefCounted
## Equal-mass two-slice surrogate, normalized by a 2 m rest height.
const Orbit = preload("res://model.gd")
const OMEGA2 := 6400.0
const LIMIT := 1.35
const STEPS := 1536

class Sample:
	var center_scale := 1.0 # center-to-center distance in metres
	var center_rate := 0.0 # m/s
	var piece_scale := 1.0 # each half is 1 m tall at rest
	var piece_rate := 0.0 # s^-1
	var broken := false
	func gap() -> float:
		return maxf(0.0, center_scale - piece_scale) if broken else 0.0
	func across() -> float:
		return 1.0 / sqrt(piece_scale)

var start := 2.0
var rs := 0.0
var n := STEPS
var log_start := 0.0
var log_step := 0.0
var event_x := -1.0
var knots: Array[Sample] = []

func _init(mass: float, s: float, steps: int = STEPS) -> void:
	start = s
	rs = Orbit.rs(mass)
	n = steps
	log_start = log(s)
	log_step = (log(Orbit.STOP) - log_start) / float(n)
	knots.append(Sample.new())
	for i in range(n):
		knots.append(advance(knots[i], radius(i), radius(i + 1), true))

func radius(index: int) -> float:
	if index == 0:
		return start
	if index == n:
		return Orbit.STOP
	return exp(log_start + float(index) * log_step)

func elapsed(a: float, b: float) -> float:
	return Orbit.time_unit(rs) * (Orbit.p(a) - Orbit.p(b))

func field(a: float, b: float) -> float:
	# midpoint in proper time; p(x) is affine in tau
	var p := (Orbit.p(a) + Orbit.p(b)) * 0.5
	return Orbit.C * Orbit.C / (rs * rs * p * p)

# Exact solve over a cell with constant k: y'' = (k-w²)y+w².
# Return scalar doubles (Vector2 may use float32 in the stock engine).
func flow(y: float, v: float, k: float, w2: float, dt: float) -> Array[float]:
	var a := k - w2
	var u := a * dt * dt
	var s: float
	var c: float
	var d: float
	if absf(u) < 0.001:
		s = dt * (1.0 + u * (1.0 / 6.0 + u / 120.0))
		d = dt * dt * (0.5 + u * (1.0 / 24.0 + u / 720.0))
		c = 1.0 + a * d
	else:
		var w := sqrt(absf(a))
		var z := w * dt
		s = (sinh(z) if a > 0.0 else sin(z)) / w
		c = cosh(z) if a > 0.0 else cos(z)
		d = (c - 1.0) / a
	var acc := a * (y - 1.0) + k
	return [y + s * v + d * acc, c * v + s * acc]

func propagate(prev: Sample, dt: float, k: float, broken: bool) -> Sample:
	var piece := flow(prev.piece_scale, prev.piece_rate, k, OMEGA2, dt)
	var center := flow(prev.center_scale, prev.center_rate, k, 0.0, dt) if broken else piece
	var out := Sample.new()
	out.center_scale = center[0]
	out.center_rate = center[1]
	out.piece_scale = piece[0]
	out.piece_rate = piece[1]
	out.broken = broken
	return out

func advance(prev: Sample, a: float, b: float, record: bool) -> Sample:
	var k := field(a, b)
	var dt := elapsed(a, b)
	var trial := propagate(prev, dt, k, prev.broken)
	if prev.broken or trial.center_scale < LIMIT:
		return trial
	var lo := 0.0
	var hi := dt
	for i in range(44):
		var mid := (lo + hi) * 0.5
		if flow(prev.center_scale, prev.center_rate, k, OMEGA2, mid)[0] < LIMIT:
			lo = mid
		else:
			hi = mid
	var at_event := propagate(prev, hi, k, false)
	if record:
		event_x = pow(Orbit.p(a) - hi / Orbit.time_unit(rs), 2.0 / 3.0)
	return propagate(at_event, dt - hi, k, true)

func sample(x: float) -> Sample:
	if x >= start:
		return knots[0]
	if x <= Orbit.STOP:
		return knots[n]
	var i := clampi(int(floor((log(x) - log_start) / log_step)), 0, n - 1)
	# Use the original cell's field and event even for partial sampling.
	var a := radius(i)
	var prev := knots[i]
	var k := field(a, radius(i + 1))
	var dt := maxf(0.0, elapsed(a, x))
	if not prev.broken and event_x > 0.0 and event_x <= a and x <= event_x:
		var cut := clampf(elapsed(a, event_x), 0.0, dt)
		return propagate(propagate(prev, cut, k, false), dt - cut, k, true)
	return propagate(prev, dt, k, prev.broken)
