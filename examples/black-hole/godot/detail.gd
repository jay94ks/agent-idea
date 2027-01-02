extends PanelContainer

const Luna = preload("res://luna.gd")
const Tidal = preload("res://tidal.gd")
var stage: SubViewport
var rig: Luna
var camera: Camera3D
var note: Label
var measures: Label
var history: Label
var hypotheses: Label
var reading: ScrollContainer
var mode: Label
var side := false
var zoom := true
var signal_visible := false
var last_local := false

func _ready() -> void:
	var frame := StyleBoxFlat.new()
	frame.bg_color = Color("101d32")
	frame.border_color = Color("476e92")
	frame.set_border_width_all(1)
	frame.set_corner_radius_all(10)
	for margin: int in [SIDE_TOP, SIDE_BOTTOM, SIDE_LEFT, SIDE_RIGHT]:
		frame.set_content_margin(margin, 6)
	add_theme_stylebox_override("panel", frame)
	var column := VBoxContainer.new()
	add_child(column)
	var body := HBoxContainer.new()
	body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	body.add_theme_constant_override("separation", 8)
	column.add_child(body)
	var screen := SubViewportContainer.new()
	screen.stretch = true
	screen.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	screen.custom_minimum_size = Vector2(150, 64)
	screen.mouse_filter = Control.MOUSE_FILTER_IGNORE
	body.add_child(screen)
	reading = ScrollContainer.new()
	reading.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	reading.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	reading.size_flags_stretch_ratio = 1.8
	reading.focus_mode = Control.FOCUS_ALL
	reading.clip_contents = true
	reading.gui_input.connect(scroll_keys)
	body.add_child(reading)
	var copy := VBoxContainer.new()
	copy.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	copy.add_theme_constant_override("separation", 1)
	reading.add_child(copy)
	note = paragraph(copy, "")
	note.add_theme_color_override("font_color", Color("b7e6ff"))
	measures = paragraph(copy, "")
	history = paragraph(copy, "")
	hypotheses = paragraph(copy, "")
	paragraph(copy, "내부 구조·파단 특성 미상 · 길이/물성은 설명용 · 인체 연구와 별개")
	stage = SubViewport.new()
	stage.own_world_3d = true
	screen.add_child(stage)
	var studio := Node3D.new()
	stage.add_child(studio)
	var backdrop := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("071322")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("dae9ff")
	env.ambient_light_energy = 0.58
	backdrop.environment = env
	studio.add_child(backdrop)
	for rot: Vector3 in [Vector3(-18, 62, 0), Vector3(12, -140, 0), Vector3(-12, -56, 0)]:
		var lamp := DirectionalLight3D.new()
		lamp.rotation_degrees = rot
		lamp.light_energy = 0.72
		studio.add_child(lamp)
	rig = Luna.new()
	studio.add_child(rig)
	camera = Camera3D.new()
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.keep_aspect = Camera3D.KEEP_HEIGHT
	studio.add_child(camera)
	camera.current = true
	var controls := HBoxContainer.new()
	controls.add_theme_constant_override("separation", 8)
	column.add_child(controls)
	control(controls, "정면 / 측면", turn)
	control(controls, "크게 / 여유", magnify)
	mode = Label.new()
	mode.add_theme_font_size_override("font_size", 15)
	controls.add_child(mode)
	stage.size_changed.connect(update_camera)
	visibility_changed.connect(update_rendering)
	update_camera()
	update_rendering()

func paragraph(parent: Control, text: String) -> Label:
	var label := Label.new()
	label.text = text
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.add_theme_font_size_override("font_size", 13)
	parent.add_child(label)
	return label

