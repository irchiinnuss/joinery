class_name FireField
extends Node3D
## Fire over the yard as a grid of `cell_size` cells over `size` metres, from
## this node's origin along +X and +Z. Each cell's fuel is read from the yard
## and kept up to date (refresh_fuel, at most every FUEL_REFRESH s once
## something changed):
## - lawn grass (group grass_mask): tall cells burn hot and spread fast;
##   cells cut short catch only 25% as easily, so a mowed strip is a firebreak.
## - tall grass patches (group tall_grass): standing cells as tall lawn.
## - leaf litter (group leaf_litter): LEAVES_MIN or more pieces on a grass
##   cell burn hot and fast.
## - woody scrub (group woody_growth) until cut; wooden things (groups
##   repairable, paintable: fence panels, gate, bench) by their mesh footprint.
## - hedges (group hedge) by their mesh footprint, while not burnt.
## A flame inside a thing's box (thing_at; FlameWeeder asks) heats the cells
## under it even off the ground, so a fence panel or hedge lights when aimed at.
## Paving, patio, house walls, the pool and bare soil hold no fuel and never
## burn; nor do cells inside `nonflammable` or wet cells (douse).
## Every TICK s each burning cell tries to light each of its 8 neighbours with
## chance SPREAD_CHANCE x their catch x its heat (diagonals x DIAGONAL), rolled
## from Replays.rng so a replay burns the same. A cell burns its fuel's
## seconds, then is burnt: no fuel until a fix clears it (clear_burnt), and
## it leaves mess to fix with the tools the yard already has:
## - lawn on it turns to charred bare soil (GrassMask.scorch), counted in
##   Bare patches; sowing it (GrassMask.was_sown) clears the cell. Leaves on
##   it burn away (burn_away), but the lawn under them still needs seed, so
##   burning is no shortcut.
## - things beside the fire can catch (Flammable, one per thing, children of
##   the Flammables node): wooden things (fence panels, the gate, the bench),
##   hedge sections, standing scrub, garden beds and trees' lower trunks.
##   Fire never spreads into the cells under a thing: each tick a thing with
##   a burning cell on or beside it catches with chance thing_catch_per_second
##   x TICK x its catch x the cell's heat (x the fall-off below). A flame held
##   on a thing's cells (ignite, expose) lights it at once. A thing burns its
##   THING_FUELS seconds and does not spread the fire further; then it is
##   damaged, never removed (see flammable.gd): a wooden thing broken again
##   and its paint stripped (char_thing), a hedge section charred with its
##   overgrowth burnt off as clippings, scrub burnt to stubs, a bed's mulch
##   and flowers burnt, a trunk charred; the cells under it are burnt too.
##   Water on a burning thing puts it out (unharmed within
##   thing_save_seconds of catching). After a fire it can't catch again for
##   relight_seconds. Hammering or painting a wooden thing clears its cells.
## - fireless cells beside a burning one (paving, patio, a wall's foot) take
##   soot, SOOT_PER_SECOND x heat, laid on their grime layers
##   (GrimeLayer.soil) every SOOT_EVERY s for the washer to clean.
## Every fire stays small. A cell lit by a flame starts a fire (or joins the
## fire burning beside it) and everything that fire spreads to belongs to it:
## it lights at most fire_max_area m2 of cells and fire_max_things things in
## all (a flame held on more lights them, but they spread no further), and
## its spread chance falls off with distance from where it started, to 0 at
## fire_reach m. Cells and things burn out on their own. The house, paving,
## tools and players are no fuel.
## expose() is a flame held on the ground (a cell lights after EXPOSE_SECONDS
## of it, twice as fast on tall grass and leaves); douse() is water: a
## burning cell goes out after WASHER_DOUSE s of washer jet or HOSE_DOUSE s of
## hose (water held on it; a tick without any resets it), then stays wet
## WET_SECONDS. A child FireSteam (Steam) puffs and hisses where it goes out.
## Saved under save_id as {burning: [index, seconds left, ...], burnt: base64
## bytes, wet: [index, seconds, ...], things: [paths burnt], flammables:
## [Flammable.save(), ...], fires: [id, origin x, origin z, cells, things,
## ...], fire_of: [index, id, ...], rng: state}.
## Online (net_role, set by MessSync) the server's fire is the only one that
## spreads, burns out and chars: it keeps what changed (net_take_changes) and
## every player puts that in place (net_apply_changes), so the fire looks the
## same on every screen; things catching, going out and charred travel the
## same way (by their place in the Flammables list, the same on every peer).
## A client's flames, water and fixes (expose, douse, ignite, clear_burnt)
## go to the server as requests (net_take_requests, net_apply_requests) and
## come back as changes; what burning leaves on the lawn, leaves, scrub,
## hedges, beds, wooden things and grime reaches the clients through their
## own masks and states.

signal cell_lit(cell: Vector2i)
signal cell_out(cell: Vector2i, doused: bool)
signal cell_burnt(cell: Vector2i)
## A wooden thing or scrub clump had a cell burn out under it (once each
## until clear_burnt clears that cell).
signal object_burnt(thing: Node3D)
## A wooden thing charred by fire beside it (broken again, paint stripped).
signal object_charred(thing: Node3D)
## A thing (or a hedge section of it) caught fire.
signal thing_lit(thing: Node3D)
## A burning thing went out: burnt out or put out after thing_save_seconds
## (`charred`), or put out in time.
signal thing_out(thing: Node3D, charred: bool)
## How many cells and things burn now (burning_count), whenever it changes.
signal burning_changed(count: int)

## Spread step (s).
const TICK := 0.25
const SPREAD_CHANCE := 0.3
const DIAGONAL := 0.7
const MAX_CHANCE := 0.95
## A flame held on a cell lights it after this long (s) at ignite speed 1
## (0.6 s on tall grass and leaves, speed 2).
const EXPOSE_SECONDS := 1.2
## Exposure fades this many s per s once the flame moves off.
const EXPOSE_FADE := 0.5
## Douse keeps a cell wet this long (s).
const WET_SECONDS := 10.0
## Water (s) a burning cell needs to go out, from the washer jet and the
## hose, and how far (m) round where the water lands it reaches.
const WASHER_DOUSE := 0.3
const HOSE_DOUSE := 0.5
const DOUSE_RADIUS := 0.5
## Fuel is read again at most this often (s) after something changed.
const FUEL_REFRESH := 0.5
## Leaves on a grass cell burn once there are this many pieces.
const LEAVES_MIN := 3
## Wooden things higher than this (m) over the field don't count.
const THING_MAX_HEIGHT := 1.5
## Grass kinds per cell, and thing bits.
const GRASS_NONE := 0
const GRASS_SHORT := 1
const GRASS_TALL := 2
const THING_SCRUB := 1
const THING_WOOD := 2
const THING_HEDGE := 4
## A flame this far (m) outside a thing's box still counts as on it.
const THING_REACH := 0.15
## Per fuel: [catch, heat, burn seconds, ignite speed]. A cell takes the
## largest catch, heat and speed of its fuels and the sum of their seconds.
const SHORT_GRASS := [0.25, 0.35, 1.0, 1.0]
const TALL_GRASS := [1.0, 1.0, 3.0, 2.0]
const LEAVES := [1.0, 1.0, 2.0, 2.0]
const SCRUB := [0.5, 1.2, 6.0, 1.0]
const WOOD := [0.3, 1.0, 10.0, 1.0]
const HEDGE := [0.6, 1.2, 8.0, 1.0]
const MAX_BURN := 14.0
## Things by Flammable kind: [catch, burn seconds].
const THING_FUELS: Dictionary = {
	&"wood": [1.0, 3.0], &"hedge": [1.2, 5.0], &"scrub": [1.2, 4.0], &"bed": [0.8, 3.0], &"tree": [0.5, 4.0],
}
## Hedges burn in sections this long (m) along their length.
const HEDGE_SECTION := 2.0
## A tree's lower trunk that chars: half its width and its height (m).
const TRUNK_HALF := 0.4
const TRUNK_HEIGHT := 1.2
## Far from a fire's start a thing still catches with at least this share of
## its chance (it is beside a burning cell, after all).
const THING_FALLOFF_MIN := 0.35
## Grime a fireless cell beside a burning one of heat 1 takes per s, laid on
## every SOOT_EVERY s.
const SOOT_PER_SECOND := 0.25
const SOOT_EVERY := 1.0
## Online changes, each [index, kind, value]: a cell lit (value: seconds),
## went out and burnt (value: 1 when doused), cleared of burn, made wet
## (value: seconds), or the whole field reset (index -1).
const NET_LIT := 0
const NET_OUT := 1
const NET_CLEAR := 2
const NET_WET := 3
const NET_RESET := 4
## Thing changes, by index in the Flammables list: caught (value: seconds),
## went out (value: 1 charred), char cleared (fixed); and a cell burnt under
## a thing that burnt out.
const NET_THING_LIT := 5
const NET_THING_OUT := 6
const NET_THING_CLEAR := 7
const NET_BURNT := 8
## Client requests, each [kind, x, y, z, radius, seconds, needed].
const ASK_EXPOSE := 0
const ASK_DOUSE := 1
const ASK_IGNITE := 2
const ASK_CLEAR := 3
const STEAM_SCRIPT := preload("res://game/fire/fire_steam.gd")
const EFFECTS_SCRIPT := preload("res://game/fire/fire_effects.gd")
const FLAMMABLE_SCRIPT := preload("res://game/fire/flammable.gd")

