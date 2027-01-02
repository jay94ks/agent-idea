extends Node3D

const Model = preload("res://model.gd")
const Lens = preload("res://lens.gdshader")
const Luna = preload("res://luna.gd")
const Tidal = preload("res://tidal.gd")
const Detail = preload("res://detail.gd")
const Tracking = preload("res://tracking.gd")
const NullSky = preload("res://null_sky.gd")
const SpinDescent = preload("res://spin_descent.gd")
const ResearchView = preload("res://research_view.gd")
const INTERIOR_PACE := 2.4
const SPLIT := 0.46
const RATES: Array[float] = [0.1, 0.25, 1.0, 2.0, 4.0]
const ICE := Color("b8e6ff")
const DIM := Color("a6bad4")
const HUD_CLEARANCE := 8.0 # logical canvas pixels
@onready var camera: Camera3D = $Observer
@onready var overlay: CanvasLayer = $Overlay
var optical: ShaderMaterial
var null_sky := NullSky.new()
var actor: Luna
var tracking: Tracking
var tracking_view := true
var spin_view := true
var spin: SpinDescent
var spin_alternate := false
var spin_islands := false
var spin_rate := 2
var spin_hud: VBoxContainer
var spin_play: Button
var spin_seek: HSlider
var spin_h: Button
var spin_inside: Button
var spin_speed: Button
var spin_mass: Button
var legacy_upper: Control
var legacy_lower: Control
var legacy_detail_open := false
var distributed := false
var tracking_button: Button
var hypothesis_button: Button
var sky_lamp: DirectionalLight3D
var safe := Rect2(0, 150, 1152, 412)
var tidal: Tidal
var error_label: Label
var detail: Detail
var detail_button: Button
var guides: Node3D
var headline: Label
var readout: Label
var clock_note: Label
var seek: HSlider
var play: Button
var rate_button: Button
var mass_button: Button
var paused := true
var inside_view := false
var cursor := 0.0
var mass := 10.0
var start_x := 2.0
var rate_index := 2
var manual_x := -1.0
var hud_theme := Theme.new()
var research: ResearchView
var sky_dome: MeshInstance3D
var saved_camera := Transform3D.IDENTITY
var saved_fov := 65.0
var saved_clear := Color.BLACK

func _ready() -> void:
	get_window().min_size = Vector2i(800, 500)
	tidal = Tidal.new(mass, start_x)
	build_space()
	build_hud()
	build_spin_hud()
	research = ResearchView.new()
	add_child(research)
	research.setup(self)
	get_viewport().size_changed.connect(refresh)
	select_view(4)

func build_space() -> void:
	var dome := MeshInstance3D.new()
	var sphere := SphereMesh.new()
	sphere.radius = 100.0
	sphere.height = 200.0
	sphere.radial_segments = 48
	sphere.rings = 24
	dome.mesh = sphere
	optical = ShaderMaterial.new()
	optical.shader = Lens
	dome.material_override = optical
	camera.add_child(dome)
	sky_dome = dome
	camera.position = Vector3(0, 0, 12)
	guides = Node3D.new()
	add_child(guides)
	var ruler := ImmediateMesh.new()
	var grid := StandardMaterial3D.new()
	grid.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	grid.albedo_color = Color("37526c")
	ruler.surface_begin(Mesh.PRIMITIVE_LINES, grid)
	for ring in range(1, 4):
		for i in range(96):
			if i % 8 < 5:
				for k in range(2):
					var angle := TAU * float(i + k) / 96.0
					ruler.surface_add_vertex(Vector3(cos(angle), sin(angle), 0) * float(ring))
	ruler.surface_end()
	var lines := MeshInstance3D.new()
	lines.mesh = ruler
	guides.add_child(lines)
	for i in range(2):
		var lamp := DirectionalLight3D.new()
		lamp.rotation_degrees = Vector3(-26, 28, 0) if i == 0 else Vector3(29, -44, 0)
		lamp.light_energy = 1.45 if i == 0 else 0.70
		add_child(lamp)
	actor = Luna.new()
	add_child(actor)
	actor.scale = Vector3.ONE * 2.85
	actor.rotation.y = -PI / 2.0 # shared model +X faces observer +Z; Y remains radial
	sky_lamp = DirectionalLight3D.new()
	sky_lamp.rotation_degrees = Vector3(18, 162, 32)
	sky_lamp.light_color = Color("74cfff")
	add_child(sky_lamp)
	tracking = Tracking.new()
	add_child(tracking)
	tracking.setup(actor, tidal)
	spin = SpinDescent.new()
	add_child(spin)
	spin.setup(actor, camera, optical)

