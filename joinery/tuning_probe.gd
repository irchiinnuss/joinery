extends SceneTree
## One stationary jump and one right-facing camera sample from the blueprint spawn.


func _initialize() -> void:
	_measure.call_deferred()


func _measure() -> void:
	var game := root.get_node_or_null("Game")
	if game == null:
		quit(2)
		return
	game.call("start_game")
	var player: CharacterBody2D
	for step: int in 120:
		await physics_frame
		var players: Array = game.call("players")
		if not players.is_empty():
			player = players[0] as CharacterBody2D
			if player != null and player.is_on_floor():
				break
	if player == null or not player.is_on_floor():
		quit(2)
		return
	var floor_y := player.global_position.y
	var apex := floor_y
	var air: int = 0
	_press(&"jump", true)
	for step: int in 120:
		await physics_frame
		apex = minf(apex, player.global_position.y)
		if not player.is_on_floor():
			air += 1
		elif air > 0:
			break
	_press(&"jump", false)
	if air == 0 or not player.is_on_floor():
		quit(2)
		return
	var start_x := player.global_position.x
	_press(&"move_right", true)
	for step: int in 12:
		await physics_frame
	_press(&"move_right", false)
	var camera := player.get_node_or_null("Camera") as Camera2D
	if camera == null:
		quit(2)
		return
	print("JOINERY_TUNING " + JSON.stringify({
		"height": snappedf(floor_y - apex, 0.1),
		"airtime": snappedf(float(air) / Engine.physics_ticks_per_second, 0.01),
		"camera": snappedf(camera.offset.x, 0.1),
		"run_distance": snappedf(player.global_position.x - start_x, 0.1),
		"coyote": float(player.call("coyote_window")),
	}))
	quit()


func _press(action: StringName, pressed: bool) -> void:
	var event := InputEventAction.new()
	event.action = action
	event.pressed = pressed
	Input.parse_input_event(event)