@export var save_id: String = "fire_field"
@export var size: Vector2 = Vector2(24.0, 20.0)
@export var cell_size: float = 0.5
## Areas that never burn, in metres from this node's origin (x, z, width, depth).
@export var nonflammable: Array[Rect2] = []
@export_group("Limits")
## One fire (a flame's start and all it spreads to) lights at most this much
## ground (m2) ...
@export var fire_max_area: float = 8.0
## ... and at most this many things.
@export var fire_max_things: int = 3
## Spread chance falls off with distance from the fire's start, to 0 here (m).
@export var fire_reach: float = 3.0
## Chance per second a thing catches from a burning cell of heat 1 on or
## beside it (x its catch).
@export var thing_catch_per_second: float = 0.6
## A burning thing put out with water within this long (s) is unharmed.
@export var thing_save_seconds: float = 1.5
## A thing that burnt can't catch again for this long (s).
@export var relight_seconds: float = 120.0

var _count: Vector2i = Vector2i.ONE
var _grass: PackedByteArray = PackedByteArray()
var _leaves: PackedInt32Array = PackedInt32Array()
var _things: PackedByteArray = PackedByteArray()
var _blocked: PackedByteArray = PackedByteArray()
var _ground: PackedFloat32Array = PackedFloat32Array()
var _catch: PackedFloat32Array = PackedFloat32Array()
var _heat: PackedFloat32Array = PackedFloat32Array()
var _burn: PackedFloat32Array = PackedFloat32Array()
var _speed: PackedFloat32Array = PackedFloat32Array()
var _burnt: PackedByteArray = PackedByteArray()
## Burning cells: index -> seconds left. Wet cells: index -> seconds left.
var _burning: Dictionary = {}
var _wet: Dictionary = {}
var _exposure: Dictionary = {}
## Burning cells under water: index -> seconds of water so far; and the cells
## watered since the last tick (the rest lose their soak).
var _soak: Dictionary = {}
var _soaked: Dictionary = {}
## Steam puffs and hisses where water puts a cell out.
var steam: Node3D
## Flames, smoke, glow and the crackle caption (FireEffects), made in _ready.
var effects: Node3D
## Wooden things, hedges and scrub: [{node, bit, cells, ring, box}], and per
## cell index -> nodes.
var _objects: Array[Dictionary] = []
var _cell_things: Dictionary = {}
var _things_burnt: Dictionary = {}
var _rng: RandomNumberGenerator
var _clock: float = 0.0
var _refresh_wait: float = 0.0
var _grass_dirty: bool = true
var _leaves_dirty: bool = true
var _things_dirty: bool = true
var _ready_done: bool = false
var _last_count: int = 0
## Soot gathered on fireless cells beside fire: index -> seconds x heat.
var _soot: Dictionary = {}
var _soot_clock: float = 0.0
## Per cell index, the grime layers it touches (found once).
var _grime_cache: Dictionary = {}
## The things fire can catch (Flammable), by key; per cell index the ones
## standing on it (indices into _flammables).
var _flammables: Array[Flammable] = []
var _cell_flammables: Dictionary = {}
## Fires (server or offline): id -> {origin: Vector2 (m from this node),
## cells, things}; and each burning cell's fire id.
var _fires: Dictionary = {}
var _fire_of: Dictionary = {}
var _next_fire: int = 1
## A save's things, loaded before the things were found.
var _pending_things: Variant = null
## Online: &"server" spreads and records changes, &"client" shows the
## server's fire and sends requests; &"" offline (set by MessSync).
var net_role: StringName = &""
var _net_changes: Array = []
var _net_requests: Array = []


func _ready() -> void:
	add_to_group(&"fire_field")
	add_to_group(&"saveable")
	_count = Vector2i(maxi(1, ceili(size.x / cell_size)), maxi(1, ceili(size.y / cell_size)))
	var total: int = _count.x * _count.y
	# Packed arrays copy when passed around, so each is sized in place.
	_grass.resize(total)
	_grass.fill(0)
	_things.resize(total)
	_things.fill(0)
	_blocked.resize(total)
	_blocked.fill(0)
	_burnt.resize(total)
	_burnt.fill(0)
	_leaves.resize(total)
	_leaves.fill(0)
	_ground.resize(total)
	_ground.fill(global_position.y if is_inside_tree() else 0.0)
	_catch.resize(total)
	_catch.fill(0.0)
	_heat.resize(total)
	_heat.fill(0.0)
	_burn.resize(total)
	_burn.fill(0.0)
	_speed.resize(total)
	_speed.fill(0.0)
	for y: int in _count.y:
		for x: int in _count.x:
			var mid := Vector2((x + 0.5) * cell_size, (y + 0.5) * cell_size)
			for area: Rect2 in nonflammable:
				if area.has_point(mid):
					_blocked[y * _count.x + x] = 1
	var replays: Node = get_node_or_null(^"/root/Replays")
	if replays != null and replays.has_method(&"rng"):
		_rng = replays.call(&"rng", "fire_field:" + save_id)
	else:
		_rng = RandomNumberGenerator.new()
		_rng.seed = hash(save_id)
	var events: Node = get_node_or_null(^"/root/GameEvents")
	if events != null and events.has_signal(&"world_changed"):
		events.connect(&"world_changed", _on_world_changed)
	steam = get_node_or_null(^"Steam") as Node3D
	if steam == null:
		steam = STEAM_SCRIPT.new()
		steam.name = "Steam"
		add_child(steam)
	effects = get_node_or_null(^"Effects") as Node3D
	if effects == null:
		effects = EFFECTS_SCRIPT.new()
		effects.name = "Effects"
		add_child(effects)
	# The yard's other nodes are ready once the level is.
	_setup.call_deferred()


func _setup() -> void:
	if not is_inside_tree():
		return
	for node: Node in get_tree().get_nodes_in_group(&"grass_mask"):
		_watch(node)
	for node: Node in get_tree().get_nodes_in_group(&"tall_grass"):
		_watch(node)
	for node: Node in get_tree().get_nodes_in_group(&"leaf_litter"):
		if node.has_signal(&"changed") and not node.is_connected(&"changed", _on_leaves_changed):
			node.connect(&"changed", _on_leaves_changed)
	_collect_objects()
	_collect_flammables()
	_ready_done = true
	refresh_fuel()
	if _pending_things != null:
		_restore_things(_pending_things)
		_pending_things = null


