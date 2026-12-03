export type WorldBiomeTheme = 'library' | 'atrium' | 'sluice' | 'stairwell';

export const WORLD_BIOME_THEMES: readonly WorldBiomeTheme[] = [
  'library',
];

export interface WorldThemePalette {
  id: WorldBiomeTheme;
  titleRu: string;
  subtitleRu: string;
  shortLabelRu: string;
  /** Calibrated sRGB hex colors so voidSphere, shader fog, and VolumetricFog match 1:1 */
  fogNearHex: string;
  fogHorizonHex: string;
  fogAbyssHex: string;
  skyTopHex: string;
  fogDensity: number;
  /** Hemisphere ambient lighting (sRGB hex) */
  hemiSkyHex: string;
  hemiGroundHex: string;
  hemiIntensity: number;
  /** Unshadowed overhead directional skylight */
  zenithHex: string;
  zenithIntensity: number;
  /** Local practical lamp color & intensity multiplier */
  lampColor: string;
  lampIntensityScale: number;
  /** Tone mapping exposure & bloom */
  exposure: number;
  bloomStrength: number;
  /** Realistic, restrained water palette (linear RGB, low luminosity so water never glows white!) */
  waterShallow: [number, number, number];
  waterDeep: [number, number, number];
  waterFoam: [number, number, number];
  /** Underwater screen tint when player eyes submerge */
  underwaterTint: [number, number, number];
  /** Dominant surface palette tint applied to architecture */
  architectureTint: string;
  trimTint: string;
  /** True when the whole layer uses concrete/plaster architectural base instead of wooden archive */
  concreteBase: boolean;
}

export const WORLD_THEME_PALETTES: Record<WorldBiomeTheme, WorldThemePalette> = {
  library: {
    id: 'library',
    titleRu: 'ЛИМИНАЛЬНАЯ БИБЛИОТЕКА',
    subtitleRu: 'Бетонные платформы, полки с книгами и провалы в тумане между этажами',
    shortLabelRu: 'Библиотека',
    fogNearHex: '#1a1a18',
    fogHorizonHex: '#2a2a26',
    fogAbyssHex: '#0e0e0c',
    skyTopHex: '#141412',
    fogDensity: 0.022,
    hemiSkyHex: '#8a8a82',
    hemiGroundHex: '#5a5a54',
    hemiIntensity: 0.45,
    zenithHex: '#d4d0c0',
    zenithIntensity: 0.35,
    lampColor: '#e8c890',
    lampIntensityScale: 1.1,
    exposure: 0.95,
    bloomStrength: 0.12,
    waterShallow: [0.05, 0.05, 0.06],
    waterDeep: [0.02, 0.02, 0.025],
    waterFoam: [0.18, 0.18, 0.20],
    underwaterTint: [0.06, 0.06, 0.08],
    architectureTint: '#8a8a82',
    trimTint: '#6a6a62',
    concreteBase: true,
  },
  atrium: {
    id: 'atrium',
    titleRu: 'СВЕТЛЫЙ МЕГА-АТРИУМ',
    subtitleRu: 'Колоссальные бетонные галереи под светящимися кессонами и осколки обычного мира',
    shortLabelRu: 'Мега-Атриум (бассейн / офис)',
    fogNearHex: '#302c26',
    fogHorizonHex: '#22201c',
    fogAbyssHex: '#0d0c0a',
    skyTopHex: '#282520',
    fogDensity: 0.0185,
    hemiSkyHex: '#d4cab6',
    hemiGroundHex: '#4c463d',
    hemiIntensity: 0.56,
    zenithHex: '#efe2c6',
    zenithIntensity: 0.55,
    lampColor: '#f3e1b8',
    lampIntensityScale: 0.88,
    exposure: 0.98,
    bloomStrength: 0.17,
    waterShallow: [0.07, 0.28, 0.34],
    waterDeep: [0.016, 0.095, 0.125],
    waterFoam: [0.26, 0.42, 0.46],
    underwaterTint: [0.08, 0.34, 0.42],
    architectureTint: '#aba498',
    trimTint: '#847e73',
    concreteBase: true,
  },
  sluice: {
    id: 'sluice',
    titleRu: 'ЗАТОПЛЕННЫЕ ШЛЮЗЫ',
    subtitleRu: 'Сырые бруталистские коллекторы, холодный свет сверху, каналы и Чёрная Сфера',
    shortLabelRu: 'Затопленные Шлюзы (Монолит)',
    fogNearHex: '#10161a',
    fogHorizonHex: '#0b1014',
    fogAbyssHex: '#040608',
    skyTopHex: '#0d1318',
    fogDensity: 0.0195,
    hemiSkyHex: '#7e93a4',
    hemiGroundHex: '#20262a',
    hemiIntensity: 0.42,
    zenithHex: '#a8bfd2',
    zenithIntensity: 0.48,
    lampColor: '#a8c6dc',
    lampIntensityScale: 0.82,
    exposure: 0.95,
    bloomStrength: 0.15,
    waterShallow: [0.042, 0.072, 0.088],
    waterDeep: [0.010, 0.020, 0.026],
    waterFoam: [0.16, 0.21, 0.24],
    underwaterTint: [0.05, 0.12, 0.16],
    architectureTint: '#6e7578',
    trimTint: '#4f5659',
    concreteBase: true,
  },
  stairwell: {
    id: 'stairwell',
    titleRu: 'ПОДЪЕЗД №37',
    subtitleRu: 'Мрачный рекурсивный мир облезлых панельных подъездов, дверей №37 и синих сумерек',
    shortLabelRu: 'Подъезд №37 (рекурсия)',
    fogNearHex: '#0d1216',
    fogHorizonHex: '#080c10',
    fogAbyssHex: '#030507',
    skyTopHex: '#090e14',
    fogDensity: 0.021,
    hemiSkyHex: '#506478',
    hemiGroundHex: '#262d26',
    hemiIntensity: 0.30,
    zenithHex: '#637ea3',
    zenithIntensity: 0.22,
    lampColor: '#e0ad58',
    lampIntensityScale: 1.05,
    exposure: 0.92,
    bloomStrength: 0.15,
    waterShallow: [0.04, 0.08, 0.09],
    waterDeep: [0.012, 0.025, 0.032],
    waterFoam: [0.16, 0.20, 0.22],
    underwaterTint: [0.05, 0.14, 0.18],
    architectureTint: '#727c71',
    trimTint: '#364d3e',
    concreteBase: true,
  },
};

