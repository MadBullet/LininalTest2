extends Node3D

# ============================================================================
# MAIN — escena principal del juego
# Inicializa WorldGenerator, F4Menu, y conecta al jugador
# ============================================================================

@onready var world_generator: WorldGenerator = $WorldGenerator
@onready var f4_menu: CanvasLayer = $F4Menu
@onready var player: CharacterBody3D = $Player

func _ready() -> void:
	print("=== Liminal Library Dream — Godot Port ===")
	print("World theme: ", world_generator.get_world_theme())
	print("Library textures loaded: 23 PNG files")
	print("Zones: Entry, Platforms, Shelves, Fog Pit, Stair Connect")
	print("Soviet Wakeup Room: Player always respawns here")
	print("")
	
	# Configurar referencia del generador de biblioteca en el menú F4
	f4_menu.library_generator = $LibraryGenerator
	
	# Agrupar al jugador
	player.add_to_group("player")
	
	# Generar chunks iniciales
	world_generator.generate_chunk(0, 0, 0)
	world_generator.generate_chunk(1, 0, 0)
	world_generator.generate_chunk(-1, 0, 0)
	world_generator.generate_chunk(0, 1, 0)
	world_generator.generate_chunk(0, -1, 0)
	
	print("Main: Game ready. Press F4 to open library teleport menu.")

func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.keycode == KEY_F4:
		f4_menu.toggle_menu()
