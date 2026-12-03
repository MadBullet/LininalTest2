extends Node3D

# ============================================================================
# WORLD GENERATOR — generación мира библиотеки
# pickThemeForSeed всегда возвращает 'library' — новые миры не генерируют отключённые биомы
# Otras локации (atrium, sluice, stairwell) отключены, но не удалены
# ============================================================================

var library_generator: LibraryGenerator
var wakeup_room: SovietWakeupRoom

func _ready() -> void:
	print("WorldGenerator: World theme forced to 'library'")
	print("WorldGenerator: Other biomes (atrium, sluice, stairwell) disabled but not deleted")
	
	# Получаем ссылки на дочерние узлы через родителя (Main)
	var main := get_parent()
	library_generator = main.get_node("LibraryGenerator")
	wakeup_room = main.get_node("SovietWakeupRoom")
	
	# Находим игрока
	player = get_tree().get_first_node_in_group("player")
	if player:
		# Игрок всегда респавнится в комнате пробуждения
		wakeup_room.respawn_player()
	
	# Генерируем начальные чанки вокруг спавна
	_generate_starting_chunks()

var world_seed: int = 12345
var current_theme: String = "library"  # Всегда 'library'
var player: Node3D

# Настройки биомов
const BIOME_SUBZONE_COORDS: Dictionary = {
	"library_entry": Vector3(0, 0, 0),
	"library_platforms": Vector3(50, 0, 50),
	"library_shelves": Vector3(100, 0, 100),
	"library_fog_pit": Vector3(150, 0, 150),
	"library_stair_connect": Vector3(200, 0, 200)
}

func _ready() -> void:
	print("WorldGenerator: World theme forced to 'library'")
	print("WorldGenerator: Other biomes (atrium, sluice, stairwell) disabled but not deleted")
	
	# Находим игрока
	player = get_tree().get_first_node_in_group("player")
	if player:
		# Игрок всегда респавнится в комнате пробуждения
		wakeup_room.respawn_player()
	
	# Генерируем начальные чанки вокруг спавна
	_generate_starting_chunks()

# pickThemeForSeed всегда возвращает 'library'
func pick_theme_for_seed(seed: int) -> String:
	return "library"

# Генерация чанка библиотеки
func generate_chunk(cx: int, cz: int, tier: int) -> void:
	library_generator.build_library_chunk(cx, cz, tier, world_seed)

# Генерация начальных чанков вокруг спавна
func _generate_starting_chunks() -> void:
	for cx in range(-2, 3):
		for cz in range(-2, 3):
			generate_chunk(cx, cz, 0)

# Получить тему мира (всегда library)
func get_world_theme() -> String:
	return current_theme

# Респавн игрока — всегда в комнате пробуждения
func respawn_player() -> void:
	print("WorldGenerator: Player respawns in Soviet Wakeup Room (NOT at death location).")
	wakeup_room.respawn_player()
	# Тип мира/сид не меняются

# Выход из комнаты пробуждения в библиотеку
func exit_wakeup_room_to_library() -> void:
	wakeup_room.exit_to_library()

# Телепорт между зонами библиотеки
func teleport_to_zone(zone_name: String) -> void:
	var anchors := library_generator.get_teleport_anchors()
	for anchor in anchors:
		if anchor["label"] == zone_name:
			if player:
				player.global_position = Vector3(anchor["x"], anchor["y"], anchor["z"])
				print("WorldGenerator: Player teleported to ", zone_name)
			return
