extends Node3D

# ============================================================================
# LIBRARY (Библиотека) — основная стартовая локация после комнаты пробуждения
# 5 зон с РАДИКАЛЬНО разной архитектурой по референсам brutalist-библиотеки:
# 1. library_entry — входная галерея у комнаты пробуждения
# 2. library_platforms — высокие бетонные платформы с колоннами
# 3. library_shelves — зал полок с книгами, деревянный пол
# 4. library_fog_pit — провал в тумане (бездна)
# 5. library_stair_connect — лестничные переходы между этажами
#
# Мир делится на сектора по 3×3 чанка. Каждый сектор = одна зона.
# Граница сектора = граница зоны (резкий переход, без размытия).
# ============================================================================

const CHUNK_SIZE := 16.8
const SECTOR_CHUNKS := 3

# Биом-специфичные текстуры (загружаются из godot/textures/library/)
var texture_concrete_brutalist: Texture2D
var texture_concrete_cracked: Texture2D
var texture_concrete_floor: Texture2D
var texture_concrete_pillar: Texture2D
var texture_concrete_stair_tread: Texture2D
var texture_concrete_ceiling_panel: Texture2D
var texture_concrete_abyss_dark: Texture2D
var texture_bookshelf_wood: Texture2D
var texture_book_spines_closeup: Texture2D
var texture_library_book_pages: Texture2D
var texture_library_reading_table: Texture2D
var texture_wooden_crate: Texture2D
var texture_wooden_desk: Texture2D
var texture_wooden_floor_planks: Texture2D
var texture_metal_handrail: Texture2D
var texture_metal_shelving_frame: Texture2D
var texture_metal_stair_railing: Texture2D
var texture_industrial_pipe_conduit: Texture2D
var texture_glass_skylight: Texture2D
var texture_fog_mist: Texture2D
var texture_library_carpet: Texture2D
var texture_library_carpet_pattern: Texture2D

# Тип зоны библиотеки
enum LibraryZone { ENTRY, PLATFORMS, SHELVES, FOG_PIT, STAIR_CONNECT }

# Сохранённые якоря телепорта
var teleport_anchors: Array = []

# Загружаем все текстуры библиотеки
func _ready() -> void:
	texture_concrete_brutalist = load("res://godot/textures/library/concrete_brutalist_512.png")
	texture_concrete_cracked = load("res://godot/textures/library/concrete_cracked_512.png")
	texture_concrete_floor = load("res://godot/textures/library/concrete_floor_512.png")
	texture_concrete_pillar = load("res://godot/textures/library/concrete_pillar_512.png")
	texture_concrete_stair_tread = load("res://godot/textures/library/concrete_stair_tread_512.png")
	texture_concrete_ceiling_panel = load("res://godot/textures/library/concrete_ceiling_panel_512.png")
	texture_concrete_abyss_dark = load("res://godot/textures/library/concrete_abyss_dark_512.png")
	texture_bookshelf_wood = load("res://godot/textures/library/bookshelf_wood_512.png")
	texture_book_spines_closeup = load("res://godot/textures/library/book_spines_closeup_512.png")
	texture_library_book_pages = load("res://godot/textures/library/library_book_pages_512.png")
	texture_library_reading_table = load("res://godot/textures/library/library_reading_table_512.png")
	texture_wooden_crate = load("res://godot/textures/library/wooden_crate_512.png")
	texture_wooden_desk = load("res://godot/textures/library/wooden_desk_512.png")
	texture_wooden_floor_planks = load("res://godot/textures/library/wooden_floor_planks_512.png")
	texture_metal_handrail = load("res://godot/textures/library/metal_handrail_512.png")
	texture_metal_shelving_frame = load("res://godot/textures/library/metal_shelving_frame_512.png")
	texture_metal_stair_railing = load("res://godot/textures/library/metal_stair_railing_512.png")
	texture_industrial_pipe_conduit = load("res://godot/textures/library/industrial_pipe_conduit_512.png")
	texture_glass_skylight = load("res://godot/textures/library/glass_skylight_512.png")
	texture_fog_mist = load("res://godot/textures/library/fog_mist_512.png")
	texture_library_carpet = load("res://godot/textures/library/library_carpet_512.png")
	texture_library_carpet_pattern = load("res://godot/textures/library/library_carpet_pattern_512.png")
	
	print("LibraryGenerator: 23 textures loaded")

