import { hash3i } from '../../utils/noise';
import type { ChunkData } from '../ChunkBuilder';
import {
  CHUNK_SIZE,
  placeSolid,
  placeDecor,
  placeSpringboardBlock,
  buildStairFlight,
  placeSlabWithStairCutout,
  buildRearWakeupDoorWall,
  registerPortalDoor37,
  placeParkourHint,
  getRareBiomeSecretIndex,
} from './biomeShared';

// ============================================================================
// LIBRARY (Библиотека) — основная стартовая локация после комнаты пробуждения
// 5 зон с разным визуальным стилем:
// 1. library_entry — входная галерея у комнаты пробуждения
// 2. library_platforms — бетонные платформы
// 3. library_shelves — зал полок с книгами
// 4. library_fog_pit — провал в тумане между этажами
// 5. library_stair_connect — лестничные переходы между этажами
// ============================================================================

// === Бетонные поверхности (brutalist) ===
const CONCRETE_BRUTALIST = 'lib_concrete_brutalist';
const CONCRETE_CRACKED = 'lib_concrete_cracked';
const CONCRETE_FLOOR = 'lib_concrete_floor';
const CONCRETE_PILLAR = 'lib_concrete_pillar';
const CONCRETE_STAIR_TREAD = 'lib_concrete_stair_tread';
const CONCRETE_CEILING_PANEL = 'lib_concrete_ceiling_panel';
const CONCRETE_ABYSS_DARK = 'lib_concrete_abyss_dark';

// === Деревянные поверхности ===
const BOOKSHELF_WOOD = 'lib_bookshelf_wood';
const BOOK_SPINES_CLOSEUP = 'lib_book_spines_closeup';
const LIBRARY_BOOK_PAGES = 'lib_library_book_pages';
const LIBRARY_READING_TABLE = 'lib_library_reading_table';
const WOODEN_CRATE = 'lib_wooden_crate';
const WOODEN_DESK = 'lib_wooden_desk';
const WOODEN_FLOOR_PLANKS = 'lib_wooden_floor_planks';

// === Металлические поверхности ===
const METAL_HANDRAIL = 'lib_metal_handrail';
const METAL_SHELVING_FRAME = 'lib_metal_shelving_frame';
const METAL_STAIR_RAILING = 'lib_metal_stair_railing';
const INDUSTRIAL_PIPE_CONDUIT = 'lib_industrial_pipe_conduit';

// === Стекло, туман, ковёр ===
const GLASS_SKYLIGHT = 'lib_glass_skylight';
const FOG_MIST = 'lib_fog_mist';
const LIBRARY_CARPET = 'lib_library_carpet';
const LIBRARY_CARPET_PATTERN = 'lib_library_carpet_pattern';

/** Тип зоны библиотеки, определяемый детерминированно по координатам чанка */
type LibraryZone =
  | 'entry'
  | 'platforms'
  | 'shelves'
  | 'fog_pit'
  | 'stair_connect';

/** Определяет зону библиотеки для чанка (детерминированно, без жёсткой последовательности) */
function getLibraryZone(
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): LibraryZone {
  const h = hash3i(cx, cz, tier, worldSeed + 900001);
  // Близко к спавну — всегда entry
  const dist = Math.abs(cx) + Math.abs(cz);
  if (tier === 0 && dist <= 1) return 'entry';
  // Равномерное распределение остальных зон
  if (h < 0.20) return 'platforms';
  if (h < 0.40) return 'shelves';
  if (h < 0.60) return 'fog_pit';
  return 'stair_connect';
}

/** Смещение элементов внутри чанка (не у краёв) */
function libOffset(
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): { x: number; z: number } {
  const ox = (hash3i(cx, cz, tier, worldSeed + 200003) - 0.5) * 6.0;
  const oz = (hash3i(cx, cz, tier, worldSeed + 200019) - 0.5) * 6.0;
  return { x: ox, z: oz };
}

/** Определяет уровень платформы для чанка */
function platformLevel(
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): number {
  const h = hash3i(cx, cz, tier, worldSeed + 300007);
  return Math.floor(h * 4); // 0..3
}

/** Базовая высота пола */
function floorY(base: number, level: number): number {
  return base + level * 7.5;
}

