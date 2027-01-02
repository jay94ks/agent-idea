extends SceneTree
# External GPU check. Supply an empty output directory after -- to save frames.
var game
var folder
var bad = 0

func _initialize():
    var args = OS.get_cmdline_user_args()
    folder = args[0] if not args.is_empty() else ""
    run.call_deferred()

func check(ok, msg):
    if not ok:
        print("BAD ", msg)
        bad += 1

func tap(key):
    for down in [true, false]:
        var e = InputEventKey.new()
        e.pressed = down
        e.physical_keycode = key
        e.keycode = key
        Input.parse_input_event(e)
        Input.flush_buffered_events()

func wheel(index):
    for down in [true, false]:
        var e = InputEventMouseButton.new()
        e.button_index = index
        e.position = Vector2(540, 320)
        e.pressed = down
        e.factor = 1.0
        Input.parse_input_event(e)
        Input.flush_buffered_events()

func frame(n):
    for i in n:
        await process_frame

func check_detail(label):
    var d = game.detail
    if not d.signal_visible:
        check(not d.rig.visible and d.rig.sample == null, "stale geometry " + label)
        check(d.history.text.is_empty() and d.measures.text.is_empty() and d.hypotheses.text.is_empty(), "stale assumptions " + label)
        check(not d.note.text.contains("Δτ") and not game.readout.text.contains("방출 x"), "stale event " + label)
        return
    var x = d.rig.sample_x
    var released = d.rig.sample.broken
    check(d.history.text.contains("분리") == released, "release in history " + label)
    check(d.history.text.contains("지평선") == (game.inside_view and x <= 1.0), "horizon in history " + label)
    check(d.hypotheses.text.contains("사망") and d.hypotheses.text.contains("재생"), "competing hypotheses " + label)
    # Reference values from the independent log-radius integration, rounded for display.
    if label in ["local", "tide", "again", "gel"]:
        var ratios = {"local": [18.137, -7.996], "tide": [153.181, -37.153], "again": [153.181, -37.153], "gel": [405.975, -55.543]}
        var pattern = RegEx.create_from_string("([+-][0-9.]+)%")
        var printed = pattern.search_all(d.measures.text)
        check(printed.size() == 2, "two displayed strains " + label)
        for i in mini(2, printed.size()):
            check(absf(printed[i].get_string(1).to_float() - ratios[label][i]) < 0.003, "strain " + label)
        print("READING ", label, " ", d.note.text, " ", d.measures.text)

func inspect_sky(label):
    var sky = game.null_sky
    if not game.inside_view:
        check(game.optical.get_shader_parameter("traced_phi") == null, "sky retained " + label)
        return
    check(sky.unresolved == 0 and sky.radius == game.point_x(), "unresolved or stale sky " + label)
    check(game.optical.get_shader_parameter("traced_phi") == sky.texture, "wrong texture " + label)
    check(absf(game.optical.get_shader_parameter("shadow_edge") - sky.edge) < 1e-6, "wrong edge " + label)
    if folder.is_empty() or not label in ["fall","photon-sphere","before","crossing","justinside","inside","end"]:
        return
    # Read back the actual texture sent to the graphics device.
    var image = sky.texture.get_image()
    var samples = []
    for i in image.get_width():
        samples.append(image.get_pixel(i,0).r)
    var target = folder.path_join(label+".json")
    check(not FileAccess.file_exists(target), "sky capture collision")
    var json = FileAccess.open(target, FileAccess.WRITE)
    json.store_string(JSON.stringify({"x":sky.radius,"edge":sky.edge,"first":sky.first,"phi":samples}, "", true, true))
    json.close()

