@tool
extends VBoxContainer
## The Share page: build the game for players, see the store media, read the page text, and
## publish to itch.io.
##
## One centred column (ui_blocks.page_scroll) of quiet groups, each glanceable on its own:
## - Builds: one card row per target, its checkbox, and after a build its one line (size,
##   whether it started, the playtest's verdict) with its check.
## - Store media: the trailer (an Ogg preview Godot can play), the cover and the screenshots,
##   with Make or Remake (a new seeded run) on the caption's trailing edge.
## - Steam art: every store capsule and library image, composed in Krita from the
##   screenshots, each with its check (size, safe area, title readability).
## - Page text: the drafted share/page.md, with Edit (opens it in the user's own editor).
## A sticky foot holds the state ("Not built yet", "Web and macOS ready", or what is running)
## and the page's one accent action: Build until a build exists, then Publish to itch.io…
## (share_publish.gd, which names the target and channels before pushing), with Rebuild beside.
##
## Everything comes from `joinery share … --json` (command_job.gd); nothing polls. Downloads
## (export templates, butler) happen only behind a button that says what is downloaded.

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const INDICATOR := preload("activity_indicator.gd")
const COMMAND := preload("command_job.gd")
const PUBLISH := preload("share_publish.gd")
const BLOCKS := preload("ui_blocks.gd")
const STYLE := preload("sidebar_style.gd")
const GROUP := preload("settings_group.gd")
## The page text shows this many lines; Edit opens the whole.
const PAGE_LINES := 8
## Marks a screenshot on the media shelf (the trailer and the cover share it).
const SHOT := "joinery_shot"
const SELF_PATH := "res://addons/joinery/share_tab.gd"
const THUMB := Vector2(176, 99)
const COVER := Vector2(126, 100)
## Steam art thumbnails share one height; their width follows each image's shape.
const STEAM_HEIGHT := 96.0
const STEAM_WIDEST := 260.0
## Check status -> status icon.
const STEAM_ICONS := {"ok": "done", "warning": "warning", "failed": "failed"}

## Off in tests: nothing runs; commands that would run are appended to [member commands].
var cli_enabled := true
## The CLI program and leading arguments, for tests; empty runs the engine's `uv run joinery`.
var cli_prefix := PackedStringArray()
## Arguments of each command started (or, with the CLI off, that would have started).
var commands: Array = []
var _status: Dictionary = {}
var _checks: Dictionary = {}
var _jobs: Dictionary = {}
var _scroll: ScrollContainer
var _content: VBoxContainer
var _loading: VBoxContainer
var _load_error: Label
var _build_button: Button
var _templates: HBoxContainer
var _progress: HBoxContainer
var _progress_text: Label
var _results: VBoxContainer
var _changes: Label
var _media_button: Button
var _media_note: Label
var _gallery: HFlowContainer
var _trailer: VideoStreamPlayer
var _trailer_box: VBoxContainer
var _trailer_text: Label
var _cover: TextureRect
var _steam_note: Label
var _steam_grid: HFlowContainer
var _steam_problems: VBoxContainer
var _steam_button: Button
## Why the last Steam art run failed, until the next one starts.
var _steam_error := ""
var _page_text: Label
var _page_note: Label
var _page_button: Button
var _publish_button: Button
var _publish_note: Label
var _dialog: PUBLISH


## Add the Share tab after Timeline; it removes itself when the plugin leaves the tree.
static func install(plugin: EditorPlugin) -> Control:
	var tab: Control = load(SELF_PATH).new()
	# A rail page in Joinery's layout; a bottom panel tab in the classic one.
	var rail: bool = (
		plugin.has_method("add_rail_page")
		and plugin.call("add_rail_page", "share", "Share", tab, {"ui": "external"})
	)
	if not rail:
		plugin.add_control_to_bottom_panel(tab, "Share")
	plugin.tree_exiting.connect(
		func() -> void:
			if is_instance_valid(tab):
				if rail:
					plugin.call("remove_rail_page", tab)
				else:
					plugin.remove_control_from_bottom_panel(tab)
				tab.queue_free(),
		CONNECT_ONE_SHOT
	)
	return tab


