extends CanvasLayer

# ============================================================================
# МЕНЮ F4 — единственная кнопка телепорта в библиотеку + 5 кнопок зон
# Убраны кнопки архива/атриума/шлюзов/подъезда
# ============================================================================

@onready var menu_panel: PanelContainer = $MenuPanel
@onready var library_btn: Button = $MenuPanel/VBoxContainer/LibraryBtn
@onready var zone_entry_btn: Button = $MenuPanel/VBoxContainer/ZoneEntryBtn
@onready var zone_platforms_btn: Button = $MenuPanel/VBoxContainer/ZonePlatformsBtn
@onready var zone_shelves_btn: Button = $MenuPanel/VBoxContainer/ZoneShelvesBtn
@onready var zone_fog_btn: Button = $MenuPanel/VBoxContainer/ZoneFogBtn
@onready var zone_stair_btn: Button = $MenuPanel/VBoxContainer/ZoneStairBtn
@onready var close_btn: Button = $MenuPanel/VBoxContainer/CloseBtn

var library_generator: Node3D
var is_open := false

func _ready() -> void:
	menu_panel.visible = false
	
	# Кнопка телепорта в библиотеку (общий вход)
	library_btn.pressed.connect(_on_library_teleport)
	library_btn.text = "Телепорт в библиотеку (вход)"
	
	# 5 кнопок телепортации между зонами библиотеки
	zone_entry_btn.pressed.connect(func(): _on_zone_teleport("entry"))
	zone_entry_btn.text = "Зона: Входная галерея"
	
	zone_platforms_btn.pressed.connect(func(): _on_zone_teleport("platforms"))
	zone_platforms_btn.text = "Зона: Бетонные платформы"
	
	zone_shelves_btn.pressed.connect(func(): _on_zone_teleport("shelves"))
	zone_shelves_btn.text = "Зона: Зал полок с книгами"
	
	zone_fog_btn.pressed.connect(func(): _on_zone_teleport("fog_pit"))
	zone_fog_btn.text = "Зона: Провал в тумане"
	
	zone_stair_btn.pressed.connect(func(): _on_zone_teleport("stair_connect"))
	zone_stair_btn.text = "Зона: Лестничный переход"
	
	close_btn.pressed.connect(close_menu)
	close_btn.text = "Закрыть (F4)"
	
	print("F4 Menu: Initialized. Library teleport + 5 zone buttons.")

func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.keycode == KEY_F4:
		toggle_menu()

func toggle_menu() -> void:
	is_open = not is_open
	menu_panel.visible = is_open
	if is_open:
		get_tree().paused = true
	else:
		get_tree().paused = false

func close_menu() -> void:
	is_open = false
	menu_panel.visible = false
	get_tree().paused = false

func _on_library_teleport() -> void:
	print("F4 Menu: Teleport to library entry zone.")
	close_menu()
	# Телепорт игрока в зону входа библиотеки
	var player := get_tree().get_first_node_in_group("player")
	if player:
		player.global_position = Vector3(0.0, 0.0, 0.0)  # точка входа библиотеки

func _on_zone_teleport(zone_name: String) -> void:
	print("F4 Menu: Teleport to zone: ", zone_name)
	close_menu()
	# Телепорт игрока в указанную зону библиотеки
	var player := get_tree().get_first_node_in_group("player")
	if player:
		var anchors := library_generator.get_teleport_anchors()
		for anchor in anchors:
			if anchor["label"] == zone_name or str(anchor["zone"]) == zone_name:
				player.global_position = Vector3(anchor["x"], anchor["y"], anchor["z"])
				return
		# Fallback — центр зоны
		print("F4 Menu: No anchor found for zone ", zone_name)
