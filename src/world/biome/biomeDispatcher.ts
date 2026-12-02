import { hash3i } from '../../utils/noise';
import type { WorldBiomeTheme, StairwellVariant, BiomeSubzoneKind } from '../WorldThemes';
import type { ChunkData } from '../ChunkBuilder';
import { buildAtriumChunk } from './atriumGenerator';
import { buildSluiceChunk } from './sluiceGenerator';
import { buildStairwellChunk } from './stairwellGenerator';
import { CHUNK_SIZE, getRareBiomeSecretIndex } from './biomeShared';

/**
 * Dispatcher for the three non-archive biomes.
 * Builds 100% bespoke procedural architecture with ZERO bookshelves,
 * ZERO floating desk lamps, mandatory parkour sections with faded high-res hints,
 * seamless hidden cross-biome transitions, and 100% physical colliders.
 */
export function buildDedicatedBiomeChunk(
  chunk: ChunkData,
  theme: Exclude<WorldBiomeTheme, 'archive'>,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number,
  stairwellVariant: StairwellVariant = 'ruined_overgrown'
): void {
  if (theme === 'atrium') {
    buildAtriumChunk(chunk, cx, cz, tier, worldSeed);
  } else if (theme === 'sluice') {
    buildSluiceChunk(chunk, cx, cz, tier, worldSeed);
  } else {
    buildStairwellChunk(chunk, cx, cz, tier, worldSeed, stairwellVariant);
  }
}

/**
 * Returns the authentic biome-specific subzone name for any world coordinate inside
 * Atrium, Sluices, or Stairwell #37 so HUD NEVER leaks Archive sector names.
 */
export function getBiomeSubzoneAtWorldPos(
  theme: Exclude<WorldBiomeTheme, 'archive'>,
  wx: number,
  wy: number,
  wz: number,
  worldSeed: number
): BiomeSubzoneKind {
  const cx = Math.floor(wx / CHUNK_SIZE);
  const cz = Math.floor(wz / CHUNK_SIZE);
  const tier = Math.floor((wy + 13.2) / 30.0);

  if (theme === 'atrium') {
    if (tier === 0 && (cx === 0 || cx === -1) && (cz === 0 || cz === -1)) return 'atrium_entry';
    const h0 = hash3i(cx, tier, cz, worldSeed + 1011);
    if ((tier === 0 && cx === 0 && cz === -2) || (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.88)) {
      return 'atrium_pools';
    }
    if ((tier === 0 && cx === -1 && cz === -2) || (Math.abs(cx) + Math.abs(cz) >= 3 && h0 >= 0.79 && h0 <= 0.88)) {
      return 'atrium_waterfall';
    }
    const secIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9101);
    if (secIdx === 0) return 'atrium_secret_observatory';
    if (secIdx === 1) return 'atrium_secret_conservatory';
    if (secIdx === 2) return 'atrium_secret_acoustic';
    if (secIdx === 3) return 'atrium_secret_sky_booth';

    const hArch = hash3i(cx, tier, cz, worldSeed + 7777);
    const arch = Math.floor(hArch * 6);
    if (arch === 0) return 'atrium_parkour_chasm';
    if (arch === 1) return 'atrium_amphitheater';
    if (arch === 2) return 'atrium_skybridges';
    if (arch === 3) return 'atrium_fragments';
    if (arch === 4) return 'atrium_colonnade';
    return 'atrium_escalator_hall';
  }

  if (theme === 'sluice') {
    if (tier === 0 && (cx === 0 || cx === -1) && (cz === 0 || cz === -1)) return 'sluice_entry';
    const h0 = hash3i(cx, tier, cz, worldSeed + 4111);
    if ((tier === 0 && cx === 0 && cz === -2) || (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.89)) {
      return 'sluice_monolith';
    }
    const secIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9202);
    if (secIdx === 0) return 'sluice_secret_caisson';
    if (secIdx === 1) return 'sluice_secret_abyss_turbine';
    if (secIdx === 2) return 'sluice_secret_pressure_vault';
    if (secIdx === 3) return 'sluice_secret_beacon';

    const hArch = hash3i(cx, tier, cz, worldSeed + 8888);
    const arch = Math.floor(hArch * 7);
    if (arch === 0) return 'sluice_canyon';
    if (arch === 1) return 'sluice_gate_lock';
    if (arch === 2) return 'sluice_pumping_hall';
    if (arch === 3) return 'sluice_spillway';
    if (arch === 4) return 'sluice_reservoir';
    if (arch === 5) return 'sluice_pipe_trestle';
    return 'sluice_turbine_well';
  }

  // Stairwell #37
  if (tier === 0 && (cx === 0 || cx === -1) && (cz === 0 || cz === -1)) return 'stairwell_entry';
  const secIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9303);
  if (secIdx === 0) return 'stairwell_secret_inverted';
  if (secIdx === 1) return 'stairwell_secret_phantom_hoist';
  if (secIdx === 2) return 'stairwell_secret_mailbox_shrine';
  if (secIdx === 3) return 'stairwell_secret_payphone_altar';

  const mod = Math.abs(cx * 5 + cz * 3 + tier * 7) % 7;
  if (mod === 0) return 'stairwell_shaft';
  if (mod === 1) return 'stairwell_collapsed_flight';
  if (mod === 2) return 'stairwell_corridor';
  if (mod === 3) return 'stairwell_elevator_hall';
  if (mod === 4) return 'stairwell_overpass';
  if (mod === 5) return 'stairwell_branch_vestibule';
  return 'stairwell_attic_machine';
}
