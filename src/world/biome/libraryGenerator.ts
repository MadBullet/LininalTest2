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
// Бесконечные бетонные платформы, полки с книгами, лестницы между этажами,
// туман в провалах между уровнями, световые люки в потолке.
// Каждый чанк — уникальная комбинация платформ и полок, детерминированная через hash3i.
// ============================================================================

const LIBRARY_CONCRETE = 'library_concrete';
const LIBRARY_WOOD = 'library_wood';
const LIBRARY_BOOKS = 'library_books';
const LIBRARY_GLASS = 'library_glass';

/** Смещение элементов внутри чанка (не у краёв) */
function libOffset(cx: number, cz: number, tier: number, worldSeed: number): { x: number; z: number } {
  const ox = (hash3i(cx, cz, tier, worldSeed + 200003) - 0.5) * 6.0; // -3..+3
  const oz = (hash3i(cx, cz, tier, worldSeed + 200019) - 0.5) * 6.0;
  return { x: ox, z: oz };
}

/** Определяет "уровень" платформы для чанка (вfluence на высоту пола) */
function platformLevel(cx: number, cz: number, tier: number, worldSeed: number): number {
  const h = hash3i(cx, cz, tier, worldSeed + 300007);
  return Math.floor(h * 4); // 0..3 — уровень платформы
}

