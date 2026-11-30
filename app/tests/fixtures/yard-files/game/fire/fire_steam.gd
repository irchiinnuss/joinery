class_name FireSteam
extends Node3D
## Steam where water puts fire out: the FireField makes one as its child
## (Steam) and every cell doused out (cell_out with doused true) gives a small
## pale grey puff that rises and fades, and a hiss. Puffs come from a pool of
## MAX_PUFFS one-shot emitters, reused oldest first; the hiss plays at most once
## every HISS_GAP s from HISS_VOICES players, one of hiss_streams at random,
## with the caption "[water hissing]" at most every CAPTION_GAP s.

## Emits once per puff, where it starts.
signal puffed(position: Vector3)

const MAX_PUFFS := 16
const PUFF_PARTICLES := 8
const PUFF_LIFE := 1.4
## Pale grey: the palette's concrete grey #B9B4AA lifted halfway to white.
## The smoke sheet's concrete grey as it is: pale steam.
const STEAM_COLOUR := Color(1.0, 1.0, 1.0, 0.7)
const HISS_VOICES := 4
const HISS_GAP := 0.08
const HISS_DB := -12.0
const CAPTION := "[water hissing]"
const CAPTION_GAP := 4.0

## The fire-out hisses (water on flame); nothing plays while it is empty.
var hiss_streams: Array[AudioStream] = [
	preload("res://audio/sfx/fire_out_hiss_1.wav"),
	preload("res://audio/sfx/fire_out_hiss_2.wav"),
	preload("res://audio/sfx/fire_out_hiss_3.wav"),
]
var _puffs: Array[GPUParticles3D] = []
var _next_puff: int = 0
var _hiss: Array[AudioStreamPlayer3D] = []
var _next_hiss: int = 0
var _last_hiss_msec: int = -100000
var _puff_count: int = 0
var _hiss_count: int = 0
var _last_caption_msec: int = -100000


func _ready() -> void:
	var field: Node = get_parent()
	if field != null and field.has_signal(&"cell_out"):
		field.connect(&"cell_out", _on_cell_out)
	var draw: QuadMesh = _puff_mesh()
	var motion: ParticleProcessMaterial = _puff_motion()
	for i: int in MAX_PUFFS:
		var emitter := GPUParticles3D.new()
		emitter.name = "Puff%d" % i
		emitter.amount = PUFF_PARTICLES
		emitter.lifetime = PUFF_LIFE
		emitter.one_shot = true
		emitter.explosiveness = 0.85
		emitter.local_coords = false
		emitter.emitting = false
		emitter.process_material = motion
		emitter.draw_pass_1 = draw
		emitter.top_level = true
		emitter.visibility_aabb = AABB(Vector3(-1.5, -0.5, -1.5), Vector3(3.0, 3.5, 3.0))
		emitter.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(emitter)
		_puffs.append(emitter)
	for i: int in HISS_VOICES:
		var player := AudioStreamPlayer3D.new()
		player.name = "Hiss%d" % i
		player.bus = &"SFX"
		player.unit_size = 4.0
		player.max_distance = 35.0
		player.volume_db = HISS_DB
		player.top_level = true
		add_child(player)
		_hiss.append(player)


## How many puffs have started since the level began.
func puff_count() -> int:
	return _puff_count


## How many hisses have played since the level began.
func hisses_played() -> int:
	return _hiss_count


## A puff (and a hiss) at `at`.
func puff(at: Vector3) -> void:
	if _puffs.is_empty():
		return
	var emitter: GPUParticles3D = _puffs[_next_puff]
	_next_puff = (_next_puff + 1) % _puffs.size()
	emitter.global_position = at + Vector3.UP * 0.05
	emitter.restart()
	_puff_count += 1
	puffed.emit(at)
	_play_hiss(at)


func _on_cell_out(cell: Vector2i, doused: bool) -> void:
	if not doused:
		return
	var field: Node = get_parent()
	if field != null and field.has_method(&"cell_center"):
		puff(field.call(&"cell_center", cell))


func _play_hiss(at: Vector3) -> void:
	if hiss_streams.is_empty() or _hiss.is_empty():
		return
	var now: int = Time.get_ticks_msec()
	if now - _last_hiss_msec < int(HISS_GAP * 1000.0):
		return
	_last_hiss_msec = now
	var player: AudioStreamPlayer3D = _hiss[_next_hiss]
	_next_hiss = (_next_hiss + 1) % _hiss.size()
	player.stream = hiss_streams[randi() % hiss_streams.size()]
	player.global_position = at
	player.pitch_scale = randf_range(0.9, 1.12)
	player.play()
	_hiss_count += 1
	if now - _last_caption_msec >= int(CAPTION_GAP * 1000.0):
		_last_caption_msec = now
		var subtitles: Node = get_node_or_null(^"/root/Subtitles")
		if subtitles != null and subtitles.has_method(&"caption"):
			subtitles.call(&"caption", CAPTION, 1.5)


func _puff_mesh() -> QuadMesh:
	return FireEffects.smoke_quad(0.35)


## Rises slowly, spreads a little, grows and fades out.
func _puff_motion() -> ParticleProcessMaterial:
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	motion.emission_sphere_radius = 0.15
	motion.direction = Vector3.UP
	motion.spread = 25.0
	motion.initial_velocity_min = 0.4
	motion.initial_velocity_max = 0.9
	motion.gravity = Vector3(0.0, 0.5, 0.0)
	motion.damping_min = 0.3
	motion.damping_max = 0.6
	motion.scale_min = 0.8
	motion.scale_max = 1.3
	var grow := Curve.new()
	grow.add_point(Vector2(0.0, 0.6))
	grow.add_point(Vector2(1.0, 2.2))
	var grow_tex := CurveTexture.new()
	grow_tex.curve = grow
	motion.scale_curve = grow_tex
	var fade := Gradient.new()
	fade.set_color(0, STEAM_COLOUR)
	fade.set_color(1, Color(STEAM_COLOUR.r, STEAM_COLOUR.g, STEAM_COLOUR.b, 0.0))
	var fade_tex := GradientTexture1D.new()
	fade_tex.gradient = fade
	motion.color_ramp = fade_tex
	FireEffects.vary_smoke(motion, 40.0)
	return motion
