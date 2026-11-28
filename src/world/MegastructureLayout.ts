import { hash3i } from '../utils/noise';

/** The grid is an implementation detail for streaming, not a visible maze:
 * shared seams may be open, narrow or interrupted, while different interiors
 * create large halls, split rooms, short galleries and blind alcoves. */
export type LayoutCell = 'floor' | 'wall' | 'jump';
export const STRUCTURE_BLOCK = 12;

function mod(value: number): number { return ((value % STRUCTURE_BLOCK) + STRUCTURE_BLOCK) % STRUCTURE_BLOCK; }

/** Irregular, bounded districts for progression. Their anchors are jittered
 * in a coarse Voronoi field rather than concentric rings. Keeping the field
 * independent of vertical streaming bands prevents a free floor change from
 * changing the horizontal district. The entrance occupies one safe district. */
export function structureDistrict(bx: number, bz: number, seed: number): string {
  if (bx >= -1 && bx <= 0 && bz >= -1 && bz <= 0) return 'entrance';
  const span = 4, mx = Math.floor(bx / span), mz = Math.floor(bz / span);
  let best = Infinity, bestX = 0, bestZ = 0;
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const ax = mx + dx, az = mz + dz;
    const px = (ax + 0.5) * span + (hash3i(ax, 0, az, seed + 21511) - 0.5) * 1.8;
    const pz = (az + 0.5) * span + (hash3i(ax, 0, az, seed + 21521) - 0.5) * 1.8;
    const d = (bx + 0.5 - px) ** 2 + (bz + 0.5 - pz) ** 2;
    if (d < best) { best = d; bestX = ax; bestZ = az; }
  }
  return `${bestX}:${bestZ}`;
}

export function isParkourBoundary(bx: number, bz: number, vertical: boolean, seed: number): boolean {
  return structureDistrict(bx, bz, seed) !== structureDistrict(bx - (vertical ? 1 : 0), bz - (vertical ? 0 : 1), seed);
}

export function isDistrictBoundaryCell(x: number, z: number, seed: number): boolean {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  return (mod(x) === 0 && isParkourBoundary(bx, bz, true, seed)) ||
    (mod(z) === 0 && isParkourBoundary(bx, bz, false, seed));
}

/** True only for a required district crossing, not for optional floor holes. */
export function isProgressionGap(x: number, z: number, tier: number, seed: number): boolean {
  const lx = mod(x), lz = mod(z);
  if ((lx === 0) === (lz === 0)) return false;
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  return isParkourBoundary(bx, bz, lx === 0, seed) && megastructureCell(x, z, tier, seed) === 'jump';
}

export function isStairBlock(bx: number, bz: number): boolean {
  if (((bx % 6) + 6) % 6 !== 3 || ((bz % 6) + 6) % 6 !== 3) return false;
  const mx = Math.floor(bx / 6), mz = Math.floor(bz / 6);
  // Some long-range landmarks are intentionally absent. The same shaft is
  // kept across vertical streaming bands, so landings still meet.
  return (mx === 0 && mz === 0) || hash3i(mx, 0, mz, 32171) > 0.30;
}
export function isStairShaftCell(x: number, z: number): boolean {
  const lx = mod(x), lz = mod(z);
  return isStairBlock(Math.floor(x / STRUCTURE_BLOCK), Math.floor(z / STRUCTURE_BLOCK)) &&
    lx >= 4 && lx <= 8 && lz >= 4 && lz <= 8;
}
function stairFrame(x: number, z: number): { lx: number; lz: number; rotation: number } {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  const rotation = Math.floor(hash3i(bx, 0, bz, 90311) * 4);
  let u = mod(x) - 6, v = mod(z) - 6;
  for (let i = 0; i < rotation; i++) [u, v] = [-v, u];
  return { lx: u + 6, lz: v + 6, rotation };
}
export function stairRingIndex(x: number, z: number): number {
  if (!isStairShaftCell(x, z)) return -1;
  const { lx, lz } = stairFrame(x, z);
  if (lz === 4) return lx - 4;
  if (lx === 8) return 4 + lz - 4;
  if (lz === 8) return 8 + 8 - lx;
  if (lx === 4) return 12 + 8 - lz;
  return -1;
}

