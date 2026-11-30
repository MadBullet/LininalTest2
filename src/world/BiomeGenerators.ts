import { hash3i } from '../utils/noise';
import type { WorldBiomeTheme } from './WorldThemes';
import type { ChunkData, AABBCollider, SurfaceMaterial } from './ChunkBuilder';
import type { LandmarkPartKind } from './GigastructureLandmarks';

const CHUNK_SIZE = 16.8; // 8 * 2.1m — matches CHUNK_CELLS * GRID_PITCH exactly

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

  // Compute axis-aligned bounding box even if rotated by 90 deg around Y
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

/** Adds purely visual non-blocking accents (chalk graffiti, flush emissive strips, overhead cables). */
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

/** Builds a smooth walkable straight stair flight with exact step colliders (0.28m rise max for auto-step). */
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
  const stepCount = Math.max(4, Math.ceil(Math.abs(rise) / 0.25));
  const stepRise = rise / stepCount;
  const stepRun = run / stepCount;
  for (let i = 0; i < stepCount; i++) {
    const topY = startY + (i + 1) * stepRise;
    const thick = Math.max(0.28, stepRise + 0.14);
    const along = (i + 0.5) * stepRun * dir;
    const x = axis === 'x' ? startX + along : startX;
    const z = axis === 'z' ? startZ + along : startZ;
    const sx = axis === 'x' ? stepRun + 0.04 : width;
    const sz = axis === 'z' ? stepRun + 0.04 : width;
    placeSolid(chunk, kind, x, topY - thick * 0.5, z, sx, thick, sz, surface);
  }
}

/**
 * Dispatcher for the three non-archive biomes.
 * Builds 100% bespoke procedural architecture with ZERO bookshelves,
 * unique biome spawns (closed rear door, zero invisible walls), and full colliders.
 */
export function buildDedicatedBiomeChunk(
  chunk: ChunkData,
  theme: Exclude<WorldBiomeTheme, 'archive'>,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): void {
  if (theme === 'atrium') {
    buildAtriumChunk(chunk, cx, cz, tier, worldSeed);
  } else if (theme === 'sluice') {
    buildSluiceChunk(chunk, cx, cz, tier, worldSeed);
  } else {
    buildStairwellChunk(chunk, cx, cz, tier, worldSeed);
  }
}

