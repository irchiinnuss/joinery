extends Node
## The yard's "Painting" part of "% fixed": the average coverage of the faded
## things (group paintable, PaintTarget) in the level. 100 with none.
## JobMeter makes this node (named Painting) when the level has paint targets
## and sets `level`. Each target saves its own {strokes}; this node keeps
## nothing of its own.

signal changed

var level: Node = null
var _watched: Array[Node] = []


func _ready() -> void:
	add_to_group(&"paint_meter")
	refresh()
	var saves: Node = get_node_or_null(^"/root/SaveGame")
	if saves != null and saves.has_signal(&"loaded"):
		saves.connect(&"loaded", _on_save_loaded)


func _exit_tree() -> void:
	var saves: Node = get_node_or_null(^"/root/SaveGame")
	if saves != null and saves.is_connected(&"loaded", _on_save_loaded):
		saves.disconnect(&"loaded", _on_save_loaded)


func percent_fixed() -> float:
	var all: Array[Node] = targets()
	if all.is_empty():
		return 100.0
	var sum: float = 0.0
	for target: Node in all:
		sum += float(target.call(&"coverage"))
	return 100.0 * sum / float(all.size())


## Every paint target in the level.
func targets() -> Array[Node]:
	var out: Array[Node] = []
	for node: Node in get_tree().get_nodes_in_group(&"paintable"):
		if _in_level(node) and not node.is_queued_for_deletion():
			out.append(node)
	return out


## Listens to every target's changed again (ones added since are picked up).
func refresh() -> void:
	for target: Node in _watched:
		if is_instance_valid(target) and target.is_connected(&"changed", _on_target_changed):
			target.disconnect(&"changed", _on_target_changed)
	_watched.clear()
	for target: Node in targets():
		if target.has_signal(&"changed"):
			target.connect(&"changed", _on_target_changed)
			_watched.append(target)


func _on_target_changed() -> void:
	changed.emit()


func _on_save_loaded(_slot: int) -> void:
	changed.emit()


func _in_level(node: Node) -> bool:
	return level == null or node == level or level.is_ancestor_of(node)
