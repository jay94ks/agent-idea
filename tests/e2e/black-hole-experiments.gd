extends SceneTree
# Exercise the live scene with keyboard events and viewport clicks. Only exact
# numerical samples use the slider directly. Save raw GPU frames if requested.
var bad = 0
var game
var view
var folder

func _initialize():
    var args = OS.get_cmdline_user_args()
    folder = args[0] if not args.is_empty() else ""
    run.call_deferred()

func check(ok, msg):
    if not ok:
        print("BAD ", msg)
        bad += 1

func frame(n):
    for i in n:
        await process_frame

func tap(key):
    for down in [true, false]:
        var e = InputEventKey.new()
        e.pressed = down
        e.physical_keycode = key
        e.keycode = key
        Input.parse_input_event(e)
        Input.flush_buffered_events()
    await frame(3)

func press(button):
    var point = button.get_global_rect().get_center()
    var motion = InputEventMouseMotion.new()
    motion.position = point
    root.push_input(motion, true)
    for down in [true, false]:
        var e = InputEventMouseButton.new()
        e.button_index = MOUSE_BUTTON_LEFT
        e.pressed = down
        e.position = point
        root.push_input(e, true)
    await frame(3)

func capture(label):
    await frame(3)
    await RenderingServer.frame_post_draw
    var buttons = []
    for button in root.find_children("*","Button",true,false):
        if not button.is_visible_in_tree():
            continue
        var box = button.get_global_rect()
        check(root.get_visible_rect().grow(1).encloses(box), "clipped " + label + " " + button.text)
        for other in buttons:
            check(not other.intersects(box), "overlap " + label + " " + button.text)
        buttons.append(box)
    print("SCREEN ",label," ",view.mode," ",view.cursor," ",view.phase," ",buttons.size())
    if not folder.is_empty():
        var path = folder.path_join(label+".png")
        check(not FileAccess.file_exists(path) and root.get_texture().get_image().save_png(path) == OK, "capture "+label)