func _physics_process(delta: float) -> void:
	if not _ready_done:
		return
	_refresh_wait = maxf(_refresh_wait - delta, 0.0)
	if _refresh_wait <= 0.0 and (_grass_dirty or _leaves_dirty or _things_dirty):
		refresh_fuel()
	_clock += delta
	while _clock >= TICK:
		_clock -= TICK
		if net_role == &"client":
			_tick_shown()
		else:
			_tick()


## The grid's size in cells.
func cells() -> Vector2i:
	return _count


## The cell under a world position, or (-1, -1) off the field.
func cell_at(world: Vector3) -> Vector2i:
	var local: Vector3 = to_local(world)
	var cell := Vector2i(floori(local.x / cell_size), floori(local.z / cell_size))
	if not _inside(cell):
		return Vector2i(-1, -1)
	return cell


## A cell's centre on its ground (the lawn, or the bottom of the thing on it).
func cell_center(cell: Vector2i) -> Vector3:
	var index: int = _index(cell)
	var centre: Vector3 = to_global(Vector3((cell.x + 0.5) * cell_size, 0.0, (cell.y + 0.5) * cell_size))
	if index >= 0:
		centre.y = _ground[index]
	return centre


func is_burning(cell: Vector2i) -> bool:
	return _burning.has(_index(cell))


func is_burnt(cell: Vector2i) -> bool:
	var index: int = _index(cell)
	return index >= 0 and _burnt[index] == 1


func is_wet(cell: Vector2i) -> bool:
	return _wet.has(_index(cell))


## True when the cell has fuel and is not burning, burnt or wet.
func can_catch(cell: Vector2i) -> bool:
	var index: int = _index(cell)
	return index >= 0 and _can_catch(index)


## The chance a cell catches from a burning neighbour of heat 1 in one tick
## (0 for no fuel).
func catch_chance(cell: Vector2i) -> float:
	var index: int = _index(cell)
	if index < 0:
		return 0.0
	return minf(SPREAD_CHANCE * _catch[index], MAX_CHANCE)


## What burns in a cell: {grass: 0 none / 1 short / 2 tall, leaves: pieces,
## scrub, wood, catch, heat, seconds}.
func fuel(cell: Vector2i) -> Dictionary:
	var index: int = _index(cell)
	if index < 0:
		return {}
	return {
		"grass": _grass[index], "leaves": _leaves[index],
		"scrub": (_things[index] & THING_SCRUB) != 0, "wood": (_things[index] & THING_WOOD) != 0,
		"catch": _catch[index], "heat": _heat[index], "seconds": _burn[index],
	}


## How hard a burning cell burns, 0 out to about 1.2 (its fuel's heat).
func intensity(cell: Vector2i) -> float:
	var index: int = _index(cell)
	return _heat[index] if _burning.has(index) else 0.0


## Burning cells and things.
func burning_count() -> int:
	return _burning.size() + things_burning()


## How many things burn now.
func things_burning() -> int:
	var count: int = 0
	for thing: Flammable in _flammables:
		if thing.burning:
			count += 1
	return count


## The things fire can catch (Flammable nodes, in their fixed order).
func flammables() -> Array[Flammable]:
	return _flammables.duplicate()


## The Flammables of `thing` (one, or a hedge's sections).
func flammables_of(thing: Node) -> Array[Flammable]:
	var out: Array[Flammable] = []
	for entry: Flammable in _flammables:
		if entry.target == thing:
			out.append(entry)
	return out


## True while any part of `thing` burns.
func is_thing_burning(thing: Node) -> bool:
	for entry: Flammable in flammables_of(thing):
		if entry.burning:
			return true
	return false


## The most cells one fire may light (fire_max_area in cells).
func max_fire_cells() -> int:
	return maxi(1, ceili(fire_max_area / (cell_size * cell_size) - 0.0001))


## Fires burning now (server or offline): how many cells and things each lit.
func fires() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var keys: Array = _fires.keys()
	keys.sort()
	for id: int in keys:
		out.append({"id": id, "cells": int(_fires[id]["cells"]), "things": int(_fires[id]["things"])})
	return out


## The burning cells, in index order.
func burning_cells() -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	var keys: Array = _burning.keys()
	keys.sort()
	for index: int in keys:
		out.append(_cell(index))
	return out


## The burnt cells, in index order.
func burnt_cells() -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	for index: int in _burnt.size():
		if _burnt[index] == 1:
			out.append(_cell(index))
	return out


## The wooden things and scrub clumps standing on a cell.
func things_in(cell: Vector2i) -> Array:
	return _cell_things.get(_index(cell), []).duplicate()


## Lights a cell outright. Returns true when it caught.
func ignite(cell: Vector2i) -> bool:
	var index: int = _index(cell)
	if net_role == &"client":
		if index >= 0:
			var centre: Vector3 = cell_center(cell)
			_ask(ASK_IGNITE, centre, 0.0, 0.0, 0.0)
		return false
	if index < 0 or not _can_catch(index):
		return false
	_light(index)
	_report_count()
	return true


## A landed ember can light an actual fuel surface. A stone patio or a
## tool over the lawn does not transfer heat to the grass beneath it.
func ignite_contact(collider: Node, point: Vector3) -> bool:
	if net_role == &"client" or not _ready_done:
		return false
	var cell: Vector2i = cell_at(point)
	var index: int = _index(cell)
	if index < 0 or _wet.has(index):
		return false
	for i: int in _flammables.size():
		var fuel: Flammable = _flammables[i]
		if not is_instance_valid(fuel.target):
			continue
		if ((fuel.target == collider or fuel.target.is_ancestor_of(collider))
			and fuel.box.grow(THING_REACH).has_point(point) and fuel.can_catch()):
			return _light_thing(i, _fire_for(index), true)
	if String(collider.get_meta(&"surface", "")) == "grass":
		return ignite(cell)
	return false


## A flame held on the ground for `seconds`: every cell within `radius` m of
## `world` (always the one under it) heats up and lights after EXPOSE_SECONDS
## (divided by its fuel's ignite speed). Returns how many cells lit.
func expose(world: Vector3, radius: float, seconds: float) -> int:
	if net_role == &"client":
		_ask(ASK_EXPOSE, world, radius, seconds, 0.0)
		return 0
	var lit: int = 0
	for index: int in _cells_near(world, radius):
		if not _can_catch(index):
			continue
		var heat: float = float(_exposure.get(index, 0.0)) + seconds * _speed[index]
		if heat >= EXPOSE_SECONDS:
			_exposure.erase(index)
			_light(index)
			lit += 1
		else:
			_exposure[index] = heat
	if lit > 0:
		_report_count()
	return lit


## Water on the ground for `seconds`: every cell within `radius` m of `world`
## (always the one under it) is wet for `wet` s and won't catch. A burning
## one goes out, scorched (burnt), once water has been on it `needed` s in a
## row (0: at once). Returns how many burning cells went out.
func douse(world: Vector3, radius: float, seconds: float = 0.0, needed: float = 0.0, wet: float = WET_SECONDS) -> int:
	if net_role == &"client":
		_ask(ASK_DOUSE, world, radius, seconds, needed, wet)
		return 0
	var out: int = 0
	for index: int in _cells_near(world, radius):
		_exposure.erase(index)
		if net_role == &"server" and not _wet.has(index):
			_net_changes.append([index, NET_WET, wet])
		_wet[index] = maxf(float(_wet.get(index, 0.0)), wet)
		if _burning.has(index):
			var soak: float = float(_soak.get(index, 0.0)) + seconds
			_soaked[index] = true
			if soak < needed - 0.0001:
				_soak[index] = soak
				continue
			_soak.erase(index)
			_burning.erase(index)
			_fire_of.erase(index)
			_record(index, NET_OUT, 1.0)
			cell_out.emit(_cell(index), true)
			_mark_burnt(index)
			out += 1
	for i: int in _flammables.size():
		var thing: Flammable = _flammables[i]
		if not thing.burning or not thing.touches(world, radius, THING_REACH):
			continue
		thing.soak += seconds
		thing.soaked = true
		if thing.soak < needed - 0.0001:
			continue
		_thing_out(i, thing.burnt_for >= thing_save_seconds - 0.0001)
		out += 1
	if out > 0:
		_report_count()
	return out


