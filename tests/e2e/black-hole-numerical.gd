extends SceneTree
# Independent checks on a copy of the native example. No project writes.
const Orbit = preload("res://model.gd")
const MaterialModel = preload("res://tidal.gd")
const C := 299792458.0
const RS10 := 2.0 * 6.67430e-11 * 1.9885e30 * 10.0 / (C * C)
var errors := 0

func check(ok: bool, message: String) -> void:
    if not ok:
        print("FAIL ", message)
        errors += 1

func check_signal() -> void:
    for x: float in [1.5, 1.1, 1.01]:
        var step := (2.0 - x) / 100000.0
        var arrival := 0.0
        for i in 100000:
            var q := sqrt(x + (i + 0.5) * step)
            arrival += q / (1.0 - 1.0 / q) * step
        var got := Orbit.arrival(x, 2.0)
        var emitted := Orbit.received(arrival, 2.0)
        print("Signal ", x, " integral=", arrival, " closed=", got, " inverse=", emitted)
        check(absf(got - arrival) < 1e-6, "arrival")
        check(absf(emitted - x) < 1e-6, "inverse")
    for x: float in [1.0, 0.99, 0.2, 0.05]:
        check(Orbit.received(Orbit.display_clock(x, 2.0), 2.0) > 1.0, "interior signal")

# Reference coordinates u = log(start / x), h = d(tau)/du = (rs/c) x^(3/2).
# For the example's spring, y''(u) = y - 1.5 y' - 6400 h^2 (y - 1).
# Integrate in u by RK4 instead of using the production midpoint propagator.
# Four scalar doubles avoid the stock engine's single-precision Vector2.
func accel(y: float, v: float, h2: float) -> float:
    return y - 1.5 * v - 6400.0 * h2 * (y - 1.0)

func check_deformation(start: float) -> void:
    var model := MaterialModel.new(10.0, start)
    var n := 20000
    var du := log(start / 0.05) / n
    var ratio := exp(-1.5 * du)
    var y := 1.0
    var v := 0.0
    var split := -1.0
    for i in n:
        var x := start * exp(-du * i)
        var h2 := pow(RS10 / C, 2.0) * x * x * x
        var a := accel(y, v, h2)
        var vb := v + a * du * 0.5
        var b := accel(y + v * du * 0.5, vb, h2 * ratio)
        var vc := v + b * du * 0.5
        var c := accel(y + vb * du * 0.5, vc, h2 * ratio)
        var vd := v + c * du
        var d := accel(y + vc * du, vd, h2 * ratio * ratio)
        var old := y
        y += du * (v + 2.0 * (vb + vc) + vd) / 6.0
        v += du * (a + 2.0 * (b + c) + d) / 6.0
        if split < 0.0 and y >= 1.35:
            split = x * exp(-du * (1.35 - old) / (y - old))
    var end := model.sample(0.05)
    var rate := v / ((RS10 / C) * pow(0.05, 1.5))
    print("Start ", start, " split RK4=", split, " native=", model.event_x,
        " final stretch RK4=", y, " native=", end.piece_scale, " gap=", end.gap())
    check(split > 0.05 and absf(model.event_x / split - 1.0) < 0.0001, "release radius")
    check(absf(end.piece_scale / y - 1.0) < 0.0001, "stretch")
    check(absf(end.piece_rate / rate - 1.0) < 0.0001, "stretch rate")
    var before := model.sample(model.event_x * (1.0 + 1e-8))
    var after := model.sample(model.event_x * (1.0 - 1e-8))
    check(not before.broken and after.broken, "transition")
    check(absf(before.center_scale - after.center_scale) < 1e-6, "position jump")
    check(absf(before.center_rate / after.center_rate - 1.0) < 1e-6, "velocity jump")
    check(end.gap() > 0.0, "released motion")

# Midpoint integration in log radius for a marginally bound timelike plunge.
# s is in rs/c. phi describes motion of the center, independent of the camera.
func orbit_reference(x: float, initial: float, angular_momentum: float, steps: int) -> Array[float]:
    var ds := 0.0
    var phi := 0.0
    var h := log(initial/x) / steps
    for i in steps:
        var q := initial * exp(-(i+0.5)*h)
        var azimuth_rate := angular_momentum / (q*q)
        var velocity := sqrt(1.0 - (1.0-1.0/q) * (1.0+angular_momentum*azimuth_rate))
        var dt := h*q/velocity
        ds += dt
        phi += dt * azimuth_rate
    return [ds, phi]