func _init() -> void:
	name = "Share"
	theme_type_variation = "JoineryFlush"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	accessibility_name = "Share your game: builds, store media, page text and publishing"
	_scroll = BLOCKS.page_scroll()
	add_child(_scroll)
	_content = _scroll.get_meta("body")
	_content.add_child(BLOCKS.page_title("Share"))
	_loading = BLOCKS.skeleton(3)
	_loading.name = "Loading"
	_content.add_child(BLOCKS.spaced(_loading, 5))
	_load_error = UI.label("", "JoineryError", true)
	_load_error.hide()
	_content.add_child(BLOCKS.spaced(_load_error, 3))
	_build_builds()
	_build_media()
	_build_steam()
	_build_page()
	_build_foot()
	_dialog = PUBLISH.new()
	_dialog.publish_requested.connect(_publish)
	_dialog.dry_run_requested.connect(_dry_run)
	add_child(_dialog)
	_render()


func _ready() -> void:
	UI_THEME.watch(self)
	set_process(false)


func _exit_tree() -> void:
	for slot: String in _jobs:
		if _jobs[slot][0] != null:
			(_jobs[slot][0] as RefCounted).call("cancel")
	_jobs.clear()


func _notification(what: int) -> void:
	if what == NOTIFICATION_VISIBILITY_CHANGED and is_visible_in_tree() and _jobs.is_empty():
		refresh()


# --- Public ------------------------------------------------------------------------------------


## Read everything again (`joinery share status`).
func refresh() -> void:
	_start("status", ["share", "status"], apply_status)


## Show `joinery share status --json`: {name, host, targets, templates, build, media, page, itch}.
func apply_status(data: Dictionary) -> void:
	_loading.hide()
	if data.has("error") or not data.has("targets"):
		_load_error.text = _why(data, "Couldn't read the Share page.")
		_load_error.show()
		return
	_load_error.hide()
	_status = data
	_render()


## One progress line from a running command ("Exporting Web").
func apply_progress(text: String) -> void:
	_progress_text.text = text + "…"
	_publish_note.hide()
	if not _progress.visible:
		_progress.show()
		UI_MOTION.fade_in(_progress)


## The screenshots on the media shelf, in order.
func screenshots() -> Array[Node]:
	return _gallery.get_children().filter(func(child: Node) -> bool: return child.has_meta(SHOT))


## The publish dialog, for tests and the visual suite.
func publish_dialog() -> PUBLISH:
	return _dialog


## A build result's flag can arrive as JSON text ("true") as well as a bool.
## Godot's bool() constructor throws on a String, which took the share tab down.
static func _flag(value: Variant) -> bool:
	if value is bool:
		return value
	if value is String:
		return str(value).strip_edges().to_lower() in ["true", "1", "yes", "ok"]
	if value is int or value is float:
		return value != 0
	return false


## Human size: "10.3 MB".
static func size_text(bytes: float) -> String:
	if bytes >= 1024.0 * 1024.0 * 1024.0:
		return "%.1f GB" % (bytes / 1024.0 / 1024.0 / 1024.0)
	if bytes >= 1024.0 * 1024.0:
		return "%.1f MB" % (bytes / 1024.0 / 1024.0)
	return "%d KB" % maxi(1, roundi(bytes / 1024.0))


## The result row's one line: "10.3 MB · started · played 0:30, nothing to report".
static func result_line(result: Dictionary) -> String:
	if not _flag(result.get("ok", false)):
		return str(result.get("error", "The build failed."))
	var parts: Array[String] = [size_text(float(result.get("size", 0)))]
	var boot: Dictionary = result.get("boot", {})
	if _flag(boot.get("ran", false)):
		parts.append("starts" if _flag(boot.get("ok", false)) else "didn't start")
	elif str(result.get("channel", "")) == "web" and not boot.is_empty():
		parts.append("browser check skipped")
	var played: Dictionary = result.get("playtest", {})
	if not played.is_empty():
		var summary := str(played.get("summary", ""))
		var at := summary.rfind(": ")
		parts.append(summary.substr(at + 2) if at >= 0 else summary)
	return " · ".join(parts)


# --- Building ----------------------------------------------------------------------------------


