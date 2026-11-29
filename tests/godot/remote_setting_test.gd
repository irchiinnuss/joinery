extends SceneTree
## Settings → Remote (ADR 0093): off says devices stay paired; pairing shows the QR code and the
## code from the real `joinery remote pair`, asks "Pair …?" in place with Cancel focused when a
## phone uses the code, and the device it allows is listed with Revoke, which unpairs it. Runs
## the real CLI against a disposable per-user Remote folder; no server is started.

const SETTING := preload("res://addons/joinery/remote_setting.gd")

var _failed := false
var _python := ""
var _home := ""


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _until(condition: Callable, seconds := 30.0) -> bool:
	var deadline := Time.get_ticks_msec() + int(seconds * 1000.0)
	while Time.get_ticks_msec() < deadline:
		if bool(condition.call()):
			return true
		await process_frame
	return bool(condition.call())


func _run() -> void:
	load("res://addons/joinery/ui_motion.gd").call("set_enabled", false)
	_check_states()
	_python = OS.get_environment("JOINERY_TEST_PYTHON")
	if _python.is_empty():
		_check(false, "JOINERY_TEST_PYTHON is not set")
	else:
		_home = OS.get_temp_dir().path_join("joinery-remote-test-%d" % OS.get_process_id())
		OS.set_environment("JOINERY_REMOTE_HOME", _home)
		# The real CLI, but no real server process.
		OS.set_environment("JOINERY_REMOTE_NO_SERVER", "1")
		await _check_real_cli()
		OS.move_to_trash(_home)
	print("remote setting: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


func _check_states() -> void:
	var setting: SETTING = SETTING.new()
	setting.cli_enabled = false
	setting.apply_status({"enabled": false, "tailscale": {"running": true}})
	_check(not setting.switch_row.is_on(), "Off")
	_check(setting.where.text.begins_with("Off."), "Off says devices stay paired")
	_check(setting.pair_button.disabled, "Pairing waits for Remote to be on")
	var expiry_row := setting.expiry.get_parent().get_parent() as Control
	var expiry_title := expiry_row.get("title") as Label
	_check(expiry_title.text == "Unpair after", "Compact Settings uses the short expiry label")
	_check(
		expiry_title.tooltip_text == "Unpair a device after this long unused",
		"The full expiry wording stays in the tooltip"
	)
	_check(not setting.helper_row.visible, "Off, the helper switch waits too")
	setting.apply_status(
		{
			"enabled": true,
			"tailscale":
			{"installed": true, "running": false, "message": "Tailscale isn't installed."}
		}
	)
	_check(setting.where.text == "Tailscale isn't installed.", "Says what Tailscale needs")
	_check(not setting.tailnet_button.visible, "Installed but off: nothing to press here")
	setting.apply_status({"enabled": true, "tailscale": {"installed": false}})
	_check(setting.tailnet_button.text == "Get Tailscale", "Not installed: Get Tailscale")
	setting.apply_status(
		{
			"enabled": true,
			"url": "http://127.0.0.1:47615",
			"tailscale": {"running": true, "installed": true}
		}
	)
	_check(setting.tailnet_button.text == "Put it on my tailnet", "Not served yet: one button")
	_check(setting.pair_button.disabled, "Not served yet: no QR code for an unserved address")
	# Tailscale knows the machine's name, but nothing serves it yet: still the serve step.
	setting.apply_status(
		{
			"enabled": true,
			"url": "http://127.0.0.1:47615",
			"served": false,
			"tailscale": {"running": true, "installed": true, "origin": "https://mac.tail1.ts.net"}
		}
	)
	_check(setting.tailnet_button.text == "Put it on my tailnet", "Unserved name: serve first")
	setting.apply_status(
		{
			"enabled": true,
			"url": "http://127.0.0.1:47615",
			"served": false,
			"funnel": true,
			"tailscale": {"running": true, "installed": true}
		}
	)
	_check(setting.where.text.contains("Funnel"), "Funnel is refused, and says so")
	_check(not setting.tailnet_button.visible, "Funnel: nothing to copy")
	(
		setting
		. apply_status(
			{
				"enabled": true,
				"url": "https://mac.tail1.ts.net",
				"served": true,
				"tailscale": {"installed": true, "running": true},
				"devices": [{"id": "d_1", "name": "Ana's iPhone", "scopes": ["watch"]}],
				"helper": true,
			}
		)
	)
	_check(setting.where.text.ends_with("https://mac.tail1.ts.net"), "Says where a phone opens it")
	_check(not setting.pair_button.disabled, "Pair a device, once on")
	_check(setting.helper_row.visible and setting.awake_row.visible, "On: the helper and awake")
	_check(setting.devices.list.get_child_count() == 1, "The paired device is listed")
	_check(setting.helper_row.is_on() and not setting.awake_row.is_on(), "Each switch as told")
	_check(setting.tailnet_button.text == "Copy address", "Served: copy the address")
	# Wrong codes were tried too often: the code stops, and Settings says so.
	setting.apply_pairing({"pairing_id": "p_1", "code": "ABCDE-FGHJK"})
	setting.apply_requests(
		{"requests": [], "pairing": "stopped", "text": "This code stopped working."}
	)
	_check(not setting.pair_box.visible, "A stopped code is put away")
	_check(setting.where.text == "This code stopped working.", "And Settings says why")
	var picker: OptionButton = setting.devices.find_child("Scopes", true, false)
	_check(picker != null and picker.selected == 0, "A watch-only device reads Follow only")
	var seen: Array = []
	setting.devices.command.connect(func(kind: String, args: Array) -> void: seen.append(args))
	if picker != null:
		picker.select(2)
		picker.item_selected.emit(2)
	_check(
		seen.size() == 1 and seen[0] == ["remote", "scopes", "d_1", "watch,chat,decide", "--json"],
		"Everything gives it Accept and Discard: %s" % [seen]
	)
	var line: String = setting.devices.activity_line(
		{
			"ts": 0,
			"action": "decision",
			"accept": true,
			"device_name": "Ana's iPhone",
			"result": "ok"
		}
	)
	_check(line.ends_with("Accepted a change · Ana's iPhone"), "Activity in words: " + line)
	line = setting.devices.activity_line(
		{"ts": 0, "action": "art_approval", "result": "refused", "reason": "Use the editor."}
	)
	_check(line.ends_with("refused: Use the editor."), "A refusal says why: " + line)
	_check_limits(setting)
	setting.free()


## Which projects a device opens, and how long devices last.
func _check_limits(setting: SETTING) -> void:
	var harbour := {"id": "aaaa1111", "name": "Harbour"}
	var forest := {"id": "bbbb2222", "name": "Forest"}
	var device := {"id": "d_1", "name": "Ana's iPhone", "scopes": ["watch"], "projects": []}
	var status := {
		"enabled": true,
		"tailscale": {"installed": true, "running": true},
		"devices": [device],
		"known_projects": [harbour, forest],
		"expiry": {"unused_days": 7.0, "absolute_days": 30.0},
	}
	setting.apply_status(status)
	var menu: MenuButton = setting.devices.find_child("Projects", true, false)
	_check(menu != null and menu.text == "Every project", "A device opens every project at first")
	var seen: Array = []
	setting.devices.command.connect(func(_kind: String, args: Array) -> void: seen.append(args))
	if menu != null:
		menu.get_popup().id_pressed.emit(1)
	_check(
		seen == [["remote", "projects", "d_1", "--allow", "aaaa1111", "--json"]],
		"Ticking one project limits it to that one: %s" % [seen]
	)
	device["projects"] = ["aaaa1111", "gone0000"]
	setting.apply_status(status)
	# The rows before go at the end of the frame: the new one is last.
	menu = setting.devices.list.get_child(-1).find_child("Projects", true, false)
	_check(menu != null and menu.text == "Only Harbour", "It names the projects: %s" % menu.text)
	seen.clear()
	if menu != null:
		menu.get_popup().id_pressed.emit(1)
		menu.get_popup().id_pressed.emit(2)
		menu.get_popup().id_pressed.emit(0)
	_check(
		(
			seen
			== [
				["remote", "projects", "d_1", "--all", "--json"],
				["remote", "projects", "d_1", "--allow", "aaaa1111", "bbbb2222", "--json"],
				["remote", "projects", "d_1", "--all", "--json"],
			]
		),
		"Unticking the last one, or Every project, opens every project again: %s" % [seen]
	)
	_check(setting.expiry.text == "7 days unused", "How long devices last: " + setting.expiry.text)
	_check(setting.expiry_note.text.contains("30 days after pairing"), setting.expiry_note.text)
	setting.show_expiry(12.0, 40.0)
	_check(setting.expiry.text == "12 days unused", "A value set elsewhere shows as it is")
	_check(setting.expiry.item_count == 4, "…beside the usual choices")


func _python_line(code: String) -> String:
	var out: Array = []
	OS.execute(_python, PackedStringArray(["-c", code]), out, true)
	return str(out[0]).strip_edges() if not out.is_empty() else ""


func _unused_is(days: String) -> bool:
	return (
		_python_line(
			"from joinery.remote.store import Store; print(Store().config()['unused_days'])"
		)
		== days
	)


func _check_real_cli() -> void:
	var host := Control.new()
	root.add_child(host)
	var setting: SETTING = SETTING.new()
	setting.cli_prefix = PackedStringArray(
		[_python, "-c", "import sys; from joinery.cli import main; sys.exit(main())"]
	)
	_python_line("from joinery.remote.store import Store; Store().set_config(enabled=True)")
	# A stand-in `tailscale` that serves Remote: never the machine's own Tailscale.
	var program := _python_line(
		(
			"import sys; from pathlib import Path; from joinery.catalog import ROOT; "
			+ "sys.path.insert(0, str(ROOT / 'tests')); "
			+ "from remote_tailscale_fake import install, serve_config; "
			+ "print(install(Path(r'%s'), serve=serve_config(47615)))" % _home.path_join("ts")
		)
	)
	_check(not program.is_empty(), "The stand-in tailscale is made")
	OS.set_environment("JOINERY_TAILSCALE", program)
	host.add_child(setting)
	_check(await _until(func() -> bool: return setting.switch_row.is_on()), "The CLI says it is on")
	_check(
		await _until(func() -> bool: return setting.tailnet_button.text == "Copy address"),
		"Served by tailscale serve: the address to copy (%s)" % setting.where.text
	)
	_check(setting.where.text.ends_with("https://mac.tail1234.ts.net"), "The served address")
	setting.pair_button.pressed.emit()
	_check(await _until(func() -> bool: return setting.qr.texture != null), "The QR code shows")
	var pictures := DirAccess.get_files_at(_home.path_join("qr"))
	_check(pictures.is_empty(), "The QR picture with the code is gone once shown: %s" % [pictures])
	_check(
		not FileAccess.file_exists(
			OS.get_temp_dir().path_join("joinery-remote-qr-%d.png" % OS.get_process_id())
		),
		"Nothing in the shared temp folder"
	)
	var code := setting.code.text
	_check(code.length() == 11 and code[5] == "-", "The code shows, grouped (%s)" % code)
	# A phone uses the code (as the server does on POST /api/pair).
	_python_line(
		(
			"from joinery.remote.store import Store, digest; "
			+ "Store().redeem('%s', 'Test Phone', 'iOS', digest('t'), digest('s'))" % code
		)
	)
	_check(
		await _until(func() -> bool: return setting.find_child("RevertAsk", true, false) != null),
		"The machine is asked before anything is paired"
	)
	var ask: Node = setting.find_child("RevertAsk", true, false)
	if ask != null:
		var words := str((ask.get("text") as Label).text)
		_check(words.begins_with('Pair "Test Phone" (iOS)?'), "It names the device: " + words)
		await process_frame
		await process_frame
		_check(ask.get("cancel").has_focus(), "Cancel has the focus")
		(ask.get("action") as Button).pressed.emit()
	_check(
		await _until(func() -> bool: return setting.devices.list.get_child_count() == 1),
		"The paired device is listed"
	)
	# How long devices last, through the real CLI.
	setting.expiry.select(2)
	setting.expiry.item_selected.emit(2)
	_check(await _until(_unused_is.bind("90.0")), "Choosing 90 days sets it")
	var revoke: Button = setting.devices.find_child("Revoke", true, false)
	if revoke != null:
		revoke.pressed.emit()
	_check(
		await _until(func() -> bool: return setting.devices.list.get_child_count() == 0),
		"Revoke unpairs it"
	)
	host.queue_free()
	await process_frame