/** Two staggered plank crossings through the same shaft, joining a low
 * outside landing to the spiral at its second step. Orientation is stable
 * across vertical streaming bands and differs between shafts. */
export function stairCatwalk(x: number, z: number, tier: number): { heights: number[]; axis: 'x' | 'z'; support: boolean } | null {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (!isStairBlock(bx, bz)) return null;
  const { lx, lz, rotation } = stairFrame(x, z);
  if (lx !== 6 || lz < 5 || lz > 9) return null;
  const first = tier * 30 + (lz === 9 ? 30 / 32 : 2 * 30 / 32);
  return { heights: [first, first + 15], axis: rotation % 2 ? 'x' : 'z', support: lz === 6 };
}

/** A second route from the surrounding room to the fourth stair: a bent,
 * stepped gallery with a short overlook above the broken-out side. */
export function stairGallery(x: number, z: number, tier: number): { heights: number[]; axis: 'x' | 'z'; support: boolean } | null {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (!isStairBlock(bx, bz)) return null;
  const { lx: u, lz: v, rotation } = stairFrame(x, z);
  let n = 0, axis: 'x' | 'z' = 'z';
  if (u === 9 && v === 2) { n = 1; axis = 'x'; }
  else if (u === 10 && v === 2) { n = 2; axis = 'x'; }
  else if (u === 10 && v === 3) { n = 3; }
  else if (u === 10 && (v === 4 || v === 5)) { n = 4; }
  else if (u === 9 && v === 4) { n = 4; axis = 'x'; }
  if (!n) return null;
  if (rotation % 2) axis = axis === 'x' ? 'z' : 'x';
  const height = tier * 30 + n * 30 / 32;
  return { heights: [height, height + 15], axis, support: false };
}

/** Smooth world relief, independent of chunks. The streaming tier is not a
 * flat floor: long, walkable slopes carry rooms several metres above/below it.
 * Fade near entrance and stair halls, whose physical landings remain aligned. */
export function megastructureFloorY(x: number, z: number, tier: number): number {
  const nearestStair = (v: number) => 42 + 72 * Math.round((v - 42) / 72);
  const stairDistance = Math.max(Math.abs(x - nearestStair(x)), Math.abs(z - nearestStair(z)));
  const stairFade = Math.max(0, Math.min(1, (stairDistance - 4) / 48));
  const entranceFade = Math.max(0, Math.min(1, (Math.max(Math.abs(x), Math.abs(z)) - 4) / 48));
  const relief = 3.5 * Math.sin(x / 43) + 2.8 * Math.sin(z / 39) + 0.7 * Math.sin((x + z) / 29);
  return tier * 30 + relief * Math.min(stairFade, entranceFade);
}

/** A sparse, continuous open well through several streaming bands. Its
 * ragged footprint lives away from room perimeters, preserving circulation. */
export function isArchiveVoidBlock(bx: number, bz: number, seed: number): boolean {
  return !isStairBlock(bx, bz) && Math.max(Math.abs(bx), Math.abs(bz)) > 1 &&
    hash3i(bx, 0, bz, seed + 23411) > 0.84;
}

function archiveVoidFrame(x: number, z: number, seed: number): { u: number; v: number; swapped: boolean; flipped: boolean } {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  let u = mod(x), v = mod(z);
  const swapped = hash3i(bx, 0, bz, seed + 23419) > 0.5;
  const flipped = hash3i(bx, 0, bz, seed + 23431) > 0.5;
  if (swapped) [u, v] = [v, u];
  if (flipped) u = 12 - u;
  return { u, v, swapped, flipped };
}

export function isArchiveVoid(x: number, z: number, seed: number): boolean {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (!isArchiveVoidBlock(bx, bz, seed)) return false;
  const { u, v } = archiveVoidFrame(x, z, seed);
  return (u >= 5 && u <= 7 && v >= 4 && v <= 7) || (u === 8 && v >= 5 && v <= 6);
}

/** Small optional cantilevers, at a different end and height in each band.
 * The centre of the well is always empty; these do not bridge districts. */
