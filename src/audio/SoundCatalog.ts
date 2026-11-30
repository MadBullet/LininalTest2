export type SoundCategoryId =
  | 'ambient'
  | 'ambient_desolation'
  | 'ambient_atrium'
  | 'ambient_sluice'
  | 'ambient_stairwell'
  | 'env_creak'
  | 'env_whisper'
  | 'walk_wood'
  | 'walk_stone'
  | 'wallrun_vert'
  | 'wallrun_horiz'
  | 'jump'
  | 'springboard'
  | 'springboard_forward'
  | 'land'
  | 'roll'
  | 'slide'
  | 'mantle'
  | 'flashlight'
  | 'freefall'
  | 'presence_whisper'
  | 'presence_breath'
  | 'presence_steps'
  | 'presence_retreat'
  | 'presence_dread';

export interface SoundVariantDef {
  id: string;
  label: string;
  desc: string;
  files: string[];
}

export interface SoundCategoryDef {
  id: SoundCategoryId;
  group: 'main' | 'presence';
  title: string;
  subtitle: string;
  isLoop?: boolean;
  defaultVariant: string;
  variants: SoundVariantDef[];
}

export const SOUND_CATALOG: SoundCategoryDef[] = [
  // ===========================================================================
  // ОСНОВНЫЕ ЗВУКИ ЗАЛА И ДВИЖЕНИЯ (1 – 13)
  // ===========================================================================
  {
    id: 'ambient',
    group: 'main',
    title: '1. Основной эмбиент зала',
    subtitle: 'Постоянная фоновая атмосфера архива (по умолчанию: И; на выбор: И, Ж, Е, Д)',
    isLoop: true,
    defaultVariant: 'amb_scp_dread',
    variants: [
      {
        id: 'amb_scp_dread',
        label: 'Вариант И — Тягучая атмосфера забытого сна (The Dread) [По умолчанию]',
        desc: 'Медленный меланхолично-жуткий эмбиент глубокого погружения в архив',
        files: ['audio/amb_scp_dread.ogg'],
      },
      {
        id: 'amb_scp_860',
        label: 'Вариант Ж — Сюрреалистичный деревянный лабиринт (860-1)',
        desc: 'Холодная туманная атмосфера бесконечного потустороннего архива',
        files: ['audio/amb_scp_860.ogg'],
      },
      {
        id: 'amb_house_corridor',
        label: 'Вариант Е — Протяжный гул пустых коридоров (Corridor)',
        desc: 'Приглушённый тревожный резонанс длинных тёмных проходов',
        files: ['audio/amb_house_corridor.ogg'],
      },
      {
        id: 'amb_house_room',
        label: 'Вариант Д — Глухая тишина старого зала (House Room)',
        desc: 'Живой давящий комнатный тон пустого заброшенного здания',
        files: ['audio/amb_house_room.ogg'],
      },
    ],
  },
  {
    id: 'ambient_desolation',
    group: 'main',
    title: '1Б. Эмбиент Зоны опустения (бетонные руины)',
    subtitle: 'Фоновая атмосфера для заброшенных бетонных стеллажей — плавно сменяет основной эмбиент при входе в Зону опустения',
    isLoop: true,
    defaultVariant: 'desol_house_corridor',
    variants: [
      {
        id: 'desol_house_corridor',
        label: 'Вариант А — Пустой бетонный коридор (Corridor) [По умолчанию]',
        desc: 'Холодный гулкий резонанс давно покинутых бетонных пролётов и пустоты',
        files: ['audio/amb_house_corridor.ogg'],
      },
      {
        id: 'desol_cold_draft',
        label: 'Вариант Б — Сквозняк среди осыпающегося пепла (Cold Draft)',
        desc: 'Тихое продувание холодного воздуха сквозь трещины бетона и провалы',
        files: ['audio/amb_cold_draft.ogg'],
      },
      {
        id: 'desol_scp_860',
        label: 'Вариант В — Застывший туман руин (860-1)',
        desc: 'Отстранённая сюрреалистичная атмосфера мёртвого архива',
        files: ['audio/amb_scp_860.ogg'],
      },
      {
        id: 'desol_scp_trench',
        label: 'Вариант Г — Глубокая шахта забвения (Trench)',
        desc: 'Низкий давящий акустический фон разломов и пустых пропастей',
        files: ['audio/amb_scp_trench.ogg'],
      },
      {
        id: 'desol_house_room',
        label: 'Вариант Д — Мёртвая тишина бетонного бункера (House Room)',
        desc: 'Сухой глухой комнатный тон безжизненного помещения',
        files: ['audio/amb_house_room.ogg'],
      },
    ],
  },
  {
    id: 'ambient_atrium',
    group: 'main',
    title: '1В. Эмбиент локации: Светлый Мега-Атриум',
    subtitle: 'Высокий воздушный гул гигантских бетонных галерей и кессонных сводов (2 варианта)',
    isLoop: true,
    defaultVariant: 'atrium_cold_draft',
    variants: [
      {
        id: 'atrium_cold_draft',
        label: 'Вариант А — Холодный сквозняк мега-атриума (Cold Draft) [По умолчанию]',
        desc: 'Просторный воздушный резонанс гигантских бетонных пролётов',
        files: ['audio/amb_cold_draft.ogg'],
      },
      {
        id: 'atrium_scp_860',
        label: 'Вариант Б — Сюрреалистичный светлый лабиринт (860-1)',
        desc: 'Призрачная спокойная атмосфера застывшего пространства и бассейна',
        files: ['audio/amb_scp_860.ogg'],
      },
    ],
  },
  {
    id: 'ambient_sluice',
    group: 'main',
    title: '1Г. Эмбиент локации: Затопленные Шлюзы',
    subtitle: 'Глубокий сырой гул подводных коллекторов и Чёрной Сферы Монолита (2 варианта)',
    isLoop: true,
    defaultVariant: 'sluice_trench',
    variants: [
      {
        id: 'sluice_trench',
        label: 'Вариант А — Глубина затопленного шлюза (Trench) [По умолчанию]',
        desc: 'Сырой низкочастотный гул подводных переборок и тёмной воды',
        files: ['audio/amb_scp_trench.ogg'],
      },
      {
        id: 'sluice_dread',
        label: 'Вариант Б — Гнетущая тишина Монолита (Dread)',
        desc: 'Холодный резонанс вокруг Чёрной Сферы в затопленном зале',
        files: ['audio/amb_dread.ogg'],
      },
    ],
  },
  {
    id: 'ambient_stairwell',
    group: 'main',
    title: '1Д. Эмбиент локации: Подъезд №37',
    subtitle: 'Мрачный глухой тон облезлых советских панельных подъездов и лестничных пролётов (2 варианта)',
    isLoop: true,
    defaultVariant: 'stairwell_corridor',
    variants: [
      {
        id: 'stairwell_corridor',
        label: 'Вариант А — Эхо пустой лестничной клетки (Corridor) [По умолчанию]',
        desc: 'Тревожный протяжный гул бесконечных советских подъездов',
        files: ['audio/amb_house_corridor.ogg'],
      },
      {
        id: 'stairwell_room',
        label: 'Вариант Б — Глухая тишина за дверью №37 (House Room)',
        desc: 'Плотный давящий комнатный тон старой панельки в сумерках',
        files: ['audio/amb_house_room.ogg'],
      },
    ],
  },
  {
    id: 'env_creak',
    group: 'main',
    title: '2. Окружение: скрип стеллажей вдали (3D)',
    subtitle: 'Реальные 3D-точки скрипа в пространстве вокруг игрока (по умолчанию: В)',
    defaultVariant: 'creak_archive_door',
    variants: [
      {
        id: 'creak_kenney',
        label: 'Вариант А — Короткий сухой скрип полок (Kenney)',
        desc: 'Естественное потрескивание старых деревянных стоек под весом книг',
        files: ['audio/env_creak_1.ogg', 'audio/env_creak_2.ogg', 'audio/env_creak_3.ogg'],
      },
      {
        id: 'creak_heavy_tree',
        label: 'Вариант Б — Тяжёлый стон массива дерева',
        desc: 'Глубокий протяжный скрип проседающих колонн в глубине зала',
        files: ['audio/env_tree_creak.ogg'],
      },
      {
        id: 'creak_archive_door',
        label: 'Вариант В — Скрип половиц в соседних рядах [По умолчанию]',
        desc: 'Живая запись деревянного настила с 3D-привязкой к полкам зала',
        files: ['audio/presence_floor_creak1.wav', 'audio/presence_floor_creak2.wav'],
      },
    ],
  },
  {
    id: 'env_whisper',
    group: 'main',
    title: '3. Окружение: чистый шелест страниц и книг (3D)',
    subtitle: 'Пространственный 3D-шелест бумаги в конкретной точке зала (по умолчанию: А)',
    defaultVariant: 'pages_clean',
    variants: [
      {
        id: 'pages_clean',
        label: 'Вариант А — Чистый шелест страниц (Foley) [По умолчанию]',
        desc: 'Живые записи перелистывания книг в 3D-координатах соседних стеллажей',
        files: [
          'audio/page_turn_real.wav',
          'audio/env_book_flip1.ogg',
          'audio/env_book_flip2.ogg',
          'audio/env_book_flip3.ogg',
          'audio/env_note_rustle.wav',
        ],
      },
      {
        id: 'books_tactile',
        label: 'Вариант Б — Движение фолиантов на полках',
        desc: 'Тихое открывание, закрывание и сдвиг тяжёлых томов в соседнем ряду',
        files: [
          'audio/book_open.ogg',
          'audio/book_close.ogg',
          'audio/book_place_1.ogg',
          'audio/book_place_2.ogg',
        ],
      },
      {
        id: 'paper_soft',
        label: 'Вариант В — Мягкий шорох старой бумаги',
        desc: 'Деликатное шуршание сухих архивных листов на сквозняке',
        files: ['audio/paper_rustle_real.mp3', 'audio/page_turn_real.wav', 'audio/env_note_rustle.wav'],
      },
      {
        id: 'whisper_organic',
        label: 'Вариант Г — Тихий далёкий шёпот в зале',
        desc: 'Органическая запись шёпота в глубине архива',
        files: ['audio/pw_clean_reverb_1.ogg'],
      },
    ],
  },
  {
    id: 'walk_wood',
    group: 'main',
    title: '4. Ходьба и спринт — Дерево (верх стеллажей)',
    subtitle: 'Шаги по дубовым крышкам стеллажей (по умолчанию: А)',
    defaultVariant: 'wood_kenney',
    variants: [
      {
        id: 'wood_kenney',
        label: 'Вариант А — Сухие доски стеллажа (Kenney Wood) [По умолчанию]',
        desc: 'Чёткие записанные шаги подошвы по сухому деревянному настилу (5 сэмплов)',
        files: [
          'audio/step_wood_k0.ogg',
          'audio/step_wood_k1.ogg',
          'audio/step_wood_k2.ogg',
          'audio/step_wood_k3.ogg',
          'audio/step_wood_k4.ogg',
        ],
      },
      {
        id: 'wood_survive',
        label: 'Вариант Б — Плотный шаг по старому полу (SurviveFPS)',
        desc: 'Глубокая реалистичная поступь обуви по массивному дереву',
        files: ['audio/step_wood_survive.ogg'],
      },
      {
        id: 'wood_rpg',
        label: 'Вариант В — Приглушённая мягкая поступь (RPG)',
        desc: 'Мягкие аккуратные шаги по пыльной деревянной поверхности (4 сэмпла)',
        files: ['audio/step_rpg_0.ogg', 'audio/step_rpg_1.ogg', 'audio/step_rpg_2.ogg', 'audio/step_rpg_3.ogg'],
      },
    ],
  },
  {
    id: 'walk_stone',
    group: 'main',
    title: '5. Ходьба и спринт — Камень и Бетон (балкон и Зона Опустения)',
    subtitle: 'Шаги по камню и растрескавшемуся бетону (по умолчанию: В)',
    defaultVariant: 'stone_kenney',
    variants: [
      {
        id: 'stone_fantozzi',
        label: 'Вариант А — Каменная плита (Fantozzi Stone)',
        desc: 'Детальная запись левой и правой ноги по твёрдому камню (4 сэмпла)',
        files: [
          'audio/step_stone_fL1.ogg',
          'audio/step_stone_fR1.ogg',
          'audio/step_stone_fL2.ogg',
          'audio/step_stone_fR2.ogg',
        ],
      },
      {
        id: 'stone_heavy_wav',
        label: 'Вариант Б — Гулкий монолитный мрамор (Concrete WAV)',
        desc: 'Объёмные шаги с естественным каменным откликом зала (4 WAV сэмпла)',
        files: [
          'audio/step_conc_w1.wav',
          'audio/step_conc_w2.wav',
          'audio/step_conc_w3.wav',
          'audio/step_conc_w4.wav',
        ],
      },
      {
        id: 'stone_kenney',
        label: 'Вариант В — Короткий сухой камень (Kenney Concrete) [По умолчанию]',
        desc: 'Сухой аккуратный цокот подошвы по гладкому камню (4 сэмпла)',
        files: [
          'audio/step_conc_k0.ogg',
          'audio/step_conc_k1.ogg',
          'audio/step_conc_k2.ogg',
          'audio/step_conc_k3.ogg',
        ],
      },
    ],
  },
  {
    id: 'wallrun_vert',
    group: 'main',
    title: '6. Вертикальный бег по стене (отталкивание)',
    subtitle: 'Серия силовых толчков ногой вверх по торцу стеллажа (по умолчанию: Б)',
    defaultVariant: 'vwall_med',
    variants: [
      {
        id: 'vwall_plank',
        label: 'Вариант А — Упругий толчок о деревянный щит (Plank)',
        desc: 'Резонирующий удар подошвы по корпусу стеллажа с лёгким шорохом одежды',
        files: ['audio/wood_plank_0.ogg', 'audio/wood_plank_1.ogg', 'audio/wood_plank_2.ogg', 'audio/cloth_2.ogg'],
      },
      {
        id: 'vwall_med',
        label: 'Вариант Б — Короткий плотный упор по дереву (Wood Medium) [По умолчанию]',
        desc: 'Сухие собранные толчки кроссовок по деревянной стойке без лишнего гула',
        files: ['audio/wood_med_0.ogg', 'audio/wood_med_1.ogg', 'audio/wood_med_2.ogg'],
      },
      {
        id: 'vwall_heavy',
        label: 'Вариант В — Тяжёлый силовой забег (Wood Heavy)',
        desc: 'Массивные акцентированные удары ногами при подъёме вверх',
        files: ['audio/wood_heavy_0.ogg', 'audio/wood_heavy_1.ogg', 'audio/step_wood_k1.ogg'],
      },
    ],
  },
  {
    id: 'wallrun_horiz',
    group: 'main',
    title: '7. Горизонтальный бег по стене (по дуге)',
    subtitle: 'Быстрые касания ног при паркурном пробеге вдоль боковины (по умолчанию: А)',
    defaultVariant: 'hwall_light',
    variants: [
      {
        id: 'hwall_light',
        label: 'Вариант А — Хлёсткие касания стоек (Wood Light + Step) [По умолчанию]',
        desc: 'Лёгкий динамичный ритм касаний деревянных рёбер стеллажа на скорости',
        files: ['audio/wood_light_0.ogg', 'audio/wood_light_1.ogg', 'audio/wood_light_2.ogg', 'audio/step_wood_k0.ogg'],
      },
      {
        id: 'hwall_muffled',
        label: 'Вариант Б — Мягкий бег по корешкам и полкам (Carpet + Wood)',
        desc: 'Приглушённое трение подошвы вдоль плотных рядов книг',
        files: ['audio/step_carpet_0.ogg', 'audio/step_carpet_1.ogg', 'audio/step_wood_k2.ogg'],
      },
      {
        id: 'hwall_rpg',
        label: 'Вариант В — Быстрый паркурный шаг (RPG + Cloth)',
        desc: 'Плотные частые шаги в сочетании с движением куртки/одежды',
        files: ['audio/step_rpg_0.ogg', 'audio/step_rpg_2.ogg', 'audio/cloth_2.ogg'],
      },
    ],
  },
  {
    id: 'jump',
    group: 'main',
    title: '8. Прыжок и отскок от стены',
    subtitle: 'Отталкивание от поверхности при прыжке (по умолчанию: Б)',
    defaultVariant: 'jump_soft',
    variants: [
      {
        id: 'jump_cloth',
        label: 'Вариант А — Толчок подошвой + шорох одежды',
        desc: 'Естественный паркурный рывок без резких свистов',
        files: ['audio/cloth_2.ogg', 'audio/soft_med_0.ogg'],
      },
      {
        id: 'jump_soft',
        label: 'Вариант Б — Упругий мягкий толчок (Soft Push) [По умолчанию]',
        desc: 'Короткий собранный звук отрыва ног от крышки полки',
        files: ['audio/soft_med_0.ogg', 'audio/soft_med_1.ogg'],
      },
      {
        id: 'jump_air',
        label: 'Вариант В — Резкий прыжок с рассечением воздуха',
        desc: 'Ощутимый воздушный импульс при длинном прыжке через проём',
        files: ['audio/swing_air.ogg', 'audio/soft_med_1.ogg'],
      },
    ],
  },
  {
    id: 'springboard',
    group: 'main',
    title: '8Б. Отскок вверх от препятствия (Пробел)',
    subtitle: 'Звук высокого отталкивания вверх от низкой поверхности при удержании Пробела (по умолчанию: Б)',
    defaultVariant: 'spring_soft',
    variants: [
      { id: 'spring_cloth', label: 'Вариант А — Толчок и шорох одежды',
        desc: 'Короткий удар подошвы и движение одежды.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/cloth_2.ogg'] },
      { id: 'spring_soft', label: 'Вариант Б — Мягкий упругий толчок [По умолчанию]',
        desc: 'Чёткий шаг с мягким акцентом отрыва.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/soft_med_0.ogg'] },
      { id: 'spring_air', label: 'Вариант В — Толчок с рассечением воздуха',
        desc: 'Акцентированный шаг с коротким воздушным взмахом.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/swing_air.ogg'] },
    ],
  },
  {
    id: 'springboard_forward',
    group: 'main',
    title: '8В. Отскок вперёд от препятствия (E — дальний прыжок)',
    subtitle: 'Звук мощного толчка вперёд с низкой поверхности при зажатии E (по умолчанию: А)',
    defaultVariant: 'fwd_vault_whoosh',
    variants: [
      {
        id: 'fwd_vault_whoosh',
        label: 'Вариант А — Паркурный упор + рывок воздуха (Vault Whoosh) [По умолчанию]',
        desc: 'Резкий контакт с поверхностью, толчок перчаткой и мощное рассечение воздуха вперёд.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/mantle_grip_leather1.ogg', 'audio/swing_air.ogg'],
      },
      {
        id: 'fwd_cloth_dash',
        label: 'Вариант Б — Хлёсткий толчок и взмах одежды (Cloth Dash)',
        desc: 'Быстрый толчок от опоры с длинным шорохом ткани и упругим рывком.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/cloth_long.ogg', 'audio/soft_med_1.ogg'],
      },
      {
        id: 'fwd_heavy_lunge',
        label: 'Вариант В — Плотный толчок + порыв ветра (Heavy Lunge)',
        desc: 'Увесистый импульс от препятствия и стремительный поток воздуха в полёте.',
        files: ['audio/wood_light_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/soft_heavy_0.ogg', 'audio/slide_air_whoosh.wav'],
      },
    ],
  },
  {
    id: 'land',
    group: 'main',
    title: '9. Приземление и амортизирующий присед',
    subtitle: 'Касание поверхности с учётом высоты падения (по умолчанию: В)',
    defaultVariant: 'land_wood_firm',
    variants: [
      {
        id: 'land_parkour',
        label: 'Вариант А — Паркурное гашение коленями (Soft Heavy + Cloth)',
        desc: 'Двойной удар стоп о полку и мягкая амортизация одеждой при глубоком приседе',
        files: ['audio/soft_heavy_0.ogg', 'audio/soft_heavy_1.ogg', 'audio/cloth_1.ogg'],
      },
      {
        id: 'land_body',
        label: 'Вариант Б — Тяжёлое весомое приземление (Body Impact)',
        desc: 'Плотный ощутимый удар всего веса тела после высокого прыжка',
        files: ['audio/imp_body.ogg', 'audio/cloth_belt.ogg'],
      },
      {
        id: 'land_wood_firm',
        label: 'Вариант В — Жёсткий деревянный отклик полки [По умолчанию]',
        desc: 'Отчётливый удар каблуков по пустотелому верху книжного шкафа',
        files: ['audio/wood_heavy_0.ogg', 'audio/wood_plank_0.ogg', 'audio/cloth_2.ogg'],
      },
    ],
  },
  {
    id: 'roll',
    group: 'main',
    title: '9Б. Перекат при приземлении (Ctrl / C)',
    subtitle: 'Мягкий паркурный кувырок через плечо для гашения падения (по умолчанию: А)',
    defaultVariant: 'roll_parkour_tuck',
    variants: [
      {
        id: 'roll_parkour_tuck',
        label: 'Вариант А — Паркурный перекат с шорохом одежды [По умолчанию]',
        desc: 'Касание поверхности, плотный перекат через плечо и протяжный шорох ткани.',
        files: ['audio/wood_med_0.ogg', 'audio/step_conc_k0.ogg', 'audio/step_stone_fL1.ogg', 'audio/sand_walk_1.ogg', 'audio/mantle_drop_leather.ogg', 'audio/cloth_long.ogg'],
      },
      {
        id: 'roll_soft_tumble',
        label: 'Вариант Б — Мягкий приглушённый кувырок (Soft Tumble)',
        desc: 'Сглаженный амортизирующий удар с лёгким шелестом плаща и воздуха.',
        files: ['audio/soft_med_0.ogg', 'audio/cloth_2.ogg', 'audio/slide_rush_cloth.wav'],
      },
      {
        id: 'roll_heavy_shoulder',
        label: 'Вариант В — Плотный силовой перекат через плечо',
        desc: 'Весомое приземление с отчётливым перекатом корпуса и хрустом ремней.',
        files: ['audio/imp_body.ogg', 'audio/cloth_belt.ogg', 'audio/cloth_1.ogg'],
      },
    ],
  },
  {
    id: 'slide',
    group: 'main',
    title: '10. Подкат во время спринта (Ctrl / C)',
    subtitle: 'Реальные записи скольжения подошв и дерева (по умолчанию: А)',
    defaultVariant: 'slide_sole_skid',
    variants: [
      {
        id: 'slide_sole_skid',
        label: 'Вариант А — Скольжение подошв по пыльным доскам [По умолчанию]',
        desc: 'Живая запись протяжного трения обуви по деревянному полу с упругим входом',
        files: ['audio/slide_sole_drag1.wav', 'audio/slide_sole_drag2.wav', 'audio/slide_sole_drag3.wav', 'audio/wood_light_1.ogg'],
      },
      {
        id: 'slide_wood_glide',
        label: 'Вариант Б — Гладкий деревянный накат (Wood Friction)',
        desc: 'Естественное скольжение по лакированному дубу с мягким затуханием скорости',
        files: ['audio/slide_wood_friction1.wav', 'audio/slide_wood_friction2.wav', 'audio/slide_sole_drag2.wav'],
      },
      {
        id: 'slide_kinetic_rush',
        label: 'Вариант В — Хлёсткий паркурный рывок с воздухом',
        desc: 'Резкий скоростной влёт в низкий подкат с рассечением воздуха и трением куртки',
        files: ['audio/slide_air_whoosh.wav', 'audio/slide_rush_cloth.wav', 'audio/slide_sole_drag1.wav'],
      },
      {
        id: 'slide_grit_brake',
        label: 'Вариант Г — Жёсткое торможение по каменной пыли',
        desc: 'Плотный шершавый скрежет подошвы при резком гашении спринта',
        files: ['audio/slide_stone_grind.wav', 'audio/slide_sole_drag3.wav'],
      },
    ],
  },
  {
    id: 'mantle',
    group: 'main',
    title: '11. Зацеп руками за карниз (Mantle)',
    subtitle: 'Хват ладонями за край полки и подтягивание (по умолчанию: В)',
    defaultVariant: 'mantle_quiet',
    variants: [
      {
        id: 'mantle_wood_cloth',
        label: 'Вариант А — Сухой хват за карниз + подтягивание',
        desc: 'Касание ладонями дерева и естественный шорох одежды при подъёме корпуса',
        files: ['audio/wood_light_0.ogg', 'audio/wood_light_2.ogg', 'audio/cloth_1.ogg'],
      },
      {
        id: 'mantle_plank_belt',
        label: 'Вариант Б — Упор в деревянную полку с экипировкой',
        desc: 'Чуть более выраженный стук по полке и натяжение ткани',
        files: ['audio/wood_med_1.ogg', 'audio/cloth_belt.ogg'],
      },
      {
        id: 'mantle_quiet',
        label: 'Вариант В — Тихий аккуратный перехват [По умолчанию]',
        desc: 'Деликатный негромкий контакт рук с сухим дубом',
        files: ['audio/step_carpet_0.ogg', 'audio/cloth_2.ogg'],
      },
      {
        id: 'mantle_leather_grip',
        label: 'Вариант Г — Плотный кожаный хват ладонями',
        desc: 'Тактильный звук сцепления ладоней с ребром полки и выход наверх',
        files: ['audio/mantle_grip_leather1.ogg', 'audio/mantle_drop_leather.ogg', 'audio/mantle_stairs_1.ogg'],
      },
      {
        id: 'mantle_fast_vault',
        label: 'Вариант Д — Энергичный паркурный рывок наверх',
        desc: 'Короткий упор ногой о доску и быстрый рывок корпуса через край',
        files: ['audio/mantle_wood_step.wav', 'audio/slide_rush_cloth.wav'],
      },
      {
        id: 'mantle_oak_stairs',
        label: 'Вариант Е — Глухая дубовая ступень без лишнего шороха',
        desc: 'Два коротких деревянных акцента рук и колена при подъёме на стеллаж',
        files: ['audio/mantle_stairs_1.ogg', 'audio/mantle_stairs_2.ogg'],
      },
    ],
  },
  {
    id: 'flashlight',
    group: 'main',
    title: '12. Фонарик — включение и выключение',
    subtitle: 'Механический щелчок кнопки карманного фонаря (по умолчанию: А)',
    defaultVariant: 'flash_real_click',
    variants: [
      {
        id: 'flash_real_click',
        label: 'Вариант А — Настоящая кнопка фонарика (Glair WAV) [По умолчанию]',
        desc: 'Записанный щелчок прорезиненной торцевой кнопки фонаря',
        files: ['audio/flash_glair.wav'],
      },
      {
        id: 'flash_tactical',
        label: 'Вариант Б — Металлический тумблер (Tactical Click)',
        desc: 'Чёткий металлический фиксатор при включении и глухой возврат при выключении',
        files: ['audio/flash_tactical_on.ogg', 'audio/flash_tactical_off.ogg'],
      },
      {
        id: 'flash_kenney_switch',
        label: 'Вариант В — Короткий сухой микропереключатель (Switch)',
        desc: 'Мгновенный аккуратный двухтонный клик без послезвучия',
        files: ['audio/flash_switch_on.wav', 'audio/flash_switch_off.wav'],
      },
    ],
  },
  {
    id: 'freefall',
    group: 'main',
    title: '13. Смертельное падение с большой высоты',
    subtitle: 'Одобренный вариант В + 5 реальных записей падения (по умолчанию: В)',
    defaultVariant: 'fall_body_heavy',
    variants: [
      {
        id: 'fall_sinkhole_plunge',
        label: 'Вариант А — Провал в глубокую шахту + удар тела (Sinkhole)',
        desc: 'Настоящая запись срыва в вертикальный колодец и тяжёлого падения на дно',
        files: ['audio/fall_sinkhole_loop.ogg', 'audio/fall_sinkhole_impact.ogg', 'audio/imp_scp_bodyfall.ogg'],
      },
      {
        id: 'fall_void_bone',
        label: 'Вариант Б — Пустотный ветер + жёсткий перелом (Bone Snap)',
        desc: 'Холодный свист пустоты и резкий фатальный удар тела с хрустом',
        files: ['audio/fall_void_loop.ogg', 'audio/imp_scp_bodyfall.ogg', 'audio/imp_scp_damage5.ogg', 'audio/imp_bone_snap.ogg'],
      },
      {
        id: 'fall_body_heavy',
        label: 'Вариант В — Холодная тяга + жёсткий удар (Heavy) [По умолчанию]',
        desc: 'Одобренный базовый вариант: порыв ветра и плотный удар о дерево',
        files: ['audio/amb_cold_draft.ogg', 'audio/imp_body.ogg', 'audio/wood_heavy_1.ogg'],
      },
      {
        id: 'fall_trench_slam',
        label: 'Вариант Г — Воздушный туннель + глухой удар о настил (Slam)',
        desc: 'Нарастающий поток воздуха в шахте и тяжёлое столкновение с полками',
        files: ['audio/fall_vent_rush.ogg', 'audio/imp_pd_slam.ogg', 'audio/imp_living_drop.wav'],
      },
      {
        id: 'fall_dark_echo',
        label: 'Вариант Д — Затягивающий гул + раскатистое эхо удара',
        desc: 'Глубокий затягивающий поток падения и гулкий удар, разносящийся по сводам',
        files: ['audio/fall_absorbing_rush.ogg', 'audio/imp_wood_echo_bang.mp3', 'audio/imp_scp_damage1.ogg'],
      },
      {
        id: 'fall_abrupt_cut',
        label: 'Вариант Е — Резкий срыв воздуха + сухой обрыв сна',
        desc: 'Хлёсткий порыв ветра и мгновенный сухой удар с затухающим гулом в темноте',
        files: ['audio/fall_house_woosh.ogg', 'audio/imp_bodydrop1.wav', 'audio/imp_bodydrop3.wav', 'audio/imp_pd_rumble.ogg'],
      },
    ],
  },

  // ===========================================================================
  // ОТДЕЛЬНЫЙ КАТАЛОГ СИСТЕМЫ ПРИСУТСТВИЯ (П1 – П5, честное 3D, по 1 чистому звуку)
  // ===========================================================================
  {
    id: 'presence_whisper',
    group: 'presence',
    title: 'П1. Присутствие: чистый 3D-шёпот из-за угла стеллажа',
    subtitle: 'Только естественный человеческий шёпот без искажающей обработки (макс. лёгкий реверб, 1 звук на пункт)',
    defaultVariant: 'pw_clean_reverb',
    variants: [
      {
        id: 'pw_clean_dry',
        label: 'Вариант А — Чистый сухой шёпот у полки (Studio Dry)',
        desc: 'Студийная запись тихого человеческого шёпота без обработки — только честный 3D-объём зала',
        files: ['audio/pw_clean_dry_1.ogg'],
      },
      {
        id: 'pw_clean_reverb',
        label: 'Вариант Б — Чистый живой шёпот с лёгким эхом зала [По умолчанию]',
        desc: 'Естественный тихий шёпот без искажений с мягкой пространственной реверберацией',
        files: ['audio/pw_clean_reverb_1.ogg'],
      },
      {
        id: 'pw_short_syllable_1',
        label: 'Вариант В — Короткий осторожный шёпот-выдох I',
        desc: 'Одиночный неразборчивый тихий слог за соседним стеллажом без эффектов',
        files: ['audio/pw_scpcb_short_0.ogg'],
      },
      {
        id: 'pw_short_syllable_2',
        label: 'Вариант Г — Короткий осторожный шёпот-выдох II',
        desc: 'Одиночный едва слышный шёпот за книжным рядом без искажений',
        files: ['audio/pw_scpcb_short_3.ogg'],
      },
      {
        id: 'pw_soft_air_whisper',
        label: 'Вариант Д — Мягкий воздушный шёпот в полумраке',
        desc: 'Чистая запись приглушённого шепчущего дыхания с естественным откликом свода',
        files: ['audio/pw_clean_soft_2.ogg'],
      },
    ],
  },
  {
    id: 'presence_breath',
    group: 'presence',
    title: 'П2. Присутствие: дыхание за спиной (разделено по одному звуку)',
    subtitle: 'Каждый пункт содержит ровно одну запись дыхания в честном 3D (по умолчанию: А)',
    defaultVariant: 'pb_close_exhale',
    variants: [
      {
        id: 'pb_close_exhale',
        label: 'Вариант А — Осторожный живой выдох за плечом [По умолчанию]',
        desc: 'Одиночная чистая запись тихого человеческого выдоха без обработки',
        files: ['audio/presence_breath_close.wav'],
      },
      {
        id: 'pb_quiet_inhale_d1',
        label: 'Вариант Б — Короткий затаённый вдох в темноте',
        desc: 'Одиночный сдержанный вдох позади игрока (запись D-1)',
        files: ['audio/pres_breath_d1.ogg'],
      },
      {
        id: 'pb_quiet_exhale_d2',
        label: 'Вариант В — Тихий прерывистый выдох',
        desc: 'Одиночный короткий выдох на границе слышимости (запись D-2)',
        files: ['audio/pres_breath_d2.ogg'],
      },
      {
        id: 'pb_studio_male',
        label: 'Вариант Г — Ровное глубокое мужское дыхание (Studio)',
        desc: 'Чистая студийная запись спокойного дыхания в тишине архива',
        files: ['audio/pb_studio_male.ogg'],
      },
      {
        id: 'pb_studio_female',
        label: 'Вариант Д — Тихое осторожное женское дыхание (Studio)',
        desc: 'Чистая студийная запись мягкого дыхания без эффектов',
        files: ['audio/pb_studio_female.ogg'],
      },
      {
        id: 'pb_hollow_sigh',
        label: 'Вариант Е — Холодный протяжный вздох с эхом свода',
        desc: 'Одиночный глубокий выдох в высоком пустом помещении',
        files: ['audio/pres_breath_hollow.ogg'],
      },
      {
        id: 'pb_distant_breather',
        label: 'Вариант Ж — Далёкое глухое дыхание меж рядов',
        desc: 'Одиночная приглушённая запись дыхания через ряд полок',
        files: ['audio/presence_breather_far.wav'],
      },
    ],
  },
  {
    id: 'presence_steps',
    group: 'presence',
    title: 'П3. Присутствие: чужие шаги в соседнем ряду (3D)',
    subtitle: 'Несинхронная поступь параллельно вашему движению (по умолчанию: Б)',
    defaultVariant: 'ps_scp_entity',
    variants: [
      {
        id: 'ps_wood_stalk',
        label: 'Вариант А — Тихая поступь по деревянному настилу',
        desc: 'Записанные неспешные шаги по старым доскам в соседнем проходе',
        files: ['audio/presence_step_wood1.ogg', 'audio/presence_step_wood2.ogg', 'audio/presence_step_wood3.ogg'],
      },
      {
        id: 'ps_scp_entity',
        label: 'Вариант Б — Мягкие крадущиеся шаги за полками [По умолчанию]',
        desc: 'Едва уловимые осторожные касания пола (4 сэмпла)',
        files: ['audio/pres_step_scp1.ogg', 'audio/pres_step_scp2.ogg', 'audio/pres_step_scp3.ogg', 'audio/pres_step_scp4.ogg'],
      },
      {
        id: 'ps_house_creak_step',
        label: 'Вариант В — Одиночный шаг со скрипом половицы',
        desc: 'Чередование глухого шага и проседающей деревянной доски',
        files: ['audio/pres_step_house.ogg', 'audio/pres_creak_house.ogg'],
      },
      {
        id: 'ps_hollow_echo_step',
        label: 'Вариант Г — Гулкая тяжёлая поступь в глубине зала',
        desc: 'Отчётливые размеренные шаги с глубоким архивным откликом',
        files: ['audio/pres_step_pd1.ogg', 'audio/pres_step_pd2.ogg', 'audio/pres_step_pd3.ogg'],
      },
    ],
  },
  {
    id: 'presence_retreat',
    group: 'presence',
    title: 'П4. Присутствие: шорох ускользающего марева',
    subtitle: 'Звук в 3D-точке угла, когда искажённый силуэт ускользает от взгляда (по умолчанию: А)',
    defaultVariant: 'pr_372_rustle',
    variants: [
      {
        id: 'pr_372_rustle',
        label: 'Вариант А — Стремительный шорох на краю зрения (372 Rustle) [По умолчанию]',
        desc: 'Запись быстрого ускользающего движения за углом стеллажа',
        files: ['audio/pres_372_rustle0.ogg', 'audio/pres_372_rustle1.ogg', 'audio/pres_372_rustle2.ogg'],
      },
      {
        id: 'pr_darkness_retract',
        label: 'Вариант Б — Мягкое втягивание тени в темноту',
        desc: 'Глухой воздушный шорох исчезающего за полкой силуэта',
        files: ['audio/pres_darkness_in.ogg', 'audio/pres_darkness_out.ogg'],
      },
      {
        id: 'pr_floor_cloth',
        label: 'Вариант В — Короткий скрип доски и движение ткани',
        desc: 'Реалистичный быстрый шаг назад за деревянную стойку',
        files: ['audio/presence_floor_creak2.wav', 'audio/cloth_2.ogg'],
      },
      {
        id: 'pr_pages_shift',
        label: 'Вариант Г — Задетые фолианты и сорвавшиеся листы',
        desc: 'Будто кто-то отшатнулся от угла, задев стопку старых книг',
        files: ['audio/pres_page_flip3.mp3', 'audio/pres_page_flip4.mp3'],
      },
    ],
  },
  {
    id: 'presence_dread',
    group: 'presence',
    title: 'П5. Присутствие: нарастание тревоги рядом с сущностью',
    subtitle: 'Реальная запись без синтезатора — звучит тихо только когда за вами наблюдают (по умолчанию: А)',
    defaultVariant: 'pd_real_heartbeat',
    variants: [
      {
        id: 'pd_real_heartbeat',
        label: 'Вариант А — Живое глухое сердцебиение [По умолчанию]',
        desc: 'Настоящая запись приглушённого пульса без синтезированных частот',
        files: ['audio/pres_heart_scp.ogg'],
      },
      {
        id: 'pd_room_lowdrone',
        label: 'Вариант Б — Записанный низкий гул давящей комнаты (Low Drone)',
        desc: 'Аутентичная запись низкого акустического давления пустого зала',
        files: ['audio/pres_dread_lowdrone.ogg'],
      },
      {
        id: 'pd_room_pulsing',
        label: 'Вариант В — Глухая записанная пульсация воздуха (Pulsing)',
        desc: 'Тяжёлое мерное колебание воздуха, нарастающее при чужом взгляде',
        files: ['audio/pres_dread_pulsing.ogg'],
      },
      {
        id: 'pd_pocket_rumble',
        label: 'Вариант Г — Далёкая утробная дрожь сводов (Rumble)',
        desc: 'Приглушённый низкий рокот далёких книжных ярусов',
        files: ['audio/pres_dread_rumble.ogg'],
      },
      {
        id: 'pd_silent',
        label: 'Вариант Д — Выключено (только пространственные 3D-звуки)',
        desc: 'Полностью убирает фоновый звук тревоги, оставляя только 3D-звуки вокруг полок',
        files: [],
      },
    ],
  },
];