func capture(label):
    await frame(3)
    await RenderingServer.frame_post_draw
    if not game.spin_view:
        inspect_sky(label)
    if not folder.is_empty():
        var img = root.get_texture().get_image()
        var path = folder.path_join(label + ".png")
        check(not FileAccess.file_exists(path) and img.save_png(path) == OK, "save " + label)
    if not game.spin_view and not game.inside_view and not game.tracking_view:
        check(not game.actor.visible or game.actor.sample_x > 1.0, "interior signal on main view")
        if game.detail.visible:
            check(not game.detail.signal_visible or game.detail.rig.sample_x > 1.0, "interior signal in inset")
    if game.detail.visible:
        check_detail(label)
        var bounds = game.detail.get_global_rect()
        for node in game.overlay.get_children():
            if node is PanelContainer and node != game.detail and node.visible:
                check(not bounds.intersects(node.get_global_rect()), "overlapping HUD " + label)
        if game.detail.signal_visible:
            var rig = game.detail.rig
            # Test the display function with dimensionless arithmetic, including subpixel gaps.
            var fraction = clampf(rig.sample.gap() / 0.000005, 0.0, 1.0)
            var expected = fraction * fraction * (3.0 - 2.0 * fraction)
            check(absf(rig.gel_mix - expected) < 1e-5, "gel blend " + label)
            print("BLEND ", label, " ", rig.gel_mix, " expected=", expected)
    print(label, " x=", game.point_x(), " pos=", game.cursor, " paused=", game.paused, " first=", game.inside_view, " ", game.readout.text)
    for el in game.find_children("*", "Control", true, false):
        if not el.is_visible_in_tree(): continue
        if not el is Button and not el is Label: continue
        var rect = el.get_global_rect()
        var screen = el.get_viewport_rect()
        if rect.position.x < -1 or rect.position.y < -1 or rect.end.x > screen.size.x + 1 or rect.end.y > screen.size.y + 1:
            print("OUT ", el.name, " rect=", rect, " vs ", screen.size)
            bad += 1

func sample_state():
    var body = game.detail.rig
    return [game.cursor, game.point_x(), body.shape, body.pieces[0].transform,
        body.pieces[1].transform, body.sample.center_rate, body.sample.piece_rate,
        game.detail.history.text, game.detail.measures.text, game.detail.hypotheses.text]

func check_atomic(tracking, x):
    # Use velocity Verlet in dimensionless natural time, integrating displacement
    # directly. At these gradients sqrt(1 - T / omega^2) rounds to one.
    var gm = 6.67430e-11 * 1.9885e30 * game.mass
    var r = x * 2.0 * gm / (299792458.0 * 299792458.0)
    var dt = tracking.phase / 8192.0
    for direction in [1.0, -0.5]:
        var gradient = direction * 2.0 * gm / (r*r*r)
        var force = gradient * 1.0e-38
        var restoring = 1.0 - gradient * 1.0e-28
        var q = 0.0
        var v = 0.0
        for i in 8192:
            v += (force - restoring*q) * dt * 0.5
            q += dt * v
            v += (force - restoring*q) * dt * 0.5
        var actual = tracking.radial if direction > 0 else tracking.transverse
        check(is_finite(actual) and absf((actual - q) / force) < 1.0e-6, "microscopic response " + str(x))
    print("PAIR ", game.mass, " ", x, " radial x 1e40 ", tracking.radial*1e40, " lateral x 1e40 ", tracking.transverse*1e40)

func layer_probe(label):
    var s = game.spin
    var frozen = s.points.duplicate()
    var time = s.cursor
    var body = s.interior
    var stored = body.writes.duplicate()
    check(s.paused and s.view_mode == 0 and not body.visible, "initial layer " + label)
    if label == "start":
        game.spin_inside.pressed.emit()
    else:
        tap(KEY_I)
    await capture("inside-" + label)
    var soft = 0
    var hard = 0
    var released = 0
    var labels = {}
    check(s.view_mode == 1 and body.is_visible_in_tree() and s.skin.transparency > 0.5, "inside layer")
    for part in body.parts:
        var node = part.node
        labels[part.label] = true
        check(node.is_visible_in_tree() and node.transform.is_finite() and node.mesh != null, "part " + part.label)
        if part.soft:
            soft += 1
        else:
            hard += 1
        if part.release >= 0 and s.frame_index >= part.release:
            released += 1
    print("INSIDE ", label, " soft ", soft, " rigid ", hard, " separated ", released)
    if label == "start":
        print("PARTS ", labels.keys())
        check(released == 0, "initial release")
    if label == "100":
        check(released > 0, "missing release")
    if label == "heavy":
        check(released == 0, "mass control lost support")
    check(soft >= 7 and hard >= 10 and body.writes.size() == soft + hard, "missing layers")
    check(s.points == frozen and s.cursor == time and stored == body.writes, "inside changes physics")
    tap(KEY_K)
    await capture("bones-" + label)
    check(s.view_mode == 2 and body.is_visible_in_tree(), "skeleton mode")
    for part in body.parts:
        check(part.node.is_visible_in_tree() != part.soft, "soft tissue in skeleton mode " + part.label)
    check(s.points == frozen and s.cursor == time and stored == body.writes, "skeleton changes physics")
    tap(KEY_I)
    await frame(2)
    check(not body.visible and s.view_mode == 0 and s.skin.transparency == 0.0, "return to skin")
    check(s.points == frozen and s.cursor == time and stored == body.writes, "return changes physics")

