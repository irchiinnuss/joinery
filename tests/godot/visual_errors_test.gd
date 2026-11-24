@tool
extends EditorPlugin
## Console errors in the editor (ADR 0075), for the visual suite: the rail's Errors icon with
## its count, the Errors panel it opens in the bottom panel (live rows, then the settled ones
## under "Settled", one cause open; the panel's title and × with no ⋮ menu), and the panel
## empty with no count. Installed by run_visual_suite.py into a disposable testbed copy beside
## ui_checks.gd. JOINERY_VISUAL_THEME names the seeded theme (light or dark).

var _checks: GDScript
var _theme := "dark"
var _failed := false
var _plugin: EditorPlugin


func _enter_tree() -> void:
	_checks = load(get_script().resource_path.get_base_dir().path_join("ui_checks.gd"))
	load("res://addons/joinery/ui_motion.gd").set_enabled(false)
	var theme := OS.get_environment("JOINERY_VISUAL_THEME")
	if not theme.is_empty():
		_theme = theme
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count: int = 6) -> void:
	for index: int in count:
		await get_tree().process_frame


func _shot(name: String, roots: Array) -> void:
	await _frames()
	var screen := "editor-%s-%s" % [name, _theme]
	_check(_checks.snapshot(screen, get_tree().root, roots), "Capture " + screen)


func _row(id: String, title: String, status: String, more: Dictionary = {}) -> Dictionary:
	var row := {"id": id, "kind": "error", "message": title, "title": title, "status": status}
	row.merge(more, true)
	return row


func _run() -> void:
	await get_tree().create_timer(3.0).timeout
	for node: Node in get_tree().root.find_children("*", "EditorPlugin", true, false):
		if node.get_script() == load("res://addons/joinery/plugin.gd"):
			_plugin = node as EditorPlugin
	_check(_plugin != null, "Joinery plugin must load")
	if _plugin == null:
		get_tree().quit(1)
		return
	var rail: Control = _plugin.get("_rail")
	var panels: Node = _plugin.get("_panels")
	var panel: Control = get_tree().get_first_node_in_group(&"joinery_errors")
	var dock: Control = _plugin.get("_dock")
	var tasks: Node = dock.get("_tasks")
	var watcher: Node = tasks.get("debug")
	_check(rail != null and panels != null and panel != null, "The rail lists the Errors panel")
	if rail == null or panels == null or panel == null:
		get_tree().quit(1)
		return
	var scroll := rail.get_parent() as Control
	# Live: one being fixed, two waiting (Fix, Fix all), one fix ready for review. Settled: an
	# editor message, a fixed one and one the debugger explained.
	var jump := _row("g1", "player.gd:42 — Nonexistent function 'jump'", "fixing")
	jump.merge({"count": 3, "task_id": "c1"})
	var save := _row("g2", 'save_game.gd:598 — !dict.has("type")', "open")
	var score := _row("g3", 'hud.gd:7 — Node not found: "Score"', "open")
	var ammo := _row("g4", "gun.gd:31 — Invalid get index 'ammo'", "in_review")
	ammo["transaction_id"] = "t-ammo"
	var window := _row("g5", "window.cpp:2138 — !is_inside_tree()", "editor")
	var health := _row("g6", "enemy.gd:18 — Invalid get index 'health'", "fixed")
	var gpu := _row("g7", "lamp.gdshader:3 — Shader compilation failed", "explained")
	gpu["cause"] = "The GPU driver rejects this shader; nothing in the project causes it."
	var fix := {"kind": "task", "task_id": "c1", "console": true, "state": "working"}
	fix.merge({"step": "Reading the error…", "elapsed_s": 21})
	watcher.call("track", fix)
	var groups := [jump, save, score, ammo, window, health, gpu]
	watcher.call("on_errors", {"kind": "errors", "mode": "ask", "groups": groups})
	# The rail follows the panels every half second (godot_panels.gd).
	await get_tree().create_timer(0.8).timeout
	_check(rail.call("panel_badge", "Errors") == "4", "The icon counts the live errors")
	_check(not dock.is_ancestor_of(panel), "The errors are not in the sidebar")
	await _shot("errors-rail", [scroll])
	panels.call("show_panel", "Errors")
	panel.call("show_settled", true)
	await _frames()
	for found: Node in panel.find_children("", "Button", true, false):
		if (found as Button).tooltip_text == "Why":
			(found as Button).button_pressed = true
	_check(panels.call("is_shown", "Errors"), "The icon opens the Errors panel")
	var menu: Variant = panels.get("_menu_button")
	_check(
		not (menu is Button and (menu as Button).is_visible_in_tree()),
		"The bottom panel has no ⋮ menu: the rail switches docks"
	)
	var bottom: Control = panels.get("_bottom")
	await _shot("errors-panel", [bottom, scroll])
	watcher.call("track", fix.merged({"state": "failed"}, true))
	watcher.call("on_errors", {"kind": "errors", "mode": "ask", "groups": []})
	await get_tree().create_timer(0.8).timeout
	_check(rail.call("panel_badge", "Errors") == "", "No live errors: no count")
	await _shot("errors-empty", [bottom, scroll])
	panels.call("hide_panel", "Errors")
	await _frames(2)
	print("visual errors: ", "FAILED" if _failed else "ok")
	get_tree().quit(1 if _failed else 0)
