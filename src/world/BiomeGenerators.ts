import * as THREE from 'three';
import { hash3i } from '../utils/noise';
import type { BiomeSubzoneKind, StairwellVariant, WorldBiomeTheme } from './WorldThemes';
import type { ChunkData, SurfaceMaterial } from './ChunkBuilder';
import type { LandmarkPartKind, PortalDoorDestinationKind } from './GigastructureLandmarks';

const _rootUp = new THREE.Vector3(0, 1, 0);
const _rootDir = new THREE.Vector3();
const _rootQuat = new THREE.Quaternion();
const _rootEuler = new THREE.Euler();

/**
 * Emits a true 3D cylindrical root segment (`root_bark`) oriented cleanly from point A to point B!
 * Eliminates flat rectangular foliage billboards in favor of sculptural, thick, branching 3D roots.
 */
function placeRootSegment(
  chunk: ChunkData,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  diameter: number,
  color = 0x5c4634,
  solid = false
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.08) return;
  _rootDir.set(dx / len, dy / len, dz / len);
  _rootQuat.setFromUnitVectors(_rootUp, _rootDir);
  _rootEuler.setFromQuaternion(_rootQuat, 'XYZ');
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  placeDecor(chunk, 'root_bark', cx, cy, cz, diameter, len + diameter * 0.25, diameter, {
    rotX: _rootEuler.x,
    rotY: _rootEuler.y,
    rotZ: _rootEuler.z,
    color,
  });
  if (solid && diameter >= 0.42) {
    chunk.colliders.push({
      minX: Math.min(x0, x1) - diameter * 0.35,
      maxX: Math.max(x0, x1) + diameter * 0.35,
      minZ: Math.min(z0, z1) - diameter * 0.35,
      maxZ: Math.max(z0, z1) + diameter * 0.35,
      minY: Math.min(y0, y1) - diameter * 0.25,
      topY: Math.max(y0, y1) + diameter * 0.25,
      surface: 'wood',
    });
  }
}

/**
 * Builds a horizontal floor/ceiling slab over `[ox, ox+CHUNK_SIZE] x [oz, oz+CHUNK_SIZE]`
 * WITH a clean rectangular cutout `[cutMinX, cutMaxX] x [cutMinZ, cutMaxZ]` so staircases pass
 * smoothly up to the next floor without ever colliding into a solid ceiling!
 * Optionally mounts slim safety railings along the cutout borders.
 */
function placeSlabWithStairCutout(
  chunk: ChunkData,
  floorKind: LandmarkPartKind,
  ox: number,
  oz: number,
  y: number,
  thickness: number,
  cutMinX: number,
  cutMaxX: number,
  cutMinZ: number,
  cutMaxZ: number,
  railColor?: number
): void {
  const maxX = ox + CHUNK_SIZE;
  const maxZ = oz + CHUNK_SIZE;
  const cy = y - thickness * 0.5;
  // North strip (oz .. cutMinZ)
  if (cutMinZ > oz + 0.1) {
    const sz = cutMinZ - oz;
    placeSolid(chunk, floorKind, ox + CHUNK_SIZE * 0.5, cy, oz + sz * 0.5, CHUNK_SIZE, thickness, sz, 'concrete');
  }
  // South strip (cutMaxZ .. maxZ)
  if (maxZ > cutMaxZ + 0.1) {
    const sz = maxZ - cutMaxZ;
    placeSolid(chunk, floorKind, ox + CHUNK_SIZE * 0.5, cy, cutMaxZ + sz * 0.5, CHUNK_SIZE, thickness, sz, 'concrete');
  }
  // West strip between cutMinZ .. cutMaxZ
  const midSpanZ = Math.max(0.1, cutMaxZ - cutMinZ);
  const midCutZ = (cutMinZ + cutMaxZ) * 0.5;
  if (cutMinX > ox + 0.1) {
    const sx = cutMinX - ox;
    placeSolid(chunk, floorKind, ox + sx * 0.5, cy, midCutZ, sx, thickness, midSpanZ, 'concrete');
  }
  // East strip between cutMinZ .. cutMaxZ
  if (maxX > cutMaxX + 0.1) {
    const sx = maxX - cutMaxX;
    placeSolid(chunk, floorKind, cutMaxX + sx * 0.5, cy, midCutZ, sx, thickness, midSpanZ, 'concrete');
  }
  // Optional safety railings along cutout edges on upper landing
  if (railColor !== undefined) {
    const midCutX = (cutMinX + cutMaxX) * 0.5;
    const midSpanX = Math.max(0.1, cutMaxX - cutMinX);
    placeSolid(chunk, 'prop_accent', cutMinX - 0.08, y + 0.52, midCutZ, 0.14, 1.04, midSpanZ, 'stone', { color: railColor, railing: true });
    placeSolid(chunk, 'prop_accent', cutMaxX + 0.08, y + 0.52, midCutZ, 0.14, 1.04, midSpanZ, 'stone', { color: railColor, railing: true });
    placeSolid(chunk, 'prop_accent', midCutX, y + 0.52, cutMinZ - 0.08, midSpanX, 1.04, 0.14, 'stone', { color: railColor, railing: true });
  }
}

const CHUNK_SIZE = 16.8; // 8 * 2.1m — matches CHUNK_CELLS * GRID_PITCH exactly
export const STAIRWELL_STORY_H = 5.6;

/** Shared entrance door Z plane across all biomes so SovietWakeupRoom attaches flush at z ∈ [5.20, 9.80] */
export const WAKEUP_DOOR_PLANE_Z = 5.20;
export const WAKEUP_DOOR_HALF_W = 0.68;
export const WAKEUP_DOOR_H = 2.52;

interface BoxOpts {
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  color?: number;
  railing?: boolean;
  arch?: boolean;
}

/**
 * Adds a visual LandmarkPart AND a matching physical AABBCollider in one atomic call.
 * Guarantees 100% collider coverage for every physical architectural element.
 */
function placeSolid(
  chunk: ChunkData,
  kind: LandmarkPartKind,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  surface: SurfaceMaterial = 'concrete',
  opts: BoxOpts = {}
): void {
  chunk.landmarkParts.push({
    kind,
    x,
    y,
    z,
    sx,
    sy,
    sz,
    rotY: opts.rotY,
    rotX: opts.rotX,
    rotZ: opts.rotZ,
    color: opts.color,
  });

  const ry = opts.rotY ?? 0;
  const c = Math.abs(Math.cos(ry));
  const s = Math.abs(Math.sin(ry));
  const effX = sx * c + sz * s;
  const effZ = sx * s + sz * c;

  chunk.colliders.push({
    minX: x - effX * 0.5,
    maxX: x + effX * 0.5,
    minZ: z - effZ * 0.5,
    maxZ: z + effZ * 0.5,
    minY: y - sy * 0.5,
    topY: y + sy * 0.5,
    surface,
    railing: opts.railing,
    arch: opts.arch,
  });
}

/** Adds purely visual non-blocking accents (faded parkour hints, chalk, recessed ceiling strips, hanging vines). */
function placeDecor(
  chunk: ChunkData,
  kind: LandmarkPartKind,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  opts: BoxOpts = {}
): void {
  chunk.landmarkParts.push({
    kind,
    x,
    y,
    z,
    sx,
    sy,
    sz,
    rotY: opts.rotY,
    rotX: opts.rotX,
    rotZ: opts.rotZ,
    color: opts.color,
  });
}

/**
 * Places a subtle high-res faded parkour hint decal flush against a wall face or springboard block.
 * Axis 'x' = decal faces ±X (thin in X, wide in Z); axis 'z' = decal faces ±Z (wide in X, thin in Z).
 */
function placeParkourHint(
  chunk: ChunkData,
  hintKind: 'parkour_hint_atrium' | 'parkour_hint_sluice' | 'parkour_hint_stairwell' | 'parkour_hint_archive',
  x: number,
  y: number,
  z: number,
  length: number,
  height: number,
  axis: 'x' | 'z'
): void {
  if (axis === 'x') {
    placeDecor(chunk, hintKind, x, y, z, 0.025, height, length);
  } else {
    placeDecor(chunk, hintKind, x, y, z, length, height, 0.025);
  }
}

/**
 * Places a springboard parkour block (height 0.58–0.78m — tuned squarely inside PlayerController's
 * SPRINGBOARD_MIN_HEIGHT..SPRINGBOARD_MAX_HEIGHT window for clean upward AND forward vaults!)
 * with a subtle faded biome-appropriate hint stripe on its front edge.
 */
function placeSpringboardBlock(
  chunk: ChunkData,
  matKind: LandmarkPartKind,
  hintKind: 'parkour_hint_atrium' | 'parkour_hint_sluice' | 'parkour_hint_stairwell',
  x: number,
  floorY: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  hintAxis: 'x' | 'z',
  hintSide: 1 | -1,
  color?: number
): void {
  placeSolid(chunk, matKind, x, floorY + sy * 0.5, z, sx, sy, sz, 'concrete', color ? { color } : {});
  // Subtle top-lip cap & faded hint on approach face
  if (hintAxis === 'z') {
    placeParkourHint(chunk, hintKind, x, floorY + sy * 0.54, z + hintSide * (sz * 0.5 + 0.018), sx * 0.92, sy * 0.72, 'z');
  } else {
    placeParkourHint(chunk, hintKind, x + hintSide * (sx * 0.5 + 0.018), floorY + sy * 0.54, z, sz * 0.92, sy * 0.72, 'x');
  }
}

/** Builds a smooth walkable straight stair flight with exact step colliders (<= 0.25m rise for auto-step). */
function buildStairFlight(
  chunk: ChunkData,
  kind: LandmarkPartKind,
  startX: number,
  startZ: number,
  startY: number,
  rise: number,
  run: number,
  width: number,
  axis: 'x' | 'z',
  dir: 1 | -1,
  surface: SurfaceMaterial = 'concrete'
): void {
  const stepCount = Math.max(4, Math.ceil(Math.abs(rise) / 0.24));
  const stepRise = rise / stepCount;
  const stepRun = run / stepCount;
  for (let i = 0; i < stepCount; i++) {
    const topY = startY + (i + 1) * stepRise;
    const thick = Math.max(0.28, Math.abs(stepRise) + 0.14);
    const along = (i + 0.5) * stepRun * dir;
    const x = axis === 'x' ? startX + along : startX;
    const z = axis === 'z' ? startZ + along : startZ;
    const sx = axis === 'x' ? stepRun + 0.04 : width;
    const sz = axis === 'z' ? stepRun + 0.04 : width;
    placeSolid(chunk, kind, x, topY - thick * 0.5, z, sx, thick, sz, surface);
  }
}

/**
 * Helper for rear spawn wall with a flush doorway opening at x ∈ [-0.68, +0.68], y ∈ [0, 2.52], z = 5.20
 * so the SovietWakeupRoom attaches physically right behind the door threshold with zero overlap!
 */
function buildRearWakeupDoorWall(
  chunk: ChunkData,
  wallKind: LandmarkPartKind,
  isRight: boolean,
  wallTopY: number
): void {
  const wallZ = WAKEUP_DOOR_PLANE_Z + 0.18;
  const wallT = 0.36;
  const sideInner = WAKEUP_DOOR_HALF_W; // 0.68
  const sideOuter = 8.40;
  const sideW = sideOuter - sideInner; // 7.72
  const sideCenterX = (sideInner + sideOuter) * 0.5 * (isRight ? 1 : -1);

  // Left/right full-height wall segments framing the doorway
  placeSolid(chunk, wallKind, sideCenterX, wallTopY * 0.5, wallZ, sideW, wallTopY, wallT, 'concrete');

  // Header lintel above the doorway (emitted cleanly by the right chunk so zero duplicate overlap)
  if (isRight) {
    const lintelH = Math.max(0.5, wallTopY - WAKEUP_DOOR_H);
    placeSolid(chunk, wallKind, 0.0, WAKEUP_DOOR_H + lintelH * 0.5, wallZ, WAKEUP_DOOR_HALF_W * 2 + 0.04, lintelH, wallT, 'concrete');
    // Subtle dark architectural frame trim around doorway
    placeDecor(chunk, 'prop_accent', -WAKEUP_DOOR_HALF_W - 0.04, WAKEUP_DOOR_H * 0.5, WAKEUP_DOOR_PLANE_Z - 0.02, 0.09, WAKEUP_DOOR_H, 0.08, { color: 0x35322e });
    placeDecor(chunk, 'prop_accent', WAKEUP_DOOR_HALF_W + 0.04, WAKEUP_DOOR_H * 0.5, WAKEUP_DOOR_PLANE_Z - 0.02, 0.09, WAKEUP_DOOR_H, 0.08, { color: 0x35322e });
    placeDecor(chunk, 'prop_accent', 0.0, WAKEUP_DOOR_H + 0.05, WAKEUP_DOOR_PLANE_Z - 0.02, WAKEUP_DOOR_HALF_W * 2 + 0.18, 0.10, 0.08, { color: 0x35322e });
  }
}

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
 * Deterministic subzone resolver matching the exact chunk archetypes for Atrium, Sluices, and Stairwell #37.
/**
 * Rare deterministic selector for the 4 unique hard-to-reach secret locations per biome.
 * Triggers only outside the immediate spawn area (`|cx| + |cz| >= 2`) with ~8.5% total chance
 * (~2.1% per specific secret), so every discovery feels rare, memorable, and unique!
 */
