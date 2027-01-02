extends SceneTree
# Outside the example. Run with --headless --path <copy> --script <absolute path>.
const Study = preload("res://research_physics.gd")
var failures := 0

func check(ok: bool, note: String) -> void:
    if not ok:
        failures += 1
        print("FAIL ",note)

# Integrate the separation ODE in log radius. Unlike the closed form this
# has no special-case root for D=5. u=log(start/x), dy/du=v.
func separation(d: int, x: float, coefficient: float) -> float:
    var step := log(Study.START/x)/8192.0
    var drag := (d-1)*0.5
    var y := 1.0
    var v := 0.0
    for i in 8192:
        var acceleration := coefficient*y-drag*v
        var half_v := v+step*acceleration*0.5
        v += step*(coefficient*(y+0.5*step*v)-drag*half_v)
        y += step*half_v
    return y

# Direct convolution at a finer step than the display solver, allowing a
# dimensionless absolute tolerance for the sampled transfer function.
func lag(d: int,x: float,coeff: float) -> float:
    var tau0 := 2.0*pow(Study.START,0.5*(d-1))/(d-1)
    var tau := 2.0*pow(x,0.5*(d-1))/(d-1)
    var step := (tau0-tau)/8192.0
    var estimate := 0.0
    for i in 8192:
        var elapsed := step*(i+0.5)
        var raw := coeff*4.0/pow((d-1)*(tau+elapsed),2.0)
        var strength := clampf(absf(raw)-Study.DEAD_BAND,0.0,Study.RANGE)
        estimate += signf(raw)*strength*exp(-elapsed/Study.LAG)
    return estimate*(step/Study.LAG)

func dimensions() -> void:
    var max_strain := 0.0
    var max_lag := 0.0
    for d in range(4,12):
        var transverse := -(d-3)*0.5
        var radial := -transverse*(d-2)
        for x: float in [Study.START,1.001,1.0,0.999,0.9,Study.STOP]:
            var remaining := Study.remaining(d,x)
            var field := Study.eigen(d,x)
            check(absf(Study.radius(d,remaining)-x)<1e-10,"radius")
            check(absf(remaining-2.0*pow(x,0.5*(d-1))/(d-1))<1e-10,"clock")
            check(absf(field.x/(radial*pow(x,1-d))-1.0)<1e-6,"radial")
            check(absf(field.y/(transverse*pow(x,1-d))-1.0)<1e-6,"transverse")
            var pair := Study.deviation(d,x)
            var sensed := Study.sensor(d,x)
            for j in 2:
                var coeff := transverse if j == 1 else radial
                max_strain = maxf(max_strain,absf(pair[j]-separation(d,x,coeff)))
                max_lag = maxf(max_lag,absf(sensed[j]-lag(d,x,coeff)))
                check(absf(sensed[j])<=Study.RANGE+1e-5,"range")
        print("DIM ",d," horizon ",Study.eigen(d,1.0)," end ",Study.deviation(d,Study.STOP)," sensor ",Study.sensor(d,Study.STOP))
    print("MAX absolute pair error ",max_strain," filtered response error ",max_lag)
    check(max_strain<1e-5,"pair separation")
    check(max_lag<0.005,"sensor response")

# Painleve-Gullstrand time primitive for dx/dT = sign - 1/sqrt(x).
# All tested points are strictly inside the horizon.
func primitive(x: float, direction: float) -> float:
    var q := sqrt(x)
    return direction*x+2.0*q+2.0*direction*log(absf(direction*q-1.0))

func ray_check(ray, source: float, target: float, direction: float) -> void:
    var x0 := pow(pow(source,1.5)-1.5*ray.start,2.0/3.0)
    var base := primitive(x0,direction)
    var residual := 0.0
    check(ray.xs.size()>2,"missing ray samples")
    for i in ray.xs.size():
        var here: float = ray.xs[i]
        var ts: float = ray.times[i]
        var t := primitive(here,direction)-base
        residual=maxf(residual,absf(ts-ray.start-t))
        check(here<1 and here>=Study.LIMIT-1e-6 and (i==0 or here<ray.xs[i-1]),"radial direction")
    var end_x := pow(pow(target,1.5)-1.5*ray.end,2.0/3.0)
    check(residual<1e-5,"null ray equation")
    if ray.hit:
        check(absf(ray.xs[-1]-end_x)<1e-5,"signal did not meet recipient")
    else:
        check(absf(minf(ray.xs[-1],end_x)-Study.LIMIT)<1e-5,"premature stop")
    print("RAY ",ray.start," to ",ray.end," hit ",ray.hit," residual ",residual)

func _initialize():
    dimensions()
    for early in [true,false]:
        var e = Study.encounter(early)
        ray_check(e.incoming,Study.PROBE,Study.OBSERVER,1.0)
        if early:
            check(e.incoming.hit and e.reply.hit,"early contact")
            check(absf(e.reply.start-e.incoming.end-Study.REACTION)<1e-10,"reaction delay")
            ray_check(e.reply,Study.OBSERVER,Study.PROBE,-1.0)
        else:
            check(not e.incoming.hit and e.reply.times.is_empty(),"late communication")
    print("RESEARCH_NUMBERS ",failures)
    quit(0 if failures==0 else 1)
