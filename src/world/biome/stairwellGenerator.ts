import { hash3i } from '../../utils/noise';
import type { WorldBiomeTheme, StairwellVariant } from '../WorldThemes';
import type { ChunkData } from '../ChunkBuilder';
import type { LandmarkPartKind, PortalDoorDestinationKind } from '../GigastructureLandmarks';
import {
  CHUNK_SIZE,
  STAIRWELL_STORY_H,
  WAKEUP_DOOR_PLANE_Z,
  WAKEUP_DOOR_HALF_W,
  WAKEUP_DOOR_H,
  placeSolid,
  placeDecor,
  placeSpringboardBlock,
  buildStairFlight,
  placeRootSegment,
  placeSlabWithStairCutout,
  buildRearWakeupDoorWall,
  placeSealedWindowBay,
  registerPortalDoor37,
  placeParkourHint,
  getRareBiomeSecretIndex,
} from './biomeShared';

// ============================================================================
// Stairwell palette helpers
// ============================================================================

export function getStairwellPaletteKinds(variant: StairwellVariant): {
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

// ============================================================================
// Complex 3D Thick Branching Root System piercing through Stairwell #37!
// ============================================================================

export function placeStairwellRootSystem(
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

  // Primary giant piercing root trunk #1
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
  placeRootSegment(chunk, p1x, fy + H * 0.34, p1z, ox + 0.35, fy + H * 0.56, p1z - 1.8, 0.19, 0x674f38);
  placeRootSegment(chunk, p1x, fy + H * 0.34, p1z, p1x + 2.6, fy + 0.08, p1z + 1.4, 0.18, 0x5a4531);
  placeRootSegment(chunk, p1x + 2.6, fy + 0.08, p1z + 1.4, p1x + 4.6, fy + 0.05, p1z + 0.4, 0.11, 0x4e3c2a);
  placeRootSegment(chunk, p2x, fy + H * 0.70, p2z, ox + 5.8, fy + H - 0.42, p2z - 1.5, 0.16, 0x5c4733);

  // Primary giant piercing root trunk #2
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
  placeRootSegment(chunk, q1x, fy + H * 0.66, q1z, ox + CHUNK_SIZE - 0.38, fy + H * 0.85, q1z + 1.7, 0.18, 0x624b35);
  placeRootSegment(chunk, q2x, fy + H * 0.28, q2z, q2x - 2.8, fy + 0.08, q2z - 1.2, 0.17, 0x523f2c);
  placeRootSegment(chunk, q2x - 2.8, fy + 0.08, q2z - 1.2, q2x - 4.7, fy + 0.05, q2z + 0.5, 0.10, 0x473625);

  // Overhead vaulting root bridge spanning across the ceiling slab between East & West walls
  const bx0 = ox + 0.4;
  const bx1 = ox + CHUNK_SIZE * 0.45 + (sB - 0.5) * 2.0;
  const bx2 = ox + CHUNK_SIZE - 0.4;
  const bz = oz + 4.4 + sA * 7.6;
  placeRootSegment(chunk, bx0, fy + H - 0.32, bz - 1.1, bx1, fy + H - 0.82, bz + 0.6, 0.24, 0x56412e);
  placeRootSegment(chunk, bx1, fy + H - 0.82, bz + 0.6, bx2, fy + H - 0.36, bz - 0.5, 0.20, 0x4b3928);
  placeRootSegment(chunk, bx1, fy + H - 0.82, bz + 0.6, bx1 + 0.4, fy + H - 2.15, bz + 1.0, 0.11, 0x685038);
  placeRootSegment(chunk, bx1 + 0.4, fy + H - 2.15, bz + 1.0, bx1 + 0.15, fy + H - 2.85, bz + 0.85, 0.06, 0x52402d);
}

// ============================================================================
// Physical fire damage props for Burned Emergency variant
// ============================================================================

export function placeBurnedFireDamage(
  chunk: ChunkData,
  ox: number,
  oz: number,
  fy: number,
  seedHash: number
): void {
  const H = STAIRWELL_STORY_H;
  const sA = seedHash;
  const sB = (seedHash * 5.137) % 1;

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

  const emberSpots: Array<[number, number]> = [
    [ox + 2.2 + sA * 1.4, oz + 3.0 + sB * 1.6],
    [ox + CHUNK_SIZE - 2.5 - sB * 1.2, oz + CHUNK_SIZE - 3.2 - sA * 1.4],
  ];
  for (let i = 0; i < emberSpots.length; i++) {
    const [ex, ez] = emberSpots[i];
    placeDecor(chunk, 'prop_accent', ex, fy + 0.06, ez, 1.35, 0.12, 1.15, { color: 0x25211f, rotY: i * 1.1 + sA });
    placeDecor(chunk, 'prop_accent', ex - 0.18, fy + 0.15, ez + 0.12, 0.85, 0.11, 0.15, { color: 0x151110, rotY: 0.6 + i });
    placeDecor(chunk, 'prop_accent', ex + 0.22, fy + 0.14, ez - 0.14, 0.72, 0.10, 0.14, { color: 0x1a1412, rotY: -0.8 + i });
    placeDecor(chunk, 'emissive_red', ex, fy + 0.13, ez, 0.22, 0.05, 0.18, { color: 0xf05220 });
    placeDecor(chunk, 'emissive_warm', ex + 0.16, fy + 0.12, ez + 0.08, 0.10, 0.04, 0.10, { color: 0xff8c36 });
  }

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

// ============================================================================
// 3. RECURSIVE STAIRWELL #37 ("Подъезд №37")
// ============================================================================

export function buildStairwellChunk(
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
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    const outerHalfX = isRight ? 12.6 : -12.6;

    placeSolid(chunk, pal.floor, fx, -0.22, 2.60, 8.4, 0.44, 5.2, 'concrete');
    placeSolid(chunk, pal.floor, fx, H - 0.22, 2.60, 8.4, 0.44, 5.2, 'concrete');
    buildRearWakeupDoorWall(chunk, pal.wall, isRight, H);
    placeSolid(chunk, pal.wall, isRight ? 8.18 : -8.18, H * 0.5, 1.0, 0.44, H + 0.08, 2.0, 'concrete');
    placeSolid(chunk, pal.wall, isRight ? 8.18 : -8.18, H - 0.95, 3.6, 0.44, 1.90, 3.2, 'concrete');

    placeSolid(chunk, pal.floor, outerHalfX, -0.22, midZ, 8.4, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, outerHalfX, H - 0.22, midZ, 8.4, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, fx, -0.22, 13.72, 8.4, 0.44, 6.16, 'concrete');
    placeSolid(chunk, pal.floor, fx, H - 0.22, 13.72, 8.4, 0.44, 6.16, 'concrete');
    placeSolid(chunk, pal.wall, isRight ? 3.10 : -3.10, H * 0.5, 7.82, 0.44, H + 0.08, 5.24, 'concrete');
    placeSolid(chunk, pal.wall, fx, H * 0.5, 10.42, 8.4, H + 0.08, 0.44, 'concrete');
    placeSolid(chunk, pal.floor, isRight ? 5.86 : -5.86, -0.22, 7.82, 5.08, 0.44, 5.24, 'concrete');
    placeSolid(chunk, pal.floor, isRight ? 5.86 : -5.86, H - 0.22, 7.82, 5.08, 0.44, 5.24, 'concrete');
    placeSolid(chunk, pal.floor, isRight ? 1.55 : -1.55, H - 0.22, 7.82, 3.10, 0.44, 5.24, 'concrete');

    if (isRight) {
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

    for (let f = 1; f < 3; f++) {
      const fy = f * H;
      placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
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

  // Forward welcoming stairwell vestibule at (cx=-1..0, cz=-1, tier=0)
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    const outerHalfX = isRight ? 12.6 : -12.6;

    placeSolid(chunk, pal.floor, midX, -0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    if (isRight) {
      placeSlabWithStairCutout(chunk, pal.floor, ox, oz, H, 0.44, 3.6, 6.8, oz + 3.8, oz + 13.0, pal.railColor);
    } else {
      placeSolid(chunk, pal.floor, midX, H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    const dividerX = isRight ? 8.18 : -8.18;
    placeSolid(chunk, pal.wall, dividerX, H * 0.5, oz + 3.0, 0.44, H + 0.08, 6.0, 'concrete');
    placeSolid(chunk, pal.wall, dividerX, H * 0.5, oz + CHUNK_SIZE - 3.0, 0.44, H + 0.08, 6.0, 'concrete');
    placeSolid(chunk, pal.wall, dividerX, H - 0.95, midZ, 0.44, 1.9, 4.8, 'concrete');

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

    for (let f = 1; f < 3; f++) {
      const fy = f * H;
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

// ============================================================================
// Full Multi-Story Sealed Stairwell Shaft
// ============================================================================

export function buildSealedStairwellShaft(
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

  for (let s = -1; s <= 3; s++) {
    const fy = base + s * H;
    const midY = fy + H * 0.5;

    placeSolid(chunk, pal.floor, midX, fy - 0.22, oz + 2.5, CHUNK_SIZE, 0.44, 5.0, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy - 0.22, oz + CHUNK_SIZE - 2.5, CHUNK_SIZE, 0.44, 5.0, 'concrete');
    placeSolid(chunk, pal.floor, ox + 2.55, fy - 0.22, midZ, 5.1, 0.44, 6.8, 'concrete');
    placeSolid(chunk, pal.floor, ox + CHUNK_SIZE - 2.55, fy - 0.22, midZ, 5.1, 0.44, 6.8, 'concrete');
    if (s === 3) {
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    const halfZ = flipDir ? oz + 5.8 : oz + CHUNK_SIZE - 5.8;
    placeSolid(chunk, pal.floor, midX, midY - 0.20, halfZ, 6.8, 0.40, 2.4, 'concrete');

    const f1StartZ = flipDir ? oz + CHUNK_SIZE - 5.0 : oz + 5.0;
    const f1Dir: 1 | -1 = flipDir ? -1 : 1;
    buildStairFlight(chunk, pal.floor, midX - 1.65, f1StartZ, fy, H * 0.5, 4.8, 2.8, 'z', f1Dir);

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

    placeSolid(chunk, 'prop_accent', midX, fy + H * 0.5, oz + 5.0, 0.16, H, 0.16, 'stone', { color: pal.railColor });
    placeSolid(chunk, 'prop_accent', midX, fy + H * 0.5, oz + CHUNK_SIZE - 5.0, 0.16, H, 0.16, 'stone', { color: pal.railColor });
    placeSolid(chunk, 'prop_accent', ox + 5.05, fy + 0.55, midZ, 0.16, 1.05, 6.8, 'stone', { color: pal.railColor, railing: true });
    if (!(collapsedParkour && s === 0)) {
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 5.05, fy + 0.55, midZ, 0.16, 1.05, 6.8, 'stone', { color: pal.railColor, railing: true });
    }

    placeSolid(chunk, pal.wall, ox + 0.22, fy + H * 0.5, oz + 2.4, 0.44, H + 0.08, 4.8, 'concrete');
    placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, fy + H * 0.5, oz + CHUNK_SIZE - 2.4, 0.44, H + 0.08, 4.8, 'concrete');
    const winWallZ = flipDir ? oz + 4.55 : oz + CHUNK_SIZE - 4.55;
    placeSealedWindowBay(chunk, pal.wall, midX, midY, winWallZ, 7.6, 'z', flipDir ? 1 : -1, pal.isUnfinished);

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
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.72, fy + H * 0.5, oz + CHUNK_SIZE - 4.1, 0.56, H, 0.56, 'stone', { color: 0x3b4446 });
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.54, fy + 1.52, oz + CHUNK_SIZE - 2.2, 0.22, 1.15, 1.35, 'stone', { color: 0x3c4b52 });
    }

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

// ============================================================================
// Branching Soviet Apartment Corridors
// ============================================================================

export function buildBranchingCorridorChunk(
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

    const eastWest = (cx + cz + f) % 2 === 0;
    if (eastWest) {
      for (const side of [-1, 1]) {
        const wz = midZ + side * 3.6;
        placeSolid(chunk, pal.wall, ox + 3.1, fy + H * 0.5, wz, 6.2, H + 0.08, 0.44, 'concrete');
        placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 3.1, fy + H * 0.5, wz, 6.2, H + 0.08, 0.44, 'concrete');
        placeSolid(chunk, pal.wall, midX, fy + H - 0.95, wz, 4.4, 1.9, 0.44, 'concrete');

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
        placeSolid(chunk, 'prop_accent', ox + (side < 0 ? CHUNK_SIZE - 2.8 : 2.8), fy + 1.65, wz - side * 0.30, 0.85, 1.05, 0.16, 'stone', { color: 0x454a4b });
      }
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

// ============================================================================
// Working Soviet Elevator Hall
// ============================================================================

export function buildElevatorHallChunk(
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
    if (f === 0) {
      placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }
    if (f < 2) {
      placeSlabWithStairCutout(chunk, pal.floor, ox, oz, fy + H, 0.44, ox + 3.1, ox + 8.3, oz + 5.8, oz + 13.4, pal.railColor);
    } else {
      placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    }

    for (const [px, pz] of [
      [ox + 0.85, oz + 0.85],
      [ox + CHUNK_SIZE - 0.85, oz + 0.85],
      [ox + 0.85, oz + CHUNK_SIZE - 0.85],
      [ox + CHUNK_SIZE - 0.85, oz + CHUNK_SIZE - 0.85],
    ]) {
      placeSolid(chunk, pal.wall, px, fy + H * 0.5, pz, 1.3, H + 0.08, 1.3, 'concrete');
    }

    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, midZ, 5.2, 'x', 1, pal.isUnfinished);

    const cabCenterX = ox + CHUNK_SIZE - 2.0;
    const cabFrontX = ox + CHUNK_SIZE - 3.2;
    placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.42, fy + H * 0.5, midZ, 0.52, H + 0.08, 4.8, 'concrete');
    placeSolid(chunk, pal.wall, cabCenterX, fy + H * 0.5, midZ - 1.48, 2.7, H + 0.08, 0.48, 'concrete');
    placeSolid(chunk, pal.wall, cabCenterX, fy + H * 0.5, midZ + 1.48, 2.7, H + 0.08, 0.48, 'concrete');
    placeSolid(chunk, pal.wall, cabFrontX, fy + 1.28, midZ - 1.18, 0.38, 2.56, 0.72, 'concrete');
    placeSolid(chunk, pal.wall, cabFrontX, fy + 1.28, midZ + 1.18, 0.38, 2.56, 0.72, 'concrete');
    placeSolid(chunk, pal.wall, cabFrontX, fy + 2.56 + (H - 2.56) * 0.5, midZ, 0.38, H - 2.56 + 0.08, 3.10, 'concrete');
    placeDecor(chunk, 'prop_accent', cabFrontX - 0.22, fy + 1.28, midZ + 1.18, 0.07, 0.26, 0.15, { color: 0x3b4448 });
    placeDecor(chunk, 'emissive_warm', cabFrontX - 0.26, fy + 1.28, midZ + 1.18, 0.025, 0.06, 0.06, { color: 0xf2c060 });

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

// ============================================================================
// Spacious Dusk-Window Gallery
// ============================================================================

export function buildWindowGalleryChunk(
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

    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, oz + 4.4, 5.0, 'x', 1, pal.isUnfinished);
    placeSealedWindowBay(chunk, pal.wall, ox + 0.22, fy, oz + CHUNK_SIZE - 4.4, 5.0, 'x', 1, pal.isUnfinished);
    placeSolid(chunk, pal.wall, ox + 0.22, fy + H * 0.5, midZ, 0.44, H + 0.08, 3.0, 'concrete');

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

// ============================================================================
// Utility Branch Corridor
// ============================================================================

export function buildUtilityBranchChunk(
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

    placeSolid(chunk, pal.wall, midX - 4.4, fy + H * 0.5, oz + 3.6, 0.44, H + 0.08, 7.2, 'concrete');
    placeSolid(chunk, pal.wall, midX + 4.4, fy + H * 0.5, oz + CHUNK_SIZE - 3.6, 0.44, H + 0.08, 7.2, 'concrete');
    placeSolid(chunk, 'prop_accent', midX, fy + H - 0.72, midZ - 2.2, CHUNK_SIZE, 0.24, 0.24, 'stone', { color: 0x3b4448 });
    placeSolid(chunk, 'prop_accent', midX, fy + H - 0.72, midZ - 1.6, CHUNK_SIZE, 0.20, 0.20, 'stone', { color: 0x4b3f36 });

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
      placeSolid(chunk, pal.wall, midX, fy + 1.15, midZ - 1.6, 4.4, 2.3, 0.44, 'concrete');
    }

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

// ============================================================================
// Attic & Elevator Machine Room
// ============================================================================

export function buildAtticMachineRoomChunk(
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

    placeSolid(chunk, pal.wall, midX - 2.6, fy + 0.65, midZ - 1.8, 3.6, 1.3, 3.2, 'concrete');
    placeSolid(chunk, 'prop_accent', midX - 2.6, fy + 2.15, midZ - 1.8, 2.2, 1.8, 2.0, 'stone', { color: 0x364044 });
    for (let c = -1; c <= 1; c++) {
      placeDecor(chunk, 'prop_accent', midX - 2.6 + c * 0.35, fy + H * 0.5, midZ - 1.8, 0.05, H, 0.05, { color: 0x1c2022 });
    }

    placeSolid(chunk, 'prop_accent', midX + 3.2, fy + 2.25, midZ + 2.0, 7.6, 1.70, 1.25, 'stone', { color: 0x5c6466 });
    placeParkourHint(chunk, 'parkour_hint_stairwell', midX + 3.2, fy + 1.65, midZ + 2.66, 4.8, 0.48, 'z');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', midX + 1.2, fy, midZ - 2.2, 1.4, 0.72, 1.2, 'x', -1, 0x564635);
    placeSolid(chunk, pal.floor, midX + 3.8, fy + 3.2, midZ - 3.6, 5.2, 0.38, 2.6, 'concrete');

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

// ============================================================================
// STAIRWELL SECRET #1: "Inverted Apartment #37-B"
// ============================================================================

export function buildSecretInvertedFlatChunk(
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

  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.2, ox + 7.6, oz + 7.8, oz + 15.6, pal.railColor);
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, base + 2.5 * H, oz + 3.2, 0.44, H + 0.08, 6.4, 'concrete');
  placeSolid(chunk, pal.wall, midX, base + 2.5 * H, oz + CHUNK_SIZE - 3.2, 0.44, H + 0.08, 6.4, 'concrete');

  buildStairFlight(chunk, pal.floor, ox + 3.2, oz + 14.8, base, 1.5, 2.6, 2.2, 'z', -1);
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.2, base + 1.5, oz + 11.6, 1.6, 0.68, 1.1, 'z', -1, 0x4c524f);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.50, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 3.9, oz + 10.2, 6.2, 1.35, 'x');
  placeSolid(chunk, pal.floor, ox + 2.6, base + 3.6, oz + 6.8, 3.0, 0.36, 2.6, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.4, base + 3.78, oz + 6.8, 1.1, 0.64, 1.5, 'x', -1, 0x4c524f);

  const sy = base + H;
  const ceilY = base + 2 * H - 0.44;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');

  const roomX = ox + 11.6;
  const roomZ = oz + 6.4;
  placeDecor(chunk, 'prop_accent', roomX - 2.2, ceilY - 0.28, roomZ - 2.0, 1.45, 0.34, 2.18, { color: 0x523422 });
  placeDecor(chunk, 'prop_accent', roomX - 2.2, ceilY - 0.52, roomZ - 2.0, 1.32, 0.22, 1.72, { color: 0x622c26 });
  placeDecor(chunk, 'prop_accent', roomX + 2.6, ceilY - 1.05, roomZ - 2.6, 1.22, 2.10, 0.72, { color: 0x5c361e });
  placeDecor(chunk, 'prop_accent', roomX + 0.4, ceilY - 0.78, roomZ + 1.8, 1.65, 0.10, 1.15, { color: 0x6a472c });
  for (const [lx, lz] of [[-0.7, -0.45], [0.7, -0.45], [-0.7, 0.45], [0.7, 0.45]]) {
    placeDecor(chunk, 'prop_accent', roomX + 0.4 + lx, ceilY - 0.38, roomZ + 1.8 + lz, 0.09, 0.76, 0.09, { color: 0x4d321d });
  }
  placeDecor(chunk, pal.lightKind, roomX, sy + 0.14, roomZ, 0.48, 0.14, 0.48, { color: pal.lightColor });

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

// ============================================================================
// STAIRWELL SECRET #2: "Машинная Без Тросов"
// ============================================================================

export function buildSecretPhantomHoistChunk(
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

  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.4, ox + 6.4, oz + 2.0, oz + 9.4, pal.railColor);
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

  placeSolid(chunk, 'prop_accent', ox + 3.9, base + 2.25, oz + 12.2, 5.4, 1.70, 1.25, 'stone', { color: 0x5c6466 });
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 3.9, base + 1.65, oz + 12.86, 3.8, 0.46, 'z');
  buildStairFlight(chunk, pal.floor, ox + 3.9, oz + 9.2, base, 2.2, 3.4, 2.4, 'z', -1);
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.9, base + 2.2, oz + 4.8, 1.5, 0.72, 1.1, 'z', -1, 0x4c524f);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.48, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 4.0, oz + 5.6, 5.6, 1.3, 'x');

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

// ============================================================================
// STAIRWELL SECRET #3: "Комната Бесконечных Почтовых Ящиков"
// ============================================================================

export function buildSecretMailboxShrineChunk(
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

  for (let f = 0; f < 3; f++) {
    const fy = base + f * H;
    placeSolid(chunk, pal.floor, midX, fy - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, pal.floor, midX, fy + H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  }

  const sy = base;
  placeSolid(chunk, pal.wall, midX - 2.6, sy + 1.25, midZ, 0.46, 2.5, CHUNK_SIZE - 1.2, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', midX - 4.2, sy, midZ, 1.5, 0.74, 1.3, 'x', 1, 0x455054);

  const rx = ox + 11.4;
  const rz = midZ;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, rx, sy + H * 0.5, oz + 0.22, 10.6, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, rx, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, 10.6, H + 0.08, 0.44, 'concrete');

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

// ============================================================================
// STAIRWELL SECRET #4: "Замурованный Телефонный Узел"
// ============================================================================

export function buildSecretPayphoneAltarChunk(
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

  placeSolid(chunk, pal.floor, midX, base - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSlabWithStairCutout(chunk, pal.floor, ox, oz, base + H, 0.44, ox + 1.6, ox + 6.6, oz + 7.0, oz + 14.8, pal.railColor);
  placeSolid(chunk, pal.floor, midX, base + 2 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.floor, midX, base + 3 * H - 0.22, midZ, CHUNK_SIZE, 0.44, CHUNK_SIZE, 'concrete');

  placeSolid(chunk, 'prop_accent', ox + 3.8, base + 1.4, oz + 13.0, 2.4, 0.26, 2.6, 'wood', { color: 0x6b5036 });
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.8, base + 1.53, oz + 12.2, 1.4, 0.68, 1.1, 'z', -1, 0x76583c);
  placeSolid(chunk, pal.wall, ox + 0.55, base + H, midZ, 0.48, H * 2, CHUNK_SIZE, 'concrete');
  placeParkourHint(chunk, 'parkour_hint_stairwell', ox + 0.84, base + 3.8, oz + 10.2, 6.0, 1.35, 'x');
  placeSolid(chunk, pal.floor, ox + 3.8, base + 3.5, oz + 8.0, 2.8, 0.34, 2.6, 'concrete');
  placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_stairwell', ox + 3.8, base + 3.67, oz + 7.2, 1.3, 0.66, 1.1, 'z', -1, 0x76583c);

  const sy = base + H;
  const rx = ox + 11.4;
  const rz = oz + 6.4;
  placeSolid(chunk, pal.wall, ox + CHUNK_SIZE - 0.22, sy + H * 0.5, midZ, 0.44, H + 0.08, CHUNK_SIZE, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
  placeSolid(chunk, pal.wall, midX, sy + H * 0.5, oz + CHUNK_SIZE - 0.22, CHUNK_SIZE, H + 0.08, 0.44, 'concrete');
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