function getRareBiomeSecretIndex(
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number,
  salt: number
): -1 | 0 | 1 | 2 | 3 {
  if (Math.abs(cx) + Math.abs(cz) < 2) return -1;
  const roll = hash3i(cx, tier, cz, worldSeed + salt);
  if (roll <= 0.915) return -1;
  const pick = Math.abs(cx * 11 + cz * 17 + tier * 7 + salt) % 4;
  return pick as 0 | 1 | 2 | 3;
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

// =============================================================================
// 1. BRIGHT MEGA-ATRIUM ("Светлый Мега-Атриум")
// Zero floating lamps! Mandatory horizontal wallrun chasms, upward/forward
// springboard blocks with subtle terracotta-sand hints, pools, waterfalls,
// mundane fragments, and hidden real-time cross-biome transitions!
// =============================================================================
function buildAtriumChunk(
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
  const h0 = hash3i(cx, tier, cz, worldSeed + 1011);
  const h1 = hash3i(cx, tier, cz, worldSeed + 2027);
  const h2 = hash3i(cx, tier, cz, worldSeed + 3041);

  // Coffered luminous skylight slabs high above (attached to concrete beams — zero floating bulbs!)
  if (tier >= 0 && (Math.abs(cx + cz) % 2 === 0 || (cx === 0 && cz === 0))) {
    placeDecor(chunk, 'atrium_ceiling', midX, base + 24.5, midZ, CHUNK_SIZE - 0.6, 0.35, CHUNK_SIZE - 0.6);
  }

  // --- UNIQUE ATRIUM SPAWN GALLERY: (cx=-1..0, cz=0, tier=0) ---
  // Rear wall at z = +5.20 has a flush doorway opening directly into SovietWakeupRoom!
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const floorX = isRight ? 4.2 : -4.2;
    placeSolid(chunk, 'atrium_concrete', floorX, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, 'atrium_concrete', isRight, 7.2);
    // Side colonnade piers framing the hall
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 1.4, 1.35, 12.2, 1.35, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 4.6, 1.35, 12.2, 1.35, 'concrete');
    placeSolid(chunk, 'atrium_concrete', floorX, 7.1, 2.75, 8.4, 0.65, 5.5, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 8.15 : -8.15, 0.55, 2.75, 0.45, 1.1, 5.1, 'concrete', { railing: true });

    if (isRight) {
      // Flush ceiling light strip (no floating desk lamp!)
      placeDecor(chunk, 'emissive_warm', 0.0, 6.72, 2.4, 3.6, 0.12, 0.35);
      chunk.lamps.push({ x: 0.0, y: 5.0, z: 2.2, intensity: 4.8, unstable: false, phase: 0.3, fixture: 'none' });
    }
    return;
  }

  // Forward welcoming atrium concourse at (cx=-1..0, cz=-1, tier=0) with an introductory optional parkour side-wall
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    // Clear straight promenade x ∈ [-6.4, +6.4] leading straight ahead to pool & waterfall
    placeSolid(chunk, 'atrium_concrete', isRight ? 3.2 : -3.2, -0.35, midZ, 6.4, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.2 : -6.2, 6.5, midZ - 4.4, 1.3, 18.0, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.2 : -6.2, 6.5, midZ + 4.4, 1.3, 18.0, 1.3, 'concrete');
    // Upper skybridge gallery crossing 4.2m above (reachable via the springboard block on the right!)
    placeSolid(chunk, 'atrium_concrete', midX, 4.2, oz + 3.2, CHUNK_SIZE, 0.65, 4.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, 5.0, oz + 5.25, CHUNK_SIZE, 0.90, 0.28, 'concrete', { railing: true });

    if (isRight) {
      // Intro springboard bench + upward vertical wallrun panel leading up to the +4.2m gallery!
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', 4.6, 0.0, oz + 7.2, 2.0, 0.68, 1.15, 'z', 1);
      placeSolid(chunk, 'atrium_concrete', 5.9, 2.5, oz + 7.0, 0.45, 5.0, 5.8, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', 5.65, 2.2, oz + 7.0, 4.2, 1.35, 'x');
      chunk.lamps.push({ x: 1.5, y: 4.5, z: midZ, intensity: 4.8, unstable: false, phase: 1.1, fixture: 'none' });
    }
    return;
  }

  // --- DEDICATED ATRIUM SWIMMING POOL CHUNK (with overhead wallrun wall & springboard to upper terrace!) ---
  const isPoolChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.88);

  if (isPoolChunk) {
    const floorY = base;
    const poolBottom = floorY - 2.6;
    const waterY = floorY - 0.14;
    const basinW = 10.4;
    const basinL = 10.8;
    const rimW = (CHUNK_SIZE - basinW) * 0.5;
    const rimL = (CHUNK_SIZE - basinL) * 0.5;

    placeSolid(chunk, 'atrium_concrete', ox + rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + rimL * 0.5, basinW, 0.70, rimL, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + CHUNK_SIZE - rimL * 0.5, basinW, 0.70, rimL, 'concrete');

    placeSolid(chunk, 'pool_tile', midX, poolBottom - 0.25, midZ, basinW + 0.4, 0.50, basinL + 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX - basinW * 0.5 - 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX + basinW * 0.5 + 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ - basinL * 0.5 - 0.2, basinW, 2.65, 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ + basinL * 0.5 + 0.2, basinW, 2.65, 0.4, 'stone');

    for (let s = 0; s < 5; s++) {
      const sy = floorY - 0.45 - s * 0.42;
      const sz = midZ + basinL * 0.5 - 0.45 - s * 0.52;
      placeSolid(chunk, 'pool_tile', midX, sy - 0.16, sz, 3.4, 0.32, 0.54, 'stone');
    }

    // Parkour springboard bench on east rim + horizontal wallrun wall soaring above pool to upper balcony!
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 1.6, floorY, midZ + 4.2, 1.5, 0.68, 1.1, 'z', 1);
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 0.35, floorY + 3.0, midZ, 0.55, 6.2, 11.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + CHUNK_SIZE - 0.65, floorY + 2.5, midZ, 8.6, 1.4, 'x');
    // Elevated upper concrete balcony across north edge (only reachable via springboard + wallrun!)
    placeSolid(chunk, 'atrium_concrete', midX, floorY + 3.6, oz + 1.5, CHUNK_SIZE - 0.4, 0.55, 3.0, 'concrete');

    for (const [px, pz] of [
      [ox + 1.4, oz + 1.4],
      [ox + CHUNK_SIZE - 1.4, oz + 1.4],
      [ox + 1.4, oz + CHUNK_SIZE - 1.4],
      [ox + CHUNK_SIZE - 1.4, oz + CHUNK_SIZE - 1.4],
    ]) {
      placeSolid(chunk, 'atrium_concrete', px, floorY + 7.5, pz, 1.25, 16.0, 1.25, 'concrete');
    }

    chunk.waterVolumes.push({
      minX: midX - basinW * 0.5,
      maxX: midX + basinW * 0.5,
      minZ: midZ - basinL * 0.5,
      maxZ: midZ + basinL * 0.5,
      bottomY: poolBottom,
      surfaceY: waterY,
      kind: 'pool',
    });
    chunk.landmarkAnchors.push({ x: midX, y: floorY + 1.5, z: midZ + basinL * 0.5 + 1.4, kind: 'pool', labelRu: 'Атриумный бассейн' });
    chunk.lamps.push({ x: midX, y: floorY + 5.8, z: midZ, intensity: 5.5, unstable: false, phase: 0.7, fixture: 'none' });
    return;
  }

  // --- DEDICATED CLIFFSIDE WATERFALL CHUNK + PARKOUR LEDGE TO HIDDEN SLUICE TRANSITION ---
  const isWaterfallChunk =
    (tier === 0 && cx === -1 && cz === -2) ||
    (Math.abs(cx) + Math.abs(cz) >= 3 && h0 >= 0.79 && h0 <= 0.88);

  if (isWaterfallChunk) {
    const floorY = base;
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.4, oz + 3.8, CHUNK_SIZE, 0.8, 7.6, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.2, floorY - 0.4, midZ + 3.2, 4.4, 0.8, 10.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 4.25, floorY + 0.5, midZ + 3.2, 0.3, 1.0, 10.0, 'concrete', { railing: true });
    // Springboard block on viewing bridge + sheer horizontal wallrun slab along the chasm to a hidden drainage ledge!
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 2.4, floorY, oz + 12.2, 1.8, 0.70, 1.1, 'z', 1);
    placeSolid(chunk, 'atrium_concrete', ox + 0.45, floorY + 2.2, midZ + 3.6, 0.65, 5.4, 9.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 0.80, floorY + 1.8, midZ + 3.6, 7.2, 1.35, 'x');
    // Hidden rocky/concrete drain shelf on far side across the waterfall chasm -> Flooded Sluices!
    placeSolid(chunk, 'sluice_concrete', ox + 3.0, floorY - 0.4, oz + 14.4, 5.2, 0.8, 4.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + 1.1, floorY + 1.3, oz + 14.4, 0.45, 2.8, 2.8, 'concrete');
    placeDecor(chunk, 'emissive_blue', ox + 1.36, floorY + 2.4, oz + 14.4, 0.08, 0.14, 1.8, { color: 0x729ab5 });
    if (Math.abs(cx) + Math.abs(cz) >= 3) {
      chunk.biomeTransitions.push({
        id: `atrium_wf_sluice_${cx}_${cz}_${tier}`,
        x: ox + 2.1,
        y: floorY + 1.1,
        z: oz + 14.4,
        radius: 1.45,
        targetTheme: 'sluice',
        style: 'drain_tunnel',
        labelRu: 'Водосброс в Затопленные Шлюзы',
      });
    }

    placeSolid(chunk, 'sluice_concrete', midX - 2.6, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 1.8, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    chunk.waterVolumes.push({
      minX: midX - 2.3,
      maxX: midX + 1.5,
      minZ: oz + 0.5,
      maxZ: oz + 7.65,
      bottomY: floorY - 0.05,
      surfaceY: floorY + 0.16,
      kind: 'shallow',
    });
    chunk.waterVolumes.push({
      minX: midX - 2.25,
      maxX: midX + 1.45,
      minZ: oz + 7.65,
      maxZ: oz + 7.95,
      bottomY: floorY - 19.5,
      surfaceY: floorY + 0.14,
      kind: 'waterfall',
      rotY: 0,
    });
    chunk.landmarkAnchors.push({ x: ox + CHUNK_SIZE - 2.2, y: floorY + 1.5, z: midZ + 3.2, kind: 'waterfall', labelRu: 'Обрыв с водопадом' });
    return;
  }

  // --- 4 RARE, UNIQUE, HARD-TO-REACH ATRIUM SECRETS (~8.5% total / ~2.1% each — ZERO generic spheres!) ---
  const atriumSecretIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9101);
  if (atriumSecretIdx >= 0) {
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');

    if (atriumSecretIdx === 0) {
      // ATRIUM SECRET #1: "Купол Маятника Фуко" (+9.6m) — Swinging Foucault Pendulum + Low-G!
      placeSolid(chunk, 'atrium_concrete', ox + 2.2, base + 5.6, midZ, 0.65, 11.4, 12.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.2, base + 5.6, midZ, 0.65, 11.4, 12.2, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 2.56, base + 3.2, midZ + 1.2, 7.2, 1.35, 'x');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + CHUNK_SIZE - 2.56, base + 6.8, midZ - 1.2, 7.2, 1.35, 'x');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 5.0, base, midZ + 4.2, 1.6, 0.74, 1.2, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 4.4, base + 3.6, midZ - 3.6, 3.6, 0.55, 3.6, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 5.2, base + 3.88, midZ - 2.2, 1.4, 0.68, 1.2, 'x', -1);
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 4.4, base + 6.9, midZ + 3.4, 3.6, 0.55, 3.6, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 4.8, base + 7.18, midZ + 1.8, 1.4, 0.68, 1.2, 'z', 1);
      placeSolid(chunk, 'atrium_concrete', midX, base + 9.6, midZ - 0.6, 7.6, 0.55, 7.6, 'concrete');
      for (const [cxOff, czOff] of [[-3.3, -3.3], [3.3, -3.3], [-3.3, 3.3], [3.3, 3.3]]) {
        placeSolid(chunk, 'atrium_concrete', midX + cxOff, base + 12.6, midZ - 0.6 + czOff, 0.48, 5.6, 0.48, 'concrete');
      }
      // Circular brass compass dial inset on observatory floor beneath the giant swinging pendulum
      placeDecor(chunk, 'prop_accent', midX, base + 9.90, midZ - 0.6, 3.6, 0.05, 3.6, { color: 0x5c4f3a });
      chunk.biomeAnomalies.push({
        id: `anom_atrium_pendulum_${cx}_${cz}_${tier}`,
        kind: 'atrium_foucault_pendulum',
        x: midX,
        y: base + 10.6,
        z: midZ - 0.6,
        radius: 5.5,
        seed: cx * 37 + cz * 19,
        labelRu: 'Маятник Невозможной Гравитации',
      });
      chunk.plaques.push({
        x: midX,
        y: base + 9.90,
        z: midZ + 2.3,
        rotY: 0,
        variant: 2,
        codeText: 'СЕКРЕТ АТРИУМА · КУПОЛ МАЯТНИКА',
        subText: 'Бронзовый отвес раскачивается по кругу, который никому не удавалось измерить. Здесь тело весит вдвое меньше.',
        noteId: `secret_atrium_pendulum_${cx}_${cz}_${tier}`,
        loreIdx: 22,
      });
      chunk.lamps.push({ x: midX, y: base + 14.0, z: midZ - 0.6, intensity: 6.0, unstable: false, phase: 0.8, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX, y: base + 10.8, z: midZ - 0.6, kind: 'secret_atrium_pendulum', labelRu: 'Купол Маятника Фуко' });
      return;
    }

    if (atriumSecretIdx === 1) {
      // ATRIUM SECRET #2: "Стеклянный Зимний Сад в Пустоте" (+7.4m) — Rotating Light Prism Conservatory!
      const gy = base + 7.4;
      buildStairFlight(chunk, 'atrium_concrete', ox + 3.2, oz + 14.2, base, 4.2, 7.0, 2.4, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 3.2, base + 4.2 - 0.25, oz + 5.6, 3.2, 0.50, 3.2, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.0, base + 4.2, oz + 5.2, 1.3, 0.70, 1.2, 'x', 1);
      // Low aluminum greenhouse truss requiring clean 1.40m slide onto the glass deck!
      placeSolid(chunk, 'atrium_concrete', midX + 1.2, gy - 0.25, midZ - 0.6, 8.2, 0.50, 8.2, 'concrete');
      placeSolid(chunk, 'prop_accent', ox + 6.8, gy + 2.25, midZ - 0.6, 0.65, 1.70, 4.8, 'stone', { color: 0x566468 });
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 6.44, gy + 1.62, midZ - 0.6, 3.6, 0.44, 'x');
      // Perimeter glass conservatory arches & dead concrete planters
      for (const side of [-1, 1]) {
        placeDecor(chunk, 'glass_cyan', midX + 1.2, gy + 2.2, midZ - 0.6 + side * 3.9, 7.6, 4.2, 0.10, { color: 0x62b4bc });
      }
      chunk.biomeAnomalies.push({
        id: `anom_atrium_prism_${cx}_${cz}_${tier}`,
        kind: 'atrium_light_prism',
        x: midX + 1.6,
        y: gy + 2.2,
        z: midZ - 0.6,
        radius: 5.0,
        seed: cx * 29 + cz * 43,
        labelRu: 'Кристаллическая Призма Света',
      });
      chunk.plaques.push({
        x: midX + 1.6,
        y: gy + 0.04,
        z: midZ + 2.2,
        rotY: 0,
        variant: 1,
        codeText: 'СЕКРЕТ АТРИУМА · СТЕКЛЯННЫЙ САД',
        subText: 'Оранжерея без единого растения и без неба сверху — только стекло, собирающее свет из пустоты.',
        noteId: `secret_atrium_conservatory_${cx}_${cz}_${tier}`,
        loreIdx: 21,
      });
      chunk.lamps.push({ x: midX + 1.6, y: gy + 4.2, z: midZ - 0.6, intensity: 5.8, unstable: false, phase: 1.4, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX + 1.6, y: gy + 1.5, z: midZ - 0.6, kind: 'secret_atrium_conservatory', labelRu: 'Стеклянный Зимний Сад' });
      return;
    }

    if (atriumSecretIdx === 2) {
      // ATRIUM SECRET #3: "Зал Резонансного Камертона" (+8.0m) — Vibrating Acoustic Tuning Fork + Updraft!
      const ay = base + 8.0;
      placeSolid(chunk, 'atrium_concrete', ox + 2.0, base + 4.8, midZ, 0.60, 9.6, 13.0, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 2.34, base + 5.2, midZ, 8.6, 1.4, 'x');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.2, base, oz + 13.4, 1.6, 0.74, 1.2, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 4.2, base + 4.2, oz + 7.4, 3.2, 0.50, 3.4, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.2, base + 4.45, oz + 6.4, 1.4, 0.68, 1.1, 'z', -1);
      // Resonant Acoustic Balcony (+8.0m)
      placeSolid(chunk, 'atrium_concrete', midX + 1.0, ay - 0.25, midZ - 1.2, 8.0, 0.50, 7.6, 'concrete');
      placeSolid(chunk, 'prop_accent', midX + 1.0, ay + 0.35, midZ - 1.2, 2.8, 0.70, 2.2, 'stone', { color: 0x5c6266 });
      chunk.biomeAnomalies.push({
        id: `anom_atrium_fork_${cx}_${cz}_${tier}`,
        kind: 'atrium_acoustic_fork',
        x: midX + 1.0,
        y: ay + 2.25,
        z: midZ - 1.2,
        radius: 4.8,
        seed: cx * 17 + cz * 53,
        labelRu: 'Резонансный Камертон',
      });
      chunk.plaques.push({
        x: midX + 1.0,
        y: ay + 0.04,
        z: midZ + 1.8,
        rotY: 0,
        variant: 0,
        codeText: 'СЕКРЕТ АТРИУМА · РЕЗОНАНСНЫЙ КАМЕРТОН',
        subText: 'Две стальные дуги гудят на частоте, от которой ноги сами отрываются от бетона.',
        noteId: `secret_atrium_acoustic_${cx}_${cz}_${tier}`,
        loreIdx: 23,
      });
      chunk.lamps.push({ x: midX + 1.0, y: ay + 4.4, z: midZ - 1.2, intensity: 5.5, unstable: false, phase: 2.1, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX + 1.0, y: ay + 1.5, z: midZ - 1.2, kind: 'secret_atrium_acoustic_hall', labelRu: 'Зал Камертона' });
      return;
    }

    // ATRIUM SECRET #4: "Подвесной Командный Пункт" (+8.8m) — Levitating CRT Monitor Obelisk!
    const by = base + 8.8;
    // Alternating twin concrete pylons for zigzag wallrun climb
    placeSolid(chunk, 'atrium_concrete', midX - 4.4, base + 5.2, midZ + 2.2, 0.65, 10.4, 7.2, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX + 4.4, base + 6.4, midZ - 1.8, 0.65, 10.4, 7.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 4.04, base + 3.8, midZ + 2.2, 5.2, 1.3, 'x');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX + 4.04, base + 7.2, midZ - 1.8, 5.2, 1.3, 'x');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX - 2.6, base, midZ + 4.8, 1.5, 0.72, 1.2, 'z', -1);
    placeSolid(chunk, 'atrium_concrete', midX + 2.2, base + 4.8, midZ + 1.4, 3.0, 0.45, 3.0, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX + 2.2, base + 5.02, midZ + 0.6, 1.3, 0.68, 1.1, 'z', -1);
    // Cantilevered panoramic dispatcher booth (+8.8m)
    placeSolid(chunk, 'atrium_concrete', midX, by - 0.25, midZ - 2.4, 7.4, 0.50, 6.2, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, by + 4.2, midZ - 2.4, 7.4, 0.42, 6.2, 'concrete');
    placeDecor(chunk, 'glass_cyan', midX, by + 2.0, midZ - 5.4, 7.0, 3.8, 0.10, { color: 0x629ca8 });
    chunk.biomeAnomalies.push({
      id: `anom_atrium_crt_${cx}_${cz}_${tier}`,
      kind: 'atrium_crt_obelisk',
      x: midX,
      y: by + 2.1,
      z: midZ - 2.4,
      radius: 4.8,
      seed: cx * 41 + cz * 13,
      labelRu: 'ЭЛТ-Обелиск Дежурного',
    });
    chunk.plaques.push({
      x: midX - 2.1,
      y: by + 0.04,
      z: midZ - 0.2,
      rotY: 0.4,
      variant: 3,
      codeText: 'СЕКРЕТ АТРИУМА · КОМАНДНЫЙ ПУНКТ',
      subText: 'Семь экранов показывают пустые коридоры этажом ниже — но с задержкой в три минуты.',
      noteId: `secret_atrium_sky_booth_${cx}_${cz}_${tier}`,
      loreIdx: 24,
    });
    chunk.lamps.push({ x: midX, y: by + 3.7, z: midZ - 2.4, intensity: 5.2, unstable: true, phase: 3.2, fixture: 'none' });
    chunk.landmarkAnchors.push({ x: midX, y: by + 1.5, z: midZ - 2.4, kind: 'secret_atrium_sky_booth', labelRu: 'Подвесной Командный Пункт' });
    return;
  }

  // --- 6 DISTINCT MANDATORY-PARKOUR & EXPLORATION ATRIUM ARCHETYPES ---
  const hArchAtrium = hash3i(cx, tier, cz, worldSeed + 7777);
  const archetype = Math.floor(hArchAtrium * 6);
  const primaryY = base + (h1 > 0.68 ? 4.4 : 0.0);

  if (archetype === 0) {
    // MANDATORY WALLRUN + FORWARD SPRINGBOARD CHASM!
    // Two separated concrete ledges with an 8.4m drop between them — NO plain bridge!
    // Cross via long smooth concrete wallrun panels on both sides OR springboard-forward vault blocks!
    const nsChasm = (cx + cz) % 2 === 0;
    if (nsChasm) {
      // North & South landing decks (z ∈ [oz, oz+4.2] and [oz+12.6, oz+16.8])
      placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + 2.1, CHUNK_SIZE, 0.70, 4.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + CHUNK_SIZE - 2.1, CHUNK_SIZE, 0.70, 4.2, 'concrete');
      // Twin smooth horizontal wallrun walls flanking the chasm (x = midX ± 3.3) with subtle terracotta hints!
      placeSolid(chunk, 'atrium_concrete', midX - 3.6, primaryY + 2.3, midZ, 0.65, 5.4, 9.6, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX + 3.6, primaryY + 2.3, midZ, 0.65, 5.4, 9.6, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX - 3.24, primaryY + 1.9, midZ, 7.6, 1.45, 'x');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX + 3.24, primaryY + 1.9, midZ, 7.6, 1.45, 'x');
      // Forward springboard blocks right on the abyss lips (run + hold Space/E to launch across!)
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + 3.55, 2.2, 0.66, 0.95, 'z', -1);
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + CHUNK_SIZE - 3.55, 2.2, 0.66, 0.95, 'z', 1);
      // Small mid-chasm stepping pier offset to the side for wall-to-wall momentum chains
      placeSolid(chunk, 'atrium_concrete', midX + 1.4, primaryY - 0.25, midZ, 2.2, 0.55, 2.2, 'concrete');
    } else {
      // East & West landing decks separated by an X-chasm
      placeSolid(chunk, 'atrium_concrete', ox + 2.1, primaryY - 0.35, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.1, primaryY - 0.35, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 2.3, midZ - 3.6, 9.6, 5.4, 0.65, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 2.3, midZ + 3.6, 9.6, 5.4, 0.65, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 1.9, midZ - 3.24, 7.6, 1.45, 'z');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 1.9, midZ + 3.24, 7.6, 1.45, 'z');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 3.55, primaryY, midZ, 0.95, 0.66, 2.2, 'x', -1);
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 3.55, primaryY, midZ, 0.95, 0.66, 2.2, 'x', 1);
    }
  } else if (archetype === 1) {
    // STEPPED CONCRETE AMPHITHEATER WITH MANDATORY UPWARD SPRINGBOARD TO MEZZANINE (+3.9m, NO STAIRS!)
    placeSolid(chunk, 'atrium_concrete', ox + 4.6, base - 0.35, midZ, 9.2, 0.70, CHUNK_SIZE, 'concrete');
    // Upper concrete mezzanine +3.9m high along east half — no stairs, climb via springboard up + vertical wallrun!
    placeSolid(chunk, 'atrium_concrete', ox + 13.0, base + 3.9 - 0.35, midZ, 7.6, 0.70, CHUNK_SIZE, 'concrete');
    // Sheer wall below mezzanine edge with subtle parkour hint
    placeSolid(chunk, 'atrium_concrete', ox + 9.45, base + 1.85, midZ, 0.55, 4.0, 12.6, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 9.14, base + 1.95, midZ, 8.2, 1.4, 'x');
    // Twin springboard blocks positioned at exact upward launch distance from the +3.9m lip
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 7.2, base, midZ - 2.8, 1.15, 0.74, 2.1, 'x', -1);
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 7.2, base, midZ + 2.8, 1.15, 0.74, 2.1, 'x', -1);
    // Second higher overhanging terrace (+7.8m) reachable from mezzanine via another springboard!
    placeSolid(chunk, 'atrium_concrete', ox + 4.4, base + 7.8 - 0.35, oz + 4.2, 8.2, 0.65, 6.2, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 10.6, base + 3.9, oz + 4.2, 1.2, 0.72, 2.0, 'x', 1);

    // Deeply hidden, host-biome-blended concrete service recess tucked behind upper terrace (+7.8m) -> Stairwell #37!
    // Uses pure Atrium concrete (ZERO green Door #37 slab sticking out in the bright Atrium!)
    if (h2 > 0.84 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'atrium_concrete', ox + 1.2, base + 7.8 + 1.5, oz + 2.1, 0.55, 3.0, 2.6, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + 2.3, base + 7.8 + 2.8, oz + 1.4, 2.2, 0.45, 1.8, 'concrete');
      placeDecor(chunk, 'prop_accent', ox + 1.50, base + 7.8 + 1.28, oz + 1.9, 0.08, 2.46, 1.18, { color: 0x8e897f });
      placeDecor(chunk, 'prop_accent', ox + 1.56, base + 7.8 + 1.12, oz + 2.32, 0.05, 0.16, 0.04, { color: 0x5c5850 });
      chunk.biomeTransitions.push({
        id: `atrium_hidden_stairwell_${cx}_${cz}_${tier}`,
        x: ox + 2.05,
        y: base + 7.8 + 1.1,
        z: oz + 1.9,
        radius: 1.15,
        targetTheme: 'stairwell',
        style: 'door37',
        labelRu: 'Потайная бетонная створка',
      });
    }
  } else if (archetype === 2) {
    // INTERSECTING SKYBRIDGES WITH BROKEN CENTER SPAN + PARALLEL WALLRUN WALLS
    placeSolid(chunk, 'atrium_concrete', ox + 2.8, primaryY - 0.35, midZ, 5.6, 0.70, 5.0, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.8, primaryY - 0.35, midZ, 5.6, 0.70, 5.0, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + 2.8, 5.0, 0.70, 5.6, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + CHUNK_SIZE - 2.8, 5.0, 0.70, 5.6, 'concrete');
    // Floating center concrete island + springboard launch curbs on bridge tips
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.10, midZ, 2.6, 0.50, 2.6, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.9, primaryY, midZ, 0.85, 0.62, 1.9, 'x', -1);
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + 4.9, 1.9, 0.62, 0.85, 'z', -1);
    // Flanking curved/offset wallrun fins spanning diagonally above the gap
    placeSolid(chunk, 'atrium_concrete', midX - 3.6, primaryY + 2.4, midZ - 3.6, 0.55, 5.2, 5.6, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 3.29, primaryY + 1.9, midZ - 3.6, 4.4, 1.3, 'x');
    // High dramatic skybridge 9.2m overhead
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 9.2, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX - 1.95, primaryY + 10.0, midZ, 0.30, 0.90, CHUNK_SIZE, 'concrete', { railing: true });
    placeSolid(chunk, 'atrium_concrete', midX + 1.95, primaryY + 10.0, midZ, 0.30, 0.90, CHUNK_SIZE, 'concrete', { railing: true });
  } else if (archetype === 3) {
    // GRAND GALLERY WITH UNCANNY MUNDANE FRAGMENTS + UPPER PARKOUR BALCONIES
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    for (const dx of [-6.4, 6.4]) {
      for (const dz of [-6.4, 6.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, primaryY + 7.0, midZ + dz, 1.35, 14.8, 1.35, 'concrete');
      }
    }
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ - 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ + 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');

    // Perimeter upper walkway (+4.2m) reached by springboarding off the mundane objects below!
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 4.2, oz + 1.8, CHUNK_SIZE - 1.2, 0.55, 3.2, 'concrete');

    if (h2 > 0.78) {
      // Surreal bus stop shelter + payphone booth (the bench acts as a springboard!)
      placeSolid(chunk, 'concrete', midX, primaryY + 1.5, midZ - 2.4, 5.4, 3.0, 0.28, 'concrete', { color: 0x807e78 });
      placeSolid(chunk, 'concrete', midX, primaryY + 3.1, midZ - 1.2, 5.8, 0.24, 2.7, 'concrete', { color: 0x6c6a64 });
      placeSolid(chunk, 'prop_accent', midX - 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSolid(chunk, 'prop_accent', midX + 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ - 1.4, 3.2, 0.56, 0.64, 'z', 1, 0x7c5d3a);
      placeSolid(chunk, 'prop_accent', midX + 3.8, primaryY + 1.3, midZ - 1.5, 1.05, 2.6, 1.05, 'stone', { color: 0x7d362c });
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 1.6, kind: 'bus_stop', labelRu: 'Автобусная остановка' });
    } else if (h2 > 0.56) {
      // Surreal lone concrete office desk & glowing monitor
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ, 2.2, 0.78, 1.1, 'z', 1, 0x6b5c49);
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.16, midZ - 0.2, 0.78, 0.56, 0.42, 'stone', { color: 0x8e8a7d });
      placeDecor(chunk, 'emissive_blue', midX, primaryY + 1.18, midZ + 0.04, 0.62, 0.40, 0.04);
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 2.4, kind: 'floating_office', labelRu: 'Одинокий офис' });
    } else if (h2 > 0.34) {
      // Dry circular monumental fountain basin with sculpted dry plinths + springboard ledge
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 0.35, midZ - 2.6, 5.6, 0.70, 0.55, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 0.35, midZ + 2.6, 5.6, 0.70, 0.55, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX - 2.6, primaryY + 0.35, midZ, 0.55, 0.70, 4.8, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX + 2.6, primaryY + 0.35, midZ, 0.55, 0.70, 4.8, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 1.1, midZ, 1.6, 2.2, 1.6, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 0.38, midZ + 2.90, 3.2, 0.48, 'z');
    } else {
      // Empty supermarket gondola rack + waiting-hall bench
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.25, midZ, 5.2, 2.5, 0.24, 'stone', { color: 0x9b968a });
      for (let sh = 0; sh < 4; sh++) {
        placeSolid(chunk, 'prop_accent', midX, primaryY + 0.35 + sh * 0.58, midZ, 5.1, 0.08, 1.18, 'stone', { color: 0xb6b0a2 });
      }
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ + 2.4, 2.6, 0.58, 0.72, 'z', 1, 0x6f7578);
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 3.2, kind: 'supermarket_rack', labelRu: 'Стеллаж супермаркета' });
    }
  } else if (archetype === 4) {
    // MONUMENTAL COLONNADE HALL WITH PARKOUR WALLS & DEEPLY HIDDEN CONCRETE ARCHIVE RECESS
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, base + 12.5, midZ, CHUNK_SIZE, 0.90, CHUNK_SIZE, 'concrete');
    for (const dx of [-4.8, 4.8]) {
      for (const dz of [-5.4, 0, 5.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, base + 6.2, midZ + dz, 1.35, 12.6, 1.35, 'concrete');
      }
    }
    // Floating mid-air parkour ledges along the colonnade columns
    placeSolid(chunk, 'atrium_concrete', midX - 2.6, base + 3.2, midZ - 3.2, 3.0, 0.50, 3.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX + 2.6, base + 5.6, midZ + 2.4, 3.2, 0.50, 3.8, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX - 2.6, base, midZ + 1.4, 1.8, 0.72, 1.1, 'z', 1);
    // Wallrun panel bridging the two elevated pads
    placeSolid(chunk, 'atrium_concrete', midX + 0.1, base + 4.8, midZ - 0.4, 0.45, 3.6, 5.8, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 0.15, base + 4.5, midZ - 0.4, 4.6, 1.25, 'x');

    // Deeply camouflaged narrow concrete service seam hidden behind the far +5.6m colonnade pillar -> Liminal Archive!
    if (h2 > 0.84 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'atrium_concrete', midX + 2.6, base + 5.6 + 1.5, midZ + 4.25, 2.4, 3.0, 0.44, 'concrete');
      placeDecor(chunk, 'prop_accent', midX + 2.6, base + 5.6 + 1.3, midZ + 3.98, 1.15, 2.45, 0.08, { color: 0x868176 });
      chunk.biomeTransitions.push({
        id: `atrium_to_archive_${cx}_${cz}_${tier}`,
        x: midX + 2.6,
        y: base + 5.6 + 1.1,
        z: midZ + 3.45,
        radius: 1.15,
        targetTheme: 'archive',
        style: 'archive_arch',
        labelRu: 'Скрытая бетонная ниша',
      });
    }
  } else if (archetype === 5) {
    // 5. FROZEN ESCALATOR CONCOURSE & HANGING WAITING GALLERY (new Atrium POI + parkour beams!)
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Broad ceremonial concrete escalator ramp ascending smoothly from z = oz+14 -> oz+2 (+5.2m upper concourse!)
    buildStairFlight(chunk, 'atrium_concrete', midX, oz + 13.4, base, 5.2, 9.2, 3.4, 'z', -1);
    // Sleek dark rubber/aluminum escalator balustrades flanking the frozen steps
    placeSolid(chunk, 'prop_accent', midX - 1.95, base + 3.1, oz + 8.8, 0.24, 1.1, 9.6, 'stone', { color: 0x5c6064, rotX: 0.51 });
    placeSolid(chunk, 'prop_accent', midX + 1.95, base + 3.1, oz + 8.8, 0.24, 1.1, 9.6, 'stone', { color: 0x5c6064, rotX: 0.51 });
    // Upper sunlit concourse deck (+5.2m) with empty waiting benches & glass balustrade
    placeSolid(chunk, 'atrium_concrete', midX, base + 5.2 - 0.30, oz + 2.2, CHUNK_SIZE - 0.8, 0.60, 4.2, 'concrete');
    placeSolid(chunk, 'prop_accent', midX - 4.4, base + 5.55, oz + 2.2, 2.8, 0.48, 0.65, 'stone', { color: 0x7a756b });
    placeSolid(chunk, 'prop_accent', midX + 4.4, base + 5.55, oz + 2.2, 2.8, 0.48, 0.65, 'stone', { color: 0x7a756b });
    // Side high-speed parkour wallrun beams spanning alongside the escalator (+3.4m)
    placeSolid(chunk, 'atrium_concrete', ox + 1.6, base + 4.2, midZ, 0.55, 6.4, 11.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 1.92, base + 3.6, midZ, 8.0, 1.35, 'x');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 3.2, base, oz + 12.6, 1.5, 0.72, 1.1, 'z', -1);
    // Overhead suspended departure sign board (completely blank — eerie liminal concourse!)
    placeSolid(chunk, 'prop_accent', midX, base + 8.8, oz + 4.8, 6.2, 1.15, 0.28, 'stone', { color: 0x3b4044 });
    placeDecor(chunk, 'emissive_warm', midX, base + 8.8, oz + 4.98, 5.6, 0.78, 0.04, { color: 0xe6d9be });
    chunk.landmarkAnchors.push({ x: midX, y: base + 6.4, z: oz + 2.2, kind: 'escalator_concourse', labelRu: 'Застывший эскалатор' });
  }

  // Ambient architectural light strictly without floating desk-lamp mesh!
  if (h2 > 0.42) {
    chunk.lamps.push({
      x: midX,
      y: primaryY + 5.4,
      z: midZ,
      intensity: 4.5,
      unstable: false,
      phase: h1 * 12,
      coldConcrete: false,
      fixture: 'none',
    });
  }
}

