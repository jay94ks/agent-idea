extends RefCounted

const G := 6.67430e-11
const C := 299792458.0
const SUN := 1.9885e30
const STOP := 0.05

static func p(x: float) -> float:
	return x * sqrt(x)

static func rs(mass: float) -> float:
	return 2.0 * G * mass * SUN / (C * C)

static func time_unit(radius_s: float) -> float:
	return 2.0 * radius_s / (3.0 * C)

static func tide(x: float, radius_s: float) -> float:
	return C * C * 2.0 / (radius_s * radius_s * x * x * x)

static func frequency(x: float) -> float:
	var q := sqrt(x)
	return (x - 1.0) / (q * (q + 1.0)) if x > 1.0 else 0.0

# Receiver retarded time in Rs/c units, normalized at the first emission.
# Outgoing radial null rays at infinity have constant u = t - r*/c.
# dτ/dx = -sqrt(x) in Rs/c units. With q = sqrt(x), dx = 2q dq
# and 1/g = q/(q-1), so U = 2 ∫ q³/(q-1) dq from sqrt(x) to sqrt(start).
# q³/(q-1) = q² + q + 1 + 1/(q-1).
static func arrival(x: float, start: float) -> float:
	if x <= 1.0:
		return INF
	if x >= start:
		return 0.0
	var a := sqrt(start)
	var b := sqrt(x)
	var gap := (start - x) / (a + b)
	var horizon_gap := (x - 1.0) / (b + 1.0)
	var ratio := gap / horizon_gap
	var log_term := log(1.0 + ratio) if ratio >= 1e-5 else ratio * (1.0 - ratio * (0.5 - ratio / 3.0))
	return arrival_regular(x, start) + 2.0 * log_term

static func arrival_regular(x: float, start: float) -> float:
	var a := sqrt(start)
	var b := sqrt(x)
	var diff := (start - x) / (a + b)
	return 2.0 * diff * ((a*a + a*b + b*b) / 3.0 + (a+b) / 2.0 + 1.0)

static func display_clock(x: float, start: float) -> float:
	var exterior := maxf(1.0, x)
	var eps := 0.00001
	var ratio := (start - 1.0 + eps) * (sqrt(exterior) + 1.0) / ((exterior - 1.0 + eps) * (sqrt(start) + 1.0))
	return maxf(0.0, arrival_regular(exterior, start) + 1.20 * log(ratio) + 5.0 * maxf(0.0, 1.0 - x))

static func received(clock: float, start: float) -> float:
	if start <= 1.0 or not is_finite(clock):
		return NAN
	var lo := 1.0
	var hi := start
	if clock <= 0.0:
		return start
	for i in range(64):
		var mid := lo + (hi - lo) * 0.5
		if mid <= lo or mid >= hi:
			break
		if arrival(mid, start) > clock:
			lo = mid
		else:
			hi = mid
	# Keep the representable exterior endpoint even when lo rounds to 1.
	return hi