# Liminal Library Dream v2.0.0-alpha.4 — Текстуры библиотеки в игре

## 1. 24 сгенерированные текстуры библиотеки теперь отображаются в игре
Все PNG текстуры (512×512, seamless) из `public/textures/library/` загружаются при старте и применяются к соответствующим элементам библиотечного биома:

- **Бетон:** concrete_brutalist, concrete_cracked, concrete_floor, concrete_pillar, concrete_stair_tread, concrete_ceiling_panel, concrete_abyss_dark
- **Дерево:** bookshelf_wood, book_spines_closeup, library_book_pages, library_reading_table, wooden_crate, wooden_desk, wooden_floor_planks
- **Металл:** metal_handrail, metal_shelving_frame, metal_stair_railing, industrial_pipe_conduit
- **Стекло/туман/ковёр:** glass_skylight, fog_mist, library_carpet, library_carpet_pattern

Каждая зона использует свои текстуры:
- Входная галерея — бетон brutalist + стеклянные люки
- Платформы — бетон brutalist, бетонные колонны, бетонные ступени
- Зал полок — деревянные полки, книги, столы, ящики
- Провал в тумане — темный бетон бездны
- Лестничный переход — бетонные ступени, бетон brutalist

## 2. 5 зон библиотеки с чётким зонированием (из v2.0.0-alpha.3)
- library_entry — входная галерея у комнаты пробуждения
- library_platforms — бетонные платформы с колоннами
- library_shelves — зал полок с книгами, деревянные столы и ящики
- library_fog_pit — провал в тумане между этажами
- library_stair_connect — лестничные переходы между этажами

## 3. Телепорт между зонами в меню F4
- Секция "Телепортация между зонами библиотеки" с 5 кнопками

## 4. Комната пробуждения сохранена
- Игрок всегда респавнится в комнате пробуждения с анимацией пробуждения.
- При начале новой игры герой выходит из комнаты пробуждения именно в библиотечную локацию.
- Место смерти не является точкой респавна; тип мира/сид не меняются после смерти.