func panel(top: bool, height: float) -> VBoxContainer:
	var box := PanelContainer.new()
	box.theme = hud_theme
	overlay.add_child(box)
	box.anchor_right = 1.0
	box.anchor_top = 0.0 if top else 1.0
	box.anchor_bottom = box.anchor_top
	box.offset_left = 22
	box.offset_right = -22
	box.offset_top = 16.0 if top else -height
	box.offset_bottom = 16.0 + height if top else -16.0
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.019, 0.035, 0.069, 0.94)
	style.border_color = Color("345371")
	style.set_border_width_all(1)
	style.set_corner_radius_all(10)
	style.content_margin_left = 16
	style.content_margin_right = 16
	style.content_margin_top = 8
	style.content_margin_bottom = 8
	box.add_theme_stylebox_override("panel", style)
	var column := VBoxContainer.new()
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_child(column)
	return column

func caption(parent: Control, text: String, size: int, tint: Color = DIM) -> Label:
	var label := Label.new()
	label.text = text
	label.add_theme_font_size_override("font_size", size)
	label.add_theme_color_override("font_color", tint)
	parent.add_child(label)
	return label

func button(parent: Control, text: String, action: Callable) -> Button:
	var item := Button.new()
	item.text = text
	item.pressed.connect(action)
	parent.add_child(item)
	return item

func row(parent: Control) -> HBoxContainer:
	var line := HBoxContainer.new()
	line.add_theme_constant_override("separation", 10)
	parent.add_child(line)
	return line

func build_hud() -> void:
	var font := SystemFont.new()
	font.font_names = PackedStringArray(["Malgun Gothic", "맑은 고딕", "Noto Sans CJK KR", "Arial"])
	hud_theme.default_font = font
	hud_theme.default_font_size = 17
	var top := panel(true, 132)
	headline = caption(top, "", 21, ICE)
	readout = caption(top, "", 17, Color.WHITE)
	clock_note = caption(top, "", 15)
	var hint := row(top)
	caption(hint, "휠 ↑/1 외부 · ↓/2 낙하자 · 3 추적  |  Space 재생·정지", 15, Color("ffd599"))
	research_entries(hint)
	var bottom := panel(false, 158)
	var transport := row(bottom)
	play = button(transport, "재생", toggle_play)
	button(transport, "다시 시작", restart)
	caption(transport, "표본 점프", 16)
	for sample: float in [1.01, 1.00, 0.99, 0.20, Model.STOP]:
		button(transport, "%.2f" % sample, jump.bind(sample))
	caption(transport, "표시 속도", 16)
	rate_button = button(transport, "", cycle_rate)
	rate_button.custom_minimum_size.x = 100
	tracking_button = button(transport, "3 루나 추적", select_view.bind(3))
	seek = HSlider.new()
	seek.max_value = 1.0
	seek.step = 0.0
	seek.custom_minimum_size.y = 24
	seek.value_changed.connect(scrub)
	bottom.add_child(seek)
	var params := row(bottom)
	caption(params, "질량", 17)
	mass_button = button(params, "", cycle_mass)
	mass_button.custom_minimum_size.x = 164
	caption(params, "시작 x₀ (r/rₛ)", 17)
	var start_box := SpinBox.new()
	start_box.min_value = 1.001
	start_box.max_value = 100.0
	start_box.step = 0.001
	start_box.value = start_x
	start_box.custom_minimum_size.x = 142
	start_box.get_line_edit().context_menu_enabled = false
	start_box.value_changed.connect(change_start)
	params.add_child(start_box)
	detail_button = button(params, "루나 상세 열기", toggle_detail)
	hypothesis_button = button(params, "", toggle_hypothesis)
	caption(bottom, "4 회전 낙하  |  46% 지평선 · 끝 0.05  |  분리·젤은 사망 판정 아님", 15)
	detail = Detail.new()
	detail.theme = hud_theme
	detail.hide()
	overlay.add_child(detail)
	detail.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	detail.offset_left = 65
	detail.offset_right = -65
	error_label = caption(top, actor.error if not actor.error.is_empty() else detail.rig.error, 14, Color("ff9b97"))
	error_label.visible = not error_label.text.is_empty()
	var upper := top.get_parent() as Control
	var lower := bottom.get_parent() as Control
	legacy_upper = upper
	legacy_lower = lower
	var layout := fit_detail_between_hud.bind(upper, lower)
	upper.item_rect_changed.connect(layout)
	lower.item_rect_changed.connect(layout)
	layout.call()

