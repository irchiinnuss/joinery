@tool
extends RefCounted
## Reads the workspace command's listing (its JSON, a megabyte or more for a big project) on a
## worker thread, so the editor never waits for it. One listing is read at a time; one that
## arrives meanwhile is read next, and only the newest waiting one is kept. Each result says
## whether its text differs from the last listing shown, compared by digest rather than by
## walking the data.

const PARTS_SCRIPT := preload("parts_panel.gd")

var _task := -1
var _text := ""
var _parsed: Variant = null
var _digest := 0
var _next := ""
var _waiting := false
var _shown := 0
## The file to read the next listing from on the thread ("" when it came as text).
var _file := ""
var _from_file := false


## Start reading [param text] (or keep it for when the one being read is done).
func receive(text: String) -> void:
	if _task >= 0:
		_next = text
		_waiting = true
		return
	_text = text
	_parsed = null
	_from_file = not _file.is_empty()
	_task = WorkerThreadPool.add_task(_parse, false, "Read the asset listing")


## Read the listing kept in [param file] (an absolute path), if there is one, on the thread.
## Its result says it is cached.
func receive_file(file: String) -> void:
	if _task < 0 and FileAccess.file_exists(file):
		_file = file
		receive("")


## A listing is being read or waits to be.
func busy() -> bool:
	return _task >= 0 or _waiting


## {} while reading; once read, {payload: the data (null when it isn't JSON), changed: whether
## its text differs from the last one [method shown], digest, cached: read from a file}.
func poll() -> Dictionary:
	if _task < 0 or not WorkerThreadPool.is_task_completed(_task):
		return {}
	WorkerThreadPool.wait_for_task_completion(_task)
	_task = -1
	_text = ""
	var payload: Variant = _parsed
	var digest := _digest
	var cached := _from_file
	_parsed = null
	if _waiting:
		_waiting = false
		var next := _next
		_next = ""
		receive(next)
	return {"payload": payload, "changed": digest != _shown, "digest": digest, "cached": cached}


## The listing with [param digest] (from [method poll]) is now on screen.
func shown(digest: int) -> void:
	_shown = digest


## Wait for a read in progress to end (before the owner goes away).
func finish() -> void:
	if _task >= 0:
		WorkerThreadPool.wait_for_task_completion(_task)
		_task = -1
	_waiting = false
	_next = ""


## On the worker thread: only the text in, only the data and its digest out.
func _parse() -> void:
	if not _file.is_empty():
		_text = FileAccess.get_file_as_string(_file)
		_file = ""
	_digest = _text.hash()
	_parsed = PARTS_SCRIPT.parse_json(_text)