export function isValidWorldTheme(value: unknown): value is WorldBiomeTheme {
  return value === 'library' || value === 'atrium' || value === 'sluice' || value === 'stairwell';
}

// =============================================================================
// 4 Distinct States of Stairwell #37 (switched via the working elevator!)
// =============================================================================
export type StairwellVariant =
  | 'ruined_overgrown'
  | 'fresh_renovated'
  | 'unfinished_concrete'
  | 'burned_emergency';

export const STAIRWELL_VARIANTS: readonly StairwellVariant[] = [
  'ruined_overgrown',
  'fresh_renovated',
  'unfinished_concrete',
  'burned_emergency',
];

export interface StairwellVariantMeta {
  id: StairwellVariant;
  titleRu: string;
  shortLabelRu: string;
  fogNearHex: string;
  fogHorizonHex: string;
  fogAbyssHex: string;
  skyTopHex: string;
  fogDensity: number;
  hemiSkyHex: string;
  hemiGroundHex: string;
  hemiIntensity: number;
  zenithHex: string;
  zenithIntensity: number;
  lampColor: string;
  lampIntensityScale: number;
  exposure: number;
}

export const STAIRWELL_VARIANT_META: Record<StairwellVariant, StairwellVariantMeta> = {
  ruined_overgrown: {
    id: 'ruined_overgrown',
    titleRu: 'ПОДЪЕЗД №37 · ЗАРОСШИЙ',
    shortLabelRu: 'Старый полуразрушенный и заросший',
    fogNearHex: '#0d1412',
    fogHorizonHex: '#09100e',
    fogAbyssHex: '#030605',
    skyTopHex: '#091110',
    fogDensity: 0.0205,
    hemiSkyHex: '#506b60',
    hemiGroundHex: '#243025',
    hemiIntensity: 0.34,
    zenithHex: '#6b8c7c',
    zenithIntensity: 0.24,
    lampColor: '#d9b060',
    lampIntensityScale: 1.0,
    exposure: 0.93,
  },
  fresh_renovated: {
    id: 'fresh_renovated',
    titleRu: 'ПОДЪЕЗД №37 · СВЕЖИЙ РЕМОНТ',
    shortLabelRu: 'Новый со свежим ремонтом',
    fogNearHex: '#282c30',
    fogHorizonHex: '#1f2327',
    fogAbyssHex: '#0d1013',
    skyTopHex: '#24292e',
    fogDensity: 0.017,
    hemiSkyHex: '#d5dde4',
    hemiGroundHex: '#63686c',
    hemiIntensity: 0.58,
    zenithHex: '#e6eff6',
    zenithIntensity: 0.48,
    lampColor: '#dceaf6',
    lampIntensityScale: 1.12,
    exposure: 0.99,
  },
  unfinished_concrete: {
    id: 'unfinished_concrete',
    titleRu: 'ПОДЪЕЗД №37 · НЕДОСТРОЙ',
    shortLabelRu: 'Сырой бетонный недострой',
    fogNearHex: '#171c22',
    fogHorizonHex: '#10151b',
    fogAbyssHex: '#05080b',
    skyTopHex: '#131921',
    fogDensity: 0.0195,
    hemiSkyHex: '#7e90a2',
    hemiGroundHex: '#35393d',
    hemiIntensity: 0.44,
    zenithHex: '#9ab0c4',
    zenithIntensity: 0.36,
    lampColor: '#f0d89e',
    lampIntensityScale: 1.05,
    exposure: 0.95,
  },
  burned_emergency: {
    id: 'burned_emergency',
    titleRu: 'ПОДЪЕЗД №37 · АВАРИЙНЫЙ',
    shortLabelRu: 'Выгоревший аварийный',
    fogNearHex: '#140c0b',
    fogHorizonHex: '#0d0707',
    fogAbyssHex: '#040202',
    skyTopHex: '#100808',
    fogDensity: 0.0235,
    hemiSkyHex: '#593330',
    hemiGroundHex: '#1f1414',
    hemiIntensity: 0.25,
    zenithHex: '#7d3a34',
    zenithIntensity: 0.16,
    lampColor: '#d94c3a',
    lampIntensityScale: 1.15,
    exposure: 0.90,
  },
};