// =============================================================================
// 2. FLOODED SLUICES ("Затопленные Шлюзы")
// Completely non-linear multi-tier hydro-megastructure: flooded wallrun canyons,
// half-lowered sluice gates (slide under / springboard over), multi-level pumping
// halls with giant pipes, cascading spillways, piling reservoirs & hidden transitions!
// ZERO floating lamps!
// =============================================================================
function buildSluiceChunk(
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
  const h0 = hash3i(cx, tier, cz, worldSeed + 4111);
  const h1 = hash3i(cx, tier, cz, worldSeed + 5119);
  const h2 = hash3i(cx, tier, cz, worldSeed + 6131);

  // --- UNIQUE SLUICE SPAWN LOCK: (cx=-1..0, cz=0, tier=0) ---
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    placeSolid(chunk, 'sluice_concrete', fx, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, 'sluice_concrete', isRight, 8.6);
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.8 : -7.8, 5.5, 2.6, 1.4, 12.0, 5.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', fx, 8.4, 2.6, 8.4, 1.1, 2.2, 'concrete');

    if (isRight) {
      placeDecor(chunk, 'emissive_blue', 0.0, 7.8, 2.6, 3.2, 0.12, 0.24, { color: 0x8eb4cc });
      placeDecor(chunk, 'chalk_0', 6.95, 1.85, 2.8, 0.04, 0.72, 1.92);
      chunk.lamps.push({ x: 0.0, y: 5.2, z: 2.0, intensity: 4.6, unstable: false, phase: 0.4, coldConcrete: true, fixture: 'none' });
    }
    return;
  }

  // Forward sluice approach channel at (cx=-1..0, cz=-1, tier=0) — dry central catwalk + side pipes + shallow water
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    placeSolid(chunk, 'sluice_concrete', isRight ? 1.1 : -1.1, -0.35, midZ, 2.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, -0.80, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: isRight ? 2.22 : ox + 0.2,
      maxX: isRight ? ox + CHUNK_SIZE - 0.2 : -2.22,
      minZ: oz + 0.05,
      maxZ: oz + CHUNK_SIZE - 0.05,
      bottomY: -0.45,
      surfaceY: -0.06,
      kind: 'shallow',
    });
    // Heavy brutalist angled buttresses & collector pipes mounted to side walls
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ - 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ + 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'prop_accent', isRight ? 6.3 : -6.3, 3.2, midZ, 0.95, 0.95, CHUNK_SIZE, 'stone', { color: 0x2c363b });
    placeSolid(chunk, 'sluice_concrete', midX, 11.4, midZ, CHUNK_SIZE, 1.2, 2.2, 'concrete');
    if (isRight) {
      placeDecor(chunk, 'emissive_blue', 0.0, 10.75, midZ, 4.4, 0.12, 0.24, { color: 0x8eb4cc });
      chunk.lamps.push({ x: 0.0, y: 6.0, z: midZ, intensity: 4.4, unstable: false, phase: 1.5, coldConcrete: true, fixture: 'none' });
    }
    return;
  }

  // --- MONOLITH BLACK SPHERE CHAMBER (multi-tier gallery ring around glossy obsidian sphere!) ---
  const isMonolithChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.89);

  if (isMonolithChunk) {
    const floorY = base;
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.16, midZ, 6.8, 0.56, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 0.14, midZ, 4.4, 0.36, 4.4, 'concrete');
    placeSolid(chunk, 'monolith_sphere', midX, floorY + 3.25, midZ, 4.2, 4.2, 4.2, 'stone');
    for (const [px, pz] of [
      [ox + 1.5, oz + 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + 1.5],
      [ox + 1.5, oz + CHUNK_SIZE - 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + CHUNK_SIZE - 1.5],
    ]) {
      placeSolid(chunk, 'sluice_concrete', px, floorY + 8.5, pz, 1.7, 19.0, 1.7, 'concrete');
    }
    // Elevated perimeter viewing balconies (+4.6m) reached via springboard crate!
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 4.6, oz + 1.5, CHUNK_SIZE - 0.8, 0.55, 2.8, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, floorY - 0.4, oz + 4.4, 1.4, 0.74, 1.2, 'z', 1, 0x3b4448);

    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + CHUNK_SIZE - 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + 3.25, 10.0, 0.14, 0.28);
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + CHUNK_SIZE - 3.25, 10.0, 0.14, 0.28);

    const waterY = floorY - 0.04;
    const waterBot = floorY - 0.40;
    chunk.waterVolumes.push(
      { minX: ox + 0.1, maxX: midX - 3.42, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX + 3.42, maxX: ox + CHUNK_SIZE - 0.1, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: oz + 0.1, maxZ: midZ - 3.42, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: midZ + 3.42, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' }
    );
    chunk.landmarkAnchors.push({ x: midX, y: floorY + 1.4, z: midZ + 5.8, kind: 'monolith_sphere', labelRu: 'Чёрная Сфера Монолита' });
    chunk.lamps.push({ x: midX, y: floorY + 7.6, z: midZ + 2.8, intensity: 6.0, unstable: false, phase: 0.2, coldConcrete: true, fixture: 'none' });
    return;
  }

  // --- 4 RARE, UNIQUE, HARD-TO-REACH SLUICE SECRETS (~8.5% total / ~2.1% each — ZERO generic spheres!) ---
  const elevOffset = h1 > 0.68 ? 3.2 : h1 < 0.26 ? -1.8 : 0.0;
  const flY = base + elevOffset;
  const sluiceSecretIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9202);
  if (sluiceSecretIdx >= 0) {
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.04,
      kind: 'shallow',
    });

    if (sluiceSecretIdx === 0) {
      // SLUICE SECRET #1: "Кессон Обратного Водопада" (+6.4m) — Rising Upward Waterfall + Updraft!
      placeSolid(chunk, 'sluice_concrete', ox + 2.4, flY + 0.1, oz + 13.2, 4.2, 0.9, 5.2, 'concrete');
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 2.6, flY + 0.55, oz + 11.8, 1.5, 0.72, 1.1, 'z', -1, 0x424d52);
      placeSolid(chunk, 'sluice_concrete', ox + 0.55, flY + 4.8, midZ, 0.75, 9.8, 13.8, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_sluice', ox + 0.96, flY + 4.4, midZ - 0.8, 7.6, 1.35, 'x');
      placeSolid(chunk, 'prop_accent', ox + 2.6, flY + 2.8, oz + 7.4, 1.35, 1.35, 4.8, 'stone', { color: 0x313d42 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 2.6, flY + 3.48, oz + 5.8, 1.2, 0.66, 1.1, 'z', -1, 0x455256);

      const cX = ox + 11.4;
      const cZ = oz + 5.4;
      const cY = flY + 6.4;
      placeSolid(chunk, 'sluice_concrete', cX, cY - 0.25, cZ, 8.6, 0.50, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 4.6, cZ, 8.6, 0.50, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX + 4.1, cY + 2.2, cZ, 0.45, 4.6, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 2.2, cZ - 4.1, 8.6, 4.6, 0.45, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 2.2, cZ + 4.1, 8.6, 4.6, 0.45, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 5.6, cY - 0.25, oz + 2.6, 3.6, 0.50, 3.4, 'concrete');
      placeDecor(chunk, 'emissive_blue', cX, cY + 0.14, cZ, 3.0, 0.08, 3.0, { color: 0x6ec6e6 });
      chunk.biomeAnomalies.push({
        id: `anom_sluice_upfall_${cx}_${cz}_${tier}`,
        kind: 'sluice_upward_waterfall',
        x: cX,
        y: cY + 2.2,
        z: cZ,
        radius: 4.8,
        seed: cx * 23 + cz * 31,
        labelRu: 'Обратный Водопад',
      });
      chunk.plaques.push({
        x: cX - 2.4,
        y: cY + 0.04,
        z: cZ + 2.2,
        rotY: 0.7,
        variant: 1,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · КЕССОН ОБРАТНОГО ПОТОКА',
        subText: 'Вода здесь течёт вверх. Манометр остановился на отметке минус семьдесят атмосфер.',
        noteId: `secret_sluice_caisson_${cx}_${cz}_${tier}`,
        loreIdx: 23,
      });
      chunk.lamps.push({ x: cX, y: cY + 3.8, z: cZ, intensity: 5.6, unstable: false, phase: 1.9, coldConcrete: true, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: cX, y: cY + 1.5, z: cZ, kind: 'secret_sluice_caisson', labelRu: 'Кессон Обратного Водопада' });
      return;
    }

    if (sluiceSecretIdx === 1) {
      // SLUICE SECRET #2: "Затопленная Турбинная Камера №0" (+5.8m) — Perpetual Floating Phantom Rotor!
      const ty = flY + 5.8;
      // Overhead pipe trestle & springboard chain crossing to the high turbine gallery
      placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 1.6, oz + 12.6, 2.2, 0.45, 5.4, 'stone', { color: 0x354348 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.2, flY + 1.82, oz + 10.6, 1.4, 0.68, 1.1, 'z', -1, 0x4b595e);
      placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 3.8, oz + 6.4, 2.2, 0.45, 4.2, 'stone', { color: 0x354348 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, flY + 4.02, oz + 5.2, 1.3, 0.68, 1.1, 'x', 1, 0x4b595e);
      // Horseshoe observation balcony (+5.8m) encircling the suspended 5m rotor shaft!
      placeSolid(chunk, 'sluice_concrete', ox + 10.6, ty - 0.25, oz + 4.6, 8.2, 0.50, 3.0, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 13.8, ty - 0.25, midZ, 2.8, 0.50, 10.4, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 10.6, ty - 0.25, oz + 12.2, 8.2, 0.50, 3.0, 'concrete');
      chunk.biomeAnomalies.push({
        id: `anom_sluice_rotor_${cx}_${cz}_${tier}`,
        kind: 'sluice_phantom_rotor',
        x: ox + 9.4,
        y: ty + 1.8,
        z: midZ,
        radius: 5.4,
        seed: cx * 43 + cz * 19,
        labelRu: 'Вечный Ротор Турбины №0',
      });
      chunk.plaques.push({
        x: ox + 13.4,
        y: ty + 0.04,
        z: midZ,
        rotY: -1.57,
        variant: 2,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · ТУРБИНА №0',
        subText: 'Восемь ржавых лопастей вращаются без воды и без вала — словно крутят течение в соседнем сне.',
        noteId: `secret_sluice_abyss_turbine_${cx}_${cz}_${tier}`,
        loreIdx: 21,
      });
      chunk.lamps.push({ x: ox + 9.4, y: ty + 4.6, z: midZ, intensity: 5.4, unstable: true, phase: 2.3, coldConcrete: true, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: ox + 9.4, y: ty + 1.5, z: midZ, kind: 'secret_sluice_abyss_turbine', labelRu: 'Турбинная Камера №0' });
      return;
    }

    if (sluiceSecretIdx === 2) {
      // SLUICE SECRET #3: "Барокамера Немого Эха" (+7.0m) — Pulsing Standing-Wave Steel Membranes!
      const py = flY + 7.0;
      buildStairFlight(chunk, 'sluice_concrete', ox + 2.8, oz + 14.4, flY, 3.6, 6.2, 2.4, 'z', -1);
      placeSolid(chunk, 'sluice_concrete', ox + 2.8, flY + 3.6 - 0.25, oz + 6.4, 3.2, 0.50, 3.4, 'concrete');
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, flY + 3.6, oz + 5.8, 1.3, 0.72, 1.2, 'x', 1, 0x455358);
      // Heavy sealed decompression chamber (+7.0m) with lowered bulkhead hatch (clean 1.40m slide entrance!)
      const vx = ox + 11.2;
      const vz = oz + 8.4;
      placeSolid(chunk, 'sluice_concrete', vx, py - 0.25, vz, 8.8, 0.50, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 4.8, vz, 8.8, 0.50, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx + 4.2, py + 2.3, vz, 0.48, 4.8, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 2.3, vz - 4.2, 8.8, 4.8, 0.48, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 2.3, vz + 4.2, 8.8, 4.8, 0.48, 'concrete');
      placeSolid(chunk, 'prop_accent', vx - 4.2, py + 2.85, vz, 0.52, 2.90, 4.2, 'stone', { color: 0x3b3532 });
      placeParkourHint(chunk, 'parkour_hint_sluice', vx - 4.48, py + 1.68, vz, 3.2, 0.46, 'x');
      chunk.biomeAnomalies.push({
        id: `anom_sluice_membranes_${cx}_${cz}_${tier}`,
        kind: 'sluice_standing_membranes',
        x: vx,
        y: py + 2.2,
        z: vz,
        radius: 5.0,
        seed: cx * 17 + cz * 59,
        labelRu: 'Конденсатор Стоячих Волн',
      });
      chunk.plaques.push({
        x: vx - 2.0,
        y: py + 0.04,
        z: vz + 2.4,
        rotY: 0.6,
        variant: 3,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · БАРОКАМЕРА НЕМОГО ЭХА',
        subText: 'Четыре стальных кольца бьются как сердце под водой. Внутри барокамеры глохнут собственные шаги.',
        noteId: `secret_sluice_pressure_vault_${cx}_${cz}_${tier}`,
        loreIdx: 22,
      });
      chunk.lamps.push({ x: vx, y: py + 4.0, z: vz, intensity: 4.8, unstable: true, phase: 0.9, coldConcrete: false, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: vx, y: py + 1.5, z: vz, kind: 'secret_sluice_pressure_vault', labelRu: 'Барокамера Немого Эха' });
      return;
    }

    // SLUICE SECRET #4: "Подводный Коллекторный Маяк" (+6.8m) — Sweeping Subterranean Beacon!
    const by = flY + 6.8;
    placeSolid(chunk, 'sluice_concrete', ox + 1.4, flY + 4.6, midZ, 0.65, 9.6, 13.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.78, flY + 4.8, midZ, 8.2, 1.35, 'x');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.4, flY, oz + 13.6, 1.5, 0.74, 1.2, 'z', -1, 0x455358);
    placeSolid(chunk, 'sluice_concrete', ox + 3.8, flY + 3.6, oz + 7.2, 3.0, 0.50, 3.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 4.2, flY + 3.85, oz + 6.2, 1.3, 0.68, 1.1, 'x', 1, 0x455358);
    // High octagonal beacon platform (+6.8m)
    const bx = ox + 10.6;
    const bz = oz + 6.8;
    placeSolid(chunk, 'sluice_concrete', bx, by - 0.25, bz, 7.6, 0.50, 7.6, 'concrete');
    placeSolid(chunk, 'prop_accent', bx, by + 0.55, bz, 2.2, 1.1, 2.2, 'stone', { color: 0x3b4448 });
    chunk.biomeAnomalies.push({
      id: `anom_sluice_beacon_${cx}_${cz}_${tier}`,
      kind: 'sluice_abyss_beacon',
      x: bx,
      y: by + 2.35,
      z: bz,
      radius: 5.4,
      seed: cx * 29 + cz * 37,
      labelRu: 'Подземный Прожектор-Маяк',
    });
    chunk.plaques.push({
      x: bx - 2.2,
      y: by + 0.04,
      z: bz + 2.2,
      rotY: 0.5,
      variant: 0,
      codeText: 'СЕКРЕТ ШЛЮЗОВ · КОЛЛЕКТОРНЫЙ МАЯК',
      subText: 'Прожектор вращается под сотней метров бетона. Неизвестно, какие корабли он ждёт в затопленных шлюзах.',
      noteId: `secret_sluice_beacon_${cx}_${cz}_${tier}`,
      loreIdx: 24,
    });
    chunk.lamps.push({ x: bx, y: by + 4.2, z: bz, intensity: 6.2, unstable: false, phase: 0.5, coldConcrete: true, fixture: 'none' });
    chunk.landmarkAnchors.push({ x: bx, y: by + 1.5, z: bz, kind: 'secret_sluice_beacon', labelRu: 'Подземный Коллекторный Маяк' });
    return;
  }

  // --- 7 NON-LINEAR MULTI-TIER SLUICE ARCHETYPES (varied elevations, geometry, parkour & slide gates!) ---
  const hArchSluice = hash3i(cx, tier, cz, worldSeed + 8888);
  const arch = Math.floor(hArchSluice * 7);

  if (arch === 0) {
    // 0. FLOODED WALLRUN CANYON: Deep water chasm (-2.4m) with sheer wet concrete walls + springboard piers!
    const waterBot = flY - 2.6;
    placeSolid(chunk, 'sluice_concrete', midX, waterBot - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Entry & exit dry concrete embankments (no straight bridge!)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 2.0, CHUNK_SIZE, 0.70, 4.0, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + CHUNK_SIZE - 2.0, CHUNK_SIZE, 0.70, 4.0, 'concrete');
    // Steep side canyon walls built for horizontal wallrunning above the dark water!
    placeSolid(chunk, 'sluice_concrete', ox + 2.2, flY + 3.2, midZ, 1.4, 9.6, 11.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.2, flY + 3.2, midZ, 1.4, 9.6, 11.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 2.94, flY + 1.9, midZ, 8.4, 1.45, 'x');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + CHUNK_SIZE - 2.94, flY + 1.9, midZ, 8.4, 1.45, 'x');
    // Springboard sluice valve boxes on both lips + staggered mid-water concrete pilings
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 2.6, flY, oz + 3.35, 1.7, 0.68, 0.95, 'z', -1, 0x3a4347);
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX + 2.6, flY, oz + CHUNK_SIZE - 3.35, 1.7, 0.68, 0.95, 'z', 1, 0x3a4347);
    placeSolid(chunk, 'sluice_concrete', midX - 1.2, flY - 1.3, midZ - 1.2, 2.0, 2.6, 2.0, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 1.8, flY - 1.1, midZ + 1.6, 2.0, 3.0, 2.0, 'concrete');
    // Submerged ladder steps back out if player splashes in
    for (let s = 0; s < 5; s++) {
      placeSolid(chunk, 'sluice_concrete', ox + 5.4, flY - 0.45 - s * 0.42, oz + 4.2 + s * 0.48, 2.0, 0.28, 0.48, 'concrete');
    }
    chunk.waterVolumes.push({
      minX: ox + 2.95,
      maxX: ox + CHUNK_SIZE - 2.95,
      minZ: oz + 4.05,
      maxZ: oz + CHUNK_SIZE - 4.05,
      bottomY: waterBot,
      surfaceY: flY - 0.18,
      kind: 'pool',
    });
  } else if (arch === 1) {
    // 1. SLUICE GATE LOCK: Half-lowered heavy steel bulkhead (1.40m clean clearance for smooth power-slide under OR keep left springboard onto +4.4m catwalk!)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Dry raised concrete spillway deck along center (top surface = flY + 0.04)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.18, midZ, 8.8, 0.44, CHUNK_SIZE, 'concrete');
    // Massive lowered steel sluice gate with clean 1.40m gap underneath (bottom = flY + 1.44; blocks standing 1.80m, smooth slide/crouch 1.14m!)
    placeSolid(chunk, 'prop_accent', midX, flY + 3.54, midZ, 9.2, 4.20, 0.68, 'stone', { color: 0x2b3338 });
    placeParkourHint(chunk, 'parkour_hint_sluice', midX, flY + 1.74, midZ + 0.37, 4.8, 0.55, 'z');
    placeParkourHint(chunk, 'parkour_hint_sluice', midX, flY + 1.74, midZ - 0.37, 4.8, 0.55, 'z');
    // Heavy flanking concrete lock towers
    placeSolid(chunk, 'sluice_concrete', ox + 2.1, flY + 4.4, midZ, 4.2, 10.6, 5.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.1, flY + 4.4, midZ, 4.2, 10.6, 5.2, 'concrete');
    // Upper catwalk passing OVER the gate (+4.4m) — reached by left springboard block on south side (preserved verbatim!)
    placeSolid(chunk, 'sluice_concrete', midX, flY + 4.4, midZ, CHUNK_SIZE, 0.50, 3.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 2.8, flY + 0.04, midZ + 3.4, 1.6, 0.72, 1.1, 'z', 1, 0x454e52);
    // Shallow water trenches flanking the central lock
    chunk.waterVolumes.push(
      { minX: ox + 0.1, maxX: midX - 4.45, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: flY - 0.40, surfaceY: flY - 0.04, kind: 'shallow' },
      { minX: midX + 4.45, maxX: ox + CHUNK_SIZE - 0.1, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: flY - 0.40, surfaceY: flY - 0.04, kind: 'shallow' }
    );
  } else if (arch === 2) {
    // 2. MULTI-TIER PUMPING CHAMBER: Giant horizontal/vertical pipes, elevated control booth (+4.6m) & hidden Door #37!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.02,
      kind: 'shallow',
    });
    // Giant walkable collector pipes spanning diagonally/orthogonally at +1.4m and +4.2m!
    placeSolid(chunk, 'prop_accent', midX - 3.6, flY + 1.2, midZ, 1.35, 1.35, CHUNK_SIZE, 'stone', { color: 0x2f3a3f });
    placeSolid(chunk, 'prop_accent', midX + 3.4, flY + 2.6, midZ, 1.45, 1.45, CHUNK_SIZE, 'stone', { color: 0x354248 });
    placeSolid(chunk, 'prop_accent', midX, flY + 4.4, midZ - 2.4, CHUNK_SIZE, 1.25, 1.25, 'stone', { color: 0x2b3438 });
    // Vertical turbine intake cylinders + springboard box to mount the pipes
    placeSolid(chunk, 'sluice_concrete', ox + 2.2, flY + 5.2, oz + 3.2, 2.2, 12.0, 2.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.2, flY + 5.2, oz + CHUNK_SIZE - 3.2, 2.2, 12.0, 2.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 1.6, flY - 0.4, midZ + 2.2, 1.5, 0.78, 1.2, 'x', 1, 0x424d52);
    // Suspended concrete control booth at +4.8m on east wall with glowing blue instrument panel
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.6, flY + 4.8, midZ, 4.8, 0.55, 6.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 0.4, flY + 6.6, midZ, 0.55, 3.6, 6.4, 'concrete');
    placeDecor(chunk, 'emissive_blue', ox + CHUNK_SIZE - 0.72, flY + 6.2, midZ - 1.6, 0.08, 0.55, 1.2, { color: 0x6ea2c4 });
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + CHUNK_SIZE - 5.02, flY + 4.85, midZ, 3.6, 0.48, 'x');

    // Deeply camouflaged rusty steel bulkhead hatch behind the pumping booth pipes -> Stairwell #37!
    // Blends 100% into Sluice steel/concrete style (ZERO jarring green Door #37!)
    if (h2 > 0.82 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.72, flY + 5.05 + 1.22, midZ + 1.4, 0.12, 2.38, 1.24, { color: 0x2d383c });
      placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.80, flY + 5.05 + 1.16, midZ + 1.4, 0.08, 0.42, 0.42, { color: 0x4e423a });
      chunk.biomeTransitions.push({
        id: `sluice_hidden_stairwell_${cx}_${cz}_${tier}`,
        x: ox + CHUNK_SIZE - 1.35,
        y: flY + 5.05 + 1.1,
        z: midZ + 1.4,
        radius: 1.15,
        targetTheme: 'stairwell',
        style: 'door37',
        labelRu: 'Ржавый гермолюк-переход',
      });
    }
  } else if (arch === 3) {
    // 3. CASCADING SPILLWAY: Multi-stepped concrete weir with falling water sheets + parkour climb to sunlit Atrium shaft!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 13.4, CHUNK_SIZE, 0.70, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY + 2.8 - 0.35, oz + 7.2, CHUNK_SIZE, 0.70, 5.6, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY + 5.8 - 0.35, oz + 2.2, CHUNK_SIZE, 0.70, 4.4, 'concrete');
    // Pouring waterfall curtains dropping between the weir tiers
    chunk.waterVolumes.push(
      { minX: midX - 4.2, maxX: midX + 0.6, minZ: oz + 4.42, maxZ: oz + 4.65, bottomY: flY + 2.75, surfaceY: flY + 5.88, kind: 'waterfall', rotY: 0 },
      { minX: midX - 1.2, maxX: midX + 3.8, minZ: oz + 10.02, maxZ: oz + 10.25, bottomY: flY - 0.05, surfaceY: flY + 2.88, kind: 'waterfall', rotY: 0 }
    );
    // Parkour springboard blocks + side wallrun wall to ascend the 2.8m & 3.0m spillway steps!
    placeSpringboardBlock(chunk, 'sluice_concrete', 'parkour_hint_sluice', ox + 3.2, flY, oz + 11.4, 1.8, 0.72, 1.1, 'z', 1);
    placeSpringboardBlock(chunk, 'sluice_concrete', 'parkour_hint_sluice', ox + CHUNK_SIZE - 3.2, flY + 2.8, oz + 6.0, 1.8, 0.72, 1.1, 'z', 1);
    placeSolid(chunk, 'sluice_concrete', ox + 0.55, flY + 4.2, midZ, 0.75, 10.8, CHUNK_SIZE, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 0.96, flY + 3.8, midZ, 8.2, 1.35, 'x');

    // Deeply hidden narrow concrete overflow shaft tucked behind top spillway weir -> Mega-Atrium!
    // Uses pure Sluice concrete (blends seamlessly into the weir wall until discovered!)
    if (h2 > 0.80 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'sluice_concrete', midX - 1.2, flY + 5.8 + 1.5, oz + 1.1, 0.48, 3.0, 0.90, 'concrete');
      placeSolid(chunk, 'sluice_concrete', midX + 1.2, flY + 5.8 + 1.5, oz + 1.1, 0.48, 3.0, 0.90, 'concrete');
      placeSolid(chunk, 'sluice_concrete', midX, flY + 5.8 + 3.0, oz + 1.1, 2.88, 0.48, 0.90, 'concrete');
      placeDecor(chunk, 'prop_accent', midX, flY + 5.8 + 1.4, oz + 0.72, 1.8, 2.6, 0.12, { color: 0x3b484c });
      chunk.biomeTransitions.push({
        id: `sluice_to_atrium_${cx}_${cz}_${tier}`,
        x: midX,
        y: flY + 5.8 + 1.1,
        z: oz + 1.4,
        radius: 1.20,
        targetTheme: 'atrium',
        style: 'skylight_shaft',
        labelRu: 'Скрытая дренажная шахта',
      });
    }
  } else if (arch === 4) {
    // 4. DEEP SWIMMABLE PILING RESERVOIR: Deep dark basin + rising concrete pilings for aerial parkour!
    const basinBot = flY - 3.0;
    placeSolid(chunk, 'sluice_concrete', ox + 1.6, flY - 0.35, midZ, 3.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 1.6, flY - 0.35, midZ, 3.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 1.6, 10.4, 0.70, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + CHUNK_SIZE - 1.6, 10.4, 0.70, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, basinBot - 0.35, midZ, 10.8, 0.70, 10.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX - 5.2, (flY + basinBot) * 0.5, midZ, 0.4, 3.0, 10.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 5.2, (flY + basinBot) * 0.5, midZ, 0.4, 3.0, 10.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (flY + basinBot) * 0.5, midZ - 5.2, 10.4, 3.0, 0.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (flY + basinBot) * 0.5, midZ + 5.2, 10.4, 3.0, 0.4, 'concrete');
    // Staggered concrete pilings rising through the water for fast parkour jumps
    placeSolid(chunk, 'sluice_concrete', midX - 2.2, (flY + 0.5 + basinBot) * 0.5, midZ - 2.0, 1.8, 3.5, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 2.0, (flY + 1.2 + basinBot) * 0.5, midZ + 0.6, 1.9, 4.2, 1.9, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX - 1.4, (flY + 0.7 + basinBot) * 0.5, midZ + 2.8, 1.8, 3.7, 1.8, 'concrete');
    for (let s = 0; s < 6; s++) {
      placeSolid(chunk, 'sluice_concrete', midX, flY - 0.4 - s * 0.44, midZ - 4.6 + s * 0.48, 2.6, 0.28, 0.48, 'concrete');
    }
    chunk.waterVolumes.push({
      minX: midX - 5.0,
      maxX: midX + 5.0,
      minZ: midZ - 5.0,
      maxZ: midZ + 5.0,
      bottomY: basinBot,
      surfaceY: flY - 0.16,
      kind: 'pool',
    });
    chunk.landmarkAnchors.push({ x: ox + 1.6, y: flY + 1.4, z: midZ, kind: 'sluice_basin', labelRu: 'Глубокий резервуар' });
  } else if (arch === 5) {
    // 5. COLLAPSED COLLECTOR & SURVIVOR CAMP + TRESTLE CATWALK + CAMOUFLAGED ARCHIVE CULVERT!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.04,
      kind: 'shallow',
    });
    // Elevated asymmetrical trestle walkways (+2.4m and +5.2m) + broken concrete slab bridge
    placeSolid(chunk, 'sluice_concrete', ox + 3.2, flY + 0.2, midZ, 4.6, 0.85, 8.4, 'concrete');
    placeSolid(chunk, 'prop_accent', midX + 2.2, flY + 2.4, midZ, 3.0, 0.28, CHUNK_SIZE, 'wood', { color: 0x483c2e });
    placeSolid(chunk, 'sluice_concrete', ox + 13.6, flY + 5.2, oz + 4.4, 5.2, 0.55, 6.8, 'concrete');
    // Springboard crate to leap from survivor curb onto the +2.4m wooden trestle!
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 4.8, flY + 0.62, midZ - 1.2, 1.3, 0.68, 1.3, 'x', -1, 0x524535);
    // Survivor camp props on dry concrete pier
    placeSolid(chunk, 'prop_accent', ox + 2.4, flY + 0.92, midZ + 1.4, 0.65, 0.62, 0.44, 'stone', { color: 0x3b4a34 });
    placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 0.78, midZ + 1.8, 0.14, 0.34, 0.14, 'stone', { color: 0x749098 });
    placeDecor(chunk, 'chalk_0', ox + 0.92, flY + 1.85, midZ, 0.04, 0.70, 1.9);
    placeSolid(chunk, 'sluice_concrete', ox + 0.45, flY + 4.8, midZ, 0.90, 11.2, CHUNK_SIZE, 'concrete');
    chunk.landmarkAnchors.push({ x: ox + 3.2, y: flY + 1.6, z: midZ + 2.4, kind: 'survivor_camp', labelRu: 'Привал выжившего' });

    // Deeply hidden dark steel culvert recess tucked into upper concrete bulkhead -> Liminal Archive!
    if (h2 > 0.78 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'sluice_concrete', ox + 13.6, flY + 5.2 + 1.45, oz + 1.2, 2.6, 2.9, 0.42, 'concrete');
      placeDecor(chunk, 'prop_accent', ox + 13.6, flY + 5.2 + 1.25, oz + 1.44, 1.22, 2.38, 0.10, { color: 0x2e373a });
      chunk.biomeTransitions.push({
        id: `sluice_to_archive_${cx}_${cz}_${tier}`,
        x: ox + 13.6,
        y: flY + 5.2 + 1.1,
        z: oz + 2.0,
        radius: 1.15,
        targetTheme: 'archive',
        style: 'archive_arch',
        labelRu: 'Глухой техлюк коллектора',
      });
    }
  } else if (arch === 6) {
    // 6. GIANT TURBINE WELL & DOUBLE SLIDE GAUNTLET (new Sluice POI + chained parkour!)
    const wellBot = flY - 2.6;
    placeSolid(chunk, 'sluice_concrete', midX, wellBot - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: wellBot,
      surfaceY: flY - 0.18,
      kind: 'pool',
    });
    // Perimeter service catwalks + massive central rusted steel turbine hub & 4 walkable blades!
    placeSolid(chunk, 'sluice_concrete', ox + 1.7, flY - 0.20, midZ, 3.4, 0.50, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 1.7, flY - 0.20, midZ, 3.4, 0.50, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'prop_accent', midX, flY + 0.8, midZ, 2.8, 6.8, 2.8, 'stone', { color: 0x2b363a });
    // Four huge turbine blades radiating at staggered heights for dynamic circular parkour!
    placeSolid(chunk, 'prop_accent', midX - 3.6, flY + 0.25, midZ, 4.4, 0.42, 1.85, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX + 3.6, flY + 1.35, midZ, 4.4, 0.42, 1.85, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX, flY + 0.80, midZ - 3.6, 1.85, 0.42, 4.4, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX, flY + 1.95, midZ + 3.6, 1.85, 0.42, 4.4, 'stone', { color: 0x3b484d });
    // Two consecutive lowered slide-under bulkhead beams along West walkway (clean 1.42m clearance!)
    placeSolid(chunk, 'prop_accent', ox + 1.7, flY + 2.65, oz + 5.0, 3.4, 2.40, 0.56, 'stone', { color: 0x2b3338 });
    placeSolid(chunk, 'prop_accent', ox + 1.7, flY + 2.65, oz + 11.8, 3.4, 2.40, 0.56, 'stone', { color: 0x2b3338 });
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.7, flY + 1.72, oz + 5.31, 2.6, 0.46, 'z');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.7, flY + 1.72, oz + 12.11, 2.6, 0.46, 'z');
    // Overhead yellow-grey gantry maintenance crane
    placeSolid(chunk, 'prop_accent', midX, flY + 8.6, midZ, CHUNK_SIZE, 0.72, 1.4, 'stone', { color: 0x5c5842 });
    chunk.landmarkAnchors.push({ x: midX, y: flY + 2.4, z: midZ, kind: 'turbine_well', labelRu: 'Турбинный колодец' });
  }

  if (h1 > 0.46) {
    chunk.lamps.push({
      x: midX,
      y: flY + 5.8,
      z: midZ,
      intensity: 4.3,
      unstable: false,
      phase: h2 * 14,
      coldConcrete: true,
      fixture: 'none',
    });
  }
}