func spin_probe():
    var s = game.spin
    check(game.spin_view and s.paused and s.visible and not game.tracking.visible, "default spin")
    check(not game.legacy_upper.visible and not game.legacy_lower.visible and game.spin_hud.visible, "cinematic HUD")
    await capture("spin-start")
    await layer_probe("start")
    var h = s.history
    print("BODY ", h.rest.size(), " edges ", h.edges.size(), " failures ", h.breaks.size(), " secondary ", h.secondary)
    var faces = s.live_faces
    var start = s.points.duplicate()
    check(faces > 3000 and s.live_fragments == 0, "intact GLB")
    tap(KEY_SPACE)
    await frame(8)
    tap(KEY_SPACE)
    check(s.cursor > 0 and s.paused and s.points != start, "spin moves after play")
    var prior = faces
    var partial = false
    var saved
    for v in [0.08,0.15,0.19,0.22,0.27,0.32,0.38,0.45,0.55,0.70,0.85,1.0]:
        game.spin_seek.value = v
        await capture("spin-%03d" % roundi(100*v))
        if v in [0.15,0.27,0.38,0.55,0.85,1.0]:
            await layer_probe("%03d" % roundi(100*v))
        var f = h.frames[s.frame_index]
        print("SPIN ", v, " ", s.frame_x, " faces ", s.live_faces, " fragments ", s.live_fragments, " largest ", f.largest, " signals ", s.active_signals)
        check(s.live_faces <= prior and absf(s.cursor-v)<1e-6, "spin seek or healing")
        prior = s.live_faces
        for p in s.points:
            check(p.is_finite(), "invalid spin coordinates")
        partial = partial or (s.live_faces > 0 and s.live_faces < faces and s.live_fragments > 0)
        if v == 0.38:
            saved = s.points.duplicate()
    check(partial and h.secondary>0 and s.live_faces == 0 and s.live_fragments > 30, "progressive breakup")
    var final_points = s.points.duplicate()
    var old_signals = s.active_signals
    tap(KEY_H)
    await capture("spin-islands")
    check(s.points == final_points and s.active_signals > old_signals, "signals independent of material")
    tap(KEY_H)
    game.spin_seek.value = 0.38
    await capture("spin-replay")
    await layer_probe("replay")
    check(saved == s.points, "spin rewind")
    game.spin_mass.pressed.emit()
    game.spin_seek.value = 1.0
    await capture("spin-heavy")
    await layer_probe("heavy")
    check(s.physical_mass == 4000000.0 and s.live_faces == faces and s.live_fragments == 0, "heavy spin control")
    game.spin_mass.pressed.emit()
    game.restart()
    await frame(3)
    check(s.paused and s.cursor == 0 and s.points == start, "reset spin")
    tap(KEY_3)
    await frame(3)
    check(not s.visible and not game.spin_hud.visible, "old scene isolated")

