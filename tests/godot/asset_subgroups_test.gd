extends SceneTree
## The Assets list's automatic sub-groups and tags (asset_groups.gd) in the real workspace,
## headless: each kind's group sorts itself by folder, then by a shared first word, nested and
## folding on its own (remembered, opened for the chosen asset); counts include nested rows;
## arrows walk headers and rows in order; rows show the kind tag and the user's own tags as
## chips; Edit tags… types them in place into design/asset_tags.toml; the search matches tags
## and tag:word keeps only assets with that tag.

const WORKSPACE := preload("res://addons/joinery/tool_workspace.gd")
const GROUPS := preload("res://addons/joinery/asset_groups.gd")
const TAGS := preload("res://addons/joinery/asset_tags.gd")
const SECTION := preload("res://addons/joinery/asset_list_section.gd")
const FILE := "res://design/asset_tags.toml"

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _asset(path: String, kind: String, folder: Array, family: String, tags: Array) -> Dictionary:
	return {
		"path": path,
		"tool": "blender",
		"origin": "tool-created",
		"kind": kind,
		"parts": [],
		"part_of": "",
		"pending": "",
		"open_options": [],
		"previews": [],
		"folder": folder,
		"family": family,
		"tags": tags,
	}


func _assets() -> Array[Dictionary]:
	return [
		_asset("art/sources/alligator.blend", "model", [], "", ["critter", "blender"]),
		_asset("art/sources/beard_full.blend", "model", [], "beard", ["cosmetic", "beard"]),
		_asset("art/sources/beard_goatee.blend", "model", [], "beard", ["cosmetic", "beard"]),
		_asset("art/sources/kits/backdrop_bush_a.blend", "model", ["kits"], "backdrop", ["plant"]),
		_asset("art/sources/kits/backdrop_bush_b.blend", "model", ["kits"], "backdrop", ["plant"]),
		_asset("art/sources/kits/backdrop_tree_a.blend", "model", ["kits"], "backdrop", ["plant"]),
		_asset("art/sources/kits/neighbour_shed.blend", "model", ["kits"], "", ["decor"]),
		_asset("audio/sources/sfx/jump.scd", "sound", ["sfx"], "", ["sfx"]),
		_asset(
			"audio/sources/sfx/footsteps/step_grass.scd",
			"sound",
			["sfx", "footsteps"],
			"step",
			["sfx", "footsteps", "step"]
		),
		_asset(
			"audio/sources/sfx/footsteps/step_wood.scd",
			"sound",
			["sfx", "footsteps"],
			"step",
			["sfx", "footsteps", "step"]
		),
	]


func _data() -> Dictionary:
	var tool := {"id": "blender", "name": "Blender", "enabled": true, "status": "ready"}
	return {"tools": [tool], "assets": _assets(), "issues": []}


func _titles(node: Dictionary) -> Array[String]:
	var titles: Array[String] = []
	for group: Dictionary in node["groups"]:
		titles.append(str(group["title"]))
	return titles


func _paths(node: Dictionary) -> Array[String]:
	var paths: Array[String] = []
	for asset: Dictionary in node["rows"]:
		paths.append(str(asset["path"]).get_file())
	return paths


func _key(code: Key) -> void:
	for pressed: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.physical_keycode = code
		event.pressed = pressed
		root.push_input(event)
	await process_frame


func _plans() -> void:
	var models: Array[Dictionary] = []
	var sounds: Array[Dictionary] = []
	for asset: Dictionary in _assets():
		(models if asset["kind"] == "model" else sounds).append(asset)
	var plan: Dictionary = GROUPS.plan(models, "kind:model")
	_check(_paths(plan) == ["alligator.blend"], "Loose rows first: %s" % [_paths(plan)])
	_check(_titles(plan) == ["Beard", "Kits"], "Family and folder: %s" % [_titles(plan)])
	var beard: Dictionary = plan["groups"][0]
	_check(beard["key"] == "kind:model/~beard", beard["key"])
	_check(_paths(beard["plan"]) == ["beard_full.blend", "beard_goatee.blend"], "Beards")
	var kits: Dictionary = plan["groups"][1]["plan"]
	_check(_paths(kits) == ["neighbour_shed.blend"], "A lone name stays a row")
	_check(_titles(kits) == ["Backdrop"], "Variants nest inside the folder")
	_check(kits["groups"][0]["key"] == "kind:model/kits/~backdrop", kits["groups"][0]["key"])
	# One folder holding everything is skipped; a family that is every asset there is no group.
	var sound: Dictionary = GROUPS.plan(sounds, "kind:sound")
	_check(_paths(sound) == ["jump.scd"], "sfx/ skipped: %s" % [_paths(sound)])
	_check(_titles(sound) == ["Footsteps"], "Footsteps: %s" % [_titles(sound)])
	var steps: Dictionary = sound["groups"][0]["plan"]
	_check(steps["groups"].is_empty() and steps["rows"].size() == 2, "No Step group")
	_check(GROUPS.plan(models, "kind:model") == plan, "The same every time")
	_check(
		GROUPS.folder_title("sfx") == "SFX" and GROUPS.folder_title("night_props") == "Night props",
		"Titles"
	)
	# Tags as typed: cleaned, split on commas, repeats dropped; the file round-trips.
	_check(
		TAGS.split(" Hero, night shift,hero,, ") == PackedStringArray(["hero", "night-shift"]),
		"Split"
	)
	var table := {"art/a.blend": PackedStringArray(["hero", 'say"hi'])}
	_check(
		TAGS.parse(TAGS.serialize(table)) == {"art/a.blend": PackedStringArray(["hero", "sayhi"])},
		"Round trip"
	)