// =============================================================================
// 3. RECURSIVE STAIRWELL #37 ("Подъезд №37")
// 4 Distinct States (ruined_overgrown / fresh_renovated / unfinished_concrete / burned_emergency),
// SEALED floor-wall-ceiling seams (zero gaps!), stairs going BOTH UP AND DOWN,
// rich Soviet interior details, mandatory parkour on collapsed flights,
// SEAMLESS PORTAL DOORS #37 (other location / recursive self / wakeup return / biome),
// and WORKING ELEVATORS that shift you into another variant of Stairwell #37!
// =============================================================================
function getStairwellPaletteKinds(variant: StairwellVariant): {
  wall: LandmarkPartKind;
  floor: LandmarkPartKind;
  lightKind: LandmarkPartKind;
  lightColor: number;
  railColor: number;
  isRuined: boolean;
  isOvergrown: boolean;
  isUnfinished: boolean;
  isBurned: boolean;
} {
  switch (variant) {
    case 'fresh_renovated':
      return {
        wall: 'stairwell_fresh_wall',
        floor: 'stairwell_fresh_floor',
        lightKind: 'emissive_blue',
        lightColor: 0xe6f0f8,
        railColor: 0x9aa2a8,
        isRuined: false,
        isOvergrown: false,
        isUnfinished: false,
        isBurned: false,
      };
    case 'unfinished_concrete':
      return {
        wall: 'stairwell_raw_concrete',
        floor: 'stairwell_raw_concrete',
        lightKind: 'emissive_warm',
        lightColor: 0xf4dca4,
        railColor: 0x5c4731,
        isRuined: true,
        isOvergrown: false,
        isUnfinished: true,
        isBurned: false,
      };
    case 'burned_emergency':
      return {
        wall: 'stairwell_burned_wall',
        floor: 'stairwell_burned_wall',
        lightKind: 'emissive_red',
        lightColor: 0xd93828,
        railColor: 0x201c1c,
        isRuined: true,
        isOvergrown: false,
        isUnfinished: false,
        isBurned: true,
      };
    case 'ruined_overgrown':
    default:
      return {
        wall: 'stairwell_wall',
        floor: 'stairwell_floor',
        lightKind: 'emissive_warm',
        lightColor: 0xe4b86a,
        railColor: 0x2c3634,
        isRuined: true,
        isOvergrown: true,
        isUnfinished: false,
        isBurned: false,
      };
  }
}