export function archiveVoidLedge(x: number, z: number, tier: number, seed: number): { axis: 'x' | 'z'; top: number } | null {
  if (!isArchiveVoid(x, z, seed)) return null;
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  const { u, v, swapped, flipped } = archiveVoidFrame(x, z, seed);
  const side = hash3i(bx, tier, bz, seed + 23441) > 0.5 ? 1 : -1;
  const end = hash3i(bx, tier, bz, seed + 23453) > 0.5 ? 7 : 4;
  if (u !== (side < 0 ? 5 : 7) || v !== end) return null;
  const direction = side * (flipped ? -1 : 1);
  const nx = x + (swapped ? 0 : direction), nz = z + (swapped ? direction : 0);
  // Never strand a deck against a bookcase or over another empty cell.
  if (megastructureCell(nx, nz, tier, seed) !== 'floor') return null;
  const top = megastructureFloorY(nx, nz, tier) + (hash3i(bx, tier, bz, seed + 23473) > 0.5 ? 0.85 : 0.05);
  return { axis: swapped ? 'z' : 'x', top };
}

/** Large interlocking voids replace most formerly walled rooms. The remaining
 * sheltered pockets and stair halls provide contrast and local landmarks. */
export function isAtriumBlock(bx: number, bz: number, seed: number): boolean {
  const entrance = bx >= -1 && bx <= 0 && bz >= -1 && bz <= 0;
  return !entrance && !isStairBlock(bx, bz) && !isArchiveVoidBlock(bx, bz, seed);
}

/** A compact, vertically aligned void with ragged projections. Broad
 * circulation and dense shelves live around it; cross-axis bridge approaches
 * remain clear. */
export function isAtriumVoid(x: number, z: number, seed: number): boolean {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (!isAtriumBlock(bx, bz, seed)) return false;
  let u = mod(x), v = mod(z);
  if (hash3i(bx, 0, bz, seed + 23713) > 0.5) [u, v] = [v, u];
  if (hash3i(bx, 0, bz, seed + 23717) > 0.5) u = 12 - u;
  const { u: bu, v: bv } = archiveVoidFrame(x, z, seed);
  const corner = (u === 4 || u === 8) && (v === 4 || v === 8);
  const core = u >= 4 && u <= 8 && v >= 4 && v <= 8 &&
    (!corner || hash3i(bx * 17 + u, 0, bz * 17 + v, seed + 23723) > 0.48);
  const brokenWing = ((u === 3 || u === 9) && (v === 4 || v === 8)) &&
    hash3i(bx * 19 + u, 0, bz * 19 + v, seed + 23729) > 0.67;
  return core || brokenWing || (u === 6 && (v === 3 || v === 9)) ||
    (v === 6 && (u === 3 || u === 9)) || (bv === 3 && (bu === 7 || bu === 8));
}

/** A narrow, interrupted crossing over the open volume. It is always
 * interior to one district, with a one-cell air gap in the middle. */
export function atriumBridge(x: number, z: number, tier: number, seed: number): { axis: 'x' | 'z'; top: number; gapEdge: number } | null {
  if (!isAtriumVoid(x, z, seed)) return null;
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  const axis = hash3i(bx, tier, bz, seed + 23741) > 0.5 ? 'x' : 'z';
  const along = axis === 'x' ? mod(x) : mod(z), across = axis === 'x' ? mod(z) : mod(x);
  if (across !== 6 || along < 3 || along > 9 || along === 6) return null;
  return { axis, top: megastructureFloorY(x, z, tier) + 0.04, gapEdge: along === 5 ? 1 : along === 7 ? -1 : 0 };
}

function hasMezzanine(bx: number, bz: number, tier: number, seed: number): boolean {
  return !isAtriumBlock(bx, bz, seed) && !isArchiveVoidBlock(bx, bz, seed) && !isStairBlock(bx, bz) && !(bx === 0 && bz === 0 && tier === 0) &&
    hash3i(bx, tier, bz, seed + 21301) > 0.83;
}

/** An asymmetric upper balcony climbs out from the atrium perimeter and
 * projects into the void. Heights are offsets from the local relief. */
