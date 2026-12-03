import { hash3i } from '../../utils/noise';
import type { WorldBiomeTheme, StairwellVariant, BiomeSubzoneKind } from '../WorldThemes';
import type { ChunkData } from '../ChunkBuilder';
import { CHUNK_SIZE } from './biomeShared';
import { buildLibraryChunk } from './libraryGenerator';

/**
 * Dispatcher for all biomes.
 * Library is the primary biome players spawn into after the wakeup room.
 * Other biomes (atrium, sluice, stairwell) are kept in code but disabled from
 * generation pending their global rework — they produce an empty safe chunk.
 */
export function buildDedicatedBiomeChunk(
  chunk: ChunkData,
  theme: WorldBiomeTheme,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number,
  stairwellVariant: StairwellVariant = 'ruined_overgrown'
): void {
  if (theme === 'library') {
    buildLibraryChunk(chunk, cx, cz, tier, worldSeed);
    return;
  }

  // Other biomes disabled pending global rework — emit empty safe chunk
  return;
}

/**
 * Returns the biome-specific subzone name for any world coordinate.
 * Currently only Library subzones are active; others are kept for type safety
 * but will never be returned since their generation is disabled.
 */
export function getBiomeSubzoneAtWorldPos(
  theme: WorldBiomeTheme,
  wx: number,
  wy: number,
  wz: number,
  worldSeed: number
): BiomeSubzoneKind {
  const cx = Math.floor(wx / CHUNK_SIZE);
  const cz = Math.floor(wz / CHUNK_SIZE);
  const tier = Math.floor((wy + 13.2) / 30.0);

  if (theme === 'library') {
    if (tier === 0 && Math.abs(cx) <= 1 && Math.abs(cz) <= 1) return 'library_entry';
    const h = hash3i(cx, tier, cz, worldSeed + 5011);
    if (h > 0.82) return 'library_shelves';
    if (h > 0.60) return 'library_platforms';
    if (h > 0.35) return 'library_fog_pit';
    return 'library_stair_connect';
  }

  // Fallback for disabled biomes
  return 'library_entry';
}