## douse() on every FireField in `tree`. Returns how many cells went out.
static func douse_all(tree: SceneTree, world: Vector3, radius: float, seconds: float, needed: float) -> int:
	var out: int = 0
	if tree == null:
		return 0
	for node: Node in tree.get_nodes_in_group(&"fire_field"):
		if node.has_method(&"douse"):
			out += int(node.call(&"douse", world, radius, seconds, needed))
	return out


## A burnt cell fixed (sown, hammered, painted): it holds fuel again.
func clear_burnt(cell: Vector2i) -> void:
	var index: int = _index(cell)
	if index < 0 or _burnt[index] == 0:
		return
	if net_role == &"client":
		# Fixed here: the server clears it for everyone (this copy too, now).
		_ask(ASK_CLEAR, cell_center(cell), 0.0, 0.0, 0.0)
	_record(index, NET_CLEAR, 0.0)
	_burnt[index] = 0
	for thing: Node in _cell_things.get(index, []):
		_things_burnt.erase(thing.get_instance_id())


## Puts every fire out and forgets burnt and wet cells.
func reset() -> void:
	_burning.clear()
	_wet.clear()
	_soak.clear()
	_soaked.clear()
	_exposure.clear()
	_things_burnt.clear()
	_soot.clear()
	_burnt.fill(0)
	_fires.clear()
	_fire_of.clear()
	for thing: Flammable in _flammables:
		thing.reset()
	_record(-1, NET_RESET, 0.0)
	_report_count()


## Reads every cell's fuel from the yard now.
func refresh_fuel() -> void:
	_refresh_wait = FUEL_REFRESH
	if _grass_dirty:
		_read_grass()
	if _leaves_dirty:
		_read_leaves()
	if _things_dirty:
		_read_things()
	_grass_dirty = false
	_leaves_dirty = false
	_things_dirty = false
	_combine()


func _tick() -> void:
	var keys: Array = _burning.keys()
	keys.sort()
	# Cell -> the fire it catches from; and cells each fire is about to light.
	var lighting: Dictionary = {}
	var pending: Dictionary = {}
	var most: int = max_fire_cells()
	for index: int in keys:
		var cell: Vector2i = _cell(index)
		var heat: float = _heat[index]
		var fire: int = int(_fire_of.get(index, 0))
		var info: Dictionary = _fires.get(fire, {})
		for dy: int in [-1, 0, 1]:
			for dx: int in [-1, 0, 1]:
				if dx == 0 and dy == 0:
					continue
				var next: int = _index(cell + Vector2i(dx, dy))
				if next < 0:
					continue
				if _catch[next] <= 0.0:
					_soot[next] = float(_soot.get(next, 0.0)) + TICK * heat
					continue
				# Spent fires spread no further; things catch through their Flammable.
				if info.is_empty() or int(info["cells"]) + int(pending.get(fire, 0)) >= most:
					continue
				if _things[next] != 0 or lighting.has(next) or not _can_catch(next):
					continue
				var chance: float = SPREAD_CHANCE * _catch[next] * heat * _falloff(next, info)
				if dx != 0 and dy != 0:
					chance *= DIAGONAL
				if _rng.randf() < minf(chance, MAX_CHANCE):
					lighting[next] = fire
					pending[fire] = int(pending.get(fire, 0)) + 1
		var left: float = float(_burning[index]) - TICK
		if left <= 0.0:
			_burning.erase(index)
			_fire_of.erase(index)
			_record(index, NET_OUT, 0.0)
			cell_out.emit(cell, false)
			_mark_burnt(index)
		else:
			_burning[index] = left
	for index: int in lighting:
		var fire: int = lighting[index]
		if _can_catch(index) and _fires.has(fire) and int(_fires[fire]["cells"]) < most:
			_light(index, fire)
	for index: int in _soak.keys():
		if not _soaked.has(index) or not _burning.has(index):
			_soak.erase(index)
	_soaked.clear()
	for index: int in _wet.keys():
		var wet: float = float(_wet[index]) - TICK
		if wet <= 0.0:
			_wet.erase(index)
		else:
			_wet[index] = wet
	for index: int in _exposure.keys():
		var heat: float = float(_exposure[index]) - TICK * EXPOSE_FADE
		if heat <= 0.0:
			_exposure.erase(index)
		else:
			_exposure[index] = heat
	_tick_things()
	_forget_spent_fires()
	_soot_clock += TICK
	if _soot_clock >= SOOT_EVERY - 0.0001:
		_soot_clock = 0.0
		_lay_soot()
	_report_count()


## Lights a cell in fire `fire`; 0 for a flame held on it (ignite, expose):
## it joins the fire burning beside it or starts its own, and lights the
## things standing on it at once.
func _light(index: int, fire: int = 0) -> void:
	var held: bool = fire == 0
	if held:
		fire = _fire_for(index)
	_burning[index] = maxf(_burn[index], TICK)
	_fire_of[index] = fire
	if _fires.has(fire):
		_fires[fire]["cells"] = int(_fires[fire]["cells"]) + 1
	_exposure.erase(index)
	_record(index, NET_LIT, _burning[index])
	cell_lit.emit(_cell(index))
	if held:
		for i: int in _cell_flammables.get(index, []):
			_light_thing(i, fire, true)


## The fire a held flame on `index` belongs to: the fire of a burning cell
## beside it, else a new one starting there.
func _fire_for(index: int) -> int:
	var cell: Vector2i = _cell(index)
	for dy: int in [-1, 0, 1]:
		for dx: int in [-1, 0, 1]:
			var next: int = _index(cell + Vector2i(dx, dy))
			if next >= 0 and _fires.has(int(_fire_of.get(next, 0))):
				return int(_fire_of[next])
	var id: int = _next_fire
	_next_fire += 1
	_fires[id] = {"origin": Vector2((cell.x + 0.5) * cell_size, (cell.y + 0.5) * cell_size), "cells": 0, "things": 0}
	return id


## How much of its chance fire keeps at a cell: 1 where the fire started,
## falling to 0 at fire_reach m from there.
func _falloff(index: int, info: Dictionary) -> float:
	if info.is_empty() or fire_reach <= 0.0:
		return 1.0
	var cell: Vector2i = _cell(index)
	var at := Vector2((cell.x + 0.5) * cell_size, (cell.y + 0.5) * cell_size)
	return clampf(1.0 - at.distance_to(info["origin"]) / fire_reach, 0.0, 1.0)


## Forgets fires with nothing left burning.
func _forget_spent_fires() -> void:
	if _fires.is_empty():
		return
	var alive: Dictionary = {}
	for index: int in _fire_of:
		alive[_fire_of[index]] = true
	for thing: Flammable in _flammables:
		if thing.burning:
			alive[thing.fire] = true
	for id: int in _fires.keys():
		if not alive.has(id):
			_fires.erase(id)