func run():
    change_scene_to_file(ProjectSettings.get_setting("application/run/main_scene"))
    await scene_changed
    await frame(8)
    game = current_scene
    view = game.research
    await tap(KEY_5)
    check(view.visible and view.mode == 5 and view.d == 4 and view.lattice.visible, "enter 5")
    await capture("outside")
    await tap(KEY_SPACE)
    await frame(20)
    await tap(KEY_SPACE)
    var paused_at = view.cursor
    await frame(6)
    check(view.paused and paused_at > 0 and paused_at == view.cursor, "pause")
    view.seek.value = (pow(1.25,1.5)-1)/(pow(1.25,1.5)-pow(0.76,1.5))
    await capture("horizon")
    check(absf(view.x-1) < 0.0001, "horizon")
    await press(view.secondary)
    check(not view.light, "no light")
    await capture("dark")
    view.seek.value = 1
    await capture("d4")
    var radial = view.lattice.scale.x
    for dim in range(5,12):
        await press(view.choice)
        view.seek.value = 1
        check(view.d == dim and view.lattice.scale.x > radial and view.lattice.scale.y < 1, "dimension " + str(dim))
        radial = view.lattice.scale.x
        await capture("d"+str(dim))
    await press(view.zero_button)
    await capture("baseline")
    check(view.lattice.scale.is_equal_approx(Vector3.ONE), "control")
    await press(view.zero_button)
    view.seek.value = 0
    check(view.lattice.scale.is_equal_approx(Vector3.ONE), "rewind")
    await press(view.play)
    await frame(12)
    check(view.cursor > 0 and not view.paused, "replay")
    await tap(KEY_6)
    check(view.visible and view.mode == 6 and view.interior.visible and not view.lattice.visible, "enter 6")
    check(view.early and not view.hypothesis and not view.shell.visible, "classical")
    view.seek.value = 0.15
    await capture("signal")
    check(view.signal_dot.visible, "outgoing")
    view.seek.value = 0.45
    await capture("reply")
    check(view.reply_dot.visible, "reply")
    await press(view.choice)
    check(not view.early and not view.case_data.incoming.hit, "late")
    view.seek.value = 0.8
    await capture("late")
    view.seek.value = 1
    await capture("cutoff")
    check(not view.advance.visible and not view.shell.visible, "no assumed exit")
    await press(view.secondary)
    check(view.hypothesis and view.phase == 0 and view.cursor == 0, "opt in")
    view.seek.value = 1
    await frame(3)
    await press(view.advance)
    await capture("gap")
    check(view.phase == 1 and not view.interior.visible and not view.shell.visible and not view.seek.editable, "unknown")
    await press(view.advance)
    check(view.phase == 2 and view.shell.visible and view.seek.editable, "outward diagram")
    var shell_size = view.shell.scale.x
    await press(view.play)
    await frame(112)
    await capture("outward")
    check(view.shell.scale.x > shell_size, "expansion")
    await tap(KEY_4)
    await capture("return")
    check(not view.visible and not view.upper.visible and not view.lower.visible and game.spin_view, "return")
    await tap(KEY_6)
    check(not view.hypothesis and view.phase == 0, "reset hypothesis")
    await press(view.back_button)
    check(game.spin_view and not view.visible, "return button")
    await tap(KEY_2)
    await tap(KEY_5)
    await tap(KEY_V)
    check(view.angle, "camera")
    await tap(KEY_V)
    await tap(KEY_R)
    check(view.paused and view.cursor == 0, "reset")
    await press(view.back_button)
    check(game.inside_view and not view.visible, "restore infaller")
    # The return button should restore the exact nondefault sample in either
    # earlier timeline, including the selected internal representation.
    game.seek.value = 0.67
    await frame(4)
    var prior = game.cursor
    check(prior > 0.6, "infaller sample")
    await tap(KEY_6)
    await press(view.back_button)
    check(game.inside_view and game.cursor == prior and game.paused, "infaller time")
    await tap(KEY_4)
    game.spin_seek.value = 0.38
    await tap(KEY_I)
    await tap(KEY_H)
    var before = [game.spin.cursor, game.spin.view_mode, game.spin_islands, game.spin_rate, game.spin.paused]
    check(game.spin.view_mode == 1 and game.spin.cursor > 0.3, "spin sample")
    var entry = null
    for item in root.find_children("Research5","Button",true,false):
        if item.is_visible_in_tree():
            entry = item
    check(entry != null, "visible research entry")
    if entry != null:
        await press(entry)
        check(view.visible and view.mode == 5, "entry button")
        await tap(KEY_6)
        await press(view.back_button)
        var after = [game.spin.cursor, game.spin.view_mode, game.spin_islands, game.spin_rate, game.spin.paused]
        check(game.spin.visible and game.spin_view and before == after, "restore spin and internal structure")
        print("RESTORED ", prior, " ", before, " ", after)
    # Compare equal slider positions and equal radius samples separately.
    await tap(KEY_5)
    if view.light:
        await tap(KEY_L)
    if view.d != 4:
        await tap(KEY_D)
    for dimension in range(4,12):
        check(view.d == dimension, "D key")
        var power = (dimension-1)*0.5
        var start = pow(1.25,power)
        var stop = pow(0.76,power)
        view.seek.value = 0.5
        await frame(2)
        var halfway = pow((start+stop)*0.5,1.0/power)
        check(absf(halfway-view.x) < 1e-6 and view.readout.text.contains("%.4f" % halfway), "halfway radius")
        var crossing = (start-1)/(start-stop)
        view.seek.value = crossing
        await frame(2)
        check(absf(view.x-1.0)<1e-6 and view.title.text.contains("지평선"), "fixed-radius comparison")
        print("CLOCK ",dimension," midpoint ",halfway," horizon ",crossing)
        await tap(KEY_D)
    await tap(KEY_6)
    var was_early = view.early
    await tap(KEY_E)
    check(view.early != was_early, "E key")
    await tap(KEY_H)
    view.seek.value = 1
    await tap(KEY_N)
    check(view.phase == 1 and view.hypothesis, "H and N keys")
    print("EXTRA_END ",bad)
    quit(1 if bad else 0)