func _run() -> void:
	root.size = Vector2i(1000, 700)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(FILE))
	_plans()
	var workspace: WORKSPACE = WORKSPACE.new()
	root.add_child(workspace)
	workspace.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame
	workspace.set_process(false)
	workspace._apply_data(_data())
	var list: Control = workspace._assets
	var groups: Node = workspace._groups
	var keys: PackedStringArray = list.section_keys()
	for key: String in ["kind:model/~beard", "kind:model/kits", "kind:model/kits/~backdrop"]:
		_check(keys.has(key), "Sub-group %s in %s" % [key, keys])
	_check(keys.has("kind:sound/sfx/footsteps"), "Footsteps under Sounds")
	var models: SECTION = list.get_section("kind:model")
	var kits: SECTION = list.get_section("kind:model/kits")
	var backdrop: SECTION = list.get_section("kind:model/kits/~backdrop")
	_check(models.row_count() == 7 and kits.row_count() == 4, "Counts include nested rows")
	_check(backdrop.depth == 2 and backdrop.title.text == "Backdrop", "Nested two deep")
	_check(backdrop.drop_key == "kind:model", "A drop on a sub-group lands on its group")
	var rows: Array = list._rows
	var shed: int = workspace._rows.find_custom(
		func(row: Dictionary) -> bool: return str(row["path"]).ends_with("neighbour_shed.blend")
	)
	_check(rows[shed].depth == 1, "Rows in a sub-group are indented")

	# Arrows walk headers and rows in the order they show.
	models.header.grab_focus()
	var order: Array[String] = []
	for step: int in 7:
		await _key(KEY_DOWN)
		var focused := root.gui_get_focus_owner()
		order.append(
			(
				focused.get_parent().get("key")
				if focused.name == "Header"
				else focused.get("text_value")
			)
		)
	var expected: Array[String] = [
		"Alligator",
		"kind:model/~beard",
		"Beard full",
		"Beard goatee",
		"kind:model/kits",
		"Neighbour shed",
		"kind:model/kits/~backdrop"
	]
	_check(order == expected, "Order: %s" % [order])

	# A sub-group folds on its own, counts while folded, and is remembered.
	kits.header.pressed.emit()
	_check(not kits.open and kits.count.text == "4", "Kits folds with its count")
	_check(models.open, "Its group stays open")
	workspace.queue_free()
	await process_frame
	workspace = WORKSPACE.new()
	root.add_child(workspace)
	await process_frame
	workspace.set_process(false)
	workspace._apply_data(_data())
	list = workspace._assets
	groups = workspace._groups
	_check(not list.get_section("kind:model/kits").open, "Folding is remembered")
	workspace.select_resource("res://art/sources/kits/backdrop_tree_a.blend")
	_check(list.get_section("kind:model/kits").open, "Choosing an asset opens its sub-group")

	# Chips: the kind tag; Edit tags… types the user's own in place, saved beside categories.
	var beard := "art/sources/beard_full.blend"
	var at: int = workspace._rows.find_custom(
		func(row: Dictionary) -> bool: return row["path"] == beard
	)
	var row: Button = list._rows[at]
	var chips: Array[String] = []
	for chip: Node in row.get("tags").get_children():
		chips.append(chip.get("label").text)
	_check(chips == ["cosmetic"], "Kind chip: %s" % [chips])
	list.item_menu_requested.emit(at, Vector2.ZERO)
	var menu: PopupMenu = groups._menu
	_check(menu.get_item_text(menu.item_count - 1) == "Edit tags…", "Edit tags… in the row menu")
	menu.hide()
	menu.id_pressed.emit(GROUPS.TAGS)
	var field: LineEdit = groups.tag_field
	_check(groups.tag_editor.visible and field.has_focus(), "Typed in place")
	field.text = "Hero, night shift"
	field.text_submitted.emit(field.text)
	await process_frame
	_check(not groups.tag_editor.visible, "Closed once saved")
	var text := FileAccess.get_file_as_string(FILE)
	var written := TAGS.HEADER + '\n[tags]\n"res://%s" = ["hero", "night-shift"]\n' % beard
	_check(text == written, "The file:\n" + text)
	at = workspace._rows.find_custom(func(row: Dictionary) -> bool: return row["path"] == beard)
	chips.clear()
	for chip: Node in list._rows[at].get("tags").get_children():
		chips.append(chip.get("label").text)
	_check(chips == ["cosmetic", "hero", "night-shift"], "Own tags show: %s" % [chips])
	_check(
		"Tags: cosmetic, beard, hero, night-shift" in list._rows[at].tooltip_text,
		list._rows[at].tooltip_text
	)

	# The search: tag:word keeps only tagged assets; a word may start a tag.
	workspace._search.text = "tag:hero"
	workspace._filter()
	_check(workspace._rows.size() == 1 and workspace._rows[0]["path"] == beard, "tag:hero")
	workspace._search.text = "tag:plant bush"
	workspace._filter()
	_check(workspace._rows.size() == 2, "tag:plant bush: %d" % workspace._rows.size())
	workspace._search.text = "critt"
	workspace._filter()
	_check(workspace._rows.size() == 1, "A word that starts a tag matches")
	workspace._search.text = ""
	workspace._filter()

	# Clearing the field forgets the asset's tags; none left removes the file.
	groups.edit_tags(beard)
	field.text = ""
	field.text_submitted.emit(field.text)
	_check(not FileAccess.file_exists(FILE), "No tags, no file")
	workspace.queue_free()
	await process_frame
	print("asset subgroups: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)