func tracking_probe():
    check(game.tracking_view and not game.detail.visible and game.paused, "tracking on launch")
    await capture("approach")
    var t = game.tracking
    tap(KEY_SPACE)
    await frame(6)
    tap(KEY_SPACE)
    check(game.cursor > 0 and game.paused and game.tracking_view, "tracking motion")
    var initial = game.distributed
    for sample in [[1.01,"tracked-near"],[1.0,"tracked-horizon"],[0.99,"tracked-inside"],[0.71,"separated"],[0.4,"draining"],[0.2,"fading"],[0.05,"loss"]]:
        var x = sample[0]
        var label = sample[1]
        game.jump(x)
        await capture(label)
        check(game.actor.is_visible_in_tree() and absf(game.actor.sample_x - x) < 1e-7, "tracking subject " + label)
        var held = game.cursor
        game.manual_x = -1.0
        check(absf(game.point_x() - x) < 1e-6, "tracking seek " + label)
        game.jump(x)
        var shape = game.actor.shape
        var values = t.values.duplicate()
        check(t.is_visible_in_tree() and t.inset.is_visible_in_tree() and t.network.is_visible_in_tree(), "local layers " + label)
        check(values.size() > 0, "empty transfer " + label)
        check_atomic(t,x)
        print("TRACK ", label, " ", held, " ", t.phase, " ", values.size())
        if x == 1.0 or x == 0.2 or x == 0.05:
            tap(KEY_H)
            await capture(label+"-alt")
            check(game.distributed != initial and held == game.cursor and shape == game.actor.shape, "change cause only " + label)
            check((values == t.values) == (x == 1.0), "counterfactual transfer " + label)
            tap(KEY_H)
            check(game.distributed == initial and values == t.values, "restore cause " + label)
    game.jump(0.2)
    await capture("fading-return")
    tap(KEY_1)
    await frame(3)
    check(not game.tracking_view and not t.is_visible_in_tree() and not t.network.is_visible_in_tree(), "tracking leakage")
    game.restart()
    await frame(3)

