extends RefCounted
## Past-directed Schwarzschild null rays in the infaller tetrad. Units rs, radians.
const CRITICAL_B := 2.598076211353316
const CAPTURE := 0
const SKY := 1
const UNRESOLVED := 2
const SAMPLES := 257
const EDGE_OFFSET := 0.00025 # radians: constant-direction subpixel guard at the separatrix
const ACCURACY := 2e-9
var radius := -1.0
var edge := 0.0
var first := 0.0
var texture: ImageTexture
var table: Image
var unresolved := 0
var work := 0

static func escapes(x: float, theta: float) -> bool:
	if theta >= PI - 1e-12:
		return true
	if theta <= 1e-12:
		return false
	var c := cos(theta)
	var v := 1.0 / sqrt(x)
	var e := 1.0 - v * c
	if e <= 0.0:
		return false
	var b := x * sin(theta) / e
	# Outer allowed region can escape if already outward or if it turns back.
	# Inner allowed region must travel outward AND pass the potential maximum.
	if x > 1.5:
		return c < v or b > CRITICAL_B
	return c < v and b < CRITICAL_B

static func shadow(x: float) -> float:
	var lo := 0.0
	var hi := PI
	for _i in range(42):
		var mid := (lo + hi) * .5
		if escapes(x, mid):
			hi = mid
		else:
			lo = mid
	return (lo + hi) * .5

static func force(u: float) -> float:
	return -u + 1.5 * u * u

static func step(u: float, p: float, h: float) -> PackedFloat64Array:
	var a := force(u)
	var p2 := p + .5 * h * a
	var b := force(u + .5 * h * p)
	var p3 := p + .5 * h * b
	var c := force(u + .5 * h * p2)
	var p4 := p + h * c
	return PackedFloat64Array([u + h / 6.0 * (p + 2.0 * (p2 + p3) + p4), p + h / 6.0 * (a + 2.0 * (b + c) + force(u + h * p3))])

# Result: status, accumulated unwrapped phi, attempted steps, turning flag.
static func trace(x: float, theta: float, max_step: float = .08) -> PackedFloat64Array:
	if not escapes(x, theta):
		return PackedFloat64Array([CAPTURE, 0, 0, 0])
	if theta >= PI - 1e-12:
		return PackedFloat64Array([SKY, 0, 0, 0])
	var u := 1.0 / x
	var p := (cos(theta) - 1.0 / sqrt(x)) / (x * sin(theta))
	var turning := p > 0.0
	var phi := 0.0
	var h := max_step
	for i in range(1600):
		h = minf(h, .35 * maxf(u, .000001) / maxf(absf(p), .000001)) if u > .015 else h
		var full := step(u, p, h)
		var mid := step(u, p, .5 * h)
		var fine := step(mid[0], mid[1], .5 * h)
		var error := maxf(absf(full[0] - fine[0]) / (1.0 + absf(fine[0])), absf(full[1] - fine[1]) / (1.0 + absf(fine[1])))
		if error > ACCURACY and h > 1e-10:
			h *= .5
			continue
		if fine[0] <= 0.0:
			var lo := 0.0
			var hi := h
			for _j in range(26):
				var m := .5 * (lo + hi)
				var half := step(u, p, .5 * m)
				if step(half[0], half[1], .5 * m)[0] > 0.0:
					lo = m
				else:
					hi = m
			return PackedFloat64Array([SKY, phi + .5 * (lo + hi), i + 1, float(turning)])
		u = fine[0]
		p = fine[1]
		phi += h
		if not is_finite(u) or u > maxf(24.0, 2.0 / x) or phi > 55.0:
			break
		if error < ACCURACY / 32.0:
			h = minf(max_step, h * 2.0)
	return PackedFloat64Array([UNRESOLVED, phi, 1600, float(turning)])

static func source(phi: float, azimuth: float) -> Vector3:
	return Vector3(sin(phi) * cos(azimuth), sin(phi) * sin(azimuth), cos(phi))

static func theta_at(first_theta: float, fraction: float) -> float:
	return lerpf(first_theta, PI, fraction * fraction)

func rebuild(x: float) -> void:
	if x == radius:
		return
	radius = x
	edge = shadow(x)
	first = edge + EDGE_OFFSET
	unresolved = 0
	work = 0
	table = Image.create_empty(SAMPLES, 1, false, Image.FORMAT_RF)
	for i in range(SAMPLES):
		var ray := trace(x, theta_at(first, float(i) / (SAMPLES - 1)))
		work += int(ray[2])
		if int(ray[0]) != SKY:
			unresolved += 1
		table.set_pixel(i, 0, Color(ray[1] if int(ray[0]) == SKY else -1.0, 0, 0))
	if texture == null:
		texture = ImageTexture.create_from_image(table)
	else:
		texture.update(table)
