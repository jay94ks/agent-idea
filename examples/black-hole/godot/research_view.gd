extends Node3D

const P = preload("res://research_physics.gd")
const WARM := Color("ff994d")
const COOL := Color("55e7da")
const PULSE := Color("fff291")
const REPLY := Color("e8a5ff")
# World half-height that must stay visible between the two panels (expanded shell).
const SUBJECT_HALF := 2.3
var host: Node3D
var mode := 0
var d := 4
var cursor := 0.0
var paused := true
var angle := false
var light := true
var zero := false
var early := true
var hypothesis := false
# 0: classical playback, 1: empty gap, 2: separate outward illustration.
var phase := 0
var case_data: P.Encounter
var lattice: Node3D
var pairs: Node3D
var interior: Node3D
var observer_dot: MeshInstance3D
var probe_dot: MeshInstance3D
var signal_dot: MeshInstance3D
var reply_dot: MeshInstance3D
var limit_line: MeshInstance3D
var shell: Node3D
var upper: Control
var lower: Control
var title: Label
var readout: Label
var detail_text: Label
var note: Label
var play: Button
var seek: HSlider
var choice: Button
var secondary: Button
var zero_button: Button
var advance: Button
var restart_button: Button
var view_button: Button
var back_button: Button
var x := P.START

func setup(scene: Node3D) -> void:
	host = scene
	case_data = P.encounter(true)
	lattice = Node3D.new()
	add_child(lattice)
	pairs = Node3D.new()
	lattice.add_child(pairs)
	for axis: Vector3 in [Vector3.RIGHT, Vector3.UP, Vector3.BACK]:
		var tint := WARM if axis == Vector3.RIGHT else COOL
		rod(pairs, -axis * 1.65, axis * 1.65, 0.025, tint)
		for sign_value: float in [-1.0, 1.0]:
			dot(pairs, axis * sign_value * 1.65, 0.115, tint)
	for i in range(-2, 3):
		for j in range(-2, 3):
			for k in range(-2, 3):
				var p := Vector3(i, j, k) * 0.38
				dot(lattice, p, 0.029, Color("91abc9"))
				if i < 2:
					rod(lattice, p, p + Vector3.RIGHT * 0.38, 0.005, Color("744a35"))
				if j < 2:
					rod(lattice, p, p + Vector3.UP * 0.38, 0.005, Color("275c66"))
				if k < 2:
					rod(lattice, p, p + Vector3.BACK * 0.38, 0.005, Color("275c66"))
	interior = Node3D.new()
	add_child(interior)
	rod(interior, map_radius(P.LIMIT), map_radius(1.0), 0.018, Color("46617a"))
	limit_line = rod(interior, map_radius(P.LIMIT) + Vector3.DOWN * 1.25, map_radius(P.LIMIT) + Vector3.UP * 1.25, 0.045, WARM)
	observer_dot = dot(interior, Vector3.ZERO, 0.19, COOL)
	probe_dot = dot(interior, Vector3.ZERO, 0.14, Color("9eb9ff"))
	signal_dot = dot(interior, Vector3.ZERO, 0.108, PULSE)
	reply_dot = dot(interior, Vector3.ZERO, 0.108, REPLY)
	shell = Node3D.new()
	add_child(shell)
	for i in range(72):
		var y := 1.0 - 2.0 * (float(i) + 0.5) / 72.0
		var a := float(i) * 2.399963
		var r := sqrt(1.0 - y * y)
		dot(shell, Vector3(r * cos(a), y, r * sin(a)), 0.065, REPLY)
	build_hud()
	upper.item_rect_changed.connect(reframe)
	lower.item_rect_changed.connect(reframe)
	leave()

func material(tint: Color) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = tint
	return mat