## A cell burnt out. `work` false (a client showing the server's fire): only
## the look; the lawn, leaves, scrub and hedge growth it burnt come from the
## server with those masks and parts.
func _mark_burnt(index: int, work: bool = true) -> void:
	_burnt[index] = 1
	if work:
		_scar(index)
	cell_burnt.emit(_cell(index))
	for thing: Node in _cell_things.get(index, []):
		if not is_instance_valid(thing):
			continue
		var id: int = thing.get_instance_id()
		if _things_burnt.has(id):
			continue
		_things_burnt[id] = true
		object_burnt.emit(thing)


## True when `world` is inside (THING_REACH slack) a wooden thing, a hedge or
## a standing scrub clump on the field: a flame there heats the cells under
## it (expose) though it is off the ground.
func thing_at(world: Vector3) -> bool:
	for entry: Dictionary in _objects:
		var node: Node = entry["node"]
		if not is_instance_valid(node):
			continue
		if entry["bit"] == THING_SCRUB and bool(node.get(&"is_cut")):
			continue
		var box: AABB = entry["box"]
		if box.grow(THING_REACH).has_point(world):
			return true
	return false


## True when fire charred `thing` (any section of a hedge) and it is not
## fixed yet.
func is_charred(thing: Node) -> bool:
	for entry: Flammable in flammables_of(thing):
		if entry.charred:
			return true
	return false


## A burnt-out cell's ground: the lawn on it turns to charred bare soil
## (GrassMask.scorch) and, unless `leaves` is false, the leaves and twigs
## lying on it burn away (burn_away).
func _scar(index: int, leaves: bool = true) -> void:
	if not is_inside_tree():
		return
	var centre: Vector3 = cell_center(_cell(index))
	for node: Node in get_tree().get_nodes_in_group(&"grass_mask"):
		if node.has_method(&"scorch"):
			node.call(&"scorch", centre, cell_size * 0.6)
	if not leaves:
		return
	for node: Node in get_tree().get_nodes_in_group(&"leaf_litter"):
		if node.has_method(&"burn_away"):
			node.call(&"burn_away", centre, cell_size * 0.71)


## After a load the lawn (which keeps no save of its own) is charred again
## on every burnt cell. A save from before things kept their own char chars
## the hedge sections over burnt cells.
func _scar_saved(old_save: bool = false) -> void:
	for index: int in _burnt.size():
		if _burnt[index] == 1:
			_scar(index, false)
			if not old_save:
				continue
			for i: int in _cell_flammables.get(index, []):
				var thing: Flammable = _flammables[i]
				if thing.kind == Flammable.KIND_HEDGE and not thing.charred:
					thing.scorch(false)


## Every tick (server or offline): burning things burn down and go out
## charred; the others cool down after their last fire, lose their char once
## fixed, and may catch from a burning cell on or beside them while that
## cell's fire has things left in its budget.
func _tick_things() -> void:
	for i: int in _flammables.size():
		var thing: Flammable = _flammables[i]
		if thing.burning:
			if not thing.soaked:
				thing.soak = 0.0
			thing.soaked = false
			if thing.step(TICK):
				_thing_out(i, true)
			continue
		thing.step(TICK)
		if thing.charred and thing.fixed_again():
			thing.clear_char()
			_record(i, NET_THING_CLEAR, 0.0)
		if _burning.is_empty() or not thing.can_catch():
			continue
		for index: int in thing.ring:
			if not _burning.has(index):
				continue
			var fire: int = int(_fire_of.get(index, 0))
			var info: Dictionary = _fires.get(fire, {})
			if info.is_empty() or int(info["things"]) >= fire_max_things:
				continue
			var chance: float = thing_catch_per_second * TICK * thing.catch * _heat[index] * maxf(_falloff(index, info), THING_FALLOFF_MIN)
			if _rng.randf() < minf(chance, MAX_CHANCE):
				_light_thing(i, fire, false)
				break


## Lights thing `i` in fire `fire`. `held` (a flame on it) lights it even
## past its fire's budget. Returns true when it caught.
func _light_thing(i: int, fire: int, held: bool) -> bool:
	var thing: Flammable = _flammables[i]
	if not thing.can_catch():
		return false
	var info: Dictionary = _fires.get(fire, {})
	if not held and (info.is_empty() or int(info["things"]) >= fire_max_things):
		return false
	thing.light(fire)
	if not info.is_empty():
		info["things"] = int(info["things"]) + 1
	_record(i, NET_THING_LIT, thing.left)
	thing_lit.emit(thing.target)
	_report_count()
	return true


## Thing `i` stops burning; `charred`: it is damaged (see Flammable.scorch)
## and the lawn and fuel under it burnt.
func _thing_out(i: int, charred: bool) -> void:
	var thing: Flammable = _flammables[i]
	thing.go_out(charred, true, relight_seconds)
	_record(i, NET_THING_OUT, 1.0 if charred else 0.0)
	if charred:
		for index: int in thing.cells:
			if _burnt[index] == 0 and _catch[index] > 0.0 and not _burning.has(index):
				_record(index, NET_BURNT, 0.0)
				_mark_burnt(index)
	thing_out.emit(thing.target, charred)
	_report_count()


## Chars a wooden thing: broken again (break_again; the hammer fixes it) and
## its paint stripped (strip on its PaintTarget children; the brush repaints
## it). Returns true when it lost a fix or paint.
func char_thing(thing: Node) -> bool:
	if thing == null or not is_instance_valid(thing):
		return false
	var hit: bool = false
	if thing.has_method(&"break_again"):
		hit = bool(thing.call(&"break_again")) or hit
	for child: Node in thing.get_children():
		if child.is_in_group(&"paintable") and child.has_method(&"strip"):
			hit = bool(child.call(&"strip")) or hit
	if hit:
		object_charred.emit(thing as Node3D)
	return hit


## Lays the soot gathered since last time on the grime layers under those cells.
func _lay_soot() -> void:
	if _soot.is_empty():
		return
	var keys: Array = _soot.keys()
	keys.sort()
	for index: int in keys:
		var amount: float = float(_soot[index]) * SOOT_PER_SECOND
		var centre: Vector3 = cell_center(_cell(index))
		for layer: Node in _grime_at(index):
			if is_instance_valid(layer):
				layer.call(&"soil", centre, cell_size * 0.6, amount)
	_soot.clear()


## The grime layers (paving, patio, a wall's foot) a cell touches, found once.
func _grime_at(index: int) -> Array:
	if _grime_cache.has(index):
		return _grime_cache[index]
	var found: Array = []
	if is_inside_tree():
		var centre: Vector3 = cell_center(_cell(index))
		var half: float = cell_size * 0.5
		var probes: Array[Vector3] = [Vector3.ZERO, Vector3(half, 0.0, 0.0), Vector3(-half, 0.0, 0.0), Vector3(0.0, 0.0, half), Vector3(0.0, 0.0, -half)]
		for node: Node in get_tree().get_nodes_in_group(&"grime_layer"):
			if not node.has_method(&"soil") or not node.has_method(&"cell_at"):
				continue
			for probe: Vector3 in probes:
				var cell: Vector2i = node.call(&"cell_at", centre + probe)
				if cell.x >= 0:
					found.append(node)
					break
	_grime_cache[index] = found
	return found


## Every cell in `under` and its 8 neighbours, each once.
func _ring(under: PackedInt32Array) -> PackedInt32Array:
	var seen: Dictionary = {}
	var out := PackedInt32Array()
	for index: int in under:
		var cell: Vector2i = _cell(index)
		for dy: int in [-1, 0, 1]:
			for dx: int in [-1, 0, 1]:
				var next: int = _index(cell + Vector2i(dx, dy))
				if next >= 0 and not seen.has(next):
					seen[next] = true
					out.append(next)
	return out