func fit_detail_between_hud(upper: Control, lower: Control) -> void:
	# The panels are siblings in Overlay. Use settled edges rather than the
	# requested heights: font metrics and container minimum sizes can grow them.
	detail.offset_top = upper.get_rect().end.y + HUD_CLEARANCE
	detail.offset_bottom = lower.position.y - detail.get_parent_area_size().y - HUD_CLEARANCE
	safe = Rect2(0.0, upper.get_rect().end.y + HUD_CLEARANCE, detail.get_parent_area_size().x, maxf(64.0, lower.position.y - upper.get_rect().end.y - 2.0 * HUD_CLEARANCE))
	if tracking_view and not spin_view:
		refresh()

func build_spin_hud() -> void:
	spin_hud = VBoxContainer.new()
	spin_hud.theme = hud_theme
	overlay.add_child(spin_hud)
	spin_hud.anchor_top = 1.0
	spin_hud.anchor_bottom = 1.0
	spin_hud.offset_top = -96
	spin_hud.offset_left = 23
	spin_hud.offset_right = 690
	var controls := row(spin_hud)
	spin_play = button(controls, "재생 · Space", toggle_play)
	button(controls, "다시 시작", restart)
	button(controls, "시점 ↻", func():
		spin_alternate = not spin_alternate
		refresh())
	spin_speed = button(controls, "1×", cycle_rate)
	spin_mass = button(controls, "소형", cycle_mass)
	spin_h = button(controls, "H 연결 신호", toggle_hypothesis)
	spin_inside = button(controls, "I 내부 보기", toggle_spin_inside)
	spin_seek = HSlider.new()
	spin_seek.max_value = 1.0
	spin_seek.step = 0.0
	spin_seek.custom_minimum_size.y = 19
	spin_seek.value_changed.connect(scrub)
	spin_hud.add_child(spin_seek)
	var entries := row(spin_hud)
	caption(entries, "04 회전 낙하 / 가상 재구성 · 시간·공간 강조  |  1–3 비교", 15, ICE)
	research_entries(entries)

func research_entries(parent: Control) -> void:
	for mode: int in [5, 6]:
		var item := button(parent, "5 조석·차원" if mode == 5 else "6 내부·출구", select_view.bind(mode))
		item.name = "Research%d" % mode
		item.add_theme_font_size_override("font_size", 14)

