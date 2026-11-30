export type WorldBiomeTheme = 'archive' | 'atrium' | 'sluice' | 'stairwell';

export const WORLD_BIOME_THEMES: readonly WorldBiomeTheme[] = [
  'archive',
  'atrium',
  'sluice',
  'stairwell',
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
  archive: {
    id: 'archive',
    titleRu: 'ЛИМИНАЛЬНЫЙ АРХИВ',
    subtitleRu: 'Бесконечные деревянные каталоги, бездна и вкрапления бетонного опустения',
    shortLabelRu: 'Архив (классика)',
    fogNearHex: '#091116',
    fogHorizonHex: '#0f1b22',
    fogAbyssHex: '#030609',
    skyTopHex: '#070d12',
    fogDensity: 0.0175,
    hemiSkyHex: '#4f6470',
    hemiGroundHex: '#3d342c',
    hemiIntensity: 0.16,
    zenithHex: '#c0ae90',
    zenithIntensity: 0.0,
    lampColor: '#e8b878',
    lampIntensityScale: 1.0,
    exposure: 0.92,
    bloomStrength: 0.18,
    waterShallow: [0.05, 0.12, 0.14],
    waterDeep: [0.012, 0.032, 0.040],
    waterFoam: [0.22, 0.28, 0.30],
    underwaterTint: [0.07, 0.19, 0.22],
    architectureTint: '#a68767',
    trimTint: '#7c5e41',
    concreteBase: false,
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
  return value === 'archive' || value === 'atrium' || value === 'sluice' || value === 'stairwell';
}

/** Deterministic theme selection for a dream seed (Variant B: any layer can be the starting realm).
 * Legacy test seed 1337 keeps 'archive' for deterministic compatibility. */
export function pickThemeForSeed(seed: number): WorldBiomeTheme {
  const s = Math.abs(Math.floor(seed)) >>> 0;
  if (s === 1337) return 'archive';
  const hashed = Math.imul(s ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return WORLD_BIOME_THEMES[hashed % WORLD_BIOME_THEMES.length];
}

export function getWorldThemePalette(theme: WorldBiomeTheme): WorldThemePalette {
  return WORLD_THEME_PALETTES[theme] ?? WORLD_THEME_PALETTES.archive;
}
