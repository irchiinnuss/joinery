@tool
extends RefCounted
## The user's own asset tags ("hero", "night"), kept in design/asset_tags.toml beside the
## categories so they travel with the project through git. Joinery adds its own tags from the
## project (the kind, folder, family and app: joinery/asset_tags.py); these are only the ones
## the user typed. The file is small plain TOML that reads well in a diff: one [tags] table,
## one line per asset (its source path as res://) with its tags sorted. It organises the
## project; it is not an asset, so it has no lockfile entry. Assets that no longer exist are
## dropped quietly when the file is next written.

const PATH := "res://design/asset_tags.toml"
const HEADER := (
	"# The Assets view's own tags. Joinery keeps this file; editing it by hand is fine.\n"
	+ "# Each asset is listed by its source file with the tags you gave it.\n"
)
const MAX_LENGTH := 30

var path := PATH
## Asset path (no res://) → PackedStringArray of tags, sorted.
var tags: Dictionary = {}
var _stamp := -1


func _init(file := PATH) -> void:
	path = file


## Read the file again when it changed on disk (a pull, an edit by hand); true if it did.
func reload_if_changed() -> bool:
	var stamp := FileAccess.get_modified_time(path) if FileAccess.file_exists(path) else 0
	if stamp == _stamp:
		return false
	_stamp = stamp
	var read := parse(FileAccess.get_file_as_string(path) if stamp != 0 else "")
	if read == tags:
		return false
	tags = read
	return true


## The user's tags on [param asset].
func tags_of(asset: String) -> PackedStringArray:
	return tags.get(asset, PackedStringArray())


## Give [param asset] exactly [param wanted] (cleaned, repeats dropped); none forgets it.
func assign(asset: String, wanted: PackedStringArray) -> void:
	var kept := PackedStringArray()
	for tag: String in wanted:
		var cleaned := clean(tag)
		if not cleaned.is_empty() and not kept.has(cleaned):
			kept.append(cleaned)
	kept.sort()
	if kept.is_empty():
		tags.erase(asset)
	else:
		tags[asset] = kept


## Write the tags, dropping assets not in [param known] (path → anything) unless it is empty.
## No tags left removes the file.
func save(known: Dictionary = {}) -> Error:
	if not known.is_empty():
		for asset: String in tags.keys():
			if not known.has(asset):
				tags.erase(asset)
	var error := OK
	if tags.is_empty():
		if FileAccess.file_exists(path):
			error = DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	else:
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(path).get_base_dir())
		var file := FileAccess.open(path, FileAccess.WRITE)
		if file == null:
			return FileAccess.get_open_error()
		file.store_string(serialize(tags))
		file.close()
	_stamp = FileAccess.get_modified_time(path) if FileAccess.file_exists(path) else 0
	return error


## A tag as stored: lower case, words joined by "-", letters, digits, "-" and "_" only.
static func clean(text: String) -> String:
	var words := text.strip_edges().to_lower().split(" ", false)
	var joined := "-".join(words)
	var kept := ""
	for character: String in joined:
		if (
			character == "-"
			or character == "_"
			or character.is_valid_identifier()
			or (character >= "0" and character <= "9")
		):
			kept += character
	return kept.left(MAX_LENGTH).strip_edges()


## Tags typed in one line, separated by commas: "hero, night shift" → [hero, night-shift].
static func split(text: String) -> PackedStringArray:
	var found := PackedStringArray()
	for part: String in text.split(",", false):
		var cleaned := clean(part)
		if not cleaned.is_empty() and not found.has(cleaned):
			found.append(cleaned)
	return found


static func parse(text: String) -> Dictionary:
	var found: Dictionary = {}
	var line_pattern := RegEx.create_from_string('^\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*=\\s*\\[(.*)\\]')
	var value_pattern := RegEx.create_from_string('"((?:[^"\\\\]|\\\\.)*)"')
	for line: String in text.split("\n"):
		var matched := line_pattern.search(line)
		if matched == null:
			continue
		var asset := _unquote(matched.get_string(1)).trim_prefix("res://")
		var values := PackedStringArray()
		for value: RegExMatch in value_pattern.search_all(matched.get_string(2)):
			var tag := clean(_unquote(value.get_string(1)))
			if not tag.is_empty() and not values.has(tag):
				values.append(tag)
		values.sort()
		if not asset.is_empty() and not values.is_empty():
			found[asset] = values
	return found


static func serialize(table: Dictionary) -> String:
	var assets: Array = table.keys()
	assets.sort()
	var text := HEADER + "\n[tags]\n"
	for asset: String in assets:
		var quoted := PackedStringArray()
		for tag: String in table[asset]:
			quoted.append(_quote(tag))
		text += "%s = [%s]\n" % [_quote("res://" + asset), ", ".join(quoted)]
	return text


static func _quote(text: String) -> String:
	return '"%s"' % text.replace("\\", "\\\\").replace('"', '\\"')


static func _unquote(text: String) -> String:
	return text.replace('\\"', '"').replace("\\\\", "\\")
