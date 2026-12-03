import { hash3i } from '../../utils/noise';
import * as THREE from 'three';
import type { ChunkData, SurfaceMaterial } from '../ChunkBuilder';
import type { LandmarkPartKind, PortalDoorDestinationKind } from '../GigastructureLandmarks';
import type { WorldBiomeTheme } from '../WorldThemes';

// ============================================================================
// Shared constants (used by all biome generators)
// ============================================================================

export const CHUNK_SIZE = 16.8; // 8 * 2.1m — matches CHUNK_CELLS * GRID_PITCH exactly
export const STAIRWELL_STORY_H = 5.6;

/** Shared entrance door Z plane across all biomes so SovietWakeupRoom attaches flush at z ∈ [5.20, 9.80] */
export const WAKEUP_DOOR_PLANE_Z = 5.20;
export const WAKEUP_DOOR_HALF_W = 0.68;
export const WAKEUP_DOOR_H = 2.52;

// ============================================================================
// Shared scratch THREE objects (avoid per-frame allocations)
// ============================================================================

export const _rootUp = new THREE.Vector3(0, 1, 0);
export const _rootDir = new THREE.Vector3();
export const _rootQuat = new THREE.Quaternion();
export const _rootEuler = new THREE.Euler();

// ============================================================================
// Shared types
// ============================================================================

interface BoxOpts {
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  color?: number;
  railing?: boolean;
  arch?: boolean;
}

// ============================================================================
// Shared primitives
// ============================================================================

/**
 * Adds a visual LandmarkPart AND a matching physical AABBCollider in one atomic call.
 * Guarantees 100% collider coverage for every physical architectural element.
 */
export function placeSolid(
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
export function placeDecor(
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

/** Places a subtle high-res faded parkour hint decal flush against a wall face or springboard block. */
export function placeParkourHint(
  chunk: ChunkData,
  hintKind: 'parkour_hint_atrium' | 'parkour_hint_sluice' | 'parkour_hint_stairwell' | 'parkour_hint_archive' | 'parkour_hint_library',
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
export function placeSpringboardBlock(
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
export function buildStairFlight(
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
export function buildRearWakeupDoorWall(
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

/** Builds a horizontal floor/ceiling slab over `[ox, ox+CHUNK_SIZE] x [oz, oz+CHUNK_SIZE]` WITH a clean rectangular cutout. */
export function placeSlabWithStairCutout(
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

/**
 * Emits a flush, sealed Soviet window bay inside a full-height wall (ZERO floating blue rectangles!).
 * Includes sill wall, lintel header, left & right wall piers, mullions, and a cast-iron radiator below!
 */
export function placeSealedWindowBay(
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
 * Emits a true 3D cylindrical root segment (`root_bark`) oriented cleanly from point A to point B!
 * Eliminates flat rectangular foliage billboards in favor of sculptural, thick, branching 3D roots.
 */
export function placeRootSegment(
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

// ============================================================================
// Rare deterministic selector for the 4 unique hard-to-reach secret locations per biome.
// ============================================================================

export function getRareBiomeSecretIndex(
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

// ============================================================================
// Portal Door #37 registration
// ============================================================================

/**
 * Registers an interactive seamless Portal Door #37 (visual door frame + PortalDoorAnchor).
 * The swinging door slab itself is animated cleanly by PortalDoorAndElevator when player opens it!
 */
export function registerPortalDoor37(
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
    const others: WorldBiomeTheme[] = ['library', 'atrium', 'sluice'];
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