func research_sky(light: bool, x: float) -> void:
	# Mode 5 reuses the mode 2 infaller sky; without photons the dome is not drawn.
	sky_dome.visible = light
	if not light:
		RenderingServer.set_default_clear_color(Color.BLACK)
		return
	null_sky.rebuild(x)
	optical.set_shader_parameter("capture", false)
	optical.set_shader_parameter("infaller", true)
	optical.set_shader_parameter("tracking", false)
	optical.set_shader_parameter("radius_x", x)
	optical.set_shader_parameter("traced_phi", null_sky.texture)
	optical.set_shader_parameter("shadow_edge", null_sky.edge)
	optical.set_shader_parameter("first_theta", null_sky.first)
	optical.set_shader_parameter("strain", 0.0)

func enter_research(mode: int) -> void:
	if research.mode == 0:
		saved_camera = camera.transform
		saved_fov = camera.fov
		saved_clear = RenderingServer.get_default_clear_color()
		if not spin_view:
			legacy_detail_open = detail.visible
	for node: Variant in [legacy_upper, legacy_lower, spin_hud, spin, detail, guides, sky_lamp]:
		node.hide()
	tracking.clear(actor)
	actor.clear()
	detail.clear_sample()
	camera.rotation = Vector3.ZERO
	research.enter(mode)

func toggle_spin_inside() -> void:
	set_spin_inside(1 if spin.view_mode == 0 else 0)

func set_spin_inside(mode: int) -> void:
	spin.show_internal(mode)
	var labels: Array[String] = ["I 내부 보기", "내부 · I 외형 / K 뼈", "골격 · I 외형 / K 내부"]
	spin_inside.text = labels[mode]

func exit_research() -> void:
	select_view(4 if spin_view else (3 if tracking_view else (2 if inside_view else 1)))

func select_view(mode: int) -> void:
	if mode >= 5:
		enter_research(mode)
		return
	var returning := research.mode != 0
	if returning:
		research.leave()
		sky_dome.show()
		RenderingServer.set_default_clear_color(saved_clear)
		camera.transform = saved_camera
		camera.fov = saved_fov
	if mode == 4 and not spin_view and not returning:
		legacy_detail_open = detail.visible
	spin_view = mode == 4
	tracking_view = mode == 3
	inside_view = mode == 2
	legacy_upper.visible = not spin_view
	legacy_lower.visible = not spin_view
	spin_hud.visible = spin_view
	spin.visible = spin_view
	detail.visible = not spin_view and (legacy_detail_open or detail.visible)
	refresh()

func toggle_hypothesis() -> void:
	if spin_view:
		spin_islands = not spin_islands
	else:
		distributed = not distributed
	refresh()

func toggle_detail() -> void:
	detail.visible = not detail.visible
	legacy_detail_open = detail.visible
	detail_button.text = "루나 상세 닫기" if detail.visible else "루나 상세 열기"
	refresh()

func _input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed:
		if research.mode != 0:
			return
		if event.button_index == MOUSE_BUTTON_WHEEL_UP or event.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			if get_viewport().gui_get_focus_owner() is LineEdit:
				return
			select_view(2 if event.button_index == MOUSE_BUTTON_WHEEL_DOWN else 1)
			get_viewport().set_input_as_handled()
	elif event is InputEventKey and event.pressed and not event.echo:
		if research.mode != 0 and research_key(event.keycode):
			get_viewport().set_input_as_handled()
			return
		if spin_view and event.keycode in [KEY_I, KEY_K]:
			if event.keycode == KEY_I:
				toggle_spin_inside()
			else:
				set_spin_inside(1 if spin.view_mode == 2 else 2)
			get_viewport().set_input_as_handled()
			return
		if event.keycode in [KEY_1, KEY_2, KEY_3, KEY_4, KEY_5, KEY_6, KEY_H, KEY_SPACE]:
			if get_viewport().gui_get_focus_owner() is LineEdit:
				return
			if event.keycode == KEY_SPACE:
				toggle_play()
			elif event.keycode == KEY_H:
				if tracking_view or spin_view:
					toggle_hypothesis()
			else:
				select_view(int(event.keycode) - int(KEY_1) + 1)
			get_viewport().set_input_as_handled()

