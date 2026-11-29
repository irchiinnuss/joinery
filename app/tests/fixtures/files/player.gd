extends CharacterBody3D
## Moves the yard worker.

const SPEED := 4.5
@export var jump_height: float = 1.2

func _physics_process(delta: float) -> void:
	var input := Input.get_vector("left", "right", "forward", "back")
	if input.length() > 0.0:
		velocity.x = input.x * SPEED  # walk
	move_and_slide()
