extends CharacterBody3D

# ============================================================================
# PLAYER — игрок
# Группа "player" используется для телепорта через F4 меню
# ============================================================================

var speed := 5.0
var jump_velocity := 4.5
var mouse_sensitivity := 0.002

func _ready() -> void:
	add_to_group("player")
	print("Player: Added to 'player' group. Respawns in Soviet Wakeup Room.")

func _input(event: InputEvent) -> void:
	if event is InputEventMouseMotion:
		rotate_y(-event.relative.x * mouse_sensitivity)
		rotate_x(clamp(rotation_degrees.x + -event.relative.y * mouse_sensitivity * 50, -89, 89))

func _physics_process(delta: float) -> void:
	var input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
	var direction := (transform.basis * Vector3(input_dir.x, 0, input_dir.y)).normalized()
	
	if is_on_floor() and Input.is_action_just_pressed("ui_accept"):
		velocity.y = jump_velocity
	
	velocity.x = direction.x * speed
	velocity.z = direction.z * speed
	move_and_slide()