/**
 * Complex 3D Thick Branching Root System piercing through the endless Stairwell #37!
 * Replaces flat green rectangular planes with multi-segment cylindrical 3D roots (`root_bark`)
 * that burst through floor/ceiling slabs, wind across landings, wrap stair shafts, and fork
 * organically into secondary/tertiary roots.
 */
function placeStairwellRootSystem(
  chunk: ChunkData,
  ox: number,
  oz: number,
  fy: number,
  seedHash: number
): void {
  const H = STAIRWELL_STORY_H;
  const sA = seedHash;
  const sB = (seedHash * 3.713) % 1;
  const sC = (seedHash * 7.191) % 1;

  // 1. Primary giant piercing root trunk #1: bursts through floor near West corner -> weaves across stairwell -> pierces ceiling!
  const p0x = ox + 1.1 + sA * 1.4;
  const p0z = oz + 1.6 + sB * 2.2;
  const p1x = ox + 2.4 + sB * 1.8;
  const p1z = oz + 4.8 + sC * 1.8;
  const p2x = ox + 1.4 + sC * 2.1;
  const p2z = oz + 8.6 + sA * 2.4;
  const p3x = ox + 2.6 + sA * 1.8;
  const p3z = oz + 12.2 + sB * 1.6;
  placeRootSegment(chunk, p0x, fy - 0.5, p0z, p1x, fy + H * 0.34, p1z, 0.44, 0x5c4632);
  placeRootSegment(chunk, p1x, fy + H * 0.34, p1z, p2x, fy + H * 0.70, p2z, 0.36, 0x513e2c);
  placeRootSegment(chunk, p2x, fy + H * 0.70, p2z, p3x, fy + H + 0.55, p3z, 0.30, 0x483728);
  // Forking secondary branches erupting off trunk #1 along wall & floor
  placeRootSegment(chunk, p1x, fy + H * 0.34, p1z, ox + 0.35, fy + H * 0.56, p1z - 1.8, 0.19, 0x674f38);
  placeRootSegment(chunk, p1x, fy + H * 0.34, p1z, p1x + 2.6, fy + 0.08, p1z + 1.4, 0.18, 0x5a4531);
  placeRootSegment(chunk, p1x + 2.6, fy + 0.08, p1z + 1.4, p1x + 4.6, fy + 0.05, p1z + 0.4, 0.11, 0x4e3c2a);
  placeRootSegment(chunk, p2x, fy + H * 0.70, p2z, ox + 5.8, fy + H - 0.42, p2z - 1.5, 0.16, 0x5c4733);

  // 2. Primary giant piercing root trunk #2: plunges diagonally down from East ceiling corner into the opposite floor!
  const q0x = ox + CHUNK_SIZE - 1.2 - sC * 1.4;
  const q0z = oz + CHUNK_SIZE - 1.5 - sA * 2.1;
  const q1x = ox + CHUNK_SIZE - 2.6 - sA * 1.6;
  const q1z = oz + CHUNK_SIZE - 5.2 - sB * 1.9;
  const q2x = ox + CHUNK_SIZE - 1.5 - sB * 1.8;
  const q2z = oz + 6.4 - sC * 1.5;
  const q3x = ox + CHUNK_SIZE - 2.2 - sC * 1.2;
  const q3z = oz + 2.6 + sA * 1.4;
  placeRootSegment(chunk, q0x, fy + H + 0.55, q0z, q1x, fy + H * 0.66, q1z, 0.42, 0x4f3c2b);
  placeRootSegment(chunk, q1x, fy + H * 0.66, q1z, q2x, fy + H * 0.28, q2z, 0.34, 0x5b4633);
  placeRootSegment(chunk, q2x, fy + H * 0.28, q2z, q3x, fy - 0.55, q3z, 0.28, 0x473526);
  // Secondary & tertiary creeping tendrils anchoring into ceiling & stairs
  placeRootSegment(chunk, q1x, fy + H * 0.66, q1z, ox + CHUNK_SIZE - 0.38, fy + H * 0.85, q1z + 1.7, 0.18, 0x624b35);
  placeRootSegment(chunk, q2x, fy + H * 0.28, q2z, q2x - 2.8, fy + 0.08, q2z - 1.2, 0.17, 0x523f2c);
  placeRootSegment(chunk, q2x - 2.8, fy + 0.08, q2z - 1.2, q2x - 4.7, fy + 0.05, q2z + 0.5, 0.10, 0x473625);

  // 3. Overhead vaulting root bridge spanning across the ceiling slab between East & West walls
  const bx0 = ox + 0.4;
  const bx1 = ox + CHUNK_SIZE * 0.45 + (sB - 0.5) * 2.0;
  const bx2 = ox + CHUNK_SIZE - 0.4;
  const bz = oz + 4.4 + sA * 7.6;
  placeRootSegment(chunk, bx0, fy + H - 0.32, bz - 1.1, bx1, fy + H - 0.82, bz + 0.6, 0.24, 0x56412e);
  placeRootSegment(chunk, bx1, fy + H - 0.82, bz + 0.6, bx2, fy + H - 0.36, bz - 0.5, 0.20, 0x4b3928);
  // Hanging curved root tip drooping from the ceiling arch
  placeRootSegment(chunk, bx1, fy + H - 0.82, bz + 0.6, bx1 + 0.4, fy + H - 2.15, bz + 1.0, 0.11, 0x685038);
  placeRootSegment(chunk, bx1 + 0.4, fy + H - 2.15, bz + 1.0, bx1 + 0.15, fy + H - 2.85, bz + 0.85, 0.06, 0x52402d);
}

/**
 * Unmistakable physical fire damage props for the Burned Emergency variant (`burned_emergency`):
 * fallen charred ceiling beams, piles of blackened ash & burnt planks, glowing red-orange embers,
 * and melted sagging electrical conduits — making fire damage vividly obvious under the flashlight!
 */
function placeBurnedFireDamage(
  chunk: ChunkData,
  ox: number,
  oz: number,
  fy: number,
  seedHash: number
): void {
  const H = STAIRWELL_STORY_H;
  const sA = seedHash;
  const sB = (seedHash * 5.137) % 1;

  // 1. Fallen charred wooden beams resting diagonally against corners & landings
  placeDecor(chunk, 'prop_accent', ox + 1.6 + sA * 1.2, fy + 0.42, oz + 2.4 + sB * 1.5, 0.22, 0.24, 2.8, {
    color: 0x1b1614,
    rotY: 0.42 + sA * 0.5,
    rotX: 0.28,
  });
  placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 1.8 - sB * 1.2, fy + 0.26, oz + CHUNK_SIZE - 2.8 - sA * 1.6, 2.4, 0.18, 0.24, {
    color: 0x201916,
    rotY: -0.55 + sB * 0.6,
    rotZ: 0.14,
  });

  // 2. Piles of blackened ash, charred door splinters & still-smoldering glowing embers!
  const emberSpots: Array<[number, number]> = [
    [ox + 2.2 + sA * 1.4, oz + 3.0 + sB * 1.6],
    [ox + CHUNK_SIZE - 2.5 - sB * 1.2, oz + CHUNK_SIZE - 3.2 - sA * 1.4],
  ];
  for (let i = 0; i < emberSpots.length; i++) {
    const [ex, ez] = emberSpots[i];
    // Dark ash mound
    placeDecor(chunk, 'prop_accent', ex, fy + 0.06, ez, 1.35, 0.12, 1.15, { color: 0x25211f, rotY: i * 1.1 + sA });
    // Charred burnt timber chunks
    placeDecor(chunk, 'prop_accent', ex - 0.18, fy + 0.15, ez + 0.12, 0.85, 0.11, 0.15, { color: 0x151110, rotY: 0.6 + i });
    placeDecor(chunk, 'prop_accent', ex + 0.22, fy + 0.14, ez - 0.14, 0.72, 0.10, 0.14, { color: 0x1a1412, rotY: -0.8 + i });
    // Warm orange-red glowing smoldering embers tucked inside the ash!
    placeDecor(chunk, 'emissive_red', ex, fy + 0.13, ez, 0.22, 0.05, 0.18, { color: 0xf05220 });
    placeDecor(chunk, 'emissive_warm', ex + 0.16, fy + 0.12, ez + 0.08, 0.10, 0.04, 0.10, { color: 0xff8c36 });
  }

  // 3. Melted, sagging blackened conduit pipes hanging from the smoke-scorched ceiling!
  placeDecor(chunk, 'prop_accent', ox + 3.8 + sA * 2.0, fy + H - 0.85, oz + 5.2 + sB * 2.5, 0.09, 0.09, 3.6, {
    color: 0x161414,
    rotX: 0.26,
    rotY: 0.18,
  });
  placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 4.2, fy + H - 0.78, oz + CHUNK_SIZE - 5.0, 3.2, 0.08, 0.08, {
    color: 0x181515,
    rotZ: -0.22,
  });
}

/**
 * Emits a flush, sealed Soviet window bay inside a full-height wall (ZERO floating blue rectangles!).
 * Includes sill wall, lintel header, left & right wall piers, mullions, and a cast-iron radiator below!
 */
function placeSealedWindowBay(
  chunk: ChunkData,
  wallKind: LandmarkPartKind,
  x: number,
  fy: number,
  z: number,
  span: number,
  axis: 'x' | 'z',
  inwardDir: 1 | -1,
  isUnfinished: boolean
): void {
  const h = STAIRWELL_STORY_H;
  const sillH = 1.18;
  const winH = 2.24;
  const headerH = h - (sillH + winH);
  const winW = Math.min(3.2, span - 1.2);
  const sideW = (span - winW) * 0.5;
  const thick = 0.44;

  if (axis === 'x') {
    // Wall runs along Z (faces ±X)
    placeSolid(chunk, wallKind, x, fy + sillH * 0.5, z, thick, sillH + 0.06, span, 'concrete');
    placeSolid(chunk, wallKind, x, fy + sillH + winH + headerH * 0.5, z, thick, headerH + 0.08, span, 'concrete');
    if (sideW > 0.15) {
      placeSolid(chunk, wallKind, x, fy + sillH + winH * 0.5, z - (winW + sideW) * 0.5, thick, winH + 0.06, sideW, 'concrete');
      placeSolid(chunk, wallKind, x, fy + sillH + winH * 0.5, z + (winW + sideW) * 0.5, thick, winH + 0.06, sideW, 'concrete');
    }
    if (!isUnfinished) {
      placeSolid(chunk, 'emissive_blue', x - inwardDir * 0.08, fy + sillH + winH * 0.5, z, 0.12, winH, winW, 'stone');
      placeSolid(chunk, 'prop_accent', x + inwardDir * 0.04, fy + sillH + winH * 0.5, z, 0.12, winH, 0.10, 'stone', { color: 0x262928 });
      placeSolid(chunk, 'prop_accent', x + inwardDir * 0.04, fy + sillH + winH * 0.62, z, 0.12, 0.10, winW, 'stone', { color: 0x262928 });
      // Cast-iron radiator + windowsill ledge inside corridor
      placeSolid(chunk, 'prop_accent', x + inwardDir * 0.24, fy + sillH + 0.02, z, 0.34, 0.08, winW + 0.18, 'stone', { color: 0x5c5b56 });
      placeSolid(chunk, 'prop_accent', x + inwardDir * 0.28, fy + 0.48, z, 0.16, 0.58, Math.min(1.4, winW * 0.6), 'stone', { color: 0x3b4042 });
    }
  } else {
    // Wall runs along X (faces ±Z)
    placeSolid(chunk, wallKind, x, fy + sillH * 0.5, z, span, sillH + 0.06, thick, 'concrete');
    placeSolid(chunk, wallKind, x, fy + sillH + winH + headerH * 0.5, z, span, headerH + 0.08, thick, 'concrete');
    if (sideW > 0.15) {
      placeSolid(chunk, wallKind, x - (winW + sideW) * 0.5, fy + sillH + winH * 0.5, z, sideW, winH + 0.06, thick, 'concrete');
      placeSolid(chunk, wallKind, x + (winW + sideW) * 0.5, fy + sillH + winH * 0.5, z, sideW, winH + 0.06, thick, 'concrete');
    }
    if (!isUnfinished) {
      placeSolid(chunk, 'emissive_blue', x, fy + sillH + winH * 0.5, z - inwardDir * 0.08, winW, winH, 0.12, 'stone');
      placeSolid(chunk, 'prop_accent', x, fy + sillH + winH * 0.5, z + inwardDir * 0.04, 0.10, winH, 0.12, 'stone', { color: 0x262928 });
      placeSolid(chunk, 'prop_accent', x, fy + sillH + winH * 0.62, z + inwardDir * 0.04, winW, 0.10, 0.12, 'stone', { color: 0x262928 });
      placeSolid(chunk, 'prop_accent', x, fy + sillH + 0.02, z + inwardDir * 0.24, winW + 0.18, 0.08, 0.34, 'stone', { color: 0x5c5b56 });
      placeSolid(chunk, 'prop_accent', x, fy + 0.48, z + inwardDir * 0.28, Math.min(1.4, winW * 0.6), 0.58, 0.16, 'stone', { color: 0x3b4042 });
    }
  }
}