## Hammering (was_fixed) or painting (was_painted) a wooden thing clears the
## burnt cells under it.
func _hook_fixes(thing: Node) -> void:
	var fixed: Callable = _on_thing_fixed.bind(thing)
	var nodes: Array[Node] = [thing]
	nodes.append_array(thing.get_children())
	for node: Node in nodes:
		for sig: StringName in [&"was_fixed", &"was_painted"]:
			if node.has_signal(sig) and not node.is_connected(sig, fixed):
				node.connect(sig, fixed)


func _on_thing_fixed(thing: Node) -> void:
	if not is_instance_valid(thing):
		return
	for entry: Dictionary in _objects:
		if entry["node"] == thing:
			for index: int in entry["cells"]:
				clear_burnt(_cell(index))


## Seed sown on the lawn: the burnt cells there are fixed.
func _on_lawn_sown(world: Vector3, radius: float) -> void:
	for index: int in _cells_near(world, radius + cell_size * 0.5):
		if _burnt[index] == 1:
			clear_burnt(_cell(index))


func _report_count() -> void:
	var count: int = burning_count()
	if count != _last_count:
		_last_count = count
		burning_changed.emit(_last_count)


func _can_catch(index: int) -> bool:
	return _catch[index] > 0.0 and _burnt[index] == 0 and not _burning.has(index) and not _wet.has(index)


func _combine() -> void:
	for index: int in _catch.size():
		var fuels: Array = []
		if _blocked[index] == 0:
			if _grass[index] == GRASS_TALL:
				fuels.append(TALL_GRASS)
			elif _grass[index] == GRASS_SHORT:
				fuels.append(SHORT_GRASS)
			if _grass[index] != GRASS_NONE and _leaves[index] >= LEAVES_MIN:
				fuels.append(LEAVES)
			if (_things[index] & THING_SCRUB) != 0:
				fuels.append(SCRUB)
			if (_things[index] & THING_WOOD) != 0:
				fuels.append(WOOD)
			if (_things[index] & THING_HEDGE) != 0:
				fuels.append(HEDGE)
		var catch: float = 0.0
		var heat: float = 0.0
		var seconds: float = 0.0
		var speed: float = 0.0
		for kind: Array in fuels:
			catch = maxf(catch, kind[0])
			heat = maxf(heat, kind[1])
			seconds += kind[2]
			speed = maxf(speed, kind[3])
		_catch[index] = catch
		_heat[index] = heat
		_burn[index] = minf(seconds, MAX_BURN)
		_speed[index] = speed


## Lawn and tall grass: each of their cells counts toward the fire cell under
## its centre; a fire cell is tall when half its grass stands tall.
func _read_grass() -> void:
	var total: int = _count.x * _count.y
	var grass_cells := PackedInt32Array()
	grass_cells.resize(total)
	grass_cells.fill(0)
	var tall_cells := PackedInt32Array()
	tall_cells.resize(total)
	tall_cells.fill(0)
	for node: Node in get_tree().get_nodes_in_group(&"grass_mask"):
		var mask: Node3D = node as Node3D
		if mask == null or not mask.has_method(&"counts"):
			continue
		var count: Vector2i = mask.call(&"cells")
		var size_m: float = float(mask.get(&"cell_size"))
		# Lawn, and bare cells sown and grown back (scorched lawn isn't grass).
		var probe: StringName = &"has_grass" if mask.has_method(&"has_grass") else &"counts"
		for y: int in count.y:
			for x: int in count.x:
				var cell := Vector2i(x, y)
				if not bool(mask.call(probe, cell)):
					continue
				var world: Vector3 = mask.to_global(Vector3((x + 0.5) * size_m, 0.0, (y + 0.5) * size_m))
				var fire_cell: Vector2i = cell_at(world)
				var index: int = _index(fire_cell)
				if index < 0:
					continue
				grass_cells[index] += 1
				if float(mask.call(&"cell_height", cell)) >= 0.5:
					tall_cells[index] += 1
				_ground[index] = world.y
				if mask.has_method(&"ground_height"):
					var centre: Vector3 = mask.to_local(cell_center(fire_cell))
					centre.y = float(mask.call(&"ground_height", Vector2(centre.x, centre.z)))
					_ground[index] = mask.to_global(centre).y
	for node: Node in get_tree().get_nodes_in_group(&"tall_grass"):
		var patch: Node3D = node as Node3D
		if patch == null or not patch.has_method(&"is_tall"):
			continue
		var count: Vector2i = patch.call(&"cells")
		var size_m: float = float(patch.get(&"cell_size"))
		for y: int in count.y:
			for x: int in count.x:
				var world: Vector3 = patch.to_global(Vector3((x + 0.5) * size_m, 0.0, (y + 0.5) * size_m))
				var index: int = _index(cell_at(world))
				if index < 0:
					continue
				grass_cells[index] += 1
				if bool(patch.call(&"is_tall", Vector2i(x, y))):
					tall_cells[index] += 1
				_ground[index] = world.y
	for index: int in total:
		if grass_cells[index] == 0:
			_grass[index] = GRASS_NONE
		elif tall_cells[index] * 2 >= grass_cells[index]:
			_grass[index] = GRASS_TALL
		else:
			_grass[index] = GRASS_SHORT


func _read_leaves() -> void:
	_leaves.fill(0)
	for node: Node in get_tree().get_nodes_in_group(&"leaf_litter"):
		if not node.has_method(&"piece_count"):
			continue
		for i: int in int(node.call(&"piece_count")):
			var index: int = _index(cell_at(node.call(&"piece_position", i)))
			if index >= 0:
				_leaves[index] += 1


## Which cells hold standing scrub or wood now (scrub stops once cut).
func _read_things() -> void:
	_things.fill(0)
	for entry: Dictionary in _objects:
		var node: Node = entry["node"]
		if not is_instance_valid(node):
			continue
		var bit: int = entry["bit"]
		if bit == THING_SCRUB and bool(node.get(&"is_cut")):
			continue
		for index: int in entry["cells"]:
			_things[index] |= bit


## Finds the scrub clumps, wooden things and hedges once, with the cells
## under them and their boxes.
func _collect_objects() -> void:
	_objects.clear()
	_cell_things.clear()
	var seen: Dictionary = {}
	var found: Array = []
	for node: Node in get_tree().get_nodes_in_group(&"woody_growth"):
		found.append([node, THING_SCRUB])
	for node: Node in get_tree().get_nodes_in_group(&"repairable"):
		found.append([node, THING_WOOD])
	for node: Node in get_tree().get_nodes_in_group(&"paintable"):
		found.append([node.get_parent(), THING_WOOD])
	for node: Node in get_tree().get_nodes_in_group(&"hedge"):
		found.append([node, THING_HEDGE])
	for pair: Array in found:
		var thing: Node3D = pair[0] as Node3D
		if thing == null or seen.has(thing.get_instance_id()):
			continue
		seen[thing.get_instance_id()] = true
		var box: AABB = _footprint(thing)
		if box.position.y - global_position.y > THING_MAX_HEIGHT:
			continue
		var cells_under := PackedInt32Array()
		var low: Vector3 = to_local(box.position)
		var high: Vector3 = to_local(box.end)
		var from := Vector2i(floori(minf(low.x, high.x) / cell_size), floori(minf(low.z, high.z) / cell_size))
		var to := Vector2i(floori(maxf(low.x, high.x) / cell_size), floori(maxf(low.z, high.z) / cell_size))
		for y: int in range(maxi(from.y, 0), mini(to.y, _count.y - 1) + 1):
			for x: int in range(maxi(from.x, 0), mini(to.x, _count.x - 1) + 1):
				cells_under.append(y * _count.x + x)
		var under: int = _index(cell_at(thing.global_position))
		if cells_under.is_empty() and under >= 0:
			cells_under.append(under)
		for index: int in cells_under:
			if not _cell_things.has(index):
				_cell_things[index] = []
				_ground[index] = box.position.y
			_cell_things[index].append(thing)
		var ring := PackedInt32Array()
		if pair[1] == THING_WOOD:
			ring = _ring(cells_under)
			_hook_fixes(thing)
		_objects.append({"node": thing, "bit": pair[1], "cells": cells_under, "ring": ring, "box": box})
		if thing.has_signal(&"was_cut") and not thing.is_connected(&"was_cut", _on_world_changed):
			thing.connect(&"was_cut", _on_world_changed)
	_things_dirty = true