func research_key(key: Key) -> bool:
	var five := research.mode == 5
	if key == KEY_SPACE:
		research.toggle_play()
	elif key == KEY_R:
		research.restart()
	elif key == KEY_V:
		research.change_camera()
	elif (five and key == KEY_D) or (not five and key == KEY_E):
		research.change_choice()
	elif (five and key == KEY_L) or (not five and key == KEY_H):
		research.change_secondary()
	elif five and key == KEY_Z:
		research.change_zero()
	elif not five and key == KEY_N:
		research.next_phase()
	else:
		# Number keys continue to the view selector; H/I/K of other modes are inert.
		return key in [KEY_H, KEY_I, KEY_K]
	return true

func _process(delta: float) -> void:
	if research.mode != 0:
		research.tick(delta)
		return
	if spin_view:
		if not spin.paused:
			spin.cursor = minf(1.0, spin.cursor + delta * RATES[spin_rate] / SpinDescent.DURATION)
			spin.paused = spin.cursor >= 1.0
			refresh()
		return
	if not paused:
		manual_x = -1.0
		cursor = minf(1.0, cursor + delta * float(RATES[rate_index]) / 28.0)
		if cursor >= 1.0:
			paused = true
		refresh()

func toggle_play() -> void:
	if spin_view:
		if spin.cursor < 1.0:
			spin.paused = not spin.paused
			refresh()
		return
	if cursor < 1.0:
		paused = not paused
		refresh()

func restart() -> void:
	if spin_view:
		spin.paused = true
		spin.cursor = 0.0
		refresh()
		return
	paused = true
	cursor = 0.0
	manual_x = -1.0
	refresh()

func cycle_rate() -> void:
	if spin_view:
		spin_rate = (spin_rate + 1) % RATES.size()
		refresh()
		return
	rate_index = (rate_index + 1) % RATES.size()
	refresh()

func cycle_mass() -> void:
	if spin_view:
		spin.rebuild(4e6 if spin.physical_mass == 10.0 else 10.0)
		restart()
		return
	mass = 4000000.0 if mass == 10.0 else 10.0
	tidal = Tidal.new(mass, start_x)
	tracking.history = Tracking.Net.new(tidal)
	restart()

func change_start(value: float) -> void:
	start_x = value
	tidal = Tidal.new(mass, start_x)
	tracking.history = Tracking.Net.new(tidal)
	restart()

func scrub(value: float) -> void:
	if spin_view:
		spin.cursor = clampf(value, 0.0, 1.0)
		if spin.cursor >= 1.0:
			spin.paused = true
		refresh()
		return
	cursor = value
	manual_x = -1.0
	if cursor >= 1.0:
		paused = true
	refresh()

func jump(value: float) -> void:
	if spin_view:
		spin.paused = true
		scrub(SpinDescent.progress_for(value))
		return
	manual_x = clampf(value, Model.STOP, start_x)
	if manual_x >= 1.0:
		cursor = SPLIT * (Model.p(start_x) - Model.p(manual_x)) / (Model.p(start_x) - 1.0)
	else:
		# Invert point_x() so Play resumes at this sample in every view.
		cursor = 1.0 - (1.0 - SPLIT) * pow(clampf((Model.p(manual_x) - Model.p(Model.STOP)) / (1.0 - Model.p(Model.STOP)), 0.0, 1.0), 1.0 / INTERIOR_PACE)
	paused = true
	refresh()

func point_x() -> float:
	if manual_x > 0.0:
		return manual_x
	if cursor <= 0.0:
		return start_x
	if cursor == SPLIT:
		return 1.0
	if cursor >= 1.0:
		return Model.STOP
	if cursor < SPLIT:
		return pow(lerpf(Model.p(start_x), 1.0, cursor / SPLIT), 2.0 / 3.0)
	return pow(lerpf(Model.p(Model.STOP), 1.0, pow((1.0 - cursor) / (1.0 - SPLIT), INTERIOR_PACE)), 2.0 / 3.0)