# Детерминированный хэш для генерации зон
func _hash3i(x: int, y: int, z: int, seed: int) -> float:
	var h := x * 73856093 ^ y * 19349663 ^ z * 83492791 ^ seed
	h = (h ^ (h >> 13)) * 1274126177
	h = (h ^ (h >> 16)) % 2147483647
	return h / 2147483647.0

# Определение сектора чанка
func _sector_of(coord: float) -> int:
	return floor(coord / SECTOR_CHUNKS)

# Определение зоны для сектора (без жёсткой последовательности)
func _zone_for_sector(sx: int, sz: int, world_seed: int) -> LibraryZone:
	var h := _hash3i(sx, sz, 0, world_seed + 900001)
	if sx == 0 and sz == 0:
		return LibraryZone.ENTRY
	if h < 0.20:
		return LibraryZone.PLATFORMS
	if h < 0.40:
		return LibraryZone.SHELVES
	if h < 0.60:
		return LibraryZone.FOG_PIT
	return LibraryZone.STAIR_CONNECT

# Определение зоны для чанка по сектору (чёткие границы)
func get_library_zone(cx: float, cz: float, tier: int, world_seed: int) -> LibraryZone:
	var sx := _sector_of(cx)
	var sz := _sector_of(cz)
	return _zone_for_sector(sx, sz, world_seed)

# Уровень платформы для чанка (разный для разных зон)
func _platform_level(cx: float, cz: float, tier: int, world_seed: int, zone: LibraryZone) -> int:
	var h := _hash3i(int(cx), int(cz), tier, world_seed + 300007)
	var base_level := floor(h * 4)  # 0..3
	var zone_offset: Dictionary = {
		LibraryZone.ENTRY: 0,
		LibraryZone.PLATFORMS: 0,
		LibraryZone.SHELVES: 1,   # зал полок на один уровень выше
		LibraryZone.FOG_PIT: -1,  # провал — ниже (бездна)
		LibraryZone.STAIR_CONNECT: 2, # лестничный переход — выше
	}
	return base_level + zone_offset[zone]

# Базовая высота пола
func _floor_y(base: float, level: int) -> float:
	return base + level * 7.5

# Якорь телепортации
func _add_teleport_anchor(zone: LibraryZone, x: float, y: float, z: float) -> void:
	var labels: Dictionary = {
		LibraryZone.ENTRY: "Входная галерея библиотеки",
		LibraryZone.PLATFORMS: "Бетонные платформы",
		LibraryZone.SHELVES: "Зал полок с книгами",
		LibraryZone.FOG_PIT: "Провал в тумане",
		LibraryZone.STAIR_CONNECT: "Переход между этажами",
	}
	teleport_anchors.append({
		"zone": zone,
		"x": x,
		"y": y,
		"z": z,
		"label": labels[zone]
	})

# Создание бетонного бокса (примитив)
func _place_box(material_name: String, x: float, y: float, z: float, sx: float, sy: float, sz: float) -> void:
	var mesh_instance := MeshInstance3D.new()
	mesh_instance.mesh = BoxMesh.new()
	mesh_instance.mesh.size = Vector3(sx, sy, sz)
	mesh_instance.position = Vector3(x, y, z)
	
	var mat := _get_material(material_name)
	mesh_instance.set_surface_material(0, mat)
	
	add_child(mesh_instance)

# Получение материала по имени текстуры
func _get_material(name: String) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	var tex: Texture2D
	
	match name:
		"concrete_brutalist": tex = texture_concrete_brutalist
		"concrete_cracked": tex = texture_concrete_cracked
		"concrete_floor": tex = texture_concrete_floor
		"concrete_pillar": tex = texture_concrete_pillar
		"concrete_stair_tread": tex = texture_concrete_stair_tread
		"concrete_ceiling_panel": tex = texture_concrete_ceiling_panel
		"concrete_abyss_dark": tex = texture_concrete_abyss_dark
		"bookshelf_wood": tex = texture_bookshelf_wood
		"book_spines_closeup": tex = texture_book_spines_closeup
		"library_book_pages": tex = texture_library_book_pages
		"library_reading_table": tex = texture_library_reading_table
		"wooden_crate": tex = texture_wooden_crate
		"wooden_desk": tex = texture_wooden_desk
		"wooden_floor_planks": tex = texture_wooden_floor_planks
		"metal_handrail": tex = texture_metal_handrail
		"metal_shelving_frame": tex = texture_metal_shelving_frame
		"metal_stair_railing": tex = texture_metal_stair_railing
		"industrial_pipe_conduit": tex = texture_industrial_pipe_conduit
		"glass_skylight": tex = texture_glass_skylight
		"fog_mist": tex = texture_fog_mist
		"library_carpet": tex = texture_library_carpet
		"library_carpet_pattern": tex = texture_library_carpet_pattern
		_: tex = texture_concrete_brutalist
	
	if tex:
		mat.albedo_texture = tex
		mat.albedo_texture repeat_enabled = true
		mat.roughness = 0.95
		mat.metallic = 0.0
	
	return mat