export function atriumBalconyHeight(x: number, z: number, tier: number, seed: number): number | null {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (!isAtriumBlock(bx, bz, seed) || hash3i(bx, tier, bz, seed + 23791) < 0.35) return null;
  const { u, v } = archiveVoidFrame(x, z, seed);
  if (v === 2 && u >= 3 && u <= 6) return (u - 2) * 0.85;
  if (v === 2 && u >= 7 && u <= 9) return 3.4;
  if (v === 3 && (u === 7 || u === 8)) return 3.4;
  // Wrap a gallery around the side of the volume, then descend onto the
  // opposite landing. This is a connected route, not a floating decoration.
  if (u === 9 && v >= 3 && v <= 7) return 3.4;
  if (u === 9 && v === 8) return 2.55;
  if (u === 9 && v === 9) return 1.7;
  if (u === 9 && v === 10) return 0.85;
  return null;
}

/** Optional half-levels, rotated/flipped per room. The first four cells are
 * climbable staggered platforms; the rest form an overhead gallery. */
export function mezzanineHeight(x: number, z: number, tier: number, seed: number): number | null {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  const balcony = atriumBalconyHeight(x, z, tier, seed);
  if (balcony !== null) return balcony;
  if (!hasMezzanine(bx, bz, tier, seed)) return null;
  let u = mod(x), v = mod(z);
  if (hash3i(bx, tier, bz, seed + 21307) > 0.5) [u, v] = [v, u];
  if (hash3i(bx, tier, bz, seed + 21319) > 0.5) u = 12 - u;
  if (v === 3 && u >= 3 && u <= 6) return (u - 2) * 0.85;
  if (u >= 7 && u <= 9 && v >= 3 && v <= 5) return 3.4;
  return null;
}

/** Physical overhead cover in some irregular clusters. A null result is an
 * open, tall space; other patches have differing low and high ceilings. */
export function megastructureCeilingHeight(x: number, z: number, tier: number, seed: number): number | null {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  if (isStairBlock(bx, bz) || isAtriumBlock(bx, bz, seed) || isArchiveVoid(x, z, seed) || hasMezzanine(bx, bz, tier, seed) || (tier === 0 && Math.abs(x) < 5 && Math.abs(z) < 5)) return null;
  const kind = hash3i(bx, tier, bz, seed + 21217);
  if (kind < 0.42) return null;
  const lx = mod(x), lz = mod(z);
  // Jagged footprint with a sheltered interior and broken-open edges.
  const insetX = 1 + Math.floor(hash3i(bx, tier, bz, seed + 21227) * 2);
  const insetZ = 1 + Math.floor(hash3i(bx, tier, bz, seed + 21247) * 2);
  if (lx < insetX || lx > 11 - insetX || lz < insetZ || lz > 11 - insetZ) return null;
  if ((lx === insetX || lz === 11 - insetZ) && hash3i(x, tier, z, seed + 21269) < 0.32) return null;
  return kind < 0.62 ? 3.4 : kind < 0.82 ? 5.5 : 7.2;
}