export function isValidStairwellVariant(value: unknown): value is StairwellVariant {
  return (
    value === 'ruined_overgrown' ||
    value === 'fresh_renovated' ||
    value === 'unfinished_concrete' ||
    value === 'burned_emergency'
  );
}

export function pickStairwellVariantForSeed(seed: number): StairwellVariant {
  const s = Math.abs(Math.floor(seed)) >>> 0;
  const hashed = Math.imul(s ^ 0x517cc1b7, 0x27d4eb2d) >>> 0;
  return STAIRWELL_VARIANTS[hashed % STAIRWELL_VARIANTS.length];
}

export function getStairwellVariantMeta(variant: StairwellVariant): StairwellVariantMeta {
  return STAIRWELL_VARIANT_META[variant] ?? STAIRWELL_VARIANT_META.ruined_overgrown;
}

/**
 * Resolves the effective palette taking into account Stairwell #37's active state variant.
 */
export function getEffectiveWorldThemePalette(
  theme: WorldBiomeTheme,
  stairwellVariant: StairwellVariant = 'ruined_overgrown'
): WorldThemePalette {
  const base = getWorldThemePalette(theme);
  if (theme !== 'stairwell') return base;
  const v = getStairwellVariantMeta(stairwellVariant);
  return {
    ...base,
    titleRu: v.titleRu,
    fogNearHex: v.fogNearHex,
    fogHorizonHex: v.fogHorizonHex,
    fogAbyssHex: v.fogAbyssHex,
    skyTopHex: v.skyTopHex,
    fogDensity: v.fogDensity,
    hemiSkyHex: v.hemiSkyHex,
    hemiGroundHex: v.hemiGroundHex,
    hemiIntensity: v.hemiIntensity,
    zenithHex: v.zenithHex,
    zenithIntensity: v.zenithIntensity,
    lampColor: v.lampColor,
    lampIntensityScale: v.lampIntensityScale,
    exposure: v.exposure,
  };
}

// =============================================================================
// Per-Biome Subzone Names (so non-library biomes never display "БИБЛИОТЕКА"!)
// =============================================================================
export type BiomeSubzoneKind =
  // Library subzones
  | 'library_entry'
  | 'library_platforms'
  | 'library_shelves'
  | 'library_fog_pit'
  | 'library_stair_connect'
  // Atrium subzones (disabled from generation but kept for type safety)
  | 'atrium_entry'
  | 'atrium_pools'
  | 'atrium_skybridges'
  | 'atrium_waterfall'
  | 'atrium_amphitheater'
  | 'atrium_colonnade'
  | 'atrium_fragments'
  | 'atrium_parkour_chasm'
  | 'atrium_escalator_hall'
  | 'atrium_secret_observatory'
  | 'atrium_secret_conservatory'
  | 'atrium_secret_acoustic'
  | 'atrium_secret_sky_booth'
  // Sluice subzones (disabled from generation but kept for type safety)
  | 'sluice_entry'
  | 'sluice_canyon'
  | 'sluice_pumping_hall'
  | 'sluice_pipe_trestle'
  | 'sluice_gate_lock'
  | 'sluice_reservoir'
  | 'sluice_spillway'
  | 'sluice_monolith'
  | 'sluice_turbine_well'
  | 'sluice_secret_caisson'
  | 'sluice_secret_abyss_turbine'
  | 'sluice_secret_pressure_vault'
  | 'sluice_secret_beacon'
  // Stairwell subzones (disabled from generation but kept for type safety)
  | 'stairwell_entry'
  | 'stairwell_shaft'
  | 'stairwell_corridor'
  | 'stairwell_elevator_hall'
  | 'stairwell_collapsed_flight'
  | 'stairwell_branch_vestibule'
  | 'stairwell_overpass'
  | 'stairwell_attic_machine'
  | 'stairwell_secret_inverted'
  | 'stairwell_secret_phantom_hoist'
  | 'stairwell_secret_mailbox_shrine'
  | 'stairwell_secret_payphone_altar';

