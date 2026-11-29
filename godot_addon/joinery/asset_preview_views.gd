@tool
extends RefCounted
## The Assets preview's simple views, made fresh for each asset shown: an image, a source
## text, a note (with a running indicator while something is on its way), and which file
## to preview for an asset.

const UI_COMPONENTS := preload("ui_components.gd")
const INDICATOR_SCRIPT := preload("activity_indicator.gd")


static func image(picture: Image) -> Control:
	var view := TextureRect.new()
	view.texture = ImageTexture.create_from_image(picture)
	view.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	view.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	view.size_flags_vertical = Control.SIZE_EXPAND_FILL
	return view


static func source(text: String) -> Control:
	var code := CodeEdit.new()
	code.editable = false
	code.text = text
	code.gutters_draw_line_numbers = false
	code.size_flags_vertical = Control.SIZE_EXPAND_FILL
	code.accessibility_name = "Source"
	return code


static func note(text: String, busy := false) -> Control:
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRow"
	if busy:
		var indicator: INDICATOR_SCRIPT = INDICATOR_SCRIPT.new()
		indicator.running = true
		row.add_child(indicator)
	row.add_child(UI_COMPONENTS.label(text, "JoineryCaption", true))
	return row


## The file to preview for [param path]: itself when it can be shown, else the first of the
## asset's [param previews] (project-relative renders) that exists. [param models] and
## [param shown] are the extensions previewed as models and as images, sounds or text.
static func preview_path(path: String, previews: Array, models: Array, shown: Array) -> String:
	var extension := path.get_extension().to_lower()
	var native := extension in models
	if native and ResourceLoader.exists(path):
		return path
	if not native and extension in shown:
		return path
	for relative: Variant in previews:
		var preview := "res://" + str(relative)
		if FileAccess.file_exists(preview):
			return preview
	return path


## Start loading the model or sound at [param path] on a thread; the resource itself when it
## is already loaded (nothing to wait for), else null.
static func start_load(path: String, cache_mode: ResourceLoader.CacheMode) -> Resource:
	if cache_mode == ResourceLoader.CACHE_MODE_REUSE and ResourceLoader.has_cached(path):
		return ResourceLoader.load(path, "", cache_mode)
	ResourceLoader.load_threaded_request(path, "", false, cache_mode)
	return null


## [] while [param path] (from start_load; "" for none) is loading, else [the resource or null].
static func take_load(path: String) -> Array:
	if path.is_empty():
		return []
	var status := ResourceLoader.load_threaded_get_status(path)
	if status == ResourceLoader.THREAD_LOAD_IN_PROGRESS:
		return []
	var done := status == ResourceLoader.THREAD_LOAD_LOADED
	return [ResourceLoader.load_threaded_get(path) if done else null]