func run():
    change_scene_to_file(ProjectSettings.get_setting("application/run/main_scene"))
    await scene_changed
    game = current_scene
    await frame(12)
    print("DRIVER ", RenderingServer.get_current_rendering_driver_name(), " ", RenderingServer.get_current_rendering_method())
    check(RenderingServer.get_current_rendering_driver_name() == "vulkan", "Vulkan")
    check(RenderingServer.get_current_rendering_method() == "forward_plus", "Forward+")
    await spin_probe()
    await tracking_probe()
    await capture("start")
    check(game.actor.error.is_empty() and game.detail.rig.error.is_empty(), "GLB")
    print("MODEL ", game.actor.error, " ", game.detail.rig.error, " ", game.actor.neutral)
    check(game.actor.visible and game.actor.skeleton.get_bone_count() == 65, "visible Luna")
    var spinner = game.find_children("*", "SpinBox", true, false)[0]
    var editor = spinner.get_line_edit()
    editor.grab_focus()
    await frame(2)
    tap(KEY_2)
    wheel(MOUSE_BUTTON_WHEEL_DOWN)
    check(editor.has_focus() and not game.inside_view, "numeric entry must have priority")
    editor.release_focus()
    await frame(2)
    game.detail_button.pressed.emit()
    await capture("luna")
    game.detail.turn()
    await capture("profile")
    game.detail.turn()
    game.toggle_detail()
    wheel(MOUSE_BUTTON_WHEEL_DOWN)
    await capture("fall")
    game.jump(1.5)
    await capture("photon-sphere")
    game.jump(2.0)
    check(game.inside_view and game.paused and is_equal_approx(game.point_x(), 2.0), "wheel down")
    tap(KEY_SPACE)
    await frame(8)
    game.rate_button.pressed.emit()
    var before = game.cursor
    wheel(MOUSE_BUTTON_WHEEL_UP)
    await frame(3)
    check(not game.inside_view and not game.paused and game.cursor > before and before > 0.0, "wheel up while playing")
    tap(KEY_SPACE)
    game.jump(1.01)
    var old = game.cursor
    wheel(MOUSE_BUTTON_WHEEL_DOWN)
    await capture("before")
    check(game.inside_view and game.paused and game.cursor == old, "progress across views")
    game.jump(1.0)
    await capture("crossing")
    game.toggle_detail()
    await capture("local")
    game.toggle_detail()
    game.jump(0.99)
    await capture("justinside")
    game.jump(0.20)
    await capture("inside")
    game.toggle_detail()
    await capture("tide")
    check(absf(game.detail.rig.gel_mix - 0.48986) < 0.001, "intermediate gel")
    var pose = sample_state()
    game.cycle_rate()
    await frame(3)
    check(pose == sample_state(), "drift on pause and rate change")
    var event_x = game.tidal.event_x
    game.seek.value = 0.90
    check(game.detail.rig.sample.broken, "forward slider")
    game.seek.value = 0.50
    check(not game.detail.rig.sample.broken, "reverse slider")
    game.jump(event_x * 1.0001)
    check(not game.detail.rig.sample.broken, "before event")
    await capture("pre")
    game.jump(event_x * 0.9999)
    check(game.detail.rig.sample.broken, "after event")
    await capture("post")
    check(game.detail.rig.gel_mix < 0.001, "immediate jump to gel")
    game.jump(0.73)
    var released = game.detail.rig
    var gap_fraction = released.sample.gap() / 5e-6
    var tiny = gap_fraction * gap_fraction * (3.0 - 2.0 * gap_fraction)
    check(tiny > 0.0 and tiny < 1e-9, "near-release case")
    check(absf(released.gel_mix - tiny) < 2e-15, "near-release scalar")
    for cut in released.cut_meshes:
        check(absf(cut.transparency - tiny) < 2e-15, "near-release cut transparency")
    game.jump(0.2)
    await capture("again")
    check(pose == sample_state(), "reverse replay")
    wheel(MOUSE_BUTTON_WHEEL_UP)
    await capture("delayed")
    wheel(MOUSE_BUTTON_WHEEL_DOWN)
    check(pose == sample_state(), "camera round-trip")
    game.jump(0.05)
    await capture("gel")
    var rig = game.detail.rig
    check(rig.gels[0].is_visible_in_tree() and rig.gels[1].is_visible_in_tree(), "gel remnants")
    check(rig.sample.gap() > 5.8e-6 and rig.sample.gap() < 6.0e-6, "physical gap")
    check(rig.pieces[1].position.y > rig.pieces[0].position.y, "separate centers")
    game.jump(0.2)
    game.toggle_detail()
    var late = game.cursor
    wheel(MOUSE_BUTTON_WHEEL_UP)
    await capture("distant")
    check(not game.inside_view and game.paused and late == game.cursor, "wheel up")
    tap(KEY_2)
    game.jump(0.05)
    await capture("end")
    check(game.inside_view and game.paused and game.play.disabled, "end state")
    game.mass_button.pressed.emit()
    spinner.value = 4.0
    check(game.start_x == 4.0 and game.cursor == 0.0 and game.paused and game.mass == 4000000.0, "parameters")
    game.jump(1.0)
    await capture("massive")
    check(abs(game.Model.tide(1.0, game.Model.rs(4000000.0)) - 0.00128798736) < 0.0000001, "tide")
    game.toggle_detail()
    await capture("big")
    game.jump(0.05)
    await capture("large-end")
    check(not game.detail.rig.sample.broken, "large mass should remain intact")
    game.toggle_detail()
    tap(KEY_3)
    await capture("large-track")
    check(not game.actor.sample.broken, "large mass tracking split")
    check_atomic(game.tracking,0.05)
    tap(KEY_H)
    await capture("large-track-alt")
    tap(KEY_H)
    game.mass_button.pressed.emit()
    game.jump(1.2)
    await capture("early-split")
    check(game.actor.sample.broken, "start 4 should release outside")
    spinner.value = 100.0
    game.jump(0.05)
    await capture("wide-track")
    check(game.actor.sample.broken, "start 100 release")
    game.toggle_detail()
    game.jump(10.0)
    wheel(MOUSE_BUTTON_WHEEL_UP)
    await capture("exterior")
    check(game.actor.visible and game.actor.sample.broken, "exterior release")
    check(game.actor.sample_x == game.detail.rig.sample_x, "different emission events")
    wheel(MOUSE_BUTTON_WHEEL_DOWN)
    game.jump(0.05)
    await capture("remnants")
    game.toggle_detail()
    tap(KEY_1)
    game.restart()
    await frame(3)
    check(not game.inside_view and game.paused and game.cursor == 0, "restart")
    print("CHECKS_END ", bad)
    quit(1 if bad else 0)