func tracking_camera(x: float, state: Tidal.Sample) -> void:
	var travel := clampf(-log(x / start_x) / log(start_x / Model.STOP), 0.0, 1.0)
	actor.position = Vector3(0.34 * sin(travel * PI), .12 * sin(travel * TAU), -1.3 * travel)
	var display := Tracking.display_shape(state)
	# Fit the same display geometry that present() applies, including its warp margin.
	var height := actor.scale.y * (display.y * .65 + display.z * .5)
	var coverage := .84
	var view_height := get_viewport().get_visible_rect().size.y
	var distance := maxf(2.5, height * view_height / (2.0 * safe.size.y * coverage * tan(deg_to_rad(camera.fov / 2.0))))
	var angle := lerpf(-.19, .23, travel)
	camera.position = actor.position + Vector3(sin(angle), .09 * cos(travel * PI), cos(angle)) * distance
	camera.look_at(actor.position)
	var subject := safe.position + safe.size * Vector2(.42, .51)
	camera.position += actor.position - camera.project_position(subject, camera.to_local(actor.position).z * -1.0)

func time_text(seconds: float) -> String:
	if seconds == 0.0:
		return "0 s"
	if seconds < 0.001:
		return "%.3f μs" % (seconds * 1e6)
	if seconds < 1.0:
		return "%.3f ms" % (seconds * 1000.0)
	return "%.3f s" % seconds

func tide_text(value: float) -> String:
	var exponent := int(floor(log(value) / log(10.0)))
	return "%.3f × 10^%d m/s²" % [value / pow(10.0, exponent), exponent]