## A group: its caption (with [param trailing], a quiet link, on its trailing edge), then, when
## [param carded], a settings card whose rows go in the returned group's body.
func _group(title: String, trailing: Control = null, carded := true) -> VBoxContainer:
	var group := VBoxContainer.new()
	group.theme_type_variation = "JoineryFlush"
	_content.add_child(group)
	if trailing != null:
		STYLE.hug_right(trailing as Button)
	group.add_child(BLOCKS.group_caption(title, true, trailing))
	if carded:
		var card: VBoxContainer = GROUP.new(title)
		card.name = "Card"
		card.header.hide()
		group.add_child(card)
		group.set_meta("body", card.body)
	return group


func _build_builds() -> void:
	var group := _group("Builds")
	group.name = "Builds"
	_results = group.get_meta("body")
	_results.name = "Results"
	for target: Array in [
		["web", "Web"], ["windows", "Windows"], ["macos", "macOS"], ["linux", "Linux"]
	]:
		_results.add_child(_target_row(str(target[0]), str(target[1])))
	_templates = HBoxContainer.new()
	_templates.name = "Templates"
	_templates.theme_type_variation = "JoineryRow"
	UI.bind_height(_templates, "md", false)
	_templates.add_child(UI.status_icon("warning"))
	var words := UI.label("", "JoineryCaption")
	words.name = "Text"
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	words.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_templates.add_child(words)
	_templates.hide()
	_results.add_child(_templates)
	_changes = UI.label("", "JoineryFaint", true)
	_changes.name = "Changes"
	_changes.hide()
	group.add_child(BLOCKS.spaced(_changes, 2))


## One target on the builds card: its checkbox, then after a build its one line and its check.
func _target_row(id: String, label: String) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.name = id
	row.theme_type_variation = "JoineryRow"
	UI.bind_height(row, "md", false)
	var check := CheckBox.new()
	check.text = label
	check.name = "Check"
	check.button_pressed = true
	check.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	check.toggled.connect(func(_on: bool) -> void: _render())
	_checks[id] = check
	row.add_child(check)
	var line := UI.label("", "JoineryNumeric")
	line.name = "Line"
	line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	line.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	row.add_child(line)
	var icon := UI.status_icon("done")
	icon.name = "Result"
	icon.hide()
	row.add_child(icon)
	return row


func _build_media() -> void:
	_media_button = UI.quiet_link("Make")
	_media_button.name = "Remake"
	_media_button.tooltip_text = "Plays a new seeded run for screenshots, a trailer and a cover"
	_media_button.pressed.connect(_make_media)
	var group := _group("Store media", _media_button, false)
	group.name = "Media"
	_media_note = UI.label("", "JoineryCaption", true)
	group.add_child(_media_note)
	# One shelf: the trailer and the cover lead, the screenshots follow at the same height.
	_gallery = HFlowContainer.new()
	_gallery.name = "Screenshots"
	_gaps(_gallery)
	group.add_child(_gallery)
	var shelf := _gallery
	_trailer_box = VBoxContainer.new()
	_trailer_box.theme_type_variation = "JoineryTight"
	_trailer_box.name = "Trailer"
	shelf.add_child(_trailer_box)
	_trailer = VideoStreamPlayer.new()
	_trailer.custom_minimum_size = THUMB
	_trailer.expand = true
	_trailer.loop = true
	_trailer.volume_db = -80.0
	_trailer.accessibility_name = "Trailer preview"
	_trailer_box.add_child(_trailer)
	_trailer_text = UI.label("", "JoineryNumeric")
	_trailer_box.add_child(_trailer_text)
	_cover = TextureRect.new()
	_cover.name = "Cover"
	_cover.custom_minimum_size = Vector2(THUMB.y * COVER.x / COVER.y, THUMB.y)
	_cover.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_cover.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_cover.tooltip_text = "Cover, 630 × 500"
	shelf.add_child(_cover)


func _build_steam() -> void:
	_steam_button = UI.quiet_link("Make")
	_steam_button.name = "SteamMake"
	_steam_button.tooltip_text = "Composes every capsule and library image in Krita"
	_steam_button.pressed.connect(_make_steam)
	var group := _group("Steam art", _steam_button, false)
	group.name = "Steam"
	_steam_note = UI.label("", "JoineryCaption", true)
	group.add_child(_steam_note)
	_steam_grid = HFlowContainer.new()
	_steam_grid.name = "SteamImages"
	_gaps(_steam_grid)
	group.add_child(_steam_grid)
	_steam_problems = VBoxContainer.new()
	_steam_problems.name = "SteamProblems"
	_steam_problems.theme_type_variation = "JoineryFlush"
	group.add_child(BLOCKS.spaced(_steam_problems, 2))