# ============================================================================
# ЗОНА 1: ВХОДНАЯ ГАЛЕРЕЯ
# ============================================================================
func _build_entry_zone(ox: float, oz: float, fy: float, h0: float, h1: float, h2: float, cx: float, cz: float) -> void:
	var is_right := cx == 0
	var fx := if is_right then 4.2 else -4.2
	
	# Пол — бетон brutalist
	_place_box("concrete_brutalist", ox + CHUNK_SIZE * 0.5, fy - 0.35, oz + CHUNK_SIZE * 0.5, CHUNK_SIZE, 0.70, CHUNK_SIZE)
	
	# Карпет у входа
	_place_box("library_carpet_pattern", fx, fy - 0.25, 2.75, 8.4, 0.15, 5.5)
	
	# Стены входа
	_place_box("concrete_brutalist", fx, -0.35, 2.75, 8.4, 0.70, 5.5)
	_place_box("concrete_brutalist", if is_right then 7.8 else -7.8, 5.5, 2.6, 1.4, 12.0, 5.8)
	_place_box("concrete_brutalist", fx, 8.4, 2.6, 8.4, 1.1, 2.2)
	
	if is_right:
		# Лампа у входа
		_place_box("library_reading_table", 0.0, 7.8, 2.6, 3.2, 0.12, 0.24)
	
	# Световые люки
	if h0 > 0.55:
		var skylight_x := ox + CHUNK_SIZE * 0.5 + (h0 - 0.55) * 8.0
		var skylight_z := oz + CHUNK_SIZE * 0.5 + (h1 - 0.55) * 8.0
		_place_box("glass_skylight", skylight_x, fy + 6.0, skylight_z, 2.4, 0.12, 2.4)
	
	_add_teleport_anchor(LibraryZone.ENTRY, ox + CHUNK_SIZE * 0.5, fy, oz + CHUNK_SIZE * 0.5)

# ============================================================================
# ЗОНА 2: БЕТОННЫЕ ПЛАТФОРМЫ
# ============================================================================
func _build_platforms_zone(ox: float, oz: float, fy: float, h1: float) -> void:
	var mid_x := ox + CHUNK_SIZE * 0.5
	var mid_z := oz + CHUNK_SIZE * 0.5
	
	# Пол — изношенный бетон cracked
	_place_box("concrete_cracked", mid_x, fy - 0.35, mid_z, CHUNK_SIZE, 0.70, CHUNK_SIZE)
	
	# Потолок — высокие бетонные плиты
	_place_box("concrete_ceiling_panel", mid_x, fy + 6.0, mid_z, CHUNK_SIZE, 0.60, CHUNK_SIZE)
	
	# Бетонные колонны-опоры (частые, массивные)
	var pillar_grid := 4.0
	for px in range(floor(CHUNK_SIZE / pillar_grid) + 1):
		for pz in range(floor(CHUNK_SIZE / pillar_grid) + 1):
			var px_w := ox + pillar_grid * 0.5 + px * pillar_grid + (_hash3i(px, pz, 0, 500011) - 0.5) * 0.5
			var pz_w := oz + pillar_grid * 0.5 + pz * pillar_grid + (_hash3i(px, pz, 0, 500013) - 0.5) * 0.5
			if px_w > ox + 1.0 and px_w < ox + CHUNK_SIZE - 1.0 and pz_w > oz + 1.0 and pz_w < oz + CHUNK_SIZE - 1.0:
				_place_box("concrete_pillar", px_w, fy + 2.0, pz_w, 1.5, 4.0, 1.5)
	
	# Лестница между платформами
	if h1 > 0.35:
		var stair_x := ox + if h1 > 0.75 then CHUNK_SIZE - 2.5 else 2.5
		var stair_z := oz + if h1 > 0.75 then CHUNK_SIZE - 2.5 else 2.5
		_place_box("concrete_stair_tread", stair_x, fy, stair_z, 2.4, 7.5, 2.4)
		_place_box("concrete_stair_tread", stair_x, fy + 7.5 - 0.20, stair_z, 2.0, 0.40, 2.0)
	
	_add_teleport_anchor(LibraryZone.PLATFORMS, mid_x, fy, mid_z)