/**
 * Registers an interactive seamless Portal Door #37 (visual door frame + PortalDoorAnchor).
 * The swinging door slab itself is animated cleanly by PortalDoorAndElevator when player opens it!
 */
function registerPortalDoor37(
  chunk: ChunkData,
  id: string,
  x: number,
  fy: number,
  z: number,
  normalX: number,
  normalZ: number,
  hashVal: number,
  cx: number,
  cz: number,
  tier: number
): void {
  // Subtle doormat in front of apartment door #37
  placeDecor(chunk, 'prop_accent', x + normalX * 0.46, fy + 0.02, z + normalZ * 0.46, normalX !== 0 ? 0.55 : 0.96, 0.03, normalZ !== 0 ? 0.55 : 0.96, {
    color: 0x362d26,
  });

  // Determine destination kind:
  // ~10% Wakeup Room return, ~16% Recursive Self-View portal, ~6% Cross-Biome doorway, ~68% Seamless Stairwell Portal!
  let kind: PortalDoorDestinationKind = 'stairwell_portal';
  let targetTheme: WorldBiomeTheme | undefined;
  let labelRu = 'Дверь №37';

  if (hashVal > 0.90) {
    kind = 'wakeup_return';
    labelRu = 'Дверь №37 (знакомый порог)';
  } else if (hashVal > 0.74) {
    kind = 'recursion_self';
    labelRu = 'Дверь №37';
  } else if (hashVal > 0.68 && Math.abs(cx) + Math.abs(cz) >= 2) {
    kind = 'biome_transition';
    const others: WorldBiomeTheme[] = ['archive', 'atrium', 'sluice'];
    targetTheme = others[Math.abs(cx * 3 + cz * 5 + tier) % others.length];
    labelRu = 'Дверь №37 (чужой сквозняк)';
  }

  // Deterministic destination inside another Stairwell chunk on a solid landing!
  const jumpCX = cx + (hashVal > 0.35 ? 2 : -2);
  const jumpCZ = cz + (hashVal > 0.52 ? -2 : 2);
  const destX = jumpCX * CHUNK_SIZE + CHUNK_SIZE * 0.5;
  const destZ = jumpCZ * CHUNK_SIZE + 2.4;
  const destY = fy + (hashVal > 0.45 ? STAIRWELL_STORY_H : 0);
  const destYaw = Math.atan2(-normalX, -normalZ);

  chunk.portalDoors.push({
    id,
    x,
    y: fy,
    z,
    normalX,
    normalZ,
    kind,
    targetTheme,
    destX,
    destY,
    destZ,
    destYaw,
    labelRu,
  });
}

function buildStairwellChunk(
  chunk: ChunkData,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number,
  variant: StairwellVariant
): void {
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const base = tier * 30.0;
  const h0 = hash3i(cx, tier, cz, worldSeed + 3701);
  const h1 = hash3i(cx, tier, cz, worldSeed + 3761);
  const h2 = hash3i(cx, tier, cz, worldSeed + 3797);
  const pal = getStairwellPaletteKinds(variant);
  const H = STAIRWELL_STORY_H;

  // --- UNIQUE STAIRWELL #37 SPAWN LANDING: (cx=-1..0, cz=0, tier=0) ---
  // Strictly isolated from SovietWakeupRoom (x ∈ [-2.4,+2.4], z ∈ [5.20, 9.80]),
  // while STILL sealing the entire 16.8×16.8m chunk footprint across ALL 3 stories (f = 0, 1, 2)
  // so neighboring corridors NEVER gaze into empty abyss around or above the bedroom!
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    const outerHalfX = isRight ? 12.6 : -12.6;

    // Story f = 0: Front landing (z ∈ [0, 5.20]) + sealed outer wing (x ∈ [8.4,16.8] or [-16.8,-8.4])
    // + sealed rear corridor behind bedroom (z ∈ [10.4, 16.8]) + solid enclosure around bedroom shell!
    placeSolid(chunk, pal.floor, fx, -0.22, 2.60, 8.4, 0.44, 5.2, 'concrete');
    placeSolid(chunk, pal.floor, fx, H - 0.22, 2.60, 8.4, 0.44, 5.2, 'concrete');
    buildRearWakeupDoorWall(chunk, pal.wall, isRight, H);
    // Sealed side walls framing the bedroom landing with a doorway out into the outer wing corridor!
    placeSolid(chunk, pal.wall, isRight ? 8.18 : -8.18, H * 0.5, 1.0, 0.44, H + 0.08, 2.0, 'concrete');
    placeSolid(chunk, pal.wall, isRight ? 8.18 : -8.18, H - 0.95, 3.6, 0.44, 1.90, 3.2, 'concrete');

    // Outer wing corridor covering the remaining 8.4×16.8m of the chunk on f = 0 (ZERO abyss!)
    placeSolid(chunk, pal.floor, outerHalfX, -0.22, midZ, 8.4, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, outerHalfX, H - 0.22, midZ, 8.4, 0.44, CHUNK_SIZE, 'concrete');
    // Rear corridor behind the bedroom (z ∈ [10.64, 16.8]) + side walls boxing the bedroom cleanly into the building!
    placeSolid(chunk, pal.floor, fx, -0.22, 13.72, 8.4, 0.44, 6.16, 'concrete');
    placeSolid(chunk, pal.floor, fx, H - 0.22, 13.72, 8.4, 0.44, 6.16, 'concrete');
    // Bedroom outer concrete enclosure walls (strictly outside bedroom shell x=±3.10, z=10.42!)
    placeSolid(chunk, pal.wall, isRight ? 3.10 : -3.10, H * 0.5, 7.82, 0.44, H + 0.08, 5.24, 'concrete');
    placeSolid(chunk, pal.wall, fx, H * 0.5, 10.42, 8.4, H + 0.08, 0.44, 'concrete');
    // Fill floor/ceiling in the quiet pocket beside bedroom (x ∈ [3.32, 8.4] or [-8.4, -3.32], z ∈ [5.20, 10.42])
    placeSolid(chunk, pal.floor, isRight ? 5.86 : -5.86, -0.22, 7.82, 5.08, 0.44, 5.24, 'concrete');
    placeSolid(chunk, pal.floor, isRight ? 5.86 : -5.86, H - 0.22, 7.82, 5.08, 0.44, 5.24, 'concrete');
    // Solid ceiling cap directly above bedroom (y = H - 0.22) so f = 1 floor is 100% seamless!
    placeSolid(chunk, pal.floor, isRight ? 1.55 : -1.55, H - 0.22, 7.82, 3.10, 0.44, 5.24, 'concrete');

    if (isRight) {
      // Soviet metal mailbox bank + electrical panel mounted FLUSH against rear wall (z = 5.06, zero gap!)
      placeSolid(chunk, 'prop_accent', 2.8, 1.48, 5.06, 1.35, 1.15, 0.20, 'stone', { color: 0x3b484f });
      placeSolid(chunk, 'prop_accent', 5.1, 1.68, 5.08, 0.82, 1.05, 0.16, 'stone', { color: 0x4b4f4d });
      placeDecor(chunk, 'prop_accent', 0.0, H - 0.50, 2.4, 0.08, 0.08, 4.6, { color: 0x16181a });
      placeDecor(chunk, pal.lightKind, 0.0, H - 0.48, 2.2, 0.34, 0.12, 0.34, { color: pal.lightColor });
      chunk.lamps.push({ x: 0.0, y: H - 0.85, z: 2.2, intensity: 4.5, unstable: pal.isRuined, phase: 0.9, fixture: 'none' });
      if (pal.isBurned) {
        placeDecor(chunk, 'prop_accent', 5.6, 0.10, 1.4, 1.1, 0.14, 0.9, { color: 0x221d1b });
        placeDecor(chunk, 'emissive_red', 5.6, 0.17, 1.4, 0.18, 0.05, 0.16, { color: 0xf05220 });
      }
    } else {
      registerPortalDoor37(chunk, `sw_spawn_door37`, -7.90, 0.0, 1.0, 1, 0, 0.55, cx, cz, tier);
      placeDecor(chunk, 'chalk_1', -3.6, 1.85, 5.14, 1.85, 0.68, 0.04);
    }

    // Stories f = 1 (y = 5.6) and f = 2 (y = 11.2): FULL 16.8×16.8m upper stairwell floors directly above spawn!
    for (let f = 1; f < 3; f++) {
      const fy = f * H;
      placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
      // Interior corridor partition walls with generous 4.2m doorways
      placeSolid(chunk, pal.wall, midX, fy + H * 0.5, oz + 3.2, 0.44, H + 0.08, 6.4, 'concrete');
      placeSolid(chunk, pal.wall, midX, fy + H * 0.5, oz + CHUNK_SIZE - 3.2, 0.44, H + 0.08, 6.4, 'concrete');
      placeSolid(chunk, pal.wall, midX, fy + H - 0.95, midZ, 0.44, 1.9, 4.0, 'concrete');
      placeDecor(chunk, pal.lightKind, midX - 2.6, fy + H - 0.48, midZ, 0.34, 0.12, 0.34, { color: pal.lightColor });
      if (f === 1) {
        chunk.lamps.push({ x: midX - 2.6, y: fy + H - 0.85, z: midZ, intensity: 4.1, unstable: pal.isRuined, phase: 2.1, fixture: 'none' });
      }
    }
    return;
  }

  // Forward welcoming stairwell vestibule at (cx=-1..0, cz=-1, tier=0):
  // Full 16.8×16.8m coverage across ALL 3 stories (f = 0, 1, 2) — ZERO empty half-chunks!
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    const outerHalfX = isRight ? 12.6 : -12.6;

    // Story f = 0: Full 16.8×16.8m floor + stairwell ceiling cutout on right half
    placeSolid(chunk, pal.floor, midX, -0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    if (isRight) {
      placeSlabWithStairCutout(chunk, pal.floor, ox, oz, H, 0.44, 3.6, 6.8, oz + 3.8, oz + 13.0, pal.railColor);
    } else {
      placeSolid(chunk, pal.floor, midX, H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    // Partition wall dividing inner vestibule from outer wing corridor (with wide central archway!)
    const dividerX = isRight ? 8.18 : -8.18;
    placeSolid(chunk, pal.wall, dividerX, H * 0.5, oz + 3.0, 0.44, H + 0.08, 6.0, 'concrete');
    placeSolid(chunk, pal.wall, dividerX, H * 0.5, oz + CHUNK_SIZE - 3.0, 0.44, H + 0.08, 6.0, 'concrete');
    placeSolid(chunk, pal.wall, dividerX, H - 0.95, midZ, 0.44, 1.9, 4.8, 'concrete');

    // Interactive Portal Door #37 mounted cleanly along divider wall
    registerPortalDoor37(
      chunk,
      `sw_vestibule_${cx}_${cz}`,
      dividerX - (isRight ? 0.30 : -0.30),
      0.0,
      oz + 3.0,
      isRight ? -1 : 1,
      0,
      isRight ? 0.80 : 0.42,
      cx,
      cz,
      tier
    );

    // Outer wing corridor details (window bay along far edge + radiator)
    placeSealedWindowBay(chunk, pal.wall, isRight ? ox + CHUNK_SIZE - 0.22 : ox + 0.22, 0.0, midZ, 4.6, 'x', isRight ? -1 : 1, pal.isUnfinished);

    if (isRight) {
      buildStairFlight(chunk, pal.floor, 5.2, oz + 12.8, 0.0, H * 0.5, 4.8, 2.4, 'z', -1);
      placeSolid(chunk, pal.floor, 5.2, H * 0.5 - 0.20, oz + 6.4, 2.8, 0.40, 3.2, 'concrete');
      buildStairFlight(chunk, pal.floor, 5.2, oz + 4.8, H * 0.5, H * 0.5, 4.0, 2.4, 'z', -1);
      placeDecor(chunk, pal.lightKind, 0.0, H - 0.48, midZ, 0.34, 0.12, 0.34, { color: pal.lightColor });
      chunk.lamps.push({ x: 0.0, y: H - 0.85, z: midZ, intensity: 4.5, unstable: pal.isRuined, phase: 1.4, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: 0.0, y: 1.4, z: midZ, kind: 'door37_enfilade', labelRu: 'Коридор дверей №37' });
    } else {
      placeSolid(chunk, 'prop_accent', -7.52, H * 0.5, oz + 13.6, 0.56, H, 0.56, 'stone', { color: 0x3b4244 });
      chunk.landmarkAnchors.push({ x: -4.2, y: 1.4, z: midZ, kind: 'stairwell37_shaft', labelRu: 'Лестничный пролёт №37' });
    }
    if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, 0, h1);
    if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, 0, h1);

    // Stories f = 1 (y = 5.6) and f = 2 (y = 11.2): FULL 16.8×16.8m upper corridor floors (ZERO empty voids!)
    for (let f = 1; f < 3; f++) {
      const fy = f * H;
      // Floor of f = 1 was already built as the ceiling of f = 0 (with cutout on right half!)
      if (f === 2) {
        placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
      }
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, pal.wall, dividerX, fy + H * 0.5, oz + 3.0, 0.44, H + 0.08, 6.0, 'concrete');
      placeSolid(chunk, pal.wall, dividerX, fy + H * 0.5, oz + CHUNK_SIZE - 3.0, 0.44, H + 0.08, 6.0, 'concrete');
      placeSolid(chunk, pal.wall, dividerX, fy + H - 0.95, midZ, 0.44, 1.9, 4.8, 'concrete');
      placeDecor(chunk, pal.lightKind, outerHalfX, fy + H - 0.48, midZ, 0.34, 0.12, 0.34, { color: pal.lightColor });
      if (f === 1) {
        chunk.lamps.push({ x: fx, y: fy + H - 0.85, z: midZ, intensity: 4.1, unstable: pal.isRuined, phase: 2.7, fixture: 'none' });
      }
    }
    return;
  }

  // --- 4 RARE, UNIQUE, HARD-TO-REACH STAIRWELL #37 SECRETS (~8.5% total / ~2.1% each — ALL 3 STORIES SEALED!) ---
  const swSecretIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9303);
  if (swSecretIdx === 0) {
    buildSecretInvertedFlatChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
    return;
  }
  if (swSecretIdx === 1) {
    buildSecretPhantomHoistChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
    return;
  }
  if (swSecretIdx === 2) {
    buildSecretMailboxShrineChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
    return;
  }
  if (swSecretIdx === 3) {
    buildSecretPayphoneAltarChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
    return;
  }

  // --- 7 DIVERSE SEALED 3-STORY PROCEDURAL STAIRWELL #37 MODULES ---
  const mod = Math.abs(cx * 5 + cz * 3 + tier * 7) % 7;

  if (mod === 0) {
    buildSealedStairwellShaft(chunk, ox, oz, base, cx, cz, tier, h0 > 0.5, h1 > 0.5, pal, false);
  } else if (mod === 1) {
    buildSealedStairwellShaft(chunk, ox, oz, base, cx, cz, tier, h0 > 0.5, h1 > 0.5, pal, pal.isRuined);
  } else if (mod === 2) {
    buildBranchingCorridorChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
  } else if (mod === 3) {
    buildElevatorHallChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
  } else if (mod === 4) {
    buildWindowGalleryChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
  } else if (mod === 5) {
    buildUtilityBranchChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
  } else {
    buildAtticMachineRoomChunk(chunk, ox, oz, base, cx, cz, tier, h0, h1, h2, pal);
  }
}

/**
 * Full Multi-Story Sealed Stairwell Shaft (s = -1 .. +3):
 * - Guarantees stairs going BOTH UP AND DOWN from every landing!
 * - Zero floor/wall/ceiling seam gaps!
 * - When `collapsedParkour` is true (ruined/unfinished/burned variants), one mid-flight is broken out
 *   with a subtle faded chalk hint along the shaft wall + springboard rubble box to cross via parkour!
 */