func _build_page() -> void:
	_page_button = UI.quiet_link("Edit")
	_page_button.name = "Edit"
	_page_button.pressed.connect(_edit_page)
	var group := _group("Page text", _page_button)
	group.name = "Page"
	var body: VBoxContainer = group.get_meta("body")
	var inset := MarginContainer.new()
	STYLE.on_theme_overrides(
		inset,
		func() -> void:
			var pad := UI_THEME.space(inset, 3)
			inset.add_theme_constant_override("margin_top", pad)
			inset.add_theme_constant_override("margin_bottom", pad)
	)
	body.add_child(inset)
	_page_text = UI.label("", "", true)
	_page_text.name = "Text"
	_page_text.max_lines_visible = PAGE_LINES
	_page_text.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	inset.add_child(_page_text)
	_page_note = UI.label("", "JoineryCaption", true)
	_page_note.hide()
	group.add_child(BLOCKS.spaced(_page_note, 2))


## The sticky foot: what is happening or what is ready on the leading edge, then Build and
## Publish. Exactly one of them is the accent button: Build until something is built, Publish
## after (Build becomes Rebuild beside it).
func _build_foot() -> void:
	var foot := BLOCKS.page_foot(_scroll)
	add_child(foot)
	var row: HBoxContainer = foot.get_meta("row")
	_progress = HBoxContainer.new()
	_progress.name = "Progress"
	_progress.theme_type_variation = "JoineryRowTight"
	_progress.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var dots := INDICATOR.new()
	dots.running = true
	dots.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_progress.add_child(dots)
	_progress_text = UI.label("", "JoineryCaption")
	_progress_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_progress_text.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_progress.add_child(_progress_text)
	_progress.hide()
	row.add_child(_progress)
	_publish_note = UI.label("", "JoineryCaption")
	_publish_note.name = "State"
	_publish_note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_publish_note.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(_publish_note)
	_build_button = UI.primary("Build")
	_build_button.name = "Build"
	_build_button.pressed.connect(func() -> void: _build(_needs_templates()))
	UI.bind_height(_build_button, "md")
	UI_MOTION.press_feedback(_build_button)
	row.add_child(_build_button)
	_publish_button = UI.primary("Publish to itch.io…")
	_publish_button.name = "PublishButton"
	_publish_button.pressed.connect(_open_publish)
	UI.bind_height(_publish_button, "md")
	UI_MOTION.press_feedback(_publish_button)
	row.add_child(_publish_button)


## SPACE.2 between the pictures of a shelf, both ways.
static func _gaps(flow: HFlowContainer) -> void:
	STYLE.on_theme_overrides(
		flow,
		func() -> void:
			var gap := UI_THEME.space(flow, 2)
			flow.add_theme_constant_override("h_separation", gap)
			flow.add_theme_constant_override("v_separation", gap)
	)


# --- Rendering ---------------------------------------------------------------------------------


func _render() -> void:
	if _results == null:
		return
	_render_builds()
	_render_media()
	_render_steam()
	_render_page()
	_render_foot()


## The foot's state and its one accent: Build (or Download and build) until a build exists,
## then Publish, with Rebuild as the quiet second button.
func _render_foot() -> void:
	var built := _built()
	var busy := _jobs.has("build")
	var templates: Dictionary = _status.get("templates", {})
	_publish_button.visible = not built.is_empty()
	_publish_button.disabled = built.is_empty() or _jobs.has("itch")
	_build_button.disabled = busy or _chosen().is_empty() or _status.is_empty()
	if busy:
		_build_button.text = "Building…"
	elif _needs_templates():
		_build_button.text = "Download and build"
	else:
		_build_button.text = "Rebuild" if not built.is_empty() else "Build"
	_build_button.tooltip_text = (
		(
			"Downloads Godot's export templates (%s GB), then builds"
			% str(templates.get("download_gb", "1.3"))
		)
		if _needs_templates()
		else "Exports every checked target"
	)
	var variation := "JoinerySecondaryButton" if not built.is_empty() else "JoineryPrimaryButton"
	if _build_button.theme_type_variation != variation:
		_build_button.theme_type_variation = variation
	if built.is_empty():
		_publish_note.text = "Not built yet"
	else:
		_publish_note.text = "%s ready" % _names(built)
	_publish_note.tooltip_text = (
		"" if built.is_empty() else "Publish pushes them with butler, using your own itch.io login"
	)
	_publish_note.visible = not _progress.visible