func scroll_keys(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed:
		var page := maxi(1, int(reading.size.y) - 16)
		match event.keycode:
			KEY_PAGEUP: reading.scroll_vertical -= page
			KEY_PAGEDOWN: reading.scroll_vertical += page
			KEY_HOME: reading.scroll_vertical = 0
			KEY_END: reading.scroll_vertical = ceili(reading.get_v_scroll_bar().max_value)
			_: return
		reading.accept_event()

func control(parent: Control, title: String, action: Callable) -> void:
	var btn := Button.new()
	btn.text = title
	btn.pressed.connect(action)
	parent.add_child(btn)

func update_camera() -> void:
	camera.position = (Luna.PROFILE if side else Luna.FACE) * 4.0
	camera.look_at(Vector3.ZERO)
	var aspect := float(maxi(1, stage.size.x)) / float(maxi(1, stage.size.y))
	var width := (rig.extent.x if side else rig.extent.z) * rig.shape.x
	camera.size = maxf(rig.display_height() * (1.12 if zoom else 1.65), width * 1.12 / aspect)
	mode.text = "%s · %s · ↑ 방사 / ↔ 횡방향" % ["측면" if side else "정면", "크게" if zoom else "여유"]

func turn() -> void:
	side = not side
	update_camera()

func magnify() -> void:
	zoom = not zoom
	update_camera()

func update_rendering() -> void:
	stage.render_target_update_mode = SubViewport.UPDATE_ALWAYS if is_visible_in_tree() else SubViewport.UPDATE_DISABLED
	if not is_visible_in_tree():
		clear_sample()
		reading.scroll_vertical = 0

func clear_sample() -> void:
	signal_visible = false
	rig.clear()
	note.text = ""
	measures.text = ""
	history.text = ""
	hypotheses.text = ""

func gap_text(metres: float) -> String:
	if metres == 0.0:
		return "0 m"
	if metres < 1e-9:
		return "< 1 nm"
	if metres < 1e-6:
		return "%.2f nm" % (metres * 1e9)
	if metres < 1e-3:
		return "%.2f μm" % (metres * 1e6)
	if metres < 1.0:
		return "%.2f mm" % (metres * 1e3)
	return "%.3f m" % metres

func proper_text(seconds: float) -> String:
	if seconds == 0.0:
		return "0 s"
	if seconds < 1e-6:
		return "%.6f ns" % (seconds * 1e9)
	if seconds < 1e-3:
		return "%.6f μs" % (seconds * 1e6)
	if seconds < 1.0:
		return "%.6f ms" % (seconds * 1e3)
	return "%.6f s" % seconds

func change_text(ratio: float) -> String:
	var percent := (ratio - 1.0) * 100.0
	if percent != 0.0 and absf(percent) < 0.000001:
		var power := int(floor(log(absf(percent)) / log(10.0)))
		return "%+.4f×10^%d%%" % [percent / pow(10.0, power), power]
	return "%+.6f%%" % percent

func milestone(title: String, x: float, track: Tidal) -> String:
	return "%s x=%.9f (%s)" % [title, x, proper_text(track.elapsed(track.start, x))]

func show_sample(local: bool, x: float, state: Tidal.Sample, alpha: float, shift: float, track: Tidal) -> void:
	var had_signal := signal_visible
	clear_sample()
	if local != last_local:
		reading.scroll_vertical = 0
	last_local = local
	if not rig.error.is_empty():
		reading.scroll_vertical = 0
		note.text = rig.error
		return
	signal_visible = state != null and (local or (x > 1.0 and alpha > 0.004))
	if signal_visible:
		rig.show()
		rig.present(x, state, alpha, shift, true)
		update_camera()
		var source := "낙하자 국소 모형 (수신 영상 아님)" if local else "지연 수신 · 외부 방출"
		var current := "%s · x=%.9f · Δτ %s" % [source, x, proper_text(track.elapsed(track.start, x))]
		if state.broken:
			var phase := "젤 외형" if rig.gel_mix >= 1.0 else ("분리 표면 → 젤" if rig.gel_mix >= 0.05 else "분리 표면")
			note.text = "%s | 물리 틈 %s (그림 과장) · %s" % [current, gap_text(state.gap()), phase]
		else:
			note.text = "%s | %s" % [current, "시작 · 연결" if x >= track.start else "연결 · 조석 변형"]
		measures.text = "정지 길이 대비: 방사 %s · 횡 X/Z 각각 %s | 중심 간격 %s" % [change_text(state.piece_scale), change_text(state.across()), gap_text(state.center_scale)]
		var reached := PackedStringArray([milestone("시작", track.start, track)])
		var released := state.broken and track.event_x > 0.0 and x <= track.event_x
		if released and track.event_x > 1.0:
			reached.append(milestone("분리", track.event_x, track))
		if local and x <= 1.0:
			reached.append(milestone("지평선·기하", 1.0, track))
		if released and track.event_x <= 1.0:
			reached.append(milestone("분리", track.event_x, track))
		history.text = " → ".join(reached)
		var limit := "분리만으로 기능 상실을 확인할 수 없다." if released else ("연결 상태도 기능을 보장하지 않는다." if x < track.start else "시작 표본은 변형 기준이다.")
		hypotheses.text = "%s\n연속 경로 가정: 신장·압축이 교환/협응을 방해할 수 있다. 필수 연결이 끊기고 대체·복구가 불가하면 통합 유지의 비가역 상실(사망)이 가능하다.\n분산 유지·재생 가정: 같은 변형에서도 기능 지속·회복 가능. 두 가정 모두 미확인." % limit
	else:
		if had_signal:
			reading.scroll_vertical = 0
		note.text = "국소 표본 없음" if local else "수신 영상 없음 (감광 한계) · 지평선·내부는 인과적으로 수신 불가"