/** Deterministic world coordinates for each Library subzone (used by F4 teleport menu). */
export const LIBRARY_SUBZONE_COORDS: Record<Extract<BiomeSubzoneKind, `library_${string}`>, { x: number; y: number; z: number }> = {
  library_entry: { x: 0, y: 0, z: 2.35 },
  library_platforms: { x: 64, y: 7.5, z: 64 },
  library_shelves: { x: -64, y: 0, z: 64 },
  library_fog_pit: { x: 64, y: 0, z: -64 },
  library_stair_connect: { x: -64, y: 15, z: -64 },
};

export const BIOME_SUBZONE_NAMES_RU: Record<BiomeSubzoneKind, string> = {
  library_entry: 'Входная галерея библиотеки',
  library_platforms: 'Бетонные платформы',
  library_shelves: 'Зал полок с книгами',
  library_fog_pit: 'Провал в тумане',
  library_stair_connect: 'Переход между этажами',
  atrium_entry: 'Входная галерея',
  atrium_pools: 'Чаши бассейнов',
  atrium_skybridges: 'Высотные переходы',
  atrium_waterfall: 'Каскад водопадов',
  atrium_amphitheater: 'Бетонный амфитеатр',
  atrium_colonnade: 'Колоннада света',
  atrium_fragments: 'Осколки тишины',
  atrium_parkour_chasm: 'Обрыв перебежек',
  atrium_escalator_hall: 'Застывший эскалатор',
  atrium_secret_observatory: 'Купол Маятника Фуко',
  atrium_secret_conservatory: 'Стеклянный Зимний Сад',
  atrium_secret_acoustic: 'Зал Камертона',
  atrium_secret_sky_booth: 'Подвесной Командный Пункт',

  sluice_entry: 'Входной затвор',
  sluice_canyon: 'Затопленный каньон',
  sluice_pumping_hall: 'Насосная камера',
  sluice_pipe_trestle: 'Трубные эстакады',
  sluice_gate_lock: 'Шлюзовые ворота',
  sluice_reservoir: 'Глубокий резервуар',
  sluice_spillway: 'Переливной водослив',
  sluice_monolith: 'Зал Чёрной Сферы',
  sluice_turbine_well: 'Турбинный колодец',
  sluice_secret_caisson: 'Кессон Обратного Водопада',
  sluice_secret_abyss_turbine: 'Турбинная Камера №0',
  sluice_secret_pressure_vault: 'Барокамера Немого Эха',
  sluice_secret_beacon: 'Подземный Коллекторный Маяк',

  stairwell_entry: 'Лестничная площадка №37',
  stairwell_shaft: 'Лестничный пролёт',
  stairwell_corridor: 'Коридор квартир №37',
  stairwell_elevator_hall: 'Лифтовой холл',
  stairwell_collapsed_flight: 'Обрушенный марш',
  stairwell_branch_vestibule: 'Боковой тамбур',
  stairwell_overpass: 'Межэтажный переход',
  stairwell_attic_machine: 'Чердак и машинная',
  stairwell_secret_inverted: 'Квартира №37-Б',
  stairwell_secret_phantom_hoist: 'Машинная Без Тросов',
  stairwell_secret_mailbox_shrine: 'Комната Почтовых Ящиков',
  stairwell_secret_payphone_altar: 'Замурованный Телефонный Узел',
};

/** Deterministic theme selection for a dream seed.
 * Only the Library biome is active; all other biomes are disabled from generation.
 * Always returns 'library' so new worlds always generate the library location. */
export function pickThemeForSeed(seed: number): WorldBiomeTheme {
  return 'library';
}

export function getWorldThemePalette(theme: WorldBiomeTheme): WorldThemePalette {
  return WORLD_THEME_PALETTES[theme] ?? WORLD_THEME_PALETTES.library;
}