/** Якорь телепортации внутри библиотеки */
function addLibraryTeleportAnchor(
  chunk: ChunkData,
  zone: LibraryZone,
  x: number,
  y: number,
  z: number
): void {
  const labels: Record<LibraryZone, string> = {
    entry: 'Входная галерея библиотеки',
    platforms: 'Бетонные платформы',
    shelves: 'Зал полок с книгами',
    fog_pit: 'Провал в тумане',
    stair_connect: 'Переход между этажами',
  };
  chunk.landmarkAnchors.push({
    x,
    y,
    z,
    kind: 'library_teleport',
    labelRu: labels[zone],
  });
}

export function buildLibraryChunk(
  chunk: ChunkData,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): void {
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const base = tier * 30.0;
  const { x: lwOx, z: lwOz } = libOffset(cx, cz, tier, worldSeed);
  const level = platformLevel(cx, cz, tier, worldSeed);
  const fy = floorY(base, level);

  const h0 = hash3i(cx, cz, tier, worldSeed + 400009);
  const h1 = hash3i(cx, cz, tier, worldSeed + 400031);
  const h2 = hash3i(cx, cz, tier, worldSeed + 400061);

  const zone = getLibraryZone(cx, cz, tier, worldSeed);

  // ============================================================================
  // ЗОНА 1: ВХОДНАЯ ГАЛЕРЕЯ (у комнаты пробуждения)
  // ============================================================================
  if (zone === 'entry' || (tier === 0 && cz === 0 && (cx === 0 || cx === -1))) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    placeSolid(chunk, CONCRETE_BRUTALIST, fx, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, CONCRETE_BRUTALIST, isRight, 8.6);
    placeSolid(chunk, CONCRETE_BRUTALIST, isRight ? 7.8 : -7.8, 5.5, 2.6, 1.4, 12.0, 5.8, 'concrete');
    placeSolid(chunk, CONCRETE_BRUTALIST, fx, 8.4, 2.6, 8.4, 1.1, 2.2, 'concrete');

    if (isRight) {
      placeDecor(chunk, 'emissive_warm', 0.0, 7.8, 2.6, 3.2, 0.12, 0.24, { color: 0xe4b86a });
      chunk.lamps.push({ x: 0.0, y: 5.2, z: 2.0, intensity: 4.6, unstable: false, phase: 0.4, coldConcrete: false, fixture: 'none' });
    }

    addLibraryTeleportAnchor(chunk, 'entry', midX, fy, midZ);
    return;
  }

  // ============================================================================
  // ОСНОВНАЯ ГЕОМЕТРИЯ ВСЕХ ЗОН
  // ============================================================================

  // Бетонный пол платформы
  placeSolid(chunk, CONCRETE_BRUTALIST, midX, fy - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');

  // Бетонный потолок платформы
  placeSolid(chunk, CONCRETE_CEILING_PANEL, midX, fy + 6.0, midZ, CHUNK_SIZE, 0.60, CHUNK_SIZE, 'concrete');

  // Световые люки в потолке
  if (h0 > 0.55) {
    const skylightX = midX + (h0 - 0.55) * 8.0;
    const skylightZ = midZ + (h1 - 0.55) * 8.0;
    placeSolid(chunk, GLASS_SKYLIGHT, skylightX, fy + 6.0, skylightZ, 2.4, 0.12, 2.4, 'concrete');
    placeDecor(chunk, 'emissive_warm', skylightX, fy + 5.85, skylightZ, 2.0, 0.08, 2.0, { color: 0xf0e6d2 });
    chunk.lamps.push({
      x: skylightX,
      y: fy + 5.8,
      z: skylightZ,
      intensity: 3.5,
      unstable: false,
      phase: h2 * 10,
      coldConcrete: false,
      fixture: 'none',
    });
  }

  // ============================================================================
  // ЗОНА 2: БЕТОННЫЕ ПЛАТФОРМЫ — минималистичные бетонные плиты
  // ============================================================================
  if (zone === 'platforms') {
    // Бетонные колонны-опоры
    const pillarGrid = 6.4;
    for (let px = 0; px <= Math.floor(CHUNK_SIZE / pillarGrid); px++) {
      for (let pz = 0; pz <= Math.floor(CHUNK_SIZE / pillarGrid); pz++) {
        const pxW = ox + pillarGrid * 0.5 + px * pillarGrid + (hash3i(px, pz, tier, worldSeed + 500011) - 0.5) * 1.0;
        const pzW = oz + pillarGrid * 0.5 + pz * pillarGrid + (hash3i(px, pz, tier, worldSeed + 500013) - 0.5) * 1.0;
        if (pxW > ox + 2.0 && pxW < ox + CHUNK_SIZE - 2.0 && pzW > oz + 2.0 && pzW < oz + CHUNK_SIZE - 2.0) {
          placeSolid(chunk, CONCRETE_PILLAR, pxW, fy + 2.0, pzW, 1.0, 4.0, 1.0, 'concrete');
        }
      }
    }

    // Пустые бетонные платформы без полок (простор)
    if (h1 > 0.40) {
      const stairX = ox + (h1 > 0.7 ? CHUNK_SIZE - 3.0 : 3.0);
      const stairZ = oz + (h1 > 0.7 ? CHUNK_SIZE - 3.0 : 3.0);
      buildStairFlight(chunk, CONCRETE_STAIR_TREAD, stairX, stairZ, fy, 7.5, 4.0, 2.4, 'z', -1);
      placeSolid(chunk, CONCRETE_STAIR_TREAD, stairX, fy + 7.5 - 0.20, stairZ, 2.0, 0.40, 2.0, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_library', stairX, fy + 3.5, stairZ, 3.0, 1.0, 'z');
    }

    addLibraryTeleportAnchor(chunk, 'platforms', midX, fy, midZ);
    return;
  }

  // ============================================================================
  // ЗОНА 3: ЗАЛ ПОЛОК С КНИГАМИ — полки по периметру
  // ============================================================================
  if (zone === 'shelves') {
    const shelfDepth = 1.2;
    const shelfHeight = 4.0;
    const shelfSpacing = 3.2;

    for (let i = 0; i < Math.floor(CHUNK_SIZE / shelfSpacing); i++) {
      const sx = ox + 1.0 + i * shelfSpacing;
      const sz = oz + 1.0;
      if (sx < ox + CHUNK_SIZE - 1.0) {
        placeSolid(chunk, BOOKSHELF_WOOD, sx, fy + shelfHeight * 0.5, sz, shelfDepth, shelfHeight, 0.28, 'wood', { color: 0x5a4a3a });
      }
      const sx2 = ox + CHUNK_SIZE - 1.0 - i * shelfSpacing;
      const sz2 = oz + CHUNK_SIZE - 1.0;
      if (sx2 > ox + 1.0) {
        placeSolid(chunk, BOOKSHELF_WOOD, sx2, fy + shelfHeight * 0.5, sz2, shelfDepth, shelfHeight, 0.28, 'wood', { color: 0x5a4a3a });
      }
      const sz3 = oz + 1.0 + i * shelfSpacing;
      const sx3 = ox + 1.0;
      if (sz3 < oz + CHUNK_SIZE - 1.0) {
        placeSolid(chunk, BOOKSHELF_WOOD, sx3, fy + shelfHeight * 0.5, sz3, 0.28, shelfHeight, shelfDepth, 'wood', { color: 0x5a4a3a });
      }
      const sz4 = oz + CHUNK_SIZE - 1.0 - i * shelfSpacing;
      const sx4 = ox + CHUNK_SIZE - 1.0;
      if (sz4 > oz + 1.0) {
        placeSolid(chunk, BOOKSHELF_WOOD, sx4, fy + shelfHeight * 0.5, sz4, 0.28, shelfHeight, shelfDepth, 'wood', { color: 0x5a4a3a });
      }
    }

    // Деревянные столы и ящики
    if (h2 > 0.45) {
      const tableX = midX + (h2 - 0.45) * 6.0;
      const tableZ = midZ + (hash3i(cx, cz, tier, worldSeed + 600017) - 0.5) * 6.0;
      if (tableX > ox + 2.0 && tableX < ox + CHUNK_SIZE - 2.0 && tableZ > oz + 2.0 && tableZ < oz + CHUNK_SIZE - 2.0) {
        placeSolid(chunk, LIBRARY_READING_TABLE, tableX, fy + 0.85, tableZ, 1.6, 0.30, 1.0, 'wood', { color: 0x6b4a2a });
        placeSolid(chunk, LIBRARY_READING_TABLE, tableX, fy + 0.85, tableZ - 0.45, 1.4, 0.08, 0.6, 'wood', { color: 0x5c3d22 });
      }
    }

    if (h0 > 0.75 && h1 < 0.40) {
      const boxX = ox + 3.0;
      const boxZ = oz + 3.0;
      placeSolid(chunk, WOODEN_CRATE, boxX, fy + 0.55, boxZ, 1.0, 1.1, 0.8, 'wood', { color: 0x6b4a2a });
      placeDecor(chunk, 'prop_accent', boxX, fy + 0.55, boxZ, 0.9, 0.9, 0.7, { color: 0x5c3d22 });
    }

    addLibraryTeleportAnchor(chunk, 'shelves', midX, fy, midZ);
    return;
  }

  // ============================================================================
  // ЗОНА 4: ПРОВАЛ В ТУМАНЕ — пустота между этажами
  // ============================================================================
  if (zone === 'fog_pit') {
    // Маленькая бетонная площадка на краю провала
    placeSolid(chunk, CONCRETE_ABYSS_DARK, midX, fy - 0.35, midZ, CHUNK_SIZE * 0.6, 0.70, CHUNK_SIZE * 0.6, 'concrete');

    // Туманный провал — нет пола в центре, только бетон по краям
    if (h1 > 0.50) {
      chunk.lamps.push({
        x: midX,
        y: fy + 5.0,
        z: midZ,
        intensity: 4.2,
        unstable: false,
        phase: h2 * 14,
        coldConcrete: false,
        fixture: 'none',
      });
    }

    // Бетонный потолок над провалом
    placeSolid(chunk, CONCRETE_ABYSS_DARK, midX, fy + 6.0, midZ, CHUNK_SIZE, 0.60, CHUNK_SIZE, 'concrete');

    addLibraryTeleportAnchor(chunk, 'fog_pit', midX, fy, midZ);
    return;
  }

  // ============================================================================
  // ЗОНА 5: ЛЕСТНИЧНЫЙ ПЕРЕХОД — лестницы между этажами
  // ============================================================================
  if (zone === 'stair_connect') {
    // Основная лестница
    const stairX = ox + CHUNK_SIZE * 0.5;
    const stairZ = oz + CHUNK_SIZE * 0.5;
    buildStairFlight(chunk, CONCRETE_STAIR_TREAD, stairX - 2.0, stairZ - 2.0, fy, 7.5, 4.0, 2.4, 'z', -1);
    buildStairFlight(chunk, CONCRETE_STAIR_TREAD, stairX + 2.0, stairZ + 2.0, fy + 7.5, 7.5, 4.0, 2.4, 'z', 1);
    placeSolid(chunk, CONCRETE_STAIR_TREAD, stairX, fy + 7.5 - 0.20, stairZ, 2.0, 0.40, 2.0, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_library', stairX, fy + 3.5, stairZ, 3.0, 1.0, 'z');

    // Площадка перед лестницей
    placeSolid(chunk, CONCRETE_BRUTALIST, midX, fy - 0.35, midZ, CHUNK_SIZE * 0.8, 0.70, CHUNK_SIZE * 0.8, 'concrete');

    addLibraryTeleportAnchor(chunk, 'stair_connect', midX, fy, midZ);
    return;
  }

  // ============================================================================
  // БУФЕРНАЯ ЗОНА — резкий переход на дистанции 8-12 чанков
  // ============================================================================
  const distFromSpawn = Math.abs(cx) + Math.abs(cz);
  if (distFromSpawn >= 8 && distFromSpawn <= 12 && h2 > 0.70) {
    placeSolid(chunk, CONCRETE_BRUTALIST, midX, fy + 2.0, oz + CHUNK_SIZE - 1.0, CHUNK_SIZE, 4.0, 0.6, 'concrete');
    placeSolid(chunk, CONCRETE_BRUTALIST, midX, fy + 3.0, oz + CHUNK_SIZE - 0.7, 4.0, 3.0, 0.6, 'concrete', { color: 0x8a8a82 });
    chunk.lamps.push({
      x: midX,
      y: fy + 4.5,
      z: oz + CHUNK_SIZE - 0.5,
      intensity: 4.0,
      unstable: false,
      phase: h2 * 12,
      coldConcrete: false,
      fixture: 'none',
    });
  }

  // Амбиентный свет
  if (h1 > 0.50 && zone !== 'fog_pit') {
    chunk.lamps.push({
      x: midX,
      y: fy + 5.0,
      z: midZ,
      intensity: 4.2,
      unstable: false,
      phase: h2 * 14,
      coldConcrete: false,
      fixture: 'none',
    });
  }
}