function buildSealedStairwellShaft(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  flipDir: boolean,
  hasChalk: boolean,
  pal: ReturnType<typeof getStairwellPaletteKinds>,
  collapsedParkour: boolean
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // Build stories from -1 (full staircase DOWN below tier base!) up to +3 (stairs UP!)
  for (let s = -1; s <= 3; s++) {
    const fy = base + s * H;
    const midY = fy + H * 0.5;

    // Tight sealed perimeter landing slabs framing ONLY the compact stair core (6.6×6.8m shaft filled by flights!)
    placeSolid(chunk, pal.floor, midX, fy - 0.22, oz + 2.5, CHUNK_SIZE, 0.44, 5.0, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy - 0.22, oz + CHUNK_SIZE - 2.5, CHUNK_SIZE, 0.44, 5.0, 'concrete');
    placeSolid(chunk, pal.floor, ox + 2.55, fy - 0.22, midZ, 5.1, 0.44, 6.8, 'concrete');
    placeSolid(chunk, pal.floor, ox + CHUNK_SIZE - 2.55, fy - 0.22, midZ, 5.1, 0.44, 6.8, 'concrete');
    // Cap top of story 3 so looking up from f=2 always meets a solid concrete stairwell ceiling!
    if (s === 3) {
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    // Intermediate half-story landing inside shaft (at fy + 2.8m)
    const halfZ = flipDir ? oz + 5.8 : oz + CHUNK_SIZE - 5.8;
    placeSolid(chunk, pal.floor, midX, midY - 0.20, halfZ, 6.8, 0.40, 2.4, 'concrete');

    // Flight 1: main landing -> intermediate landing (2.8m rise)
    const f1StartZ = flipDir ? oz + CHUNK_SIZE - 5.0 : oz + 5.0;
    const f1Dir: 1 | -1 = flipDir ? -1 : 1;
    buildStairFlight(chunk, pal.floor, midX - 1.65, f1StartZ, fy, H * 0.5, 4.8, 2.8, 'z', f1Dir);

    // Flight 2: intermediate landing -> next story landing (+2.8m rise)
    const f2StartZ = flipDir ? oz + 7.0 : oz + CHUNK_SIZE - 7.0;
    const f2Dir: 1 | -1 = flipDir ? 1 : -1;
    if (collapsedParkour && s === 0) {
      buildStairFlight(chunk, pal.floor, midX + 1.65, f2StartZ, midY, 0.85, 1.4, 2.8, 'z', f2Dir);
      placeSpringboardBlock(
        chunk,
        'prop_accent',
        'parkour_hint_stairwell',
        midX + 1.65,
        midY + 0.85,
        f2StartZ + f2Dir * 1.1,
        1.8,
        0.66,
        0.95,
        'z',
        f2Dir === 1 ? -1 : 1,
        pal.isUnfinished ? 0x745838 : 0x4c524f
      );
      placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 5.0, fy + H * 0.5, midZ, 0.44, H + 0.08, 7.0, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_stairwell', ox + CHUNK_SIZE - 5.25, midY + 1.85, midZ, 5.4, 1.35, 'x');
      if (pal.isUnfinished) {
        placeSolid(chunk, 'prop_accent', midX + 0.5, midY + 1.65, midZ, 0.65, 0.12, 3.6, 'wood', { color: 0x7a5c3a });
      }
    } else {
      buildStairFlight(chunk, pal.floor, midX + 1.65, f2StartZ, midY, H * 0.5, 4.8, 2.8, 'z', f2Dir);
    }

    // Grounded steel stair posts & tight landing guardrails enclosing the shaft opening cleanly
    placeSolid(chunk, 'prop_accent', midX, fy + H * 0.5, oz + 5.0, 0.16, H, 0.16, 'stone', { color: pal.railColor });
    placeSolid(chunk, 'prop_accent', midX, fy + H * 0.5, oz + CHUNK_SIZE - 5.0, 0.16, H, 0.16, 'stone', { color: pal.railColor });
    placeSolid(chunk, 'prop_accent', ox + 5.05, fy + 0.55, midZ, 0.16, 1.05, 6.8, 'stone', { color: pal.railColor, railing: true });
    if (!(collapsedParkour && s === 0)) {
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 5.05, fy + 0.55, midZ, 0.16, 1.05, 6.8, 'stone', { color: pal.railColor, railing: true });
    }

    // Full-height sealed side walls (y = fy .. fy + H, ZERO gaps!) with wide corridor doorways
    placeSolid(chunk, pal.wall, ox + 0.22, fy + H * 0.5, oz + 2.4, 0.44, H + 0.08, 4.8, 'concrete');
    placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, fy + H * 0.5, oz + CHUNK_SIZE - 2.4, 0.44, H + 0.08, 4.8, 'concrete');
    // Sealed window bay at the intermediate landing wall (never floats in thin air!)
    const winWallZ = flipDir ? oz + 4.55 : oz + CHUNK_SIZE - 4.55;
    placeSealedWindowBay(chunk, pal.wall, midX, midY, winWallZ, 7.6, 'z', flipDir ? 1 : -1, pal.isUnfinished);

    // Interactive Portal Doors #37 on ground & +1 story landings!
    if (s === 0 || s === 1) {
      const hDoor = hash3i(cx + s * 11, tier, cz + 7, 37001);
      registerPortalDoor37(
        chunk,
        `sw_shaft_door_${cx}_${cz}_${tier}_${s}`,
        ox + 0.52,
        fy,
        oz + 2.4,
        1,
        0,
        hDoor,
        cx,
        cz,
        tier
      );
      // Garbage chute & mailbox bank mounted flush against opposite landing wall (ZERO floating gap!)
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.72, fy + H * 0.5, oz + CHUNK_SIZE - 4.1, 0.56, H, 0.56, 'stone', { color: 0x3b4446 });
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.54, fy + 1.52, oz + CHUNK_SIZE - 2.2, 0.22, 1.15, 1.35, 'stone', { color: 0x3c4b52 });
    }

    // Flush ceiling fixture (no floating desk lamp!)
    placeDecor(chunk, pal.lightKind, midX, fy + H - 0.48, oz + 2.4, 0.34, 0.12, 0.34, { color: pal.lightColor });

    if (s === 0) {
      if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, fy, hasChalk ? 0.8 : 0.3);
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, hasChalk ? 0.8 : 0.3);
      if (hasChalk) {
        placeDecor(chunk, 'chalk_1', ox + 0.48, fy + 1.9, oz + 4.1, 0.04, 0.68, 1.85);
      }
      chunk.lamps.push({
        x: midX,
        y: fy + H - 0.85,
        z: oz + 2.4,
        intensity: pal.isBurned ? 3.8 : 4.5,
        unstable: pal.isRuined,
        phase: (ox + oz) * 0.13,
        fixture: 'none',
      });
      chunk.landmarkAnchors.push({
        x: midX,
        y: fy + 1.4,
        z: oz + 2.4,
        kind: 'stairwell37_shaft',
        labelRu: collapsedParkour ? 'Обрушенный марш №37' : 'Лестничный пролёт №37',
      });
    }
  }
}

/**
 * Branching Soviet Apartment Corridors with T-junctions, alcoves, overhead cable trays,
 * electrical boxes, and multiple interactive Portal Doors #37!
 */
function buildBranchingCorridorChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

    // T-shaped branching corridor walls sealed flush from fy to fy + H!
    const eastWest = (cx + cz + f) % 2 === 0;
    if (eastWest) {
      for (const side of [-1, 1]) {
        const wz = midZ + side * 3.6;
        // Two sealed wall wings with a central 4.4m cross-corridor branch!
        placeSolid(chunk, pal.wall, ox + 3.1, fy + H * 0.5, wz, 6.2, H + 0.08, 0.44, 'concrete');
        placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 3.1, fy + H * 0.5, wz, 6.2, H + 0.08, 0.44, 'concrete');
        // Overhead wall header sealing the branch archway cleanly
        placeSolid(chunk, pal.wall, midX, fy + H - 0.95, wz, 4.4, 1.9, 0.44, 'concrete');

        // Interactive Portal Doors #37 on corridor sides!
        if (f === 0 || f === 1) {
          registerPortalDoor37(
            chunk,
            `sw_corr_ew_${cx}_${cz}_${tier}_${f}_${side}`,
            ox + (side < 0 ? 2.6 : CHUNK_SIZE - 2.6),
            fy,
            wz - side * 0.28,
            0,
            -side,
            hash3i(cx + side * 5, f + tier * 3, cz, 37221),
            cx,
            cz,
            tier
          );
        }
        // Wall-mounted electrical switchboard box + radiator
        placeSolid(chunk, 'prop_accent', ox + (side < 0 ? CHUNK_SIZE - 2.8 : 2.8), fy + 1.65, wz - side * 0.30, 0.85, 1.05, 0.16, 'stone', { color: 0x454a4b });
      }
      // Overhead cable tray mounted directly beneath ceiling slab
      placeDecor(chunk, 'prop_accent', midX, fy + H - 0.52, midZ - 1.2, CHUNK_SIZE - 0.4, 0.08, 0.12, { color: 0x16181a });
    } else {
      for (const side of [-1, 1]) {
        const wx = midX + side * 3.6;
        placeSolid(chunk, pal.wall, wx, fy + H * 0.5, oz + 3.1, 0.44, H + 0.08, 6.2, 'concrete');
        placeSolid(chunk, pal.wall, wx, fy + H * 0.5, oz + CHUNK_SIZE - 3.1, 0.44, H + 0.08, 6.2, 'concrete');
        placeSolid(chunk, pal.wall, wx, fy + H - 0.95, midZ, 0.44, 1.9, 4.4, 'concrete');

        if (f === 0 || f === 1) {
          registerPortalDoor37(
            chunk,
            `sw_corr_ns_${cx}_${cz}_${tier}_${f}_${side}`,
            wx - side * 0.28,
            fy,
            oz + (side < 0 ? 2.6 : CHUNK_SIZE - 2.6),
            -side,
            0,
            hash3i(cx, f + tier * 3, cz + side * 5, 37333),
            cx,
            cz,
            tier
          );
        }
      }
      placeDecor(chunk, 'prop_accent', midX + 1.2, fy + H - 0.52, midZ, 0.12, 0.08, CHUNK_SIZE - 0.4, { color: 0x16181a });
    }

    // Flush ceiling bulb strip
    placeDecor(chunk, pal.lightKind, midX, fy + H - 0.48, midZ, 0.34, 0.12, 0.34, { color: pal.lightColor });

    if (f === 0) {
      if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, fy, h0);
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, h0);
      chunk.lamps.push({
        x: midX,
        y: fy + H - 0.85,
        z: midZ,
        intensity: pal.isBurned ? 3.7 : 4.2,
        unstable: pal.isRuined && h2 > 0.45,
        phase: h1 * 18,
        fixture: 'none',
      });
      chunk.landmarkAnchors.push({ x: midX, y: fy + 1.4, z: midZ, kind: 'door37_enfilade', labelRu: 'Коридор дверей №37' });
    }
  }
}

/**
 * Working Soviet Elevator Hall!
 * - Exact 1.64m concrete elevator jamb piers framing the sliding twin metal doors cleanly!
 * - Real stairwell ceiling cutout (`placeSlabWithStairCutout`) + guardrails so the side stairs
 *   actually climb smoothly between floors instead of dead-ending into a solid ceiling!
 */
function buildElevatorHallChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    // Floor 0 is a solid foundation slab; upper floors have a clean rectangular stairwell cutout with safety railings!
    if (f === 0) {
      placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }
    if (f < 2) {
      // Ceiling above floor f (= floor of f+1) gets an exact cutout around the companion staircase (x ∈ [3.1, 8.3], z ∈ [5.8, 13.4])!
      placeSlabWithStairCutout(chunk, pal.floor, ox, oz, fy + H, 0.44, ox + 3.1, ox + 8.3, oz + 5.8, oz + 13.4, pal.railColor);
    } else {
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    // Structural corner columns sealed full height
    for (const [px, pz] of [
      [ox + 0.85, oz + 0.85],
      [ox + CHUNK_SIZE - 0.85, oz + 0.85],
      [ox + 0.85, oz + CHUNK_SIZE - 0.85],
      [ox + CHUNK_SIZE - 0.85, oz + CHUNK_SIZE - 0.85],
    ]) {
      placeSolid(chunk, pal.wall, px, fy + H * 0.5, pz, 1.3, H + 0.08, 1.3, 'concrete');
    }

    // Sealed dusk-blue window bay on West wall
    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, midZ, 5.2, 'x', 1, pal.isUnfinished);

    // WORKING ENTERABLE SOVIET ELEVATOR SHAFT & CABIN on East side!
    // Front portal opens toward -X at x = cabFrontX (ox + 13.6) with EXACT 1.64m clear doorway (z ∈ [midZ - 0.82, midZ + 0.82])!
    const cabCenterX = ox + CHUNK_SIZE - 2.0; // ox + 14.8
    const cabFrontX = ox + CHUNK_SIZE - 3.2;  // ox + 13.6
    // Rear cabin wall & full-height side shaft walls (100% solid colliders!)
    placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.42, fy + H * 0.5, midZ, 0.52, H + 0.08, 4.8, 'concrete');
    placeSolid(chunk, pal.wall, cabCenterX, fy + H * 0.5, midZ - 1.48, 2.7, H + 0.08, 0.48, 'concrete');
    placeSolid(chunk, pal.wall, cabCenterX, fy + H * 0.5, midZ + 1.48, 2.7, H + 0.08, 0.48, 'concrete');
    // Front shaft concrete jamb piers narrowing the opening to an exact 1.64m doorway (sliding leaves tuck neatly behind them!)
    placeSolid(chunk, pal.wall, cabFrontX, fy + 1.28, midZ - 1.18, 0.38, 2.56, 0.72, 'concrete');
    placeSolid(chunk, pal.wall, cabFrontX, fy + 1.28, midZ + 1.18, 0.38, 2.56, 0.72, 'concrete');
    // Front wall header sealing above the 2.56m elevator doorway
    placeSolid(chunk, pal.wall, cabFrontX, fy + 2.56 + (H - 2.56) * 0.5, midZ, 0.38, H - 2.56 + 0.08, 3.10, 'concrete');
    // Exterior call button box mounted cleanly on the right front pier
    placeDecor(chunk, 'prop_accent', cabFrontX - 0.22, fy + 1.28, midZ + 1.18, 0.07, 0.26, 0.15, { color: 0x3b4448 });
    placeDecor(chunk, 'emissive_warm', cabFrontX - 0.26, fy + 1.28, midZ + 1.18, 0.025, 0.06, 0.06, { color: 0xf2c060 });

    // Register working elevator on floor 0 & 1!
    if (f === 0 || f === 1) {
      chunk.elevators.push({
        id: `sw_elevator_${cx}_${cz}_${tier}_${f}`,
        x: cabCenterX,
        y: fy,
        z: midZ,
        facingX: -1,
        facingZ: 0,
      });
    }

    // Companion staircase in the north-west quadrant rising cleanly right through the ceiling cutout!
    if (f < 2) {
      buildStairFlight(chunk, pal.floor, ox + 4.4, oz + 12.8, fy, H * 0.5, 4.4, 2.2, 'z', -1);
      placeSolid(chunk, pal.floor, ox + 5.7, fy + H * 0.5 - 0.20, oz + 7.2, 4.8, 0.40, 2.4, 'concrete');
      buildStairFlight(chunk, pal.floor, ox + 7.0, oz + 8.4, fy + H * 0.5, H * 0.5, 4.4, 2.2, 'z', 1);
    }

    placeDecor(chunk, pal.lightKind, midX - 1.2, fy + H - 0.48, midZ, 0.38, 0.12, 0.38, { color: pal.lightColor });
    if (f === 0) {
      if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, fy, h1);
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, h1);
      chunk.lamps.push({
        x: midX - 1.2,
        y: fy + H - 0.85,
        z: midZ,
        intensity: 4.5,
        unstable: pal.isRuined && h0 > 0.55,
        phase: h2 * 11,
        fixture: 'none',
      });
    }
  }
}

/**
 * Spacious Dusk-Window Gallery (ideal open recursive landing for Recursion anomalies + Portal Doors #37).
 */
function buildWindowGalleryChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

    // Opposite twin sealed dusk-blue window bays along outer wall + bench & radiator
    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, oz + 4.4, 5.0, 'x', 1, pal.isUnfinished);
    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, oz + CHUNK_SIZE - 4.4, 5.0, 'x', 1, pal.isUnfinished);
    placeSolid(chunk, pal.wall, ox + 0.22, fy + H * 0.5, midZ, 0.44, H + 0.08, 3.0, 'concrete');

    // Opposite east alcove with an interactive Portal Door #37
    placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, fy + H * 0.5, midZ, 0.44, H + 0.08, 5.2, 'concrete');
    if (f === 0) {
      registerPortalDoor37(
        chunk,
        `sw_gallery_door_${cx}_${cz}_${tier}`,
        ox + CHUNK_SIZE - 0.52,
        fy,
        midZ,
        -1,
        0,
        hash3i(cx * 3, tier, cz * 7, 37811),
        cx,
        cz,
        tier
      );
      if (pal.isOvergrown) {
        placeStairwellRootSystem(chunk, ox, oz, fy, h2);
        // Rain puddle collected beneath the weathered window
        chunk.waterVolumes.push({
          minX: ox + 1.0,
          maxX: ox + 5.2,
          minZ: oz + 2.4,
          maxZ: oz + 6.4,
          bottomY: fy - 0.04,
          surfaceY: fy + 0.05,
          kind: 'shallow',
        });
      }
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, h2);
      placeDecor(chunk, pal.lightKind, midX, fy + H - 0.48, midZ, 0.36, 0.12, 0.36, { color: pal.lightColor });
      chunk.lamps.push({
        x: midX,
        y: fy + H - 0.85,
        z: midZ,
        intensity: 4.3,
        unstable: pal.isRuined && h1 > 0.5,
        phase: h0 * 17,
        fixture: 'none',
      });
    }
  }
}

/**
 * Utility Branch Corridor: Pipes, rubble obstacles requiring springboard vaults,
 * scaffolding (unfinished) or charred debris (burned), and a descending stairwell branch!
 */
function buildUtilityBranchChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // ALL 3 stories (f = 0, 1, 2) sealed with full 16.8×16.8m floors & ceilings — ZERO empty upper voids!
  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

    // Narrower asymmetrical partition walls creating a real side-vestibule feel
    placeSolid(chunk, pal.wall, midX - 4.4, fy + H * 0.5, oz + 3.6, 0.44, H + 0.08, 7.2, 'concrete');
    placeSolid(chunk, pal.wall, midX + 4.4, fy + H * 0.5, oz + CHUNK_SIZE - 3.6, 0.44, H + 0.08, 7.2, 'concrete');
    // Overhead heating pipes running tightly under ceiling
    placeSolid(chunk, 'prop_accent', midX, fy + H - 0.72, midZ - 2.2, CHUNK_SIZE, 0.24, 0.24, 'stone', { color: 0x3b4448 });
    placeSolid(chunk, 'prop_accent', midX, fy + H - 0.72, midZ - 1.6, CHUNK_SIZE, 0.20, 0.20, 'stone', { color: 0x4b3f36 });

    // Mandatory parkour obstacle / springboard crate in ruined/unfinished/burned variants
    if (f === 0 && pal.isRuined) {
      placeSpringboardBlock(
        chunk,
        'prop_accent',
        'parkour_hint_stairwell',
        midX,
        fy,
        midZ,
        2.2,
        0.74,
        1.1,
        'z',
        1,
        pal.isUnfinished ? 0x765a3c : 0x3e4240
      );
      // Tall partition behind it to springboard OVER (2.6m tall) or wallrun around!
      placeSolid(chunk, pal.wall, midX, fy + 1.15, midZ - 1.6, 4.4, 2.3, 0.44, 'concrete');
    }

    // Interactive Portal Door #37 tucked into the side alcove (higher chance of Wakeup Return or Cross-Biome!)
    if (f === 0) {
      registerPortalDoor37(
        chunk,
        `sw_util_door_${cx}_${cz}_${tier}`,
        midX - 4.10,
        fy,
        oz + 3.6,
        1,
        0,
        0.66 + h2 * 0.34,
        cx,
        cz,
        tier
      );
      if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, fy, h0);
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, h0);
      placeDecor(chunk, pal.lightKind, midX, fy + H - 0.48, midZ + 2.4, 0.34, 0.12, 0.34, { color: pal.lightColor });
      chunk.lamps.push({
        x: midX,
        y: fy + H - 0.85,
        z: midZ + 2.4,
        intensity: 4.1,
        unstable: pal.isRuined,
        phase: h1 * 15,
        fixture: 'none',
      });
    }
  }
}

/**
 * NEW Module 6: Attic & Elevator Machine Room ("Чердак и лифтовая машинная")
 * Giant industrial elevator hoist winches, low galvanized ventilation ducts (1.40m clean slide clearance!),
 * concrete roof trusses, and elevated parkour catwalk beams!
 */
function buildAtticMachineRoomChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // ALL 3 stories (f = 0, 1, 2) sealed with full 16.8×16.8m floors & ceilings!
  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

    // Heavy concrete machinery pedestals & giant steel elevator cable winch drum
    placeSolid(chunk, pal.wall, midX - 2.6, fy + 0.65, midZ - 1.8, 3.6, 1.3, 3.2, 'concrete');
    placeSolid(chunk, 'prop_accent', midX - 2.6, fy + 2.15, midZ - 1.8, 2.2, 1.8, 2.0, 'stone', { color: 0x364044 });
    // Vertical elevator traction cables descending straight through floor slot!
    for (let c = -1; c <= 1; c++) {
      placeDecor(chunk, 'prop_accent', midX - 2.6 + c * 0.35, fy + H * 0.5, midZ - 1.8, 0.05, H, 0.05, { color: 0x1c2022 });
    }

    // Massive low-slung galvanized ventilation duct crossing the hall with 1.40m slide-under clearance!
    placeSolid(chunk, 'prop_accent', midX + 3.2, fy + 2.25, midZ + 2.0, 7.6, 1.70, 1.25, 'stone', { color: 0x5c6466 });
    placeParkourHint(chunk, 'parkour_hint_stairwell', midX + 3.2, fy + 1.65, midZ + 2.66, 4.8, 0.48, 'z');
    // Springboard crate beside the winch pedestal to vault onto the upper concrete service beams (+3.2m)!
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', midX + 1.2, fy, midZ - 2.2, 1.4, 0.72, 1.2, 'x', -1, 0x564635);
    placeSolid(chunk, pal.floor, midX + 3.8, fy + 3.2, midZ - 3.6, 5.2, 0.38, 2.6, 'concrete');

    // Deeply hidden maintenance crawlspace transition tucked behind the upper HVAC rack -> Flooded Sluices or Atrium!
    if (f === 0 && h2 > 0.76 && Math.abs(cx) + Math.abs(cz) >= 2) {
      placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.35, fy + 4.4, midZ - 3.6, 0.48, 2.4, 2.6, 'concrete');
      placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.62, fy + 4.2, midZ - 3.6, 0.10, 1.95, 1.25, { color: 0x2c3234 });
      chunk.biomeTransitions.push({
        id: `sw_attic_hidden_${cx}_${cz}_${tier}`,
        x: ox + CHUNK_SIZE - 1.25,
        y: fy + 3.8,
        z: midZ - 3.6,
        radius: 1.15,
        targetTheme: h1 > 0.5 ? 'sluice' : 'atrium',
        style: 'drain_tunnel',
        labelRu: 'Технический люк чердака',
      });
    }

    if (f === 0) {
      if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, fy, h1);
      if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, fy, h1);
      placeDecor(chunk, pal.lightKind, midX, fy + H - 0.48, midZ + 3.4, 0.36, 0.12, 0.36, { color: pal.lightColor });
      chunk.lamps.push({
        x: midX,
        y: fy + H - 0.85,
        z: midZ + 3.4,
        intensity: 4.3,
        unstable: pal.isRuined,
        phase: h0 * 14,
        fixture: 'none',
      });
      chunk.landmarkAnchors.push({ x: midX, y: fy + 1.5, z: midZ, kind: 'attic_machine', labelRu: 'Чердак и лифтовая машинная' });
    }
  }
}

/**
 * NEW Module 7: HARD-TO-REACH STAIRWELL SECRET — "Inverted Apartment #37-B" ("Перевёрнутый Быт")!
 * Reached via broken stairwell stub + springboard + horizontal wallrun along the shaft wall onto the
 * secluded upper floor (+5.6m). Inside: an entire Soviet apartment glued UPSIDE-DOWN to the ceiling
 * (bed, wardrobe, table, doorframes, hanging chandelier) with a giant central root/fire anomaly knot!
 */
function buildSecretInvertedFlatChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  _h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // Lower collapsed entry hall (y = base) with parkour climb up to the secret +H apartment!
  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  // Upper floor at y = base + H WITH a wide parkour shaft cutout on the South-West side
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.2, ox + 7.6, oz + 7.8, oz + 15.6, pal.railColor);
  // Sealed roof above f = 1 (= floor of f = 2) AND full sealed story f = 2 (y = base + 2*H .. base + 3*H) so ZERO upper voids exist!
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, base + 2.5 * H, oz + 3.2, 0.44, H + 0.08, 6.4, 'concrete');
  placeSolid(chunk, pal.wall, midX, base + 2.5 * H, oz + CHUNK_SIZE - 3.2, 0.44, H + 0.08, 6.4, 'concrete');

  // Parkour ascent route inside the shaft cutout: broken stair stub -> springboard -> long wallrun wall -> upper landing!
  buildStairFlight(chunk, pal.floor, ox + 3.2, oz + 14.8, base, 1.5, 2.6, 2.2, 'z', -1);
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.2, base + 1.5, oz + 11.6, 1.6, 0.68, 1.1, 'z', -1, 0x4c524f);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.50, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 3.9, oz + 10.2, 6.2, 1.35, 'x');
  // Mid-height wallrun catch ledge (+3.6m) + second springboard up to +5.6m secret threshold!
  placeSolid(chunk, pal.floor, ox + 2.6, base + 3.6, oz + 6.8, 3.0, 0.36, 2.6, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.4, base + 3.78, oz + 6.8, 1.1, 0.64, 1.5, 'x', -1, 0x4c524f);

  // SECRET UPPER CHAMBER: "INVERTED APARTMENT #37-B" (y = base + H .. base + 2*H)
  const sy = base + H;
  const ceilY = base + 2 * H - 0.44;
  // Enclosed perimeter walls framing the surreal secret apartment
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');

  // THEMATIC STAIRWELL ANOMALY: Upside-down Soviet apartment furniture bolted to the CEILING!
  const roomX = ox + 11.6;
  const roomZ = oz + 6.4;
  // Upside-down Soviet bed & red blanket hanging from the ceiling!
  placeDecor(chunk, 'prop_accent', roomX - 2.2, ceilY - 0.28, roomZ - 2.0, 1.45, 0.34, 2.18, { color: 0x523422 });
  placeDecor(chunk, 'prop_accent', roomX - 2.2, ceilY - 0.52, roomZ - 2.0, 1.32, 0.22, 1.72, { color: 0x622c26 });
  // Upside-down Soviet lacquered wardrobe hanging down from ceiling!
  placeDecor(chunk, 'prop_accent', roomX + 2.6, ceilY - 1.05, roomZ - 2.6, 1.22, 2.10, 0.72, { color: 0x5c361e });
  // Upside-down dining table & four legs pointing downward into thin air!
  placeDecor(chunk, 'prop_accent', roomX + 0.4, ceilY - 0.78, roomZ + 1.8, 1.65, 0.10, 1.15, { color: 0x6a472c });
  for (const [lx, lz] of [[-0.7, -0.45], [0.7, -0.45], [-0.7, 0.45], [0.7, 0.45]]) {
    placeDecor(chunk, 'prop_accent', roomX + 0.4 + lx, ceilY - 0.38, roomZ + 1.8 + lz, 0.09, 0.76, 0.09, { color: 0x4d321d });
  }
  // Upside-down glowing floor lamp standing on the floor pointing UPWARD!
  placeDecor(chunk, pal.lightKind, roomX, sy + 0.14, roomZ, 0.48, 0.14, 0.48, { color: pal.lightColor });

  // Central Anomaly Knot piercing through the center of the Inverted Apartment:
  // Giant tangled 3D root nexus (or charred smoldering beam sculpture in burned_emergency!)
  if (pal.isBurned) {
    placeBurnedFireDamage(chunk, ox, oz, sy, h0);
    placeDecor(chunk, 'emissive_red', roomX, sy + 2.4, roomZ, 0.65, 4.4, 0.65, { color: 0xf05220, rotZ: 0.18 });
  } else {
    placeRootSegment(chunk, roomX - 1.4, sy - 0.2, roomZ - 1.2, roomX + 0.2, sy + 2.6, roomZ + 0.1, 0.46, 0x5c4632);
    placeRootSegment(chunk, roomX + 0.2, sy + 2.6, roomZ + 0.1, roomX + 1.8, ceilY + 0.2, roomZ + 1.4, 0.38, 0x4c3a28);
    placeRootSegment(chunk, roomX + 1.6, sy - 0.2, roomZ - 0.8, roomX - 0.1, sy + 2.8, roomZ + 0.4, 0.36, 0x54402d);
    placeRootSegment(chunk, roomX - 0.1, sy + 2.8, roomZ + 0.4, roomX - 2.1, ceilY + 0.2, roomZ - 1.3, 0.26, 0x624b34);
    placeRootSegment(chunk, roomX + 0.2, sy + 2.6, roomZ + 0.1, roomX + 2.6, sy + 1.4, roomZ - 1.6, 0.18, 0x594430);
  }

  chunk.biomeAnomalies.push({
    id: `anom_sw_inverted_${cx}_${cz}_${tier}`,
    kind: 'stairwell_inverted_core',
    x: roomX,
    y: sy + 2.4,
    z: roomZ,
    radius: 4.8,
    seed: cx * 31 + cz * 17,
    labelRu: 'Инверсия Квартиры №37-Б',
  });
  chunk.plaques.push({
    x: roomX - 1.8,
    y: sy + 0.04,
    z: roomZ + 2.4,
    rotY: 0.5,
    variant: 3,
    codeText: 'СЕКРЕТ ПОДЪЕЗДА · КВАРТИРА №37-Б',
    subText: 'Потолок и пол перепутали, кто из них держит этот дом. Кто-то всё ещё стелет постель наверху.',
    noteId: `secret_stairwell_inverted_${cx}_${cz}_${tier}`,
    loreIdx: 24,
  });
  chunk.lamps.push({
    x: roomX,
    y: sy + 2.2,
    z: roomZ,
    intensity: 5.2,
    unstable: pal.isRuined,
    phase: h1 * 12,
    fixture: 'none',
  });
  chunk.landmarkAnchors.push({ x: roomX, y: sy + 1.5, z: roomZ, kind: 'secret_stairwell_inverted', labelRu: 'Квартира №37-Б' });
}

/**
 * STAIRWELL SECRET #2: "Лифтовая Машинная Без Тросов" (all 3 stories sealed, f=2 secret hall!)
 * Reached by climbing + sliding under a 1.40m HVAC duct + springboarding up onto the sealed machine loft.
 */
function buildSecretPhantomHoistChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  _h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // All 3 stories sealed (f = 0, 1, 2) with a parkour stairwell cutout leading up to the secret loft on f = 1!
  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.4, ox + 6.4, oz + 2.0, oz + 9.4, pal.railColor);
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

  // Ground floor obstacle: low ventilation duct (clean 1.40m slide!) + ascending broken steps + springboard
  placeSolid(chunk, 'prop_accent', ox + 3.9, base + 2.25, oz + 12.2, 5.4, 1.70, 1.25, 'stone', { color: 0x5c6466 });
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 3.9, base + 1.65, oz + 12.86, 3.8, 0.46, 'z');
  buildStairFlight(chunk, pal.floor, ox + 3.9, oz + 9.2, base, 2.2, 3.4, 2.4, 'z', -1);
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.9, base + 2.2, oz + 4.8, 1.5, 0.72, 1.1, 'z', -1, 0x4c524f);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.48, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 4.0, oz + 5.6, 5.6, 1.3, 'x');

  // Secret Machine Room on f = 1 (y = base + H): empty glowing shaft + self-spinning cast-iron winch & phantom counterweights!
  const sy = base + H;
  const rx = ox + 11.4;
  const rz = midZ;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, 'prop_accent', rx, sy + 0.55, rz, 3.4, 1.1, 3.0, 'stone', { color: 0x343c40 });

  chunk.biomeAnomalies.push({
    id: `anom_sw_hoist_${cx}_${cz}_${tier}`,
    kind: 'stairwell_phantom_hoist',
    x: rx,
    y: sy + 2.45,
    z: rz,
    radius: 4.8,
    seed: cx * 23 + cz * 41,
    labelRu: 'Фантомный Барабан Лебёдки',
  });
  chunk.plaques.push({
    x: rx - 2.6,
    y: sy + 0.04,
    z: rz + 2.0,
    rotY: 0.6,
    variant: 1,
    codeText: 'СЕКРЕТ ПОДЪЕЗДА · МАШИННАЯ БЕЗ ТРОСОВ',
    subText: 'Тросы оборвались сорок лет назад, но барабан всё ещё тянет кабину вверх. Этаж на табло давно отрицательный.',
    noteId: `secret_stairwell_phantom_hoist_${cx}_${cz}_${tier}`,
    loreIdx: 21,
  });
  chunk.lamps.push({ x: rx, y: sy + H - 0.85, z: rz, intensity: 4.8, unstable: true, phase: h0 * 14, fixture: 'none' });
  chunk.landmarkAnchors.push({ x: rx, y: sy + 1.5, z: rz, kind: 'secret_stairwell_phantom_hoist', labelRu: 'Машинная Без Тросов' });
  if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, base, h1);
  if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, base, h1);
}

/**
 * STAIRWELL SECRET #3: "Комната Бесконечных Почтовых Ящиков" (all 3 stories sealed!)
 * Hidden behind a narrow service passage + parkour vault over a collapsed masonry screen.
 */
function buildSecretMailboxShrineChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  _h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // All 3 stories fully sealed with complete 16.8×16.8m floors & ceilings!
  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  }
  // Staircase from f = 0 to f = 1 through clean cutout on West side? Keep secret chamber on f = 0 behind a tall vaultable barrier!
  // Parkour entry on f = 0: springboard over 2.6m concrete partition wall + narrow chute squeeze into hidden shrine!
  const sy = base;
  placeSolid(chunk, pal.wall, midX - 2.6, sy + 1.25, midZ, 0.46, 2.5, CHUNK_SIZE - 1.2, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', midX - 4.2, sy, midZ, 1.5, 0.74, 1.3, 'x', 1, 0x455054);
  // Sealed back & side walls of the Mailbox Shrine coated floor-to-ceiling in Soviet steel mailbox banks!
  const rx = ox + 11.4;
  const rz = midZ;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, rx, sy + H * 0.5, oz + 0.22, 10.6, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, rx, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, 10.6, H + 0.08, 0.44, 'concrete');
  // Dense banks of grey-blue Soviet mailboxes covering all 3 inner walls from floor to ceiling!
  for (let row = 0; row < 3; row++) {
    const my = sy + 1.05 + row * 1.42;
    for (let col = -2; col <= 2; col++) {
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.56, my, rz + col * 2.1, 0.24, 1.18, 1.75, 'stone', { color: 0x3b4952 });
      placeSolid(chunk, 'prop_accent', rx + col * 1.6, my, oz + 0.56, 1.38, 1.18, 0.24, 'stone', { color: 0x3b4952 });
      placeSolid(chunk, 'prop_accent', rx + col * 1.6, my, oz + CHUNK_SIZE - 0.56, 1.38, 1.18, 0.24, 'stone', { color: 0x3b4952 });
    }
  }

  chunk.biomeAnomalies.push({
    id: `anom_sw_letters_${cx}_${cz}_${tier}`,
    kind: 'stairwell_letter_swarm',
    x: rx,
    y: sy + 2.35,
    z: rz,
    radius: 4.8,
    seed: cx * 19 + cz * 53,
    labelRu: 'Хоровод Писем без Адресата',
  });
  chunk.plaques.push({
    x: rx - 2.4,
    y: sy + 0.04,
    z: rz + 1.8,
    rotY: 0.4,
    variant: 2,
    codeText: 'СЕКРЕТ ПОДЪЕЗДА · ПОЧТОВЫЕ ЯЩИКИ',
    subText: 'Все конверты адресованы в квартиру №37, но внутри каждого — пустой лист с твоим почерком.',
    noteId: `secret_stairwell_mailbox_shrine_${cx}_${cz}_${tier}`,
    loreIdx: 22,
  });
  chunk.lamps.push({ x: rx, y: sy + H - 0.85, z: rz, intensity: 4.9, unstable: true, phase: h0 * 11, fixture: 'none' });
  chunk.landmarkAnchors.push({ x: rx, y: sy + 1.5, z: rz, kind: 'secret_stairwell_mailbox_shrine', labelRu: 'Комната Почтовых Ящиков' });
  if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, base, h1);
  if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, base, h1);
}

/**
 * STAIRWELL SECRET #4: "Замурованный Телефонный Узел" (all 3 stories sealed, f=1 hidden room!)
 * Reached via scaffolding springboard + wallrun through a breached brick wall into a silent Soviet payphone altar.
 */
function buildSecretPayphoneAltarChunk(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  cx: number,
  cz: number,
  tier: number,
  h0: number,
  h1: number,
  _h2: number,
  pal: ReturnType<typeof getStairwellPaletteKinds>
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const H = STAIRWELL_STORY_H;

  // All 3 stories sealed with full 16.8×16.8m floors & ceilings + clean stair cutout up to f = 1!
  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.6, ox + 6.6, oz + 7.0, oz + 14.8, pal.railColor);
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

  // Scaffolding climb + wallrun through the upper wall breach
  placeSolid(chunk, 'prop_accent', ox + 3.8, base + 1.4, oz + 13.0, 2.4, 0.26, 2.6, 'wood', { color: 0x6b5036 });
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.8, base + 1.53, oz + 12.2, 1.4, 0.68, 1.1, 'z', -1, 0x76583c);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.48, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 3.8, oz + 10.2, 6.0, 1.35, 'x');
  placeSolid(chunk, pal.floor, ox + 3.8, base + 3.5, oz + 8.0, 2.8, 0.34, 2.6, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.8, base + 3.67, oz + 7.2, 1.3, 0.66, 1.1, 'z', -1, 0x76583c);

  // Secret Brick-Walled Payphone Chamber on f = 1 (y = base + H)
  const sy = base + H;
  const rx = ox + 11.4;
  const rz = oz + 6.4;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  // Central concrete telephone pillar + spiderweb of dark overhead telephone wires!
  placeSolid(chunk, pal.wall, rx, sy + 1.6, rz - 0.35, 0.95, 3.2, 0.45, 'concrete');
  for (let w = -2; w <= 2; w++) {
    placeDecor(chunk, 'prop_accent', rx, sy + 2.8 + w * 0.22, rz, 6.2, 0.04, 0.04, { color: 0x16181a, rotY: w * 0.25 });
  }

  chunk.biomeAnomalies.push({
    id: `anom_sw_payphone_${cx}_${cz}_${tier}`,
    kind: 'stairwell_floating_payphone',
    x: rx,
    y: sy + 1.75,
    z: rz + 0.02,
    radius: 4.5,
    seed: cx * 37 + cz * 29,
    labelRu: 'Таксофон АМТ-69 (Линия №37)',
  });
  chunk.plaques.push({
    x: rx - 2.2,
    y: sy + 0.04,
    z: rz + 2.2,
    rotY: 0.5,
    variant: 0,
    codeText: 'СЕКРЕТ ПОДЪЕЗДА · ТЕЛЕФОННЫЙ УЗЕЛ',
    subText: 'Трубка висит в воздухе и тихо гудит. Если набрать 37 — на том конце слышно собственное дыхание.',
    noteId: `secret_stairwell_payphone_altar_${cx}_${cz}_${tier}`,
    loreIdx: 23,
  });
  chunk.lamps.push({ x: rx, y: sy + H - 0.85, z: rz, intensity: 4.7, unstable: true, phase: h0 * 17, fixture: 'none' });
  chunk.landmarkAnchors.push({ x: rx, y: sy + 1.5, z: rz, kind: 'secret_stairwell_payphone_altar', labelRu: 'Замурованный Телефонный Узел' });
  if (pal.isOvergrown) placeStairwellRootSystem(chunk, ox, oz, base, h1);
  if (pal.isBurned) placeBurnedFireDamage(chunk, ox, oz, base, h1);
}