## Makes a Flammable for each thing fire can catch (wooden things, hedge
## sections, scrub, beds, trees' lower trunks) on the field, in a fixed order
## (by key) so every peer has the same list.
func _collect_flammables() -> void:
	var holder: Node3D = get_node_or_null(^"Flammables") as Node3D
	if holder == null:
		holder = Node3D.new()
		holder.name = "Flammables"
		add_child(holder)
	for child: Node in holder.get_children():
		holder.remove_child(child)
		child.queue_free()
	_flammables.clear()
	_cell_flammables.clear()
	var found: Array = []
	for entry: Dictionary in _objects:
		var thing: Node3D = entry["node"]
		var path: String = str(get_path_to(thing))
		match int(entry["bit"]):
			THING_WOOD:
				found.append([thing, Flammable.KIND_WOOD, path, entry["box"]])
			THING_SCRUB:
				found.append([thing, Flammable.KIND_SCRUB, path, entry["box"]])
			THING_HEDGE:
				var box: AABB = entry["box"]
				var along_x: bool = box.size.x >= box.size.z
				var length: float = box.size.x if along_x else box.size.z
				var count: int = maxi(1, roundi(length / HEDGE_SECTION))
				for s: int in count:
					var part: AABB = box
					if along_x:
						part.size.x = length / count
						part.position.x = box.position.x + s * part.size.x
					else:
						part.size.z = length / count
						part.position.z = box.position.z + s * part.size.z
					found.append([thing, Flammable.KIND_HEDGE, "%s#%d" % [path, s], part])
	var seen: Dictionary = {}
	for node: Node in get_tree().get_nodes_in_group(&"garden_bed"):
		if node is Node3D and not seen.has(node.get_instance_id()):
			seen[node.get_instance_id()] = true
			found.append([node, Flammable.KIND_BED, str(get_path_to(node)), _footprint(node as Node3D)])
	for group: StringName in [&"yard_tree", &"dead_tree", &"tree_stump"]:
		for node: Node in get_tree().get_nodes_in_group(group):
			if not node is Node3D or seen.has(node.get_instance_id()):
				continue
			seen[node.get_instance_id()] = true
			var foot: Vector3 = (node as Node3D).global_position
			var trunk := AABB(foot - Vector3(TRUNK_HALF, 0.0, TRUNK_HALF), Vector3(TRUNK_HALF * 2.0, TRUNK_HEIGHT, TRUNK_HALF * 2.0))
			found.append([node, Flammable.KIND_TREE, str(get_path_to(node)), trunk])
	found.sort_custom(func(a: Array, b: Array) -> bool: return String(a[2]) < String(b[2]))
	for item: Array in found:
		var part: AABB = item[3]
		if part.position.y - global_position.y > THING_MAX_HEIGHT:
			continue
		var under: PackedInt32Array = _cells_in(part)
		if under.is_empty():
			continue
		var thing: Flammable = FLAMMABLE_SCRIPT.new() as Flammable
		thing.setup(self, item[0], item[1], item[2], part, under, _ring(under), THING_FUELS[item[1]])
		holder.add_child(thing)
		var i: int = _flammables.size()
		_flammables.append(thing)
		for index: int in under:
			if not _cell_flammables.has(index):
				_cell_flammables[index] = []
			_cell_flammables[index].append(i)


## The field cells under a box (flat), each once.
func _cells_in(box: AABB) -> PackedInt32Array:
	var out := PackedInt32Array()
	var low: Vector3 = to_local(box.position)
	var high: Vector3 = to_local(box.end)
	var from := Vector2i(floori(minf(low.x, high.x) / cell_size), floori(minf(low.z, high.z) / cell_size))
	var to := Vector2i(floori((maxf(low.x, high.x) - 0.001) / cell_size), floori((maxf(low.z, high.z) - 0.001) / cell_size))
	for y: int in range(maxi(from.y, 0), mini(to.y, _count.y - 1) + 1):
		for x: int in range(maxi(from.x, 0), mini(to.x, _count.x - 1) + 1):
			out.append(y * _count.x + x)
	return out


## A thing's meshes' box in world space (its origin when it has none).
func _footprint(thing: Node3D) -> AABB:
	var box := AABB(thing.global_position, Vector3.ZERO)
	var first: bool = true
	for child: Node in thing.find_children("*", "MeshInstance3D", true, false):
		var mesh: MeshInstance3D = child as MeshInstance3D
		if mesh.mesh == null:
			continue
		var part: AABB = mesh.global_transform * mesh.get_aabb()
		box = part if first else box.merge(part)
		first = false
	return box


func _cells_near(world: Vector3, radius: float) -> PackedInt32Array:
	var out := PackedInt32Array()
	var local: Vector3 = to_local(world)
	var centre := Vector2(local.x, local.z)
	var reach: float = maxf(radius, 0.0)
	var low := Vector2i(floori((centre.x - reach) / cell_size), floori((centre.y - reach) / cell_size))
	var high := Vector2i(floori((centre.x + reach) / cell_size), floori((centre.y + reach) / cell_size))
	var under: int = _index(Vector2i(floori(centre.x / cell_size), floori(centre.y / cell_size)))
	for y: int in range(maxi(low.y, 0), mini(high.y, _count.y - 1) + 1):
		for x: int in range(maxi(low.x, 0), mini(high.x, _count.x - 1) + 1):
			var index: int = y * _count.x + x
			if index == under or Vector2((x + 0.5) * cell_size, (y + 0.5) * cell_size).distance_to(centre) <= reach:
				out.append(index)
	return out


func _watch(node: Node) -> void:
	if node.has_signal(&"changed") and not node.is_connected(&"changed", _on_grass_changed):
		node.connect(&"changed", _on_grass_changed)
	if node.has_signal(&"was_sown") and not node.is_connected(&"was_sown", _on_lawn_sown):
		node.connect(&"was_sown", _on_lawn_sown)


func _on_grass_changed() -> void:
	_grass_dirty = true


func _on_leaves_changed() -> void:
	_leaves_dirty = true


func _on_world_changed(_node: Node = null) -> void:
	_things_dirty = true


# --- Online ------------------------------------------------------------------------


## Server: the changes since the last call (flat [index, kind, value, ...]).
func net_take_changes() -> Array:
	var out: Array = []
	for change: Array in _net_changes:
		out.append_array(change)
	_net_changes.clear()
	return out


## Client: puts the server's changes (from net_take_changes) in place.
func net_apply_changes(changes: Array) -> void:
	var total: int = _count.x * _count.y
	for i: int in range(0, changes.size() - 2, 3):
		var index: int = int(changes[i])
		var kind: int = int(changes[i + 1])
		var value: float = float(changes[i + 2])
		if kind == NET_RESET:
			var role: StringName = net_role
			net_role = &""
			reset()
			net_role = role
			continue
		if kind >= NET_THING_LIT and kind <= NET_THING_CLEAR:
			_apply_thing_change(index, kind, value)
			continue
		if index < 0 or index >= total:
			continue
		match kind:
			NET_LIT:
				_burning[index] = value
				_exposure.erase(index)
				cell_lit.emit(_cell(index))
			NET_OUT:
				_burning.erase(index)
				_soak.erase(index)
				cell_out.emit(_cell(index), value > 0.5)
				_mark_burnt(index, false)
			NET_CLEAR:
				_burnt[index] = 0
				for thing: Node in _cell_things.get(index, []):
					_things_burnt.erase(thing.get_instance_id())
			NET_WET:
				_wet[index] = maxf(float(_wet.get(index, 0.0)), value)
			NET_BURNT:
				_mark_burnt(index, false)
	_report_count()