func dot(parent: Node3D, p: Vector3, size: float, tint: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mesh := SphereMesh.new()
	mesh.radius = size
	mesh.height = 2.0 * size
	mesh.radial_segments = 8
	mesh.rings = 4
	node.mesh = mesh
	node.material_override = material(tint)
	parent.add_child(node)
	node.position = p
	return node

func rod(parent: Node3D, a: Vector3, b: Vector3, width: float, tint: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mesh := CylinderMesh.new()
	mesh.top_radius = width
	mesh.bottom_radius = width
	mesh.height = a.distance_to(b)
	mesh.radial_segments = 5
	node.mesh = mesh
	node.material_override = material(tint)
	parent.add_child(node)
	node.position = (a + b) * 0.5
	node.quaternion = Quaternion(Vector3.UP, (b - a).normalized())
	return node

func build_hud() -> void:
	var top: VBoxContainer = host.panel(true, 136)
	var bottom: VBoxContainer = host.panel(false, 160)
	upper = top.get_parent() as Control
	lower = bottom.get_parent() as Control
	title = host.caption(top, "", 21, Color("c6eaff"))
	readout = host.caption(top, "", 17)
	detail_text = host.caption(top, "", 16)
	note = host.caption(top, "", 15, Color("ffda9a"))
	for label: Label in [title, readout, detail_text, note]:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	var controls: HBoxContainer = host.row(bottom)
	play = host.button(controls, "재생 · Space", toggle_play)
	restart_button = host.button(controls, "다시 시작 · R", restart)
	view_button = host.button(controls, "시점 ↻ · V", change_camera)
	var options: HBoxContainer = host.row(bottom)
	choice = host.button(options, "", change_choice)
	secondary = host.button(options, "", change_secondary)
	zero_button = host.button(options, "", change_zero)
	advance = host.button(options, "", next_phase)
	seek = HSlider.new()
	seek.step = 0.0
	seek.max_value = 1.0
	seek.custom_minimum_size.y = 23
	bottom.add_child(seek)
	seek.value_changed.connect(scrub)
	var routes: HBoxContainer = host.row(bottom)
	back_button = host.button(routes, "← 이전 화면 · 1–4", host.exit_research)
	host.button(routes, "5 조석 감각/차원 실험", host.select_view.bind(5))
	host.button(routes, "6 내부와 출구 가설 비교", host.select_view.bind(6))

func enter(next: int) -> void:
	mode = next
	paused = true
	cursor = 0.0
	phase = 0
	hypothesis = false
	show()
	upper.show()
	lower.show()
	present()

func leave() -> void:
	mode = 0
	hide()
	upper.hide()
	lower.hide()

func tick(delta: float) -> void:
	if paused or phase == 1:
		return
	var duration := 9.0
	if mode == 5:
		duration = 12.0 * (P.remaining(d, P.START) - P.remaining(d, P.STOP))
	cursor = minf(1.0, cursor + delta / duration)
	paused = cursor >= 1.0
	present()

func toggle_play() -> void:
	if cursor < 1.0 and phase != 1:
		paused = not paused
		present()

func restart() -> void:
	phase = 0
	cursor = 0.0
	paused = true
	present()

func scrub(value: float) -> void:
	if phase == 1:
		return
	cursor = clampf(value, 0.0, 1.0)
	paused = true
	present()

func change_camera() -> void:
	angle = not angle
	present()

func change_choice() -> void:
	if mode == 5:
		d = 4 + (d - 3) % 8
	else:
		early = not early
		case_data = P.encounter(early)
		restart()
	present()

func change_secondary() -> void:
	if mode == 5:
		light = not light
	else:
		hypothesis = not hypothesis
		restart()
	present()

func change_zero() -> void:
	zero = not zero
	present()

func next_phase() -> void:
	if hypothesis and ((phase == 0 and cursor >= 1.0) or phase == 1):
		phase += 1
		paused = true
		cursor = 0.0
		present()

func map_radius(r: float) -> Vector3:
	return Vector3((r - 0.60) * 8.0, 0, 0)

func put_ray(node: MeshInstance3D, ray: P.Ray, t: float) -> void:
	node.visible = ray.start >= 0.0 and t >= ray.start and t <= ray.end
	if node.visible:
		node.position = map_radius(ray.at(t))

func present() -> void:
	lattice.visible = mode == 5
	interior.visible = mode == 6 and phase == 0
	shell.visible = mode == 6 and phase == 2
	seek.set_value_no_signal(cursor)
	seek.editable = phase != 1
	play.text = "재생 · Space" if paused else "멈춤 · Space"
	play.disabled = cursor >= 1.0 or phase == 1
	zero_button.visible = mode == 5
	advance.visible = mode == 6 and hypothesis and phase < 2
	advance.disabled = phase == 0 and cursor < 1.0
	advance.text = "빈 전이 보기 · N" if phase == 0 else "별도 가정: 팽창 · N"
	if mode == 5:
		present_tide()
	else:
		host.research_sky(false, 1.0)
		present_interior()
	# Text is set first so the panels have their current height.
	frame_camera()

func free_band() -> Rect2:
	var top := upper.get_global_rect().end.y + 8.0
	var bottom := lower.get_global_rect().position.y - 8.0
	return Rect2(0.0, top, get_viewport().get_visible_rect().size.x, bottom - top)

func reframe() -> void:
	if mode != 0:
		frame_camera()

# Centres the model in the area the panels leave free. The host saves and
# restores the camera transform and fov around modes 5 and 6.
func frame_camera() -> void:
	var camera: Camera3D = host.camera
	camera.fov = 51.0
	camera.position = Vector3(1.3, 2.8, 15.0) if angle else Vector3(2.6, 1.5, 14.0)
	camera.look_at(Vector3(0, 0, 0))
	var area := free_band()
	if area.size.y <= 0.0:
		return
	var distance := camera.position.length()
	var view_height := get_viewport().get_visible_rect().size.y
	camera.fov = maxf(51.0, rad_to_deg(2.0 * atan(SUBJECT_HALF * view_height / (area.size.y * distance))))
	camera.position -= camera.project_position(area.get_center(), distance)

func present_tide() -> void:
	var initial := P.remaining(d, P.START)
	var rest := lerpf(initial, P.remaining(d, P.STOP), cursor)
	x = P.radius(d, rest)
	var ideal := Vector2.ZERO if zero else P.eigen(d, x)
	var sensor := Vector2.ZERO if zero else P.sensor(d, x)
	var lengths := P.deviation(d, x, zero)
	lattice.scale = Vector3(lengths.x, lengths.y, lengths.y)
	host.research_sky(light, x)
	choice.text = "D=%d ↻ · D" % d
	secondary.text = "빛 유입 · 4D 하늘 · L" if light else "광자 없음 · L"
	zero_button.text = "무조석 해제 · Z" if zero else "무조석 대조 · Z"
	title.text = "05 / 조석 감각·차원 실험  |  총 D=%d  ·  %s" % [d, "지평선" if absf(x - 1.0) < 0.0005 else ("외부" if x > 1.0 else "내부")]
	readout.text = "r/rₕ %.4f  ·  경과 %.4f / 지평선→0 %.4f (rₕ/c)" % [x, initial - rest, P.remaining(d, 1.0)]
	detail_text.text = "이상 → 센서  방사 %+.2f → %+.2f  |  횡 %+.2f → %+.2f (rₕ⁻²)" % [ideal.x, sensor.x, ideal.y, sensor.y]
	note.text = "주황 방사 ×%.2f · 청록 횡 ×%.2f  |  숨은 횡축 %d · 끈/통증 계산 불가" % [lengths.x, lengths.y, d - 4]
	if not light:
		note.text += " · 계측 시각화만"

func present_interior() -> void:
	choice.text = "일찍 발신 ↔ · E" if early else "늦게 발신 ↔ · E"
	secondary.text = "미검증 가설 끄기 · H" if hypothesis else "미검증 가설 선택 · H"
	title.text = "06 / 내부와 출구 가설 비교" + ("  |  미검증 사고실험" if hypothesis else "  |  고전 경로")
	if phase == 1:
		readout.text = "전이 규칙 미상 — 표시할 경로 없음"
		detail_text.text = "시간 미정 · 연속 경로, 생존, 외부 연결을 가정하지 않음"
		note.text = "별도 버튼을 눌러야 독립된 가정 그림 표시"
		return
	if phase == 2:
		shell.scale = Vector3.ONE * lerpf(0.34, 2.0, cursor)
		readout.text = "반포획 → 바깥으로 퍼짐 (별도 가정)"
		detail_text.text = "슬라이더는 그림 순서만 표시 · 시간/전이 역학 아님"
		note.text = "재출현·생존·기억 복원·원래 외부로의 신호를 뜻하지 않음"
		return
	var end := P.until_limit(P.OBSERVER)
	var t := end * cursor
	var probe_end := P.until_limit(P.PROBE)
	observer_dot.position = map_radius(P.fall(P.OBSERVER, t))
	probe_dot.visible = t < probe_end
	probe_dot.position = map_radius(P.fall(P.PROBE, minf(t, probe_end)))
	put_ray(signal_dot, case_data.incoming, t)
	put_ray(reply_dot, case_data.reply, t)
	readout.text = "t %.4f (rₕ/c)  ·  r/rₕ %.3f  |  %s" % [t, P.fall(P.OBSERVER, t), "계산 중단" if cursor >= 1.0 else "포획: 모두 안쪽으로"]
	var delivery := "미도달"
	if case_data.incoming.hit:
		delivery = "지연 %.4f" % (case_data.incoming.end - case_data.incoming.start)
	var reply := "불가"
	if case_data.reply.hit:
		reply = "가능 · 지연 %.4f" % (case_data.reply.end - case_data.reply.start)
	detail_text.text = "t=%.4f 발신 → %s  |  답신 %s  ·  외부 전송 없음" % [case_data.incoming.start, delivery, reply]
	note.text = "청록 관측자 · 파랑 탐사체 · 노랑 신호 · 보라 답신  |  주황 계산경계 r/rₕ=0.25"