func _needs_templates() -> bool:
	var templates: Dictionary = _status.get("templates", {})
	return not _status.is_empty() and not _flag(templates.get("ready", true))


func _render_builds() -> void:
	var busy := _jobs.has("build")
	var templates: Dictionary = _status.get("templates", {})
	_templates.visible = _needs_templates() and not busy
	(_templates.find_child("Text", true, false) as Label).text = (
		"Export templates needed · %s GB" % str(templates.get("download_gb", "1.3"))
	)
	if not _jobs.has("build") and not _jobs.has("media") and not _jobs.has("steam"):
		if not _jobs.has("itch") and not _jobs.has("page"):
			_progress.hide()
	var report: Dictionary = _status.get("build", {}) if _status.get("build") is Dictionary else {}
	var targets: Dictionary = report.get("targets", {})
	for id: String in _checks:
		var row := _results.get_node(id) as HBoxContainer
		var result: Dictionary = targets.get(id, {})
		_show_result(row, result)
	var changes: Array = report.get("changes", [])
	_changes.text = "Joinery set up: " + "; ".join(changes) + "." if not changes.is_empty() else ""
	_changes.visible = not changes.is_empty()


## A target row after a build: its one line ("9.8 MB · starts") and its check, or nothing.
func _show_result(row: HBoxContainer, result: Dictionary) -> void:
	var line := row.get_node("Line") as Label
	var icon := row.get_node("Result") as TextureRect
	icon.visible = not result.is_empty()
	line.visible = not result.is_empty()
	if result.is_empty():
		line.text = ""
		return
	var ok := _flag(result.get("ok", false))
	var warnings: Array = result.get("warnings", [])
	var played: Dictionary = result.get("playtest", {})
	var kind := "done"
	var boot: Dictionary = result.get("boot", {})
	if not ok or boot.get("ok") == false:
		kind = "failed"
	elif (
		not warnings.is_empty() or str(played.get("status", "played")) != "played"
		or (str(result.get("channel", "")) == "web" and not _flag(boot.get("ran", false)))
	):
		kind = "warning"
	UI.set_status_icon(icon, kind)
	line.text = result_line(result)
	line.theme_type_variation = "JoineryNumeric" if ok else "JoineryError"
	var why: Array[String] = []
	why.append(str(result.get("boot", {}).get("detail", "")))
	for warning: Variant in warnings:
		why.append(str(warning))
	line.tooltip_text = "\n".join(why.filter(func(t: String) -> bool: return not t.is_empty()))
	icon.tooltip_text = line.tooltip_text


func _render_media() -> void:
	var media: Dictionary = _status.get("media", {})
	var shots: Array = media.get("screenshots", [])
	var trailer: Dictionary = media.get("trailer", {})
	var cover := str(media.get("cover", "")) if media.get("cover") != null else ""
	var busy := _jobs.has("media")
	var has_any := not shots.is_empty() or not cover.is_empty() or trailer.get("mp4") != null
	_media_button.text = "Making…" if busy else ("Remake" if has_any else "Make")
	_media_button.disabled = busy or _status.is_empty()
	_media_note.text = "No media yet"
	_media_note.visible = not has_any
	_media_button.tooltip_text = (
		"Seed %s, in share/media. Plays a new seeded run" % str(media.get("seed", ""))
		if has_any
		else "Plays a seeded run for screenshots, a trailer and a cover"
	)
	for child: Node in screenshots():
		_gallery.remove_child(child)
		child.queue_free()
	for path: Variant in shots:
		var picture := _picture(_absolute(str(path)), THUMB)
		if picture != null:
			picture.set_meta(SHOT, true)
			_gallery.add_child(picture)
	_cover.texture = _texture(_absolute(cover)) if not cover.is_empty() else null
	_cover.visible = _cover.texture != null
	var preview := str(trailer.get("preview", "")) if trailer.get("preview") != null else ""
	_trailer_box.visible = not preview.is_empty()
	if not preview.is_empty() and FileAccess.file_exists(_absolute(preview)):
		var stream := VideoStreamTheora.new()
		stream.file = _absolute(preview)
		if _trailer.stream == null or (_trailer.stream as VideoStream).file != stream.file:
			_trailer.stream = stream
			if is_visible_in_tree() and not DisplayServer.get_name() == "headless":
				_trailer.play()
	var seconds := float(trailer.get("seconds", 0.0)) if trailer.get("seconds") != null else 0.0
	var sound := "with sound" if str(trailer.get("sound", "")).begins_with("With") else "silent"
	_trailer_text.text = "Trailer · %d s · %s" % [roundi(seconds), sound]
	_gallery.visible = _cover.visible or _trailer_box.visible or not screenshots().is_empty()