export function megastructureCell(x: number, z: number, tier: number, seed: number): LayoutCell {
  const bx = Math.floor(x / STRUCTURE_BLOCK), bz = Math.floor(z / STRUCTURE_BLOCK);
  const lx = mod(x), lz = mod(z);
  if (lx === 0 && lz === 0) return 'wall';
  if (lx === 0 || lz === 0) {
    const vertical = lx === 0, along = vertical ? lz : lx;
    const salt = vertical ? 20803 : 20857;
    const h = hash3i(bx, tier, bz, seed + salt);
    // Preserve a guaranteed shared opening, then sometimes dissolve most of
    // the boundary into a wide connection. No concentric mandatory rings.
    const doorway = h < 0.5 ? 2 : 10;
    const style = hash3i(bx, tier, bz, seed + salt + 127);
    if (isParkourBoundary(bx, bz, vertical, seed)) {
      // The old full-height partition was visually another maze wall. Make
      // the separator an exposed fracture instead: still requires parkour,
      // but opens views through the megastructure.
      return 'jump';
    }
    const adjacentAtrium = isAtriumBlock(bx, bz, seed) ||
      isAtriumBlock(bx - (vertical ? 1 : 0), bz - (vertical ? 0 : 1), seed);
    if (adjacentAtrium) return 'floor';
    const open = along === doorway || (style > 0.25 && along === (doorway === 2 ? 3 : 9)) ||
      (style > 0.65 && (along === 2 || along === 3 || along === 9 || along === 10)) ||
      style > 0.85;
    if (!open) return 'wall';
    // A gap is only used for a solitary doorway. Broad connections stay safe.
    return style <= 0.25 && hash3i(bx, tier, bz, seed + salt + 301) < 0.55 ? 'jump' : 'floor';
  }
  if (isStairBlock(bx, bz)) {
    // Break out one asymmetric side of the shaft, but keep the ground route
    // to the spiral and the plank crossing clear. This opens the hall into a
    // taller, irregular void rather than another perfectly square room.
    const { lx: u, lz: v } = stairFrame(x, z);
    if (u >= 9 && u <= 10 && v >= 5 && v <= 7) return 'jump';
    return 'floor';
  }
  if (isAtriumVoid(x, z, seed) || isArchiveVoid(x, z, seed)) return 'jump';
  if (isAtriumBlock(bx, bz, seed)) {
    if (atriumBalconyHeight(x, z, tier, seed) !== null) return 'floor';
    const bridgeX = hash3i(bx, tier, bz, seed + 23741) > 0.5;
    if ((bridgeX ? lz : lx) === 6 && ((bridgeX ? lx : lz) === 2 || (bridgeX ? lx : lz) === 10)) return 'floor';
    // Shelving grows in short structural clusters along the inner edge, not
    // continuous room dividers. Keep the outermost ring clear for circulation.
    const rotated = hash3i(bx, tier, bz, seed + 23767) > 0.5;
    const u = rotated ? lz : lx, v = rotated ? lx : lz;
    const side = hash3i(bx, tier, bz, seed + 23773) > 0.5 ? 3 : 9;
    if (u === side && v >= 4 && v <= 8) return 'wall';
    const frame = archiveVoidFrame(x, z, seed);
    if (((lx === 2 && lz === 2) || (lx === 10 && lz === 10)) &&
        !(frame.u === 2 && frame.v === 2) && hash3i(bx, tier, bz, seed + 23779) > 0.3) return 'wall';
    return 'floor';
  }
  if (mezzanineHeight(x, z, tier, seed) !== null) return 'floor';

  const dividerX = 4 + Math.floor(hash3i(bx, tier, bz, seed + 21001) * 5);
  const dividerZ = 4 + Math.floor(hash3i(bx, tier, bz, seed + 21013) * 5);
  const profile = hash3i(bx, tier, bz, seed + 21031);
  // Occasional broken-out floor inside a large room. It is an optional
  // obstacle, never on the perimeter circulation or a required doorway.
  if (profile < 0.18 && hash3i(bx, tier, bz, seed + 21043) > 0.5 &&
      lx >= 5 && lx <= 6 && lz >= 5 && lz <= 6) return 'jump';
  // Some rooms have no divider or a single partial divider, others have
  // multiple shelves. Open lanes near the outer edge maintain connectivity.
  const useX = profile >= 0.18 && profile < 0.85;
  const useZ = profile >= 0.37;
  const onX = useX && lx === dividerX && lz >= 4 && lz <= 8;
  const onZ = useZ && lz === dividerZ && lx >= 4 && lx <= 8;
  if (onX || onZ) {
    if (onX && lz === 6 && !onZ) return 'floor';
    if (onZ && lx === 6 && !onX) return 'floor';
    return 'wall';
  }
  // Short free-standing shelves and off-centre niches interrupt the larger
  // spaces, while clear perimeter circulation avoids sealed-off rooms.
  const clearance = Math.min(lx, lz, STRUCTURE_BLOCK - lx, STRUCTURE_BLOCK - lz,
    useX ? Math.abs(lx - dividerX) : 12, useZ ? Math.abs(lz - dividerZ) : 12);
  if (clearance >= 2 && lx !== 2 && lz !== 2 && lx !== 10 && lz !== 10 &&
      lx % 2 === 0 && lz % 2 === 0 && hash3i(x, tier, z, seed + 21101) > 0.60) return 'wall';
  return 'floor';
}