// =============================================================================
// 1. BRIGHT MEGA-ATRIUM ("Светлый Мега-Атриум")
// Colossal luminous concrete galleries, open shafts, coffered skylights,
// turquoise swimming pools, cliffside waterfalls, and uncanny mundane fragments.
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

  // Coffered luminous skylight slabs high above every other chunk on tier 0+
  if (tier >= 0 && (Math.abs(cx + cz) % 2 === 0 || (cx === 0 && cz === 0))) {
    placeDecor(chunk, 'atrium_ceiling', midX, base + 24.5, midZ, CHUNK_SIZE - 0.6, 0.35, CHUNK_SIZE - 0.6);
  }

  // --- UNIQUE ATRIUM SPAWN GALLERY: (cx=-1..0, cz=0, tier=0) ---
  // Player spawns at (0, 0.05, 2.35) looking toward -Z with a closed service door behind at z=+5.4
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const floorX = isRight ? 4.2 : -4.2;
    // Main gallery deck seamlessly spanning x ∈ [-8.4, +8.4], z ∈ [0, +6.4] (exact chunk ownership!)
    placeSolid(chunk, 'atrium_concrete', floorX, -0.35, 3.2, 8.4, 0.70, 6.4, 'concrete');
    // Forward balcony deck extending cleanly toward z=0 border
    placeSolid(chunk, 'atrium_concrete', floorX, -0.35, 11.4, 8.4, 0.70, 10.0, 'concrete');
    // Solid architectural rear wall at z = +5.9 (no invisible walls!)
    placeSolid(chunk, 'atrium_concrete', floorX, 3.2, 5.95, 8.4, 7.1, 0.55, 'concrete');
    // Side colonnade piers framing the hall
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 1.4, 1.35, 12.2, 1.35, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 5.2, 1.35, 12.2, 1.35, 'concrete');
    // Upper mezzanine overhang & ceiling beam
    placeSolid(chunk, 'atrium_concrete', floorX, 7.1, 3.2, 8.4, 0.65, 6.4, 'concrete');
    // Low architectural concrete parapet on outer edges
    placeSolid(chunk, 'atrium_concrete', isRight ? 8.15 : -8.15, 0.55, 3.2, 0.45, 1.1, 6.0, 'concrete', { railing: true });

    if (isRight) {
      // Closed brushed-metal/concrete atrium entry door right behind spawn at (0, 0, 5.58)
      placeSolid(chunk, 'concrete', 0.0, 1.35, 5.58, 1.56, 2.70, 0.16, 'stone', { color: 0x5c605c });
      placeSolid(chunk, 'prop_accent', 0.0, 2.78, 5.56, 1.88, 0.22, 0.24, 'stone', { color: 0x3b3d3a });
      placeSolid(chunk, 'prop_accent', 0.58, 1.18, 5.46, 0.07, 0.24, 0.10, 'stone', { color: 0xc2b99b });
      // Subtle recessed warm light strip over entrance door
      placeDecor(chunk, 'emissive_warm', 0.0, 3.15, 5.42, 2.4, 0.10, 0.16);
      chunk.lamps.push({ x: 0.0, y: 4.8, z: 2.2, intensity: 4.6, unstable: false, phase: 0.3, coldConcrete: false });
    }
    return;
  }

  // Forward welcoming bridge/promenade at (cx=-1..0, cz=-1, tier=0) connecting spawn to the pool & megastructure
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    // Wide concrete concourse leading straight out into the Mega-Atrium
    placeSolid(chunk, 'atrium_concrete', isRight ? 3.2 : -3.2, -0.35, midZ, 6.4, 0.70, CHUNK_SIZE, 'concrete');
    // Massive sculptural columns along the open abyss edge
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.1 : -6.1, 6.5, midZ - 4.2, 1.3, 18.0, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.1 : -6.1, 6.5, midZ + 4.2, 1.3, 18.0, 1.3, 'concrete');
    // Upper skybridge gallery crossing 9.6m above for dramatic megastructure scale
    placeSolid(chunk, 'atrium_concrete', midX, 9.6, midZ, CHUNK_SIZE, 0.75, 4.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, 10.45, midZ - 2.05, CHUNK_SIZE, 0.95, 0.30, 'concrete', { railing: true });
    placeSolid(chunk, 'atrium_concrete', midX, 10.45, midZ + 2.05, CHUNK_SIZE, 0.95, 0.30, 'concrete', { railing: true });
    // Staircase climbing up to the upper gallery on the right promenade
    if (isRight) {
      buildStairFlight(chunk, 'atrium_concrete', 5.2, oz + 14.2, 0.0, 4.8, 7.6, 2.4, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', 5.2, 4.5, oz + 4.8, 3.2, 0.6, 3.6, 'concrete');
      chunk.lamps.push({ x: 1.5, y: 4.5, z: midZ, intensity: 4.8, unstable: false, phase: 1.1 });
    }
    return;
  }

  // --- DEDICATED ATRIUM SWIMMING POOL CHUNK (guaranteed at (0,-2,0) + periodic across atrium) ---
  const isPoolChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.87);

  if (isPoolChunk) {
    const floorY = base;
    const poolBottom = floorY - 2.6;
    const waterY = floorY - 0.14;
    const basinW = 10.4;
    const basinL = 10.8;
    const rimW = (CHUNK_SIZE - basinW) * 0.5; // 3.2m walkways on left/right
    const rimL = (CHUNK_SIZE - basinL) * 0.5; // 3.0m walkways on front/back

    // 4 concrete perimeter deck slabs cleanly framing the pool cutout (zero overlap!)
    placeSolid(chunk, 'atrium_concrete', ox + rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + rimL * 0.5, basinW, 0.70, rimL, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + CHUNK_SIZE - rimL * 0.5, basinW, 0.70, rimL, 'concrete');

    // Turquoise mosaic tiled basin bottom & 4 inner pool walls (100% solid colliders!)
    placeSolid(chunk, 'pool_tile', midX, poolBottom - 0.25, midZ, basinW + 0.4, 0.50, basinL + 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX - basinW * 0.5 - 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX + basinW * 0.5 + 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ - basinL * 0.5 - 0.2, basinW, 2.65, 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ + basinL * 0.5 + 0.2, basinW, 2.65, 0.4, 'stone');

    // Submerged wide steps on the south edge so players can wade in & walk out effortlessly
    for (let s = 0; s < 5; s++) {
      const sy = floorY - 0.45 - s * 0.42;
      const sz = midZ + basinL * 0.5 - 0.45 - s * 0.52;
      placeSolid(chunk, 'pool_tile', midX, sy - 0.16, sz, 3.4, 0.32, 0.54, 'stone');
    }

    // Tall colonnade pillars around the pool corners + sunlit coffered roof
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
    chunk.landmarkAnchors.push({
      x: midX,
      y: floorY + 1.5,
      z: midZ + basinL * 0.5 + 1.4,
      kind: 'pool',
      labelRu: 'Атриумный бассейн',
    });
    chunk.lamps.push({ x: midX, y: floorY + 5.8, z: midZ, intensity: 5.5, unstable: false, phase: 0.7 });
    return;
  }

  // --- DEDICATED CLIFFSIDE WATERFALL CHUNK (strictly over real abyss drop! No glowing top bar!) ---
  const isWaterfallChunk =
    (tier === 0 && cx === -1 && cz === -2) ||
    (Math.abs(cx) + Math.abs(cz) >= 3 && h0 >= 0.78 && h0 <= 0.87);

  if (isWaterfallChunk) {
    const floorY = base;
    // Upper concrete ledge occupies the north half (z ∈ [oz, midZ - 1.0]); south half drops straight into the chasm!
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.4, oz + 3.8, CHUNK_SIZE, 0.8, 7.6, 'concrete');
    // Viewing bridge along the east edge so players can inspect the waterfall safely
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.2, floorY - 0.4, midZ + 3.2, 4.4, 0.8, 10.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 4.25, floorY + 0.5, midZ + 3.2, 0.3, 1.0, 10.0, 'concrete', { railing: true });
    // Sculpted dark spillway channel cut into the upper ledge lip (no bright glowing block!)
    placeSolid(chunk, 'sluice_concrete', midX - 2.6, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 1.8, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    // Shallow dark spillway water leading up to the cliff lip
    chunk.waterVolumes.push({
      minX: midX - 2.3,
      maxX: midX + 1.5,
      minZ: oz + 0.5,
      maxZ: oz + 7.65,
      bottomY: floorY - 0.05,
      surfaceY: floorY + 0.16,
      kind: 'shallow',
    });
    // Vertical waterfall sheets dropping cleanly off the cliff face (z = oz + 7.72) straight into the chasm below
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
    chunk.landmarkAnchors.push({
      x: ox + CHUNK_SIZE - 2.2,
      y: floorY + 1.5,
      z: midZ + 3.2,
      kind: 'waterfall',
      labelRu: 'Обрыв с водопадом',
    });
    return;
  }

  // --- GENERAL MEGA-ATRIUM PROCEDURAL ARCHITECTURAL MODULES (zero bookshelves!) ---
  // Pick one of 4 distinct monumental brutalist atrium archetypes per chunk
  const archetype = Math.floor(h0 * 4); // 0=Grand Gallery, 1=Cross Bridges + Abyss, 2=Stepped Terraces, 3=Monumental Colonnade
  const primaryY = base + (h1 > 0.65 ? 5.0 : 0.0);

  if (archetype === 0) {
    // Grand open concrete concourse with corner columns + skylight well
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    for (const dx of [-6.4, 6.4]) {
      for (const dz of [-6.4, 6.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, primaryY + 7.0, midZ + dz, 1.35, 14.8, 1.35, 'concrete');
      }
    }
    // Overhead architectural concrete ribs
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ - 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ + 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');

    // Uncanny mundane architectural fragments on open gallery pads (bus stop / office / supermarket rack)
    if (h2 > 0.76) {
      // Surreal concrete bus stop + two phone booths
      placeSolid(chunk, 'concrete', midX, primaryY + 1.5, midZ - 2.4, 5.4, 3.0, 0.28, 'concrete', { color: 0x807e78 });
      placeSolid(chunk, 'concrete', midX, primaryY + 3.1, midZ - 1.2, 5.8, 0.24, 2.7, 'concrete', { color: 0x6c6a64 });
      placeSolid(chunk, 'prop_accent', midX - 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSolid(chunk, 'prop_accent', midX + 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSolid(chunk, 'prop_accent', midX, primaryY + 0.45, midZ - 1.7, 3.4, 0.14, 0.56, 'wood', { color: 0x7c5d3a });
      // Red/cyan payphone booth beside shelter
      placeSolid(chunk, 'prop_accent', midX + 3.8, primaryY + 1.3, midZ - 1.5, 1.05, 2.6, 1.05, 'stone', { color: 0x7d362c });
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 1.6, kind: 'bus_stop', labelRu: 'Автобусная остановка' });
    } else if (h2 > 0.54) {
      // Surreal lone concrete office desk & glowing monitor in the middle of the vast gallery
      placeSolid(chunk, 'prop_accent', midX, primaryY + 0.76, midZ, 2.2, 0.12, 1.1, 'wood', { color: 0x6b5c49 });
      placeSolid(chunk, 'prop_accent', midX - 0.95, primaryY + 0.38, midZ, 0.12, 0.76, 0.95, 'wood', { color: 0x554839 });
      placeSolid(chunk, 'prop_accent', midX + 0.95, primaryY + 0.38, midZ, 0.12, 0.76, 0.95, 'wood', { color: 0x554839 });
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.16, midZ - 0.2, 0.78, 0.56, 0.42, 'stone', { color: 0x8e8a7d });
      placeDecor(chunk, 'emissive_blue', midX, primaryY + 1.18, midZ + 0.04, 0.62, 0.40, 0.04);
      placeSolid(chunk, 'prop_accent', midX, primaryY + 0.48, midZ + 1.05, 0.62, 0.12, 0.62, 'stone', { color: 0x3b3e42 });
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 2.4, kind: 'floating_office', labelRu: 'Одинокий офис' });
    } else if (h2 > 0.34) {
      // Empty supermarket gondola rack standing alone in the atrium
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.25, midZ, 5.2, 2.5, 0.24, 'stone', { color: 0x9b968a });
      for (let sh = 0; sh < 4; sh++) {
        placeSolid(chunk, 'prop_accent', midX, primaryY + 0.35 + sh * 0.58, midZ, 5.1, 0.08, 1.18, 'stone', { color: 0xb6b0a2 });
      }
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 2.2, kind: 'supermarket_rack', labelRu: 'Стеллаж супермаркета' });
    }
  } else if (archetype === 1) {
    // Intersecting monumental skybridges spanning an open vertical atrium shaft!
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, midZ, CHUNK_SIZE, 0.70, 5.2, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, midZ, 5.2, 0.70, CHUNK_SIZE, 'concrete');
    // Low architectural concrete parapets along bridge edges (leaving central junction clear)
    for (const sx of [-5.5, 5.5]) {
      placeSolid(chunk, 'atrium_concrete', midX + sx, primaryY + 0.5, midZ - 2.45, 5.6, 1.0, 0.30, 'concrete', { railing: true });
      placeSolid(chunk, 'atrium_concrete', midX + sx, primaryY + 0.5, midZ + 2.45, 5.6, 1.0, 0.30, 'concrete', { railing: true });
    }
    // Second orthogonal bridge 9.5m higher for breathtaking vertical depth
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 9.5, midZ, 4.4, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX - 2.05, primaryY + 10.3, midZ, 0.30, 0.95, CHUNK_SIZE, 'concrete', { railing: true });
    placeSolid(chunk, 'atrium_concrete', midX + 2.05, primaryY + 10.3, midZ, 0.30, 0.95, CHUNK_SIZE, 'concrete', { railing: true });
  } else if (archetype === 2) {
    // Split-level stepped gallery with wide monumental staircase linking lower & upper tiers
    placeSolid(chunk, 'atrium_concrete', ox + 4.2, base - 0.35, midZ, 8.4, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + 12.6, base + 5.0 - 0.35, midZ, 8.4, 0.70, CHUNK_SIZE, 'concrete');
    // Wide concrete staircase bridging the 5.0m level jump cleanly along Z
    buildStairFlight(chunk, 'atrium_concrete', ox + 6.4, oz + 13.8, base, 5.0, 9.6, 3.2, 'z', -1);
    placeSolid(chunk, 'atrium_concrete', ox + 8.4, base + 4.65, oz + 2.2, 4.8, 0.70, 4.2, 'concrete');
    // Partition wall between upper and lower tiers with wide archway cutout
    placeSolid(chunk, 'atrium_concrete', ox + 8.4, base + 2.2, oz + 12.8, 0.65, 5.2, 8.0, 'concrete');
  } else {
    // Monumental colonnade hall with recessed light wells and massive perimeter walls
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, base + 12.5, midZ, CHUNK_SIZE, 0.90, CHUNK_SIZE, 'concrete');
    // 6 tall brutalist square columns in clean twin rows
    for (const dx of [-4.6, 4.6]) {
      for (const dz of [-5.4, 0, 5.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, base + 6.2, midZ + dz, 1.35, 12.6, 1.35, 'concrete');
      }
    }
    // One perforated brutalist gallery wall along outer edge (with wide walk-through portal)
    if (h1 > 0.5) {
      placeSolid(chunk, 'atrium_concrete', ox + 0.4, base + 6.0, oz + 3.2, 0.8, 12.0, 6.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + 0.4, base + 6.0, oz + 13.6, 0.8, 12.0, 6.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + 0.4, base + 9.2, midZ, 0.8, 5.6, 4.4, 'concrete');
    }
  }

  if (h2 > 0.42) {
    chunk.lamps.push({
      x: midX,
      y: primaryY + 5.2,
      z: midZ,
      intensity: 4.5,
      unstable: false,
      phase: h1 * 12,
      coldConcrete: false,
    });
  }
}