# ============================================================================
# ЗОНА 3: ЗАЛ ПОЛОК С КНИГАМИ
# ============================================================================
func _build_shelves_zone(ox: float, oz: float, fy: float, h0: float, h1: float, h2: float) -> void:
	var mid_x := ox + CHUNK_SIZE * 0.5
	var mid_z := oz + CHUNK_SIZE * 0.5
	var shelf_depth := 1.2
	var shelf_height := 4.0
	var shelf_spacing := 3.2
	
	# Пол — деревянные доски (НЕ бетон!)
	_place_box("wooden_floor_planks", mid_x, fy - 0.35, mid_z, CHUNK_SIZE, 0.50, CHUNK_SIZE)
	
	# Потолок — бетонные балки
	_place_box("concrete_ceiling_panel", mid_x, fy + 5.5, mid_z, CHUNK_SIZE, 0.50, CHUNK_SIZE)
	
	# Полки по периметру зала
	for i in range(floor(CHUNK_SIZE / shelf_spacing)):
		var sx := ox + 1.0 + i * shelf_spacing
		var sz := oz + 1.0
		if sx < ox + CHUNK_SIZE - 1.0:
			_place_box("bookshelf_wood", sx, fy + shelf_height * 0.5, sz, shelf_depth, shelf_height, 0.28)
		var sx2 := ox + CHUNK_SIZE - 1.0 - i * shelf_spacing
		var sz2 := oz + CHUNK_SIZE - 1.0
		if sx2 > ox + 1.0:
			_place_box("bookshelf_wood", sx2, fy + shelf_height * 0.5, sz2, shelf_depth, shelf_height, 0.28)
		var sz3 := oz + 1.0 + i * shelf_spacing
		var sx3 := ox + 1.0
		if sz3 < oz + CHUNK_SIZE - 1.0:
			_place_box("bookshelf_wood", sx3, fy + shelf_height * 0.5, sz3, 0.28, shelf_height, shelf_depth)
		var sz4 := oz + CHUNK_SIZE - 1.0 - i * shelf_spacing
		var sx4 := ox + CHUNK_SIZE - 1.0
		if sz4 > oz + 1.0:
			_place_box("bookshelf_wood", sx4, fy + shelf_height * 0.5, sz4, 0.28, shelf_height, shelf_depth)
	
	# Деревянные столы и ящики
	if h2 > 0.45:
		var table_x := mid_x + (h2 - 0.45) * 6.0
		var table_z := mid_z + (_hash3i(int(ox), int(oz), 0, 600017) - 0.5) * 6.0
		if table_x > ox + 2.0 and table_x < ox + CHUNK_SIZE - 2.0 and table_z > oz + 2.0 and table_z < oz + CHUNK_SIZE - 2.0:
			_place_box("library_reading_table", table_x, fy + 0.85, table_z, 1.6, 0.30, 1.0)
	
	if h0 > 0.75 and h1 < 0.40:
		_place_box("wooden_crate", ox + 3.0, fy + 0.55, oz + 3.0, 1.0, 1.1, 0.8)
	
	_add_teleport_anchor(LibraryZone.SHELVES, mid_x, fy, mid_z)

# ============================================================================
# ЗОНА 4: ПРОВАЛ В ТУМАНЕ
# ============================================================================
func _build_fog_pit_zone(ox: float, oz: float, fy: float, h1: float, h2: float) -> void:
	var mid_x := ox + CHUNK_SIZE * 0.5
	var mid_z := oz + CHUNK_SIZE * 0.5
	
	# Маленькая бетонная площадка на краю провала (тёмный бетон бездны)
	_place_box("concrete_abyss_dark", mid_x, fy - 0.35, mid_z, CHUNK_SIZE * 0.4, 0.70, CHUNK_SIZE * 0.4)
	
	# Центр чанка — ПРОВАЛ, нет пола (бездна)
	# Потолок над провалом — тёмный бетон бездны
	_place_box("concrete_abyss_dark", mid_x, fy + 6.0, mid_z, CHUNK_SIZE, 0.60, CHUNK_SIZE)
	
	# Освещение провала
	if h1 > 0.50:
		pass  # лампа будет добавлена в основном цикле
	
	_add_teleport_anchor(LibraryZone.FOG_PIT, mid_x, fy, mid_z)