func _render_steam() -> void:
	var steam: Dictionary = _status.get("steam", {}) if _status.get("steam") is Dictionary else {}
	var made: Array = []
	for item: Variant in steam.get("images", []):
		if (item as Dictionary).get("path") != null:
			made.append(item)
	var busy := _jobs.has("steam")
	var ready := _flag(steam.get("ready", false))
	_steam_button.text = "Making…" if busy else ("Remake" if not made.is_empty() else "Make")
	_steam_button.disabled = busy or not ready
	_steam_button.tooltip_text = (
		(
			"Composes every capsule and library image in Krita. Sizes as Steamworks documented "
			+ "them on %s; verify against Steamworks before uploading."
		)
		% str(steam.get("checked", ""))
	)
	if not _steam_error.is_empty():
		_steam_note.text = _steam_error
	elif not ready:
		_steam_note.text = "Needs screenshots first"
	else:
		_steam_note.text = "" if not made.is_empty() else "No Steam art yet"
	_steam_note.theme_type_variation = (
		"JoineryError" if not _steam_error.is_empty() else "JoineryCaption"
	)
	_steam_note.visible = not _steam_note.text.is_empty()
	for child: Node in _steam_grid.get_children() + _steam_problems.get_children():
		child.get_parent().remove_child(child)
		child.queue_free()
	_steam_grid.visible = not made.is_empty()
	for item: Variant in made:
		var entry := item as Dictionary
		_steam_grid.add_child(_steam_tile(entry))
		var status := str(entry.get("status", ""))
		for problem: Variant in entry.get("problems", []):
			var words := "%s: %s" % [entry.get("label", ""), problem]
			_steam_problems.add_child(_problem(str(STEAM_ICONS.get(status, "warning")), words))
	# Steam asks for store screenshots of at least 1920 × 1080.
	var small_shots := str(steam.get("screenshots_warning", ""))
	if ready and not small_shots.is_empty():
		_steam_problems.add_child(_problem("warning", "Screenshots: " + small_shots))
	_steam_problems.visible = _steam_problems.get_child_count() > 0


## One check's problem on its own line, after its status icon.
static func _problem(kind: String, text: String) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRowTight"
	var icon := UI.status_icon(kind)
	icon.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	row.add_child(icon)
	row.add_child(UI.label(text, "JoineryCaption", true))
	return row


## One Steam image: the picture at a shared height on the sunken media ground (the logo is
## transparent), then its name with its check; its size in the tooltip.
func _steam_tile(entry: Dictionary) -> VBoxContainer:
	var tile := VBoxContainer.new()
	tile.name = str(entry.get("id", "image"))
	tile.theme_type_variation = "JoineryTight"
	var size: Array = entry.get("size", [1, 1])
	var aspect := float(size[0]) / maxf(1.0, float(size[1]))
	var frame := PanelContainer.new()
	frame.theme_type_variation = "JoineryMediaFrame"
	frame.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	tile.add_child(frame)
	var picture := TextureRect.new()
	picture.texture = _texture(_absolute(str(entry.get("path", ""))))
	picture.custom_minimum_size = Vector2(minf(STEAM_WIDEST, STEAM_HEIGHT * aspect), STEAM_HEIGHT)
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	var dims := "%d × %d" % [int(size[0]), int(size[1])]
	picture.tooltip_text = "%s, %s" % [entry.get("label", ""), dims]
	frame.add_child(picture)
	var line := HBoxContainer.new()
	line.theme_type_variation = "JoineryRowTight"
	tile.add_child(line)
	var status := str(entry.get("status", ""))
	if STEAM_ICONS.has(status):
		var icon := UI.status_icon(str(STEAM_ICONS[status]))
		var problems: Array = entry.get("problems", [])
		icon.tooltip_text = "Passes its checks" if problems.is_empty() else "\n".join(problems)
		line.add_child(icon)
	var name_label := UI.label(str(entry.get("label", "")), "JoineryCaption")
	name_label.tooltip_text = dims
	line.add_child(name_label)
	# The tile is as wide as its picture: a long name ends in an ellipsis, not a wider tile.
	line.custom_minimum_size.x = 0
	tile.custom_minimum_size.x = picture.custom_minimum_size.x
	return tile