// =============================================================================
// 2. FLOODED SLUICES ("Затопленные Шлюзы")
// Dark damp brutalist collectors, shallow wading canals, deep flooded basins,
// elevated catwalks, overhead concrete arches, survivor chalk & Black Monolith Sphere.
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

  // --- UNIQUE SLUICE SPAWN WALKWAY: (cx=-1..0, cz=0, tier=0) ---
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    // Wet concrete sluice floor slightly recessed with shallow mirror-still water channel on sides
    placeSolid(chunk, 'sluice_concrete', fx, -0.35, 3.2, 8.4, 0.70, 6.4, 'concrete');
    // Lower flooded channel floor extending smoothly under z ∈ [6.4, 16.8]
    placeSolid(chunk, 'sluice_concrete', fx, -0.75, 11.6, 8.4, 0.70, 10.4, 'concrete');
    chunk.waterVolumes.push({
      minX: isRight ? 0.0 : -8.4,
      maxX: isRight ? 8.4 : 0.0,
      minZ: 6.45,
      maxZ: 16.75,
      bottomY: -0.40,
      surfaceY: -0.02,
      kind: 'shallow',
    });
    // Heavy damp brutalist rear bulkhead wall at z = +5.95
    placeSolid(chunk, 'sluice_concrete', fx, 4.2, 5.95, 8.4, 9.2, 0.70, 'concrete');
    // Side sluice buttresses & overhead concrete arch
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.8 : -7.8, 5.5, 2.8, 1.4, 12.0, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', fx, 8.4, 2.8, 8.4, 1.1, 2.2, 'concrete');

    if (isRight) {
      // Closed industrial steel sluice door right behind player spawn at (0, 0, 5.52)
      placeSolid(chunk, 'prop_accent', 0.0, 1.40, 5.52, 1.65, 2.80, 0.18, 'stone', { color: 0x323b3f });
      placeSolid(chunk, 'prop_accent', 0.0, 1.40, 5.38, 0.56, 0.56, 0.10, 'stone', { color: 0x4b565b });
      // Chalk graffiti arrow on side pier: "НАЗАД ВОДА →"
      placeDecor(chunk, 'chalk_0', 6.95, 1.85, 2.8, 0.04, 0.72, 1.92);
      chunk.lamps.push({ x: 0.0, y: 5.2, z: 2.0, intensity: 4.4, unstable: false, phase: 0.4, coldConcrete: true });
    }
    return;
  }

  // Forward flooded approach channel at (cx=-1..0, cz=-1, tier=0) leading straight toward the Black Monolith Sphere!
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    // Center raised dry catwalk (x ∈ [-2.2, +2.2]) flanked by wide shallow water canals!
    placeSolid(chunk, 'sluice_concrete', isRight ? 1.1 : -1.1, -0.35, midZ, 2.2, 0.70, CHUNK_SIZE, 'concrete');
    // Recessed wet canal floor across the entire chunk (y = -0.45, water surface = -0.06 -> 0.39m wading depth)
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
    // Monumental brutalist ribs & overhead shafts admitting cold skylight
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ - 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ + 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, 11.4, midZ, CHUNK_SIZE, 1.2, 2.2, 'concrete');
    if (isRight) {
      chunk.lamps.push({ x: 0.0, y: 6.0, z: midZ, intensity: 4.2, unstable: false, phase: 1.5, coldConcrete: true });
    }
    return;
  }

  // --- MONOLITH BLACK SPHERE CHAMBER (guaranteed at (0,-2,0) & periodic across Sluices) ---
  const isMonolithChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.87);

  if (isMonolithChunk) {
    const floorY = base;
    // Vast flooded chamber floor (shallow reflective water 0.38m deep over dark wet concrete!)
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Concentric dry brutalist dais in center supporting the hovering Black Monolith Sphere
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.16, midZ, 6.8, 0.56, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 0.14, midZ, 4.4, 0.36, 4.4, 'concrete');
    // Hovering glossy obsidian Black Sphere (natural real-time CubeCamera reflections!)
    placeSolid(chunk, 'monolith_sphere', midX, floorY + 3.25, midZ, 4.2, 4.2, 4.2, 'stone');
    // 4 soaring brutalist monolith piers around the chamber framing the sphere
    for (const [px, pz] of [
      [ox + 1.5, oz + 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + 1.5],
      [ox + 1.5, oz + CHUNK_SIZE - 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + CHUNK_SIZE - 1.5],
    ]) {
      placeSolid(chunk, 'sluice_concrete', px, floorY + 8.5, pz, 1.7, 19.0, 1.7, 'concrete');
    }
    // Overhead square skylight ring frame casting soft cool illumination for rich sphere reflections
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + CHUNK_SIZE - 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + 3.25, 10.0, 0.14, 0.28);
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + CHUNK_SIZE - 3.25, 10.0, 0.14, 0.28);

    // 4 shallow reflective water channels surrounding the dais (no Z-fighting with dais!)
    const waterY = floorY - 0.04;
    const waterBot = floorY - 0.40;
    chunk.waterVolumes.push(
      { minX: ox + 0.1, maxX: midX - 3.42, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX + 3.42, maxX: ox + CHUNK_SIZE - 0.1, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: oz + 0.1, maxZ: midZ - 3.42, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: midZ + 3.42, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' }
    );
    chunk.landmarkAnchors.push({
      x: midX,
      y: floorY + 1.4,
      z: midZ + 5.8,
      kind: 'monolith_sphere',
      labelRu: 'Чёрная Сфера Монолита',
    });
    // Local cool zenith lamp right above the sphere so CubeCamera reflections pick up crisp speculars & walls
    chunk.lamps.push({ x: midX, y: floorY + 7.6, z: midZ + 2.8, intensity: 6.0, unstable: false, phase: 0.2, coldConcrete: true });
    return;
  }

  // --- DEEP SWIMMABLE SLUICE RESERVOIR CHUNK ---
  const isDeepBasin = h0 >= 0.68 && h0 <= 0.87;
  if (isDeepBasin) {
    const floorY = base;
    const basinBot = floorY - 2.8;
    // Perimeter wet concrete catwalks around a deep flooded rectangular sluice pit
    placeSolid(chunk, 'sluice_concrete', ox + 1.8, floorY - 0.35, midZ, 3.6, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 1.8, floorY - 0.35, midZ, 3.6, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.35, oz + 1.8, 9.6, 0.70, 3.6, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.35, oz + CHUNK_SIZE - 1.8, 9.6, 0.70, 3.6, 'concrete');
    // Basin concrete floor & walls
    placeSolid(chunk, 'sluice_concrete', midX, basinBot - 0.35, midZ, 10.2, 0.70, 10.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX - 5.0, (floorY + basinBot) * 0.5, midZ, 0.4, 2.8, 9.6, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 5.0, (floorY + basinBot) * 0.5, midZ, 0.4, 2.8, 9.6, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (floorY + basinBot) * 0.5, midZ - 5.0, 9.6, 2.8, 0.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (floorY + basinBot) * 0.5, midZ + 5.0, 9.6, 2.8, 0.4, 'concrete');
    // Concrete exit ladder steps on north side
    for (let s = 0; s < 6; s++) {
      placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.4 - s * 0.42, midZ - 4.4 + s * 0.48, 2.6, 0.28, 0.48, 'concrete');
    }
    chunk.waterVolumes.push({
      minX: midX - 4.8,
      maxX: midX + 4.8,
      minZ: midZ - 4.8,
      maxZ: midZ + 4.8,
      bottomY: basinBot,
      surfaceY: floorY - 0.16,
      kind: 'pool',
    });
    chunk.landmarkAnchors.push({ x: ox + 1.8, y: floorY + 1.4, z: midZ, kind: 'sluice_basin', labelRu: 'Шлюзовой резервуар' });
    return;
  }

  // --- GENERAL FLOODED SLUICE COLLECTOR HALLS (shallow water + brutalist catwalks + survivor camp) ---
  const mode = Math.floor(h0 * 3); // 0=Flooded Collector Hall, 1=Elevated Catwalk + Pipes, 2=Two-Tier Sluice Lock
  if (mode === 0) {
    // Full shallow flooded concrete collector with heavy arched transverse walls
    placeSolid(chunk, 'sluice_concrete', midX, base - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.05,
      maxX: ox + CHUNK_SIZE - 0.05,
      minZ: oz + 0.05,
      maxZ: oz + CHUNK_SIZE - 0.05,
      bottomY: base - 0.40,
      surfaceY: base - 0.02,
      kind: 'shallow',
    });
    // Heavy brutalist transverse sluice arch piers (wide walk-through center portal)
    placeSolid(chunk, 'sluice_concrete', ox + 2.4, base + 5.0, midZ, 4.8, 11.2, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.4, base + 5.0, midZ, 4.8, 11.2, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, base + 8.6, midZ, 7.2, 4.0, 1.8, 'concrete');
    // Survivor camp props on dry concrete curb along pier
    if (h2 > 0.65) {
      placeSolid(chunk, 'sluice_concrete', ox + 3.2, base + 0.15, midZ + 2.2, 2.8, 0.65, 2.2, 'concrete');
      placeSolid(chunk, 'prop_accent', ox + 2.8, base + 0.78, midZ + 2.1, 0.65, 0.62, 0.44, 'stone', { color: 0x3b4a34 }); // Backpack
      placeSolid(chunk, 'prop_accent', ox + 3.6, base + 0.64, midZ + 2.3, 0.14, 0.34, 0.14, 'stone', { color: 0x749098 }); // Water bottle
      placeDecor(chunk, 'chalk_0', ox + 3.2, base + 1.85, midZ + 0.96, 1.9, 0.70, 0.04);
      chunk.landmarkAnchors.push({ x: ox + 3.2, y: base + 1.5, z: midZ + 3.4, kind: 'survivor_camp', labelRu: 'Привал выжившего' });
    }
  } else if (mode === 1) {
    // Raised dry catwalk cross above flooded dark culvert + industrial collector pipes
    placeSolid(chunk, 'sluice_concrete', midX, base - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, base - 0.12, midZ, 3.4, 0.48, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, base - 0.12, midZ, CHUNK_SIZE, 0.48, 3.4, 'concrete');
    chunk.waterVolumes.push(
      { minX: ox + 0.05, maxX: midX - 1.72, minZ: oz + 0.05, maxZ: midZ - 1.72, bottomY: base - 0.40, surfaceY: base - 0.06, kind: 'shallow' },
      { minX: midX + 1.72, maxX: ox + CHUNK_SIZE - 0.05, minZ: oz + 0.05, maxZ: midZ - 1.72, bottomY: base - 0.40, surfaceY: base - 0.06, kind: 'shallow' },
      { minX: ox + 0.05, maxX: midX - 1.72, minZ: midZ + 1.72, maxZ: oz + CHUNK_SIZE - 0.05, bottomY: base - 0.40, surfaceY: base - 0.06, kind: 'shallow' },
      { minX: midX + 1.72, maxX: ox + CHUNK_SIZE - 0.05, minZ: midZ + 1.72, maxZ: oz + CHUNK_SIZE - 0.05, bottomY: base - 0.40, surfaceY: base - 0.06, kind: 'shallow' }
    );
    // Horizontal dark collector pipe conduits running high along walls
    placeSolid(chunk, 'prop_accent', ox + 1.2, base + 4.4, midZ, 0.85, 0.85, CHUNK_SIZE, 'stone', { color: 0x2c3438 });
    placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 1.2, base + 4.4, midZ, 0.85, 0.85, CHUNK_SIZE, 'stone', { color: 0x2c3438 });
  } else {
    // Two-tier brutalist lock with concrete staircase linking lower flooded floor and upper inspection gallery
    placeSolid(chunk, 'sluice_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, base + 4.8 - 0.35, oz + 3.2, CHUNK_SIZE, 0.70, 6.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, base + 5.25, oz + 6.25, CHUNK_SIZE, 0.90, 0.30, 'concrete', { railing: true });
    buildStairFlight(chunk, 'sluice_concrete', ox + 3.2, oz + 14.4, base, 4.8, 8.2, 2.4, 'z', -1);
    placeSolid(chunk, 'sluice_concrete', ox + 13.6, base + 5.8, midZ + 2.4, 1.8, 12.5, 1.8, 'concrete');
  }

  if (h1 > 0.48) {
    chunk.lamps.push({
      x: midX,
      y: base + 5.8,
      z: midZ,
      intensity: 4.0,
      unstable: false,
      phase: h2 * 14,
      coldConcrete: true,
    });
  }
}