func refresh() -> void:
	if spin_hud == null or research == null or research.mode != 0:
		return
	optical.set_shader_parameter("capture", spin_view)
	if spin_view:
		tracking.clear(actor)
		actor.clear()
		detail.clear_sample()
		guides.hide()
		sky_lamp.hide()
		optical.set_shader_parameter("infaller", false)
		optical.set_shader_parameter("tracking", false)
		optical.set_shader_parameter("traced_phi", null)
		optical.set_shader_parameter("strain", 0.0)
		spin_seek.set_value_no_signal(spin.cursor)
		spin_play.text = "재생 · Space" if spin.paused else "정지 · Space"
		spin_play.disabled = spin.cursor >= 1.0
		spin_h.text = "H 분산 신호" if spin_islands else "H 연결 신호"
		spin_speed.text = "%s×" % str(RATES[spin_rate])
		spin_mass.text = "소형 ↔" if spin.physical_mass == 10.0 else "초대질량 ↔"
		spin.present(spin.cursor, spin_islands, spin_alternate)
		return
	var x := point_x()
	var rs := Model.rs(mass)
	var tau_unit := Model.time_unit(rs)
	var local: Tidal.Sample = tidal.sample(x) if inside_view or tracking_view else null
	var active := "정지" if paused else "재생 중"
	if cursor >= 1.0:
		active = "표본 종료 · 다시 시작 또는 탐색"
	camera.fov = 52.0 if tracking_view else (106.0 if inside_view else 65.0)
	optical.set_shader_parameter("infaller", inside_view)
	optical.set_shader_parameter("tracking", tracking_view)
	optical.set_shader_parameter("radius_x", x if local != null else 2.0)
	if inside_view:
		null_sky.rebuild(x)
		optical.set_shader_parameter("traced_phi", null_sky.texture)
		optical.set_shader_parameter("shadow_edge", null_sky.edge)
		optical.set_shader_parameter("first_theta", null_sky.first)
	else:
		optical.set_shader_parameter("traced_phi", null)
	optical.set_shader_parameter("strain", clampf((local.center_scale - 1.0) / 4.0, 0.0, 1.0) if local != null else 0.0)
	guides.visible = not inside_view and not tracking_view
	sky_lamp.visible = tracking_view
	sky_lamp.light_energy = 1.1 + .8 * smoothstep(.25, 1.8, x)
	hypothesis_button.visible = tracking_view
	hypothesis_button.text = "H 분산 유지" if distributed else "H 대체·복구 없음"
	seek.set_value_no_signal(cursor)
	play.text = "재생" if paused else "정지"
	play.disabled = cursor >= 1.0
	rate_button.text = "%s× ↻" % str(RATES[rate_index])
	mass_button.text = "10 태양질량 ↔" if mass == 10.0 else "400만 태양질량 ↔"
	if not tracking_view:
		tracking.clear(actor)
		camera.position = Vector3(0, 0, 12)
		camera.rotation = Vector3.ZERO
	if tracking_view:
		tracking_camera(x, local)
		tracking.present(actor, camera, tidal, x, distributed, safe)
		if detail.visible:
			detail.show_sample(true, x, local, 1.0, 0.0, tidal)
		headline.text = "03 / 루나 추적  ·  동행 국소 재구성  |  " + active
		readout.text = "x = %.4f  |  Δτ %s  ·  틈·형상·시간 강조  |  원자쌍 확대·느린 위상" % [x, time_text(tidal.elapsed(start_x, x))]
		clock_note.text = "주황 방사 · 청록 횡  |  원자쌍은 온전  ·  몸의 전달망은 별도 모형"
	elif inside_view:
		actor.clear()
		if detail.visible:
			detail.show_sample(true, x, local, 1.0, 0.0, tidal)
		var phase := "외부" if x > 1.0 else ("내부" if x < 1.0 else "지평선")
		headline.text = "02 / 낙하자 1인칭    ·    %s    |    %s" % [phase, active]
		readout.text = "x = %.5f    |    낙하자 경과 Δτ %s    |    가정 2 m 조석 %s" % [x, time_text(maxf(0.0, (Model.p(start_x) - Model.p(x)) * tau_unit)), tide_text(Model.tide(x, rs))]
		clock_note.text = "종료까지 %s    ·    r=0까지 형식값 %s    |    붉은 테두리: 조석 지표" % [time_text(maxf(0.0, (Model.p(x) - Model.p(Model.STOP)) * tau_unit)), time_text(Model.p(x) * tau_unit)]
	else:
		var receiver := Model.display_clock(x, start_x)
		var emit_x := Model.received(receiver, start_x)
		var g := Model.frequency(emit_x)
		var relative := clampf(g / Model.frequency(start_x), 0.0, 1.0)
		var intensity := pow(relative, 2.2)
		var shift := 1.0 - relative
		var emitted: Tidal.Sample = tidal.sample(emit_x) if emit_x > 1.0 else null
		var distance := 2.2 + 1.55 * (1.0 - 1.0 / emit_x)
		actor.position = Vector3(distance, 0.09, 0.7)
		var receives := emitted != null and intensity > 0.004
		if receives:
			actor.show()
			actor.present(emit_x, emitted, intensity, shift)
		else:
			actor.clear()
		if detail.visible:
			# Use the same eligibility decision for the HUD, actor and detail.
			detail.show_sample(false, emit_x, emitted if receives else null, intensity, shift, tidal)
		headline.text = "01 / 먼 외부 관찰자    ·    수신 영상만    |    %s" % active
		readout.text = "수신 경과 Δu %s" % time_text(receiver * rs / Model.C)
		readout.text += "    |    방출 x %.8f    |    주파수비 %.8f" % [emit_x, g] if receives else "    |    감광 한계 · 영상 없음"
		clock_note.text = "지평선·내부 신호 수신 불가    |    rₛ %.2f km    ·    대상 확대 / 먼 반경 압축" % (rs / 1000.0)
	if not detail.visible:
		detail.clear_sample()