## Client: a thing caught, went out or lost its char on the server (only the
## look here: the damage to the thing comes with its own state).
func _apply_thing_change(i: int, kind: int, value: float) -> void:
	if i < 0 or i >= _flammables.size():
		return
	var thing: Flammable = _flammables[i]
	match kind:
		NET_THING_LIT:
			thing.light(0, value)
			thing_lit.emit(thing.target)
		NET_THING_OUT:
			if thing.burning:
				thing.go_out(value > 0.5, false, relight_seconds)
				thing_out.emit(thing.target, value > 0.5)
			elif value > 0.5 and not thing.charred:
				thing.scorch(false)
		NET_THING_CLEAR:
			thing.clear_char()


## Client: the flames, water and fixes asked for since the last call (flat
## [kind, x, y, z, radius, seconds, needed, wet, ...]).
func net_take_requests() -> Array:
	var out: Array = []
	for request: Array in _net_requests:
		out.append_array(request)
	_net_requests.clear()
	return out


## Server: runs a client's requests (from net_take_requests) on this fire.
func net_apply_requests(requests: Array) -> void:
	for i: int in range(0, requests.size() - 7, 8):
		var kind: int = int(requests[i])
		var at := Vector3(float(requests[i + 1]), float(requests[i + 2]), float(requests[i + 3]))
		var radius: float = float(requests[i + 4])
		var seconds: float = float(requests[i + 5])
		match kind:
			ASK_EXPOSE:
				expose(at, radius, seconds)
			ASK_DOUSE:
				douse(at, radius, seconds, float(requests[i + 6]), float(requests[i + 7]))
			ASK_IGNITE:
				ignite(cell_at(at))
			ASK_CLEAR:
				clear_burnt(cell_at(at))


func _ask(kind: int, at: Vector3, radius: float, seconds: float, needed: float, wet: float = WET_SECONDS) -> void:
	_net_requests.append([kind, at.x, at.y, at.z, radius, seconds, needed, wet])


func _record(index: int, kind: int, value: float) -> void:
	if net_role == &"server":
		_net_changes.append([index, kind, value])


## A client's tick: wet cells dry and held flames cool; the server decides
## what lights and goes out.
func _tick_shown() -> void:
	for index: int in _wet.keys():
		var wet: float = float(_wet[index]) - TICK
		if wet <= 0.0:
			_wet.erase(index)
		else:
			_wet[index] = wet
	_exposure.clear()


func _inside(cell: Vector2i) -> bool:
	return cell.x >= 0 and cell.y >= 0 and cell.x < _count.x and cell.y < _count.y


func _index(cell: Vector2i) -> int:
	return cell.y * _count.x + cell.x if _inside(cell) else -1


func _cell(index: int) -> Vector2i:
	return Vector2i(index % _count.x, floori(float(index) / float(_count.x)))


func save_state() -> Dictionary:
	var burning: Array = []
	var keys: Array = _burning.keys()
	keys.sort()
	for index: int in keys:
		burning.append_array([index, _burning[index]])
	var wet: Array = []
	keys = _wet.keys()
	keys.sort()
	for index: int in keys:
		wet.append_array([index, _wet[index]])
	var things: Array = []
	for entry: Dictionary in _objects:
		var node: Node = entry["node"]
		if is_instance_valid(node) and _things_burnt.has(node.get_instance_id()):
			things.append(str(get_path_to(node)))
	var flammable: Array = []
	for thing: Flammable in _flammables:
		var saved: Array = thing.save()
		if not saved.is_empty():
			flammable.append(saved)
	var fire_list: Array = []
	keys = _fires.keys()
	keys.sort()
	for id: int in keys:
		var info: Dictionary = _fires[id]
		var origin: Vector2 = info["origin"]
		fire_list.append_array([id, origin.x, origin.y, info["cells"], info["things"]])
	var fire_of: Array = []
	keys = _fire_of.keys()
	keys.sort()
	for index: int in keys:
		fire_of.append_array([index, _fire_of[index]])
	return {
		"burning": burning, "wet": wet, "things": things,
		"burnt": Marshalls.raw_to_base64(_burnt), "rng": str(_rng.state),
		"flammables": flammable, "fires": fire_list, "fire_of": fire_of, "next_fire": _next_fire,
	}


func load_state(state: Dictionary) -> void:
	_burning.clear()
	_wet.clear()
	_exposure.clear()
	_things_burnt.clear()
	var total: int = _count.x * _count.y
	var burnt: PackedByteArray = Marshalls.base64_to_raw(str(state.get("burnt", "")))
	_burnt.fill(0)
	if burnt.size() == total:
		_burnt = burnt
	var burning: Array = state.get("burning", [])
	for i: int in range(0, burning.size() - 1, 2):
		var index: int = int(burning[i])
		if index >= 0 and index < total:
			_burning[index] = float(burning[i + 1])
	var wet: Array = state.get("wet", [])
	for i: int in range(0, wet.size() - 1, 2):
		var index: int = int(wet[i])
		if index >= 0 and index < total:
			_wet[index] = float(wet[i + 1])
	for path: Variant in state.get("things", []):
		var node: Node = get_node_or_null(NodePath(str(path)))
		if node != null:
			_things_burnt[node.get_instance_id()] = true
	var rng_state: String = str(state.get("rng", ""))
	if rng_state.is_valid_int():
		_rng.state = rng_state.to_int()
	_load_fires(state)
	var old_save: bool = not state.has("flammables")
	if _ready_done:
		_restore_things(state.get("flammables", []))
	else:
		_pending_things = state.get("flammables", [])
	for cell: Vector2i in burning_cells():
		cell_lit.emit(cell)
	_last_count = -1
	_report_count()
	_scar_saved.call_deferred(old_save)


## Puts saved fires back; a burning cell without one gets a spent fire (it
## burns out but spreads no further).
func _load_fires(state: Dictionary) -> void:
	_fires.clear()
	_fire_of.clear()
	var list: Array = state.get("fires", [])
	for i: int in range(0, list.size() - 4, 5):
		_fires[int(list[i])] = {"origin": Vector2(float(list[i + 1]), float(list[i + 2])), "cells": int(list[i + 3]), "things": int(list[i + 4])}
	var fire_of: Array = state.get("fire_of", [])
	for i: int in range(0, fire_of.size() - 1, 2):
		if _burning.has(int(fire_of[i])) and _fires.has(int(fire_of[i + 1])):
			_fire_of[int(fire_of[i])] = int(fire_of[i + 1])
	_next_fire = maxi(int(state.get("next_fire", 1)), 1)
	for id: int in _fires:
		_next_fire = maxi(_next_fire, id + 1)
	for index: int in _burning:
		if _fire_of.has(index):
			continue
		var id: int = _next_fire
		_next_fire += 1
		_fires[id] = {"origin": Vector2.ZERO, "cells": max_fire_cells(), "things": fire_max_things}
		_fire_of[index] = id


## Puts saved things (Flammable.save() lists) back: the look and timers only.
func _restore_things(saved: Variant) -> void:
	var by_key: Dictionary = {}
	if saved is Array:
		for entry: Variant in saved:
			if entry is Array and (entry as Array).size() >= 5:
				by_key[str(entry[0])] = entry
	for thing: Flammable in _flammables:
		if by_key.has(thing.key):
			thing.restore(by_key[thing.key])
		else:
			thing.reset()
		if thing.burning:
			# The fire it burnt in is gone; it burns out on its own.
			thing.fire = 0
	_last_count = -1
	_report_count()