// =============================================================================
// 3. RECURSIVE STAIRWELL #37 ("Подъезд №37")
// A full standalone grim, weathered Soviet panel-building stairwell universe!
// Multi-story staircases with 100% physical step colliders, peeling two-tone green/plaster
// walls, enfilades of apartments numbered "37", mailboxes, dusk-blue void windows,
// overhead black cables, and spacious recursive landings where Recursion anomalies form.
// =============================================================================
function buildStairwellChunk(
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
  const h0 = hash3i(cx, tier, cz, worldSeed + 3701);
  const h1 = hash3i(cx, tier, cz, worldSeed + 3761);
  const h2 = hash3i(cx, tier, cz, worldSeed + 3797);

  // --- UNIQUE STAIRWELL #37 SPAWN LANDING: (cx=-1..0, cz=0, tier=0) ---
  // Player spawns on landing #37 at (0, 0.05, 2.35) with apartment Door #37 behind at z=+5.0!
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    // Worn Soviet terrazzo landing floor & ceiling across both halves (x ∈ [-8.4, +8.4], z ∈ [0, +5.6])
    placeSolid(chunk, 'stairwell_floor', fx, -0.25, 2.8, 8.4, 0.50, 5.6, 'concrete');
    placeSolid(chunk, 'stairwell_floor', fx, 4.25, 2.8, 8.4, 0.50, 5.6, 'concrete');
    // Peeling green-and-plaster rear landing wall at z = +5.4
    placeSolid(chunk, 'stairwell_wall', fx, 2.0, 5.4, 8.4, 4.5, 0.45, 'concrete');
    // Outer corridor walls on left/right with wide exit archway onto the stairwell shafts
    placeSolid(chunk, 'stairwell_wall', isRight ? 8.15 : -8.15, 2.0, 2.8, 0.45, 4.5, 5.6, 'concrete');
    // Rear hallway continuation south (z ∈ [5.6, 16.8]) for vertical consistency
    placeSolid(chunk, 'stairwell_floor', fx, -0.25, 11.2, 8.4, 0.50, 11.2, 'concrete');
    placeSolid(chunk, 'stairwell_floor', fx, 4.25, 11.2, 8.4, 0.50, 11.2, 'concrete');

    if (isRight) {
      // Closed weathered Soviet apartment door "37" right behind spawn at (0, 0, 5.08)
      placeSolid(chunk, 'door_37', 0.0, 1.25, 5.08, 1.32, 2.50, 0.14, 'wood');
      // Classic Soviet wall-mounted grey-blue metal mailbox bank beside door
      placeSolid(chunk, 'prop_accent', 2.4, 1.48, 5.02, 1.35, 1.15, 0.24, 'stone', { color: 0x3b484f });
      // Overhead black electrical cable bundles along the ceiling
      placeDecor(chunk, 'prop_accent', 0.0, 3.88, 2.8, 0.08, 0.08, 5.2, { color: 0x16181a });
      // Dim warm flickering Soviet stairwell bulb above the landing
      placeDecor(chunk, 'emissive_warm', 0.0, 3.92, 2.2, 0.24, 0.14, 0.24);
      chunk.lamps.push({ x: 0.0, y: 3.7, z: 2.2, intensity: 4.5, unstable: true, phase: 0.9, coldConcrete: false });
    } else {
      // Second apartment Door #37 on left wall + chalk marking "ЭТАЖ 37 ↑ ВЫХОД?"
      placeSolid(chunk, 'door_37', -3.6, 1.25, 5.08, 1.32, 2.50, 0.14, 'wood');
      placeDecor(chunk, 'chalk_1', -7.86, 1.85, 2.6, 0.04, 0.68, 1.85);
    }
    return;
  }

  // Forward welcoming stairwell vestibule & twin switchback stairs at (cx=-1..0, cz=-1, tier=0)
  // Leaves the central corridor x ∈ [-3.2, +3.2] completely open straight ahead from spawn!
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    // Continuous multi-story central vestibule floor & ceiling spanning x ∈ [-8.4, +8.4], z ∈ [-16.8, 0]
    placeSolid(chunk, 'stairwell_floor', fx, -0.25, midZ, 8.4, 0.50, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'stairwell_floor', fx, 4.35, midZ, 8.4, 0.45, CHUNK_SIZE, 'concrete');
    // Outer corridor walls on far sides (x = ±8.15) with apartment Doors #37 & dusk-blue window
    const outerX = isRight ? 8.15 : -8.15;
    placeSolid(chunk, 'stairwell_wall', outerX, 2.05, oz + 3.2, 0.45, 4.2, 6.4, 'concrete');
    placeSolid(chunk, 'stairwell_wall', outerX, 2.05, oz + CHUNK_SIZE - 3.2, 0.45, 4.2, 6.4, 'concrete');
    placeSolid(chunk, 'door_37', outerX - (isRight ? 0.30 : -0.30), 1.25, oz + 3.2, 0.12, 2.50, 1.32, 'wood');
    placeSolid(chunk, 'door_37', outerX - (isRight ? 0.30 : -0.30), 1.25, oz + CHUNK_SIZE - 3.2, 0.12, 2.50, 1.32, 'wood');
    // Stair flight ascending cleanly along the side (leaving center passage clear!)
    buildStairFlight(chunk, 'stairwell_floor', isRight ? 5.2 : -5.2, oz + 12.6, 0.0, 3.0, 5.2, 2.4, 'z', -1);
    placeSolid(chunk, 'stairwell_floor', isRight ? 5.2 : -5.2, 2.85, oz + 5.8, 2.8, 0.36, 2.8, 'concrete');
    // Overhead black cable bundle & warm stairwell bulb
    placeDecor(chunk, 'prop_accent', isRight ? 1.4 : -1.4, 3.92, midZ, 0.08, 0.08, CHUNK_SIZE - 0.4, { color: 0x15171a });
    if (isRight) {
      placeDecor(chunk, 'emissive_warm', 0.0, 4.02, midZ, 0.26, 0.14, 0.26);
      chunk.lamps.push({ x: 0.0, y: 3.7, z: midZ, intensity: 4.5, unstable: true, phase: 1.4 });
      chunk.landmarkAnchors.push({ x: 0.0, y: 1.4, z: midZ, kind: 'door37_enfilade', labelRu: 'Коридор дверей №37' });
    } else {
      chunk.landmarkAnchors.push({ x: -4.2, y: 1.4, z: midZ, kind: 'stairwell37_shaft', labelRu: 'Лестничный пролёт №37' });
    }
    return;
  }

  // --- PROCEDURAL RECURSIVE PANEL-BUILDING STAIRWELL MODULES (ZERO BOOKSHELVES!) ---
  // 0 = Full Multi-Story Recursive Stairwell Shaft (3 stacked flights, 100% walkable steps & colliders!)
  // 1 = Long Apartment Corridor Enfilade lined with Doors #37 & overhead cables
  // 2 = Spacious Recursive Landing Hall (ideal open geometry for Recursion anomalies + dusk-blue windows)
  const moduleKind = Math.abs(cx + cz * 3 + tier) % 3;

  if (moduleKind === 0) {
    buildMultiStoryStairwellShaft(chunk, ox, oz, base, 4, h0 > 0.5, h1 > 0.5);
  } else if (moduleKind === 1) {
    // 3 stacked Soviet apartment corridors (y = base + 0, +6, +12) connected at all 4 chunk borders!
    for (let f = 0; f < 3; f++) {
      const fy = base + f * 6.0;
      // Full continuous floor & ceiling slab
      placeSolid(chunk, 'stairwell_floor', midX, fy - 0.25, midZ, CHUNK_SIZE, 0.50, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'stairwell_floor', midX, fy + 4.35, midZ, CHUNK_SIZE, 0.45, CHUNK_SIZE, 'concrete');

      const eastWest = (cx + cz + f) % 2 === 0;
      if (eastWest) {
        // Corridor walls along Z = midZ ± 3.4 with wide cross-passages at center
        for (const side of [-1, 1]) {
          const wz = midZ + side * 3.6;
          placeSolid(chunk, 'stairwell_wall', ox + 3.2, fy + 2.05, wz, 6.4, 4.1, 0.42, 'concrete');
          placeSolid(chunk, 'stairwell_wall', ox + CHUNK_SIZE - 3.2, fy + 2.05, wz, 6.4, 4.1, 0.42, 'concrete');
          // Pairs of iconic Door #37 mounted cleanly on corridor inner face (no overlap!)
          placeSolid(chunk, 'door_37', ox + 2.6, fy + 1.25, wz - side * 0.28, 1.30, 2.50, 0.12, 'wood');
          placeSolid(chunk, 'door_37', ox + CHUNK_SIZE - 2.6, fy + 1.25, wz - side * 0.28, 1.30, 2.50, 0.12, 'wood');
        }
        // Overhead sagging black cable bundle running down the corridor
        placeDecor(chunk, 'prop_accent', midX, fy + 3.85, midZ - 1.2, CHUNK_SIZE - 0.4, 0.08, 0.08, { color: 0x15171a });
      } else {
        // North-South enfilade corridor along X = midX ± 3.6
        for (const side of [-1, 1]) {
          const wx = midX + side * 3.6;
          placeSolid(chunk, 'stairwell_wall', wx, fy + 2.05, oz + 3.2, 0.42, 4.1, 6.4, 'concrete');
          placeSolid(chunk, 'stairwell_wall', wx, fy + 2.05, oz + CHUNK_SIZE - 3.2, 0.42, 4.1, 6.4, 'concrete');
          placeSolid(chunk, 'door_37', wx - side * 0.28, fy + 1.25, oz + 2.6, 0.12, 2.50, 1.30, 'wood');
          placeSolid(chunk, 'door_37', wx - side * 0.28, fy + 1.25, oz + CHUNK_SIZE - 2.6, 0.12, 2.50, 1.30, 'wood');
        }
        placeDecor(chunk, 'prop_accent', midX + 1.2, fy + 3.85, midZ, 0.08, 0.08, CHUNK_SIZE - 0.4, { color: 0x15171a });
      }

      // Dim warm bulb & metal mailbox bank on ground floor
      if (f === 0) {
        placeDecor(chunk, 'emissive_warm', midX, fy + 4.02, midZ, 0.26, 0.14, 0.26);
        chunk.lamps.push({
          x: midX,
          y: fy + 3.6,
          z: midZ,
          intensity: 4.1,
          unstable: h2 > 0.6,
          phase: h1 * 18,
          coldConcrete: false,
        });
        chunk.landmarkAnchors.push({
          x: midX,
          y: fy + 1.4,
          z: midZ,
          kind: 'door37_enfilade',
          labelRu: 'Коридор дверей №37',
        });
      }
    }
  } else {
    // Spacious Soviet elevator vestibule + dusk-blue void window (ideal room for Recursion anomalies!)
    for (let f = 0; f < 3; f++) {
      const fy = base + f * 6.0;
      placeSolid(chunk, 'stairwell_floor', midX, fy - 0.25, midZ, CHUNK_SIZE, 0.50, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'stairwell_floor', midX, fy + 4.45, midZ, CHUNK_SIZE, 0.45, CHUNK_SIZE, 'concrete');

      // Structural corner piers & Soviet lift shaft enclosure on one edge
      for (const [px, pz] of [
        [ox + 1.0, oz + 1.0],
        [ox + CHUNK_SIZE - 1.0, oz + 1.0],
        [ox + 1.0, oz + CHUNK_SIZE - 1.0],
        [ox + CHUNK_SIZE - 1.0, oz + CHUNK_SIZE - 1.0],
      ]) {
        placeSolid(chunk, 'stairwell_wall', px, fy + 2.1, pz, 1.4, 4.3, 1.4, 'concrete');
      }
      // Closed worn green-grey Soviet elevator doors on east side
      placeSolid(chunk, 'stairwell_wall', ox + CHUNK_SIZE - 1.2, fy + 2.1, midZ, 1.8, 4.3, 4.8, 'concrete');
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 2.16, fy + 1.25, midZ - 0.44, 0.10, 2.45, 0.84, 'stone', { color: 0x3b4942 });
      placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 2.16, fy + 1.25, midZ + 0.44, 0.10, 2.45, 0.84, 'stone', { color: 0x36433c });
      // Dusk-blue glowing stairwell window recessed into opposite west wall
      placeSolid(chunk, 'stairwell_wall', ox + 0.55, fy + 0.65, midZ, 0.65, 1.3, 4.8, 'concrete');
      placeSolid(chunk, 'stairwell_wall', ox + 0.55, fy + 3.75, midZ, 0.65, 1.1, 4.8, 'concrete');
      placeSolid(chunk, 'emissive_blue', ox + 0.45, fy + 2.25, midZ, 0.18, 1.9, 3.2, 'stone');
      // Window mullions (no Z-fighting, cleanly inset!)
      placeSolid(chunk, 'prop_accent', ox + 0.62, fy + 2.25, midZ, 0.14, 1.92, 0.12, 'stone', { color: 0x262928 });
      placeSolid(chunk, 'prop_accent', ox + 0.62, fy + 2.55, midZ, 0.14, 0.12, 3.22, 'stone', { color: 0x262928 });

      // Stair flight in the north-west quadrant linking floor f -> f+1 cleanly
      if (f < 2) {
        buildStairFlight(chunk, 'stairwell_floor', ox + 4.4, oz + 12.6, fy, 3.0, 4.4, 2.2, 'z', -1);
        placeSolid(chunk, 'stairwell_floor', ox + 5.7, fy + 2.85, oz + 6.8, 4.8, 0.36, 2.4, 'concrete');
        buildStairFlight(chunk, 'stairwell_floor', ox + 7.0, oz + 8.0, fy + 3.0, 3.0, 4.4, 2.2, 'z', 1);
      }

      if (f === 0) {
        chunk.lamps.push({
          x: midX,
          y: fy + 3.7,
          z: midZ,
          intensity: 4.3,
          unstable: h0 > 0.65,
          phase: h2 * 11,
          coldConcrete: false,
        });
      }
    }
  }
}

