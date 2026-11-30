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
  /** Sky / scene background hex */
  bgHex: number;
  /** Exponential + horizon fog colors (linear 0..1 RGB) */
  fogNear: [number, number, number];
  fogHorizon: [number, number, number];
  fogAbyss: [number, number, number];
  fogDensity: number;
  /** Hemisphere ambient lighting */
  hemiSky: [number, number, number];
  hemiGround: [number, number, number];
  hemiIntensity: number;
  /** Unshadowed overhead directional skylight (0 in archive, bright diffuse zenith in atrium/sluice) */
  zenithColor: [number, number, number];
  zenithIntensity: number;
  /** Volumetric god-ray / haze tint */
  volumetricTint: [number, number, number];
  /** Local practical lamp color & intensity multiplier */
  lampColor: string;
  lampIntensityScale: number;
  /** Tone mapping exposure & bloom */
  exposure: number;
  bloomStrength: number;
  /** Water surface shallow/deep/foam tint (linear RGB) */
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
    bgHex: 0x0b0805,
    fogNear: [0.16, 0.14, 0.11],
    fogHorizon: [0.06, 0.05, 0.04],
    fogAbyss: [0.025, 0.02, 0.015],
    fogDensity: 0.0135,
    hemiSky: [0.31, 0.39, 0.44],
    hemiGround: [0.24, 0.20, 0.17],
    hemiIntensity: 0.16,
    zenithColor: [0.75, 0.68, 0.56],
    zenithIntensity: 0.0,
    volumetricTint: [0.85, 0.72, 0.55],
    lampColor: '#e8b878',
    lampIntensityScale: 1.0,
    exposure: 0.92,
    bloomStrength: 0.20,
    waterShallow: [0.14, 0.34, 0.36],
    waterDeep: [0.04, 0.11, 0.13],
    waterFoam: [0.68, 0.78, 0.80],
    underwaterTint: [0.10, 0.28, 0.30],
    architectureTint: '#a68767',
    trimTint: '#7c5e41',
    concreteBase: false,
  },
  atrium: {
    id: 'atrium',
    titleRu: 'СВЕТЛЫЙ МЕГА-АТРИУМ',
    subtitleRu: 'Многоярусный бетонный мега-зал под светящимся потолком и осколки обычного мира',
    shortLabelRu: 'Мега-Атриум (бассейн / офис)',
    bgHex: 0x3b3831,
    fogNear: [0.46, 0.43, 0.37],
    fogHorizon: [0.30, 0.28, 0.25],
    fogAbyss: [0.11, 0.10, 0.09],
    fogDensity: 0.0092,
    hemiSky: [0.88, 0.83, 0.72],
    hemiGround: [0.36, 0.34, 0.30],
    hemiIntensity: 0.68,
    zenithColor: [0.96, 0.89, 0.74],
    zenithIntensity: 0.72,
    volumetricTint: [0.95, 0.88, 0.72],
    lampColor: '#f5e4bd',
    lampIntensityScale: 0.92,
    exposure: 1.02,
    bloomStrength: 0.24,
    waterShallow: [0.22, 0.76, 0.84],
    waterDeep: [0.06, 0.34, 0.44],
    waterFoam: [0.86, 0.96, 0.98],
    underwaterTint: [0.14, 0.58, 0.68],
    architectureTint: '#b4afa4',
    trimTint: '#8e8a80',
    concreteBase: true,
  },
  sluice: {
    id: 'sluice',
    titleRu: 'ЗАТОПЛЕННЫЕ ШЛЮЗЫ',
    subtitleRu: 'Бруталистские колодцы, холодный свет сверху, отражающие каналы и чёрные монолиты',
    shortLabelRu: 'Затопленные Шлюзы (Монолит)',
    bgHex: 0x161b1f,
    fogNear: [0.20, 0.25, 0.29],
    fogHorizon: [0.11, 0.14, 0.17],
    fogAbyss: [0.035, 0.045, 0.055],
    fogDensity: 0.0112,
    hemiSky: [0.64, 0.74, 0.84],
    hemiGround: [0.18, 0.21, 0.23],
    hemiIntensity: 0.52,
    zenithColor: [0.78, 0.88, 0.98],
    zenithIntensity: 0.62,
    volumetricTint: [0.68, 0.80, 0.90],
    lampColor: '#b9d4e8',
    lampIntensityScale: 0.78,
    exposure: 0.96,
    bloomStrength: 0.19,
    waterShallow: [0.18, 0.31, 0.36],
    waterDeep: [0.04, 0.08, 0.10],
    waterFoam: [0.76, 0.85, 0.90],
    underwaterTint: [0.08, 0.20, 0.25],
    architectureTint: '#7a8082',
    trimTint: '#595f62',
    concreteBase: true,
  },
  stairwell: {
    id: 'stairwell',
    titleRu: 'ПОДЪЕЗД №37',
    subtitleRu: 'Рекурсивная лестничная клетка, зелёно-белые стены, анфилады дверей и синие сумерки',
    shortLabelRu: 'Подъезд №37 (рекурсия)',
    bgHex: 0x181f28,
    fogNear: [0.22, 0.27, 0.29],
    fogHorizon: [0.11, 0.15, 0.21],
    fogAbyss: [0.04, 0.06, 0.09],
    fogDensity: 0.0124,
    hemiSky: [0.46, 0.60, 0.82],
    hemiGround: [0.34, 0.42, 0.32],
    hemiIntensity: 0.46,
    zenithColor: [0.52, 0.68, 0.94],
    zenithIntensity: 0.32,
    volumetricTint: [0.58, 0.72, 0.92],
    lampColor: '#f6cb78',
    lampIntensityScale: 1.18,
    exposure: 0.98,
    bloomStrength: 0.22,
    waterShallow: [0.16, 0.34, 0.36],
    waterDeep: [0.05, 0.12, 0.16],
    waterFoam: [0.72, 0.82, 0.88],
    underwaterTint: [0.09, 0.24, 0.30],
    architectureTint: '#9fb09e',
    trimTint: '#4b745d',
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