/** Базовая высота пола для чанка в зависимости от уровня и тиера */
function floorY(base: number, level: number): number {
  return base + level * 7.5; // Каждый уровень +7.5м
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

  // ============================================================================
  // БИБЛИОТЕКА — СТАРТОВАЯ ЛОКАЦИЯ (cx=-1..0, cz=0, tier=0)
  // ============================================================================
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    // Пол комнаты пробуждения за дверью
    placeSolid(chunk, LIBRARY_CONCRETE, fx, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, LIBRARY_CONCRETE, isRight, 8.6);
    placeSolid(chunk, LIBRARY_CONCRETE, isRight ? 7.8 : -7.8, 5.5, 2.6, 1.4, 12.0, 5.8, 'concrete');
    placeSolid(chunk, LIBRARY_CONCRETE, fx, 8.4, 2.6, 8.4, 1.1, 2.2, 'concrete');

    if (isRight) {
      placeDecor(chunk, 'emissive_warm', 0.0, 7.8, 2.6, 3.2, 0.12, 0.24, { color: 0xe4b86a });
      chunk.lamps.push({ x: 0.0, y: 5.2, z: 2.0, intensity: 4.6, unstable: false, phase: 0.4, coldConcrete: false, fixture: 'none' });
    }
    return;
  }

  // ============================================================================
  // ОСНОВНАЯ ГЕНЕРАЦИЯ БИБЛИОТЕЧНОЙ ПЛАТФОРМЫ
  // ============================================================================

  // Бетонный пол платформы
  placeSolid(chunk, LIBRARY_CONCRETE, midX, fy - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');

  // Бетонный потолок платформы (световые люки в некоторых чанках)
  placeSolid(chunk, LIBRARY_CONCRETE, midX, fy + 6.0, midZ, CHUNK_SIZE, 0.60, CHUNK_SIZE, 'concrete');

  // Световые люки в потолке (регулярно, но не везде)
  if (h0 > 0.55) {
    const skylightX = midX + (h0 - 0.55) * 8.0;
    const skylightZ = midZ + (h1 - 0.55) * 8.0;
    placeSolid(chunk, LIBRARY_GLASS, skylightX, fy + 6.0, skylightZ, 2.4, 0.12, 2.4, 'concrete');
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
  // ПОЛКИ С КНИГАМИ по периметру платформы (как на референсах)
  // ============================================================================
  const shelfDepth = 1.2;
  const shelfHeight = 4.0;
  const shelfSpacing = 3.2;

  // Полки вдоль всех четырёх стен
  for (let i = 0; i < Math.floor(CHUNK_SIZE / shelfSpacing); i++) {
    const sx = ox + 1.0 + i * shelfSpacing;
    const sz = oz + 1.0;
    if (sx < ox + CHUNK_SIZE - 1.0) {
      placeSolid(chunk, LIBRARY_BOOKS, sx, fy + shelfHeight * 0.5, sz, shelfDepth, shelfHeight, 0.28, 'wood', { color: 0x5a4a3a });
    }
    const sx2 = ox + CHUNK_SIZE - 1.0 - i * shelfSpacing;
    const sz2 = oz + CHUNK_SIZE - 1.0;
    if (sx2 > ox + 1.0) {
      placeSolid(chunk, LIBRARY_BOOKS, sx2, fy + shelfHeight * 0.5, sz2, shelfDepth, shelfHeight, 0.28, 'wood', { color: 0x5a4a3a });
    }
    const sz3 = oz + 1.0 + i * shelfSpacing;
    const sx3 = ox + 1.0;
    if (sz3 < oz + CHUNK_SIZE - 1.0) {
      placeSolid(chunk, LIBRARY_BOOKS, sx3, fy + shelfHeight * 0.5, sz3, 0.28, shelfHeight, shelfDepth, 'wood', { color: 0x5a4a3a });
    }
    const sz4 = oz + CHUNK_SIZE - 1.0 - i * shelfSpacing;
    const sx4 = ox + CHUNK_SIZE - 1.0;
    if (sz4 > oz + 1.0) {
      placeSolid(chunk, LIBRARY_BOOKS, sx4, fy + shelfHeight * 0.5, sz4, 0.28, shelfHeight, shelfDepth, 'wood', { color: 0x5a4a3a });
    }
  }

  // ============================================================================
  // БЕТОННЫЕ СТОЛБЫ между полками (опорная структура)
  // ============================================================================
  const pillarGrid = 6.4;
  for (let px = 0; px <= Math.floor(CHUNK_SIZE / pillarGrid); px++) {
    for (let pz = 0; pz <= Math.floor(CHUNK_SIZE / pillarGrid); pz++) {
      const pxW = ox + pillarGrid * 0.5 + px * pillarGrid + (hash3i(px, pz, tier, worldSeed + 500011) - 0.5) * 1.0;
      const pzW = oz + pillarGrid * 0.5 + pz * pillarGrid + (hash3i(px, pz, tier, worldSeed + 500013) - 0.5) * 1.0;
      if (pxW > ox + 2.0 && pxW < ox + CHUNK_SIZE - 2.0 && pzW > oz + 2.0 && pzW < oz + CHUNK_SIZE - 2.0) {
        placeSolid(chunk, LIBRARY_CONCRETE, pxW, fy + 2.0, pzW, 1.0, 4.0, 1.0, 'concrete');
      }
    }
  }

  // ============================================================================
  // ЛЕСТНИЦЫ и ПЕРЕХОДЫ между уровнями платформ (как на референсах)
  // ============================================================================
  if (h1 > 0.40) {
    // Лестница в одном из углов чанка
    const stairX = ox + (h1 > 0.7 ? CHUNK_SIZE - 3.0 : 3.0);
    const stairZ = oz + (h1 > 0.7 ? CHUNK_SIZE - 3.0 : 3.0);
    buildStairFlight(chunk, LIBRARY_CONCRETE, stairX, stairZ, fy, 7.5, 4.0, 2.4, 'z', -1);
    placeSolid(chunk, LIBRARY_CONCRETE, stairX, fy + 7.5 - 0.20, stairZ, 2.0, 0.40, 2.0, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_library', stairX, fy + 3.5, stairZ, 3.0, 1.0, 'z');
  }

  // ============================================================================
  // ДЕРЕВЯННЫЕ СТОЛЫ, ЯЩИКИ, ПЮПИТРЫ (мебель библиотеки)
  // ============================================================================
  if (h2 > 0.45) {
    const tableX = midX + (h2 - 0.45) * 6.0;
    const tableZ = midZ + (hash3i(cx, cz, tier, worldSeed + 600017) - 0.5) * 6.0;
    if (tableX > ox + 2.0 && tableX < ox + CHUNK_SIZE - 2.0 && tableZ > oz + 2.0 && tableZ < oz + CHUNK_SIZE - 2.0) {
      placeSolid(chunk, LIBRARY_WOOD, tableX, fy + 0.85, tableZ, 1.6, 0.30, 1.0, 'wood', { color: 0x6b4a2a });
      placeSolid(chunk, LIBRARY_WOOD, tableX, fy + 0.85, tableZ - 0.45, 1.4, 0.08, 0.6, 'wood', { color: 0x5c3d22 });
    }
  }

  if (h0 > 0.75 && h1 < 0.40) {
    // Деревянный ящик-архив в углу
    const boxX = ox + 3.0;
    const boxZ = oz + 3.0;
    placeSolid(chunk, LIBRARY_WOOD, boxX, fy + 0.55, boxZ, 1.0, 1.1, 0.8, 'wood', { color: 0x6b4a2a });
    placeDecor(chunk, 'prop_accent', boxX, fy + 0.55, boxZ, 0.9, 0.9, 0.7, { color: 0x5c3d22 });
  }

  // ============================================================================
  // БУФЕРНАЯ ЗОНА — переход к другим биомам на расстоянии 300-400м
  // В чанках на границе библиотеки добавляются элементы, намекающие на смену биома
  // ============================================================================
  const distFromSpawn = Math.abs(cx) + Math.abs(cz);
  if (distFromSpawn >= 8 && distFromSpawn <= 12 && h2 > 0.70) {
    // Бетонная стена-перегородка, за которой начинается другой мир
    placeSolid(chunk, LIBRARY_CONCRETE, midX, fy + 2.0, oz + CHUNK_SIZE - 1.0, CHUNK_SIZE, 4.0, 0.6, 'concrete');
    placeSolid(chunk, LIBRARY_CONCRETE, midX, fy + 3.0, oz + CHUNK_SIZE - 0.7, 4.0, 3.0, 0.6, 'concrete', { color: 0x8a8a82 });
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

  // ============================================================================
  // АМБИЕНТНЫЙ СВЕТ библиотеки (без плавающих ламп)
  // ============================================================================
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
}