/**
 * Builds a complete multi-story Soviet panel stairwell shaft inside a 16.8×16.8m chunk:
 * - Full perimeter landing walkways connecting seamlessly to neighboring chunks
 * - Genuine two-flight switchback concrete stairs per 6.0m story with 100% step colliders
 * - Weathered peeling green/plaster shaft walls, metal guardrails, dusk-blue windows & Doors #37
 */
function buildMultiStoryStairwellShaft(
  chunk: ChunkData,
  ox: number,
  oz: number,
  base: number,
  stories: number,
  flipDir: boolean,
  hasChalk: boolean
): void {
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;

  for (let s = 0; s < stories; s++) {
    const fy = base + s * 6.0;
    const midY = fy + 3.0;

    // North & South main story landings (full chunk width so adjacent chunks connect cleanly!)
    placeSolid(chunk, 'stairwell_floor', midX, fy - 0.25, oz + 2.4, CHUNK_SIZE, 0.50, 4.8, 'concrete');
    placeSolid(chunk, 'stairwell_floor', midX, fy - 0.25, oz + CHUNK_SIZE - 2.4, CHUNK_SIZE, 0.50, 4.8, 'concrete');
    // East & West side access strips along chunk borders (leaving central 8.4×7.2m stairwell shaft open!)
    placeSolid(chunk, 'stairwell_floor', ox + 2.1, fy - 0.25, midZ, 4.2, 0.50, 7.2, 'concrete');
    placeSolid(chunk, 'stairwell_floor', ox + CHUNK_SIZE - 2.1, fy - 0.25, midZ, 4.2, 0.50, 7.2, 'concrete');

    // Intermediate half-story landing inside the shaft (at y = fy + 3.0)
    const halfZ = flipDir ? oz + 6.0 : oz + CHUNK_SIZE - 6.0;
    placeSolid(chunk, 'stairwell_floor', midX, midY - 0.22, halfZ, 7.6, 0.44, 2.4, 'concrete');

    // Flight 1: main landing -> intermediate landing (3.0m rise, 12 walkable steps with exact colliders!)
    const f1StartZ = flipDir ? oz + CHUNK_SIZE - 4.8 : oz + 4.8;
    const f1Dir: 1 | -1 = flipDir ? -1 : 1;
    buildStairFlight(chunk, 'stairwell_floor', midX - 1.9, f1StartZ, fy, 3.0, 4.8, 2.8, 'z', f1Dir);

    // Flight 2: intermediate landing -> next floor landing (3.0m rise on parallel return leg!)
    const f2StartZ = flipDir ? oz + 7.2 : oz + CHUNK_SIZE - 7.2;
    const f2Dir: 1 | -1 = flipDir ? 1 : -1;
    buildStairFlight(chunk, 'stairwell_floor', midX + 1.9, f2StartZ, midY, 3.0, 4.8, 2.8, 'z', f2Dir);

    // Dark iron central stairwell guardrail divider between the two flights (with collider!)
    placeSolid(chunk, 'prop_accent', midX, fy + 2.3, midZ, 0.14, 4.6, 6.2, 'stone', { color: 0x262b2c, railing: true });
    // Safety railings along open side edges of the shaft
    placeSolid(chunk, 'prop_accent', ox + 4.15, fy + 0.55, midZ, 0.16, 1.05, 7.0, 'stone', { color: 0x2c3334, railing: true });
    placeSolid(chunk, 'prop_accent', ox + CHUNK_SIZE - 4.15, fy + 0.55, midZ, 0.16, 1.05, 7.0, 'stone', { color: 0x2c3334, railing: true });

    // Peeling Soviet stairwell side walls framing the landings (with wide walk-through doorways!)
    placeSolid(chunk, 'stairwell_wall', ox + 0.35, fy + 2.8, oz + 2.4, 0.55, 5.8, 4.4, 'concrete');
    placeSolid(chunk, 'stairwell_wall', ox + CHUNK_SIZE - 0.35, fy + 2.8, oz + CHUNK_SIZE - 2.4, 0.55, 5.8, 4.4, 'concrete');

    // Apartment Door #37 mounted on each story landing wall
    placeSolid(chunk, 'door_37', ox + 0.72, fy + 1.25, oz + 2.4, 0.12, 2.50, 1.32, 'wood');
    placeSolid(chunk, 'door_37', ox + CHUNK_SIZE - 0.72, fy + 1.25, oz + CHUNK_SIZE - 2.4, 0.12, 2.50, 1.32, 'wood');

    // Dusk-blue stairwell window at the intermediate landing
    const winZ = flipDir ? oz + 4.85 : oz + CHUNK_SIZE - 4.85;
    placeDecor(chunk, 'emissive_blue', midX, midY + 1.65, winZ, 2.6, 1.8, 0.10);
    // Warm ceiling bulb on the main landing
    placeDecor(chunk, 'emissive_warm', midX, fy + 5.45, oz + 2.4, 0.24, 0.12, 0.24);

    if (s === 0) {
      if (hasChalk) {
        placeDecor(chunk, 'chalk_1', ox + 0.68, fy + 1.9, oz + 4.1, 0.04, 0.68, 1.85);
      }
      chunk.lamps.push({
        x: midX,
        y: fy + 4.8,
        z: oz + 2.4,
        intensity: 4.4,
        unstable: true,
        phase: (ox + oz) * 0.13,
        coldConcrete: false,
      });
      chunk.landmarkAnchors.push({
        x: midX,
        y: fy + 1.4,
        z: oz + 2.4,
        kind: 'stairwell37_shaft',
        labelRu: 'Лестничный пролёт №37',
      });
    }
  }
}