func check_orbit() -> void:
    var plunge = load("res://capture.gd")
    check(plunge != null, "missing rotating orbit model")
    if plunge == null:
        return
    for x: float in [2.0, 1.5, 1.01, 1.0, 0.99, 0.73, 0.4, 0.2, 0.05]:
        var predicted := orbit_reference(x, 2.0, 1.92, 65536)
        var coarse := orbit_reference(x, 2.0, 1.92, 32768)
        var actual = plunge.orbit(x)
        for j in 2:
            check(absf(predicted[j]-coarse[j]) < 2.0e-8, "reference orbit convergence")
            check(absf(predicted[j]-actual[j]) < 1.0e-6, "orbit integral " + str(x))
        print("PLUNGE ", x, " time ", actual[0], " angle ", actual[1])
        # Test the tensor spectrum independently of any rotation of its axes.
        var t := Basis()
        for i in 3:
            t[i] = plunge.tide(x, actual[1], Basis.IDENTITY[i]) * (2.0 * pow(x,3))
        var k := 3.0*1.92*1.92/(x*x)
        check(absf(t.x.x + t.y.y + t.z.z) < (2.0+k) * 2e-6, "vacuum trace")
        var squares := t.x.length_squared() + t.y.length_squared() + t.z.length_squared()
        check(absf(squares/(1.0+pow(1.0+k,2)+pow(2.0+k,2))-1.0)<2e-6, "tidal strength")
        check(absf(t.determinant()/((1.0+k)*(2.0+k))-1.0)<0.001, "tidal determinant")
        check(t.is_equal_approx(t.transposed()), "tidal symmetry")

# A hypothetical differential accelerometer on the radial trajectory.
# The existing model reports a difference over 2 metres. Use 1 cm here.
# This is an observability check, independent of the rotating camera.
func check_gradiometry() -> void:
    const ARM := 0.01
    for mass: float in [10.0, 4000000.0]:
        var rs := RS10 * (mass / 10.0)
        for x: float in [2.0, 1.0, 0.5, 0.05]:
            var r := rs * x
            var radial := 2.0 * 6.67430e-11 * 1.9885e30 * mass * ARM / pow(r, 3.0)
            var display := Orbit.tide(x, rs) * (ARM / 2.0)
            check(absf(display / radial - 1.0) < 1e-10, "differential accelerometer scale")
            var clock := 2.0 * rs * pow(x, 1.5) / (3.0 * C)
            var interval := clock * (1.0 - 1.0 / sqrt(1.1))
            var next_x := pow(pow(x, 1.5) - 1.5 * C * interval / rs, 2.0/3.0)
            check(absf(Orbit.tide(next_x, rs)/Orbit.tide(x, rs) - 1.1) < 1e-10, "10 percent signal interval")
            print("GRADIENT mass=", mass, " x=", x, " radial_1cm=", radial,
                " transverse_1cm=", -0.5*radial, " interval_s=", interval)
    # M*x^(3/2) fixes both the local tidal tensor and its proper-time
    # history. The same sensor can be outside one horizon and inside another.
    for x: float in [2.0, 1.5, 1.0, 0.5]:
        var y := 0.25*x
        var ratio := Orbit.tide(x, RS10) / Orbit.tide(y, RS10 * 8.0)
        check(absf(ratio - 1.0) < 1e-10, "equal local signal")
        check(absf(Orbit.time_unit(RS10) * Orbit.p(x) /
            (Orbit.time_unit(8.0 * RS10) * Orbit.p(y)) - 1.0) < 1e-10, "equal clock")
    # When the radial axis is along the body diagonal, all three
    # longitudinal readings vanish. Cross-axis components still carry signal.
    var n := Vector3.ONE.normalized()
    var tensor := n.outer(n) * 1.5
    for i in 3:
        tensor[i] -= Basis.IDENTITY[i] * 0.5
    check(Vector3(tensor.x.x, tensor.y.y, tensor.z.z).length() < 1e-6 and
        (tensor*n).is_equal_approx(n), "three longitudinal readings alone are ambiguous")

func _initialize() -> void:
    check_gradiometry()
    check_signal()
    check_orbit()
    for start: float in [2.0, 4.0, 100.0]:
        check_deformation(start)
    var large := MaterialModel.new(4000000.0, 2.0)
    check(large.event_x < 0.0 and not large.sample(0.05).broken, "large mass")
    print("NUMERICAL_FAILURES ", errors)
    quit(1 if errors else 0)