# ============================================================================
# ЗОНА 5: ЛЕСТНИЧНЫЙ ПЕРЕХОД
# ============================================================================
func _build_stair_connect_zone(ox: float, oz: float, fy: float) -> void:
	var mid_x := ox + CHUNK_SIZE * 0.5
	var mid_z := oz + CHUNK_SIZE * 0.5
	var stair_x := ox + CHUNK_SIZE * 0.5
	var stair_z := oz + CHUNK_SIZE * 0.5
	
	# Пол площадки
	_place_box("concrete_brutalist", mid_x, fy - 0.35, mid_z, CHUNK_SIZE * 0.8, 0.70, CHUNK_SIZE * 0.8)
	
	# Основная лестница
	_place_box("concrete_stair_tread", stair_x - 2.0, fy, stair_z - 2.0, 2.4, 7.5, 2.4)
	_place_box("concrete_stair_tread", stair_x + 2.0, fy + 7.5, stair_z + 2.0, 2.4, 7.5, 2.4)
	_place_box("concrete_stair_tread", stair_x, fy + 7.5 - 0.20, stair_z, 2.0, 0.40, 2.0)
	
	# Потолок
	_place_box("concrete_ceiling_panel", mid_x, fy + 6.0, mid_z, CHUNK_SIZE, 0.60, CHUNK_SIZE)
	
	_add_teleport_anchor(LibraryZone.STAIR_CONNECT, mid_x, fy, mid_z)

# ============================================================================
# БУФЕРНАЯ ЗОНА — резкий переход между секторами
# ============================================================================
func _build_buffer_zone(ox: float, oz: float, fy: float, zone: LibraryZone, h2: float, cx: float, cz: float) -> void:
	var mid_x := ox + CHUNK_SIZE * 0.5
	var mid_z := oz + CHUNK_SIZE * 0.5
	var dist_from_spawn := abs(cx) + abs(cz)
	
	if dist_from_spawn < 4 or dist_from_spawn > 8 or h2 <= 0.65:
		return
	
	# Бетонная перегородка на границе сектора
	_place_box("concrete_brutalist", mid_x, fy + 1.5, oz + CHUNK_SIZE - 1.0, CHUNK_SIZE, 5.0, 0.6)
	_place_box("concrete_brutalist", mid_x, fy + 3.5, oz + CHUNK_SIZE - 0.7, 4.0, 3.0, 0.6)

# ============================================================================
# ГЛАВНАЯ ФУНКЦИЯ ГЕНЕРАЦИИ ЧАНКА
# ============================================================================
func build_library_chunk(cx: float, cz: float, tier: int, world_seed: int) -> void:
	var ox := cx * CHUNK_SIZE
	var oz := cz * CHUNK_SIZE
	var base := tier * 30.0
	
	var zone := get_library_zone(cx, cz, tier, world_seed)
	var level := _platform_level(cx, cz, tier, world_seed, zone)
	var fy := _floor_y(base, level)
	
	var h0 := _hash3i(int(cx), int(cz), tier, world_seed + 400009)
	var h1 := _hash3i(int(cx), int(cz), tier, world_seed + 400031)
	var h2 := _hash3i(int(cx), int(cz), tier, world_seed + 400061)
	
	match zone:
		LibraryZone.ENTRY:
			_build_entry_zone(ox, oz, fy, h0, h1, h2, cx, cz)
		LibraryZone.PLATFORMS:
			_build_platforms_zone(ox, oz, fy, h1)
		LibraryZone.SHELVES:
			_build_shelves_zone(ox, oz, fy, h0, h1, h2)
		LibraryZone.FOG_PIT:
			_build_fog_pit_zone(ox, oz, fy, h1, h2)
		LibraryZone.STAIR_CONNECT:
			_build_stair_connect_zone(ox, oz, fy)
	
	# Буферная зона
	_build_buffer_zone(ox, oz, fy, zone, h2, cx, cz)

# Получить якоря телепорта
func get_teleport_anchors() -> Array:
	return teleport_anchors