func _render_page() -> void:
	var page := str(_status.get("page", "")) if _status.get("page") != null else ""
	_page_text.text = _plain(page) if not page.is_empty() else "No page text yet"
	_page_text.theme_type_variation = "" if not page.is_empty() else "JoineryMuted"
	_page_button.text = "Edit" if not page.is_empty() else "Draft page text"
	_page_button.disabled = _jobs.has("page") or _status.is_empty()
	var gaps := page.count("_Write this part._")
	_page_note.text = (
		"%d part%s still to write" % [gaps, "" if gaps == 1 else "s"] if gaps > 0 else ""
	)
	_page_note.visible = gaps > 0


## Markdown without its markup, for a glance: no comments, # marks or table rules.
static func _plain(markdown: String) -> String:
	var lines: Array[String] = []
	var comment := false
	for raw: String in markdown.split("\n"):
		var line := raw.strip_edges()
		if line.begins_with("<!--"):
			comment = not line.ends_with("-->")
			continue
		if comment:
			comment = not line.ends_with("-->")
			continue
		if line.begins_with("|---"):
			continue
		line = line.trim_prefix("# ").trim_prefix("## ")
		if line.begins_with("|"):
			line = " · ".join(
				Array(line.trim_prefix("|").trim_suffix("|").split("|")).map(
					func(cell: String) -> String: return cell.strip_edges()
				)
			)
		lines.append(line)
	return "\n".join(lines).strip_edges()


func _picture(path: String, box: Vector2) -> TextureRect:
	var texture := _texture(path)
	if texture == null:
		return null
	var picture := TextureRect.new()
	picture.texture = texture
	picture.custom_minimum_size = box
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.tooltip_text = path.get_file()
	return picture


static func _texture(path: String) -> Texture2D:
	if path.is_empty() or not FileAccess.file_exists(path):
		return null
	var image := Image.load_from_file(path)
	return ImageTexture.create_from_image(image) if image != null else null


# --- Actions -----------------------------------------------------------------------------------


func _chosen() -> Array[String]:
	var chosen: Array[String] = []
	for id: String in _checks:
		if (_checks[id] as CheckBox).button_pressed:
			chosen.append(id)
	return chosen


func _built() -> Array[String]:
	var built: Array[String] = []
	var report: Dictionary = _status.get("build", {}) if _status.get("build") is Dictionary else {}
	var targets: Dictionary = report.get("targets", {})
	for id: String in targets:
		if _flag((targets[id] as Dictionary).get("ok", false)):
			built.append(id)
	return built


func _names(ids: Array[String]) -> String:
	var labels: Array[String] = []
	for id: String in ids:
		labels.append((_checks[id] as CheckBox).text if _checks.has(id) else id)
	if labels.size() <= 1:
		return "".join(labels)
	return ", ".join(labels.slice(0, -1)) + " and " + labels[-1]


func _build(download: bool) -> void:
	var args := ["share", "build", "--targets", ",".join(_chosen())]
	if download:
		args.append("--download-templates")
	if _start("build", args, _on_built):
		apply_progress("Starting")
	_render()


func _on_built(data: Dictionary) -> void:
	if data.has("needs"):
		_status["templates"] = {"ready": false}
	if data.has("error"):
		_load_error.text = _why(data, "The build failed.")
		_load_error.show()
	refresh()


func _make_media() -> void:
	var args := ["share", "media"]
	if not (_status.get("media", {}) as Dictionary).get("screenshots", []).is_empty():
		args.append("--new-seed")
	if _start("media", args, _after_media):
		apply_progress("Playing a seeded run")
	_render()


