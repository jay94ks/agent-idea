extends CanvasLayer
## High-contrast Korean HUD. Anchored containers and autowrap keep text inside the window.

const GUIDE = "A/D 이동 · W/S 옆걸음 · J 약공 · K 강공 · L 발차기 · Space 방어(직전에 누르면 반격)\nP 일시정지 · R 재대전 · B 효과 줄이기 · T 훈련(AI 정지) · E 처형 · Esc 처형 건너뛰기\n파쇄기 고리에 닿으면 즉시 파쇄 · 훈련 시험: 1 루나 · 2 소라 · 3 둘 다"

var player_bar: ProgressBar
var enemy_bar: ProgressBar
var timer_label: Label
var status_label: Label
var title_label: Label
var sub_label: Label
var root: Control

func build() -> void:
	root = Control.new()
	var font = SystemFont.new()
	font.font_names = PackedStringArray(["Malgun Gothic", "맑은 고딕", "Noto Sans CJK KR", "NanumGothic", "sans-serif"])
	font.font_weight = 700
	var theme = Theme.new()
	theme.default_font = font
	root.theme = theme
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var top = HBoxContainer.new()
	top.add_theme_constant_override("separation", 24)
	_place(top, 0.0, 0.0, 1.0, 0.0, Vector4(28, 16, -28, 90))
	player_bar = _side(top, "루나 (1P)", Color(0.25, 0.6, 1.0), HORIZONTAL_ALIGNMENT_LEFT)
	timer_label = _label(44, Color.WHITE)
	timer_label.custom_minimum_size = Vector2(100, 0)
	top.add_child(timer_label)
	enemy_bar = _side(top, "소라 (AI)", Color(1.0, 0.35, 0.15), HORIZONTAL_ALIGNMENT_RIGHT)
	enemy_bar.fill_mode = ProgressBar.FILL_END_TO_BEGIN
	status_label = _label(20, Color(1.0, 0.9, 0.5))
	_place(status_label, 0.0, 0.0, 1.0, 0.0, Vector4(28, 96, -28, 130))
	title_label = _label(48, Color(1.0, 0.92, 0.6))
	_place(title_label, 0.05, 0.2, 0.95, 0.2, Vector4(0, 0, 0, 80))
	sub_label = _label(26, Color.WHITE)
	_place(sub_label, 0.08, 0.2, 0.92, 0.2, Vector4(0, 150, 0, 230))
	var guide = _label(17, Color.WHITE)
	guide.text = GUIDE
	_place(guide, 0.0, 1.0, 1.0, 1.0, Vector4(20, -106, -20, -10))

func _place(node: Control, left: float, top: float, right: float, bottom: float, offsets: Vector4) -> void:
	root.add_child(node)
	node.anchor_left = left
	node.anchor_top = top
	node.anchor_right = right
	node.anchor_bottom = bottom
	node.offset_left = offsets.x
	node.offset_top = offsets.y
	node.offset_right = offsets.z
	node.offset_bottom = offsets.w

func _label(size: int, color: Color) -> Label:
	var label = Label.new()
	label.add_theme_font_size_override("font_size", size)
	label.add_theme_color_override("font_color", color)
	label.add_theme_color_override("font_outline_color", Color.BLACK)
	label.add_theme_constant_override("outline_size", 8)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	return label

func _side(parent: Control, title: String, color: Color, align: HorizontalAlignment) -> ProgressBar:
	var box = VBoxContainer.new()
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	parent.add_child(box)
	var name_label = _label(24, color)
	name_label.text = title
	name_label.horizontal_alignment = align
	box.add_child(name_label)
	var bar = ProgressBar.new()
	bar.custom_minimum_size = Vector2(0, 24)
	bar.show_percentage = false
	bar.max_value = 100
	bar.value = 100
	var fill = StyleBoxFlat.new()
	fill.bg_color = color
	var back = StyleBoxFlat.new()
	back.bg_color = Color(0, 0, 0, 0.75)
	back.border_color = Color.WHITE
	back.set_border_width_all(2)
	bar.add_theme_stylebox_override("fill", fill)
	bar.add_theme_stylebox_override("background", back)
	box.add_child(bar)
	return bar

func refresh(player_hp: int, enemy_hp: int, seconds: float) -> void:
	player_bar.value = player_hp
	enemy_bar.value = enemy_hp
	timer_label.text = str(int(ceil(seconds)))

func message(title: String, sub: String = "") -> void:
	title_label.text = title
	sub_label.text = sub

func status(text: String) -> void:
	status_label.text = text
