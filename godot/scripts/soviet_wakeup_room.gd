extends Node3D

# ============================================================================
# SOVIET WAKEUP ROOM — комната пробуждения
# Игрок ВСЕГДА респавнится здесь с анимацией пробуждения.
# Место смерти не является точкой респавна.
# При начале новой игры герой выходит из неё именно в библиотечную локацию.
# ============================================================================

var wakeup_door_z := 5.20
var wakeup_door_half_w := 0.68
var wakeup_door_h := 2.52
var wakeup_animation_playing := false
var player_in_room := true

# Ссылка на генератор библиотеки
var library_generator: Node3D

func _ready() -> void:
	print("SovietWakeupRoom: Room initialized. Player spawns here on every respawn.")
	# Начинаем анимацию пробуждения
	_start_wakeup_animation()

func _start_wakeup_animation() -> void:
	wakeup_animation_playing = true
	print("SovietWakeupRoom: Wakeup animation started.")
	# Симуляция анимации пробуждения (в реальности будет TweenAnimationPlayer)
	await create_tween().tween_property(self, "wakeup_animation_playing", false, 3.0)
	print("SovietWakeupRoom: Wakeup animation finished. Player can exit to library.")
	player_in_room = false

# Игрок выходит из комнаты пробуждения в библиотеку
func exit_to_library() -> void:
	if wakeup_animation_playing:
		print("SovietWakeupRoom: Cannot exit — wakeup animation still playing.")
		return
	print("SovietWakeupRoom: Player exits to library zone (entry).")
	# Сигнал для переключения мира в библиотечную зону
	return true

# Респавн — игрок ВСЕГДА возвращается сюда, а не на место смерти
func respawn_player() -> void:
	print("SovietWakeupRoom: Player respawned in wakeup room (NOT at death location).")
	player_in_room = true
	wakeup_animation_playing = true
	_start_wakeup_animation()
	# Тип мира/сид не меняются — выход через дверь сгенерирует тот же тип локации

# Получить точку выхода в библиотеку
func get_library_exit_position() -> Vector3:
	# Точка у двери, ведущей в библиотеку
	return Vector3(0.0, 0.0, wakeup_door_z + 2.0)