func _after_media(data: Dictionary) -> void:
	if data.has("error"):
		_media_note.text = _why(data, "Couldn't make the media.")
		_media_note.show()
		return
	refresh()
	UI_MOTION.pulse(_gallery)


func _make_steam() -> void:
	_steam_error = ""
	if _start("steam", ["share", "steam-art"], _after_steam):
		apply_progress("Composing the Steam art in Krita")
	_render()


func _after_steam(data: Dictionary) -> void:
	if data.has("error"):
		_steam_error = _why(data, "Couldn't make the Steam art.")
		_render_steam()
		return
	refresh()
	UI_MOTION.pulse(_steam_grid)


func _edit_page() -> void:
	if _status.get("page") == null:
		_start("page", ["share", "page"], func(_data: Dictionary) -> void: refresh())
		_render()
		return
	if cli_enabled:
		OS.shell_open(_absolute("share/page.md"))


func _open_publish() -> void:
	var itch: Dictionary = _status.get("itch", {})
	_dialog.open(self, _built(), itch)


func _dry_run(target: String, channels: Array[String]) -> void:
	var args := ["share", "itch", "--target", target, "--channel", ",".join(channels), "--dry-run"]
	_start("dry-run", args, _dialog.apply_dry_run)


func _publish(target: String, channels: Array[String], install: bool) -> void:
	var args := ["share", "itch", "--target", target, "--channel", ",".join(channels), "--yes"]
	if install:
		args.append("--install-butler")
	if _start("itch", args, _on_published):
		apply_progress("Publishing to itch.io")
	_render()


func _on_published(data: Dictionary) -> void:
	_dialog.apply_result(data)
	refresh()


# --- CLI ---------------------------------------------------------------------------------------


func _project() -> String:
	return ProjectSettings.globalize_path("res://").rstrip("/")


func _absolute(path: String) -> String:
	return path if path.is_absolute_path() else _project().path_join(path)


## The readable reason in a failed result, or [param fallback] pointing at Output.
static func _why(data: Dictionary, fallback: String) -> String:
	var text := str(data.get("error", ""))
	return text if not text.is_empty() else fallback + " Details are in Output."


func _start(slot: String, args: Array, callback: Callable) -> bool:
	var full := args.duplicate()
	full.append_array(["--project", _project(), "--json"])
	commands.append(full)
	if not cli_enabled:
		_jobs[slot] = [null, callback]
		return true
	_cancel(slot)
	var job: RefCounted = COMMAND.joinery(cli_prefix, full)
	if job == null:
		return false
	_jobs[slot] = [job, callback]
	set_process(true)
	return true


## Finish a job started with the CLI off (tests): its callback gets [param data].
func finish_job(slot: String, data: Dictionary) -> void:
	if not _jobs.has(slot):
		return
	var callback: Callable = _jobs[slot][1]
	_jobs.erase(slot)
	callback.call(data)
	_render()


func _cancel(slot: String) -> void:
	if _jobs.has(slot) and _jobs[slot][0] != null:
		(_jobs[slot][0] as RefCounted).call("cancel")
	_jobs.erase(slot)


func _process(_delta: float) -> void:
	for slot: String in _jobs.keys():
		if not _jobs.has(slot) or _jobs[slot][0] == null:
			continue
		var job: RefCounted = _jobs[slot][0]
		for line: String in job.call("take_lines"):
			_line(slot, line)
		var result: Dictionary = job.call("poll")
		if result.is_empty():
			continue
		for line: String in str(result.get("output", "")).split("\n", false):
			_line(slot, line)
		var data: Dictionary = _jobs[slot][2] if _jobs[slot].size() > 2 else {}
		if int(result.get("code", 1)) != 0 and data.is_empty():
			print("[Joinery] share\n", result.get("error", ""))
			data = {"error": ""}
		finish_job(slot, data)
	if _jobs.values().all(func(job: Array) -> bool: return job[0] == null):
		set_process(false)


func _line(slot: String, line: String) -> void:
	var parsed: Variant = COMMAND.parse(line)
	if not parsed is Dictionary:
		return
	var data: Dictionary = parsed
	if data.has("progress"):
		apply_progress(str(data["progress"]))
		return
	if _jobs.has(slot):
		var entry: Array = _jobs[slot]
		if entry.size() > 2:
			entry[2] = data
		else:
			entry.append(data)
