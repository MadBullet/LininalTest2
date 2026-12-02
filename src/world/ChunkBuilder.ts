import { fbm2D, hash3i } from '../utils/noise';
import type { SurfaceMaterial } from '../audio/AudioEngine';
export type { SurfaceMaterial };
import type { StairwellVariant, WorldBiomeTheme } from './WorldThemes';
import {
  type BiomeAnomalySpec,
  type BiomeTransitionAnchor,
  type ElevatorAnchor,
  type LandmarkAnchor,
  type LandmarkPart,
  type PortalDoorAnchor,
  type WaterVolume,
} from './GigastructureLandmarks';
import { buildDedicatedBiomeChunk } from './biome/biomeDispatcher';
import {
  PLAQUE_LORE_ENTRIES,
  INTRO_LORE_INDEX,
  ANCIENT_LORE_RANGE,
  ANOMALY_LORE_RANGE,
  PRECIPICE_LORE_INDEX,
} from './PlaqueLore';
import { architectureCell, itemFloorHeight, CELL_PITCH } from './BlockArchitecture';
import { isRecordShelf } from './RecordPlayerDirector';
import { isYellowShelf } from './YellowAnomaly';

export const GRID_PITCH = CELL_PITCH;
export const CHUNK_CELLS = 8; // 16.8m x 16.8m per chunk
export const TIER_STRIDE = 30.0;

export interface AABBCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  topY: number;
  surface: SurfaceMaterial;
  cellKey?: string;
  canTip?: boolean;
  tipDirX?: number;
  tipDirZ?: number;
  isConcrete?: boolean;
  tipRisk?: number;
  slidePushX?: number;
  slidePushZ?: number;
  dynamicShelf?: boolean;
  /** Visible railing member, with a matching physical box. */
  railing?: boolean;
  arch?: boolean;
  bridgePlank?: boolean;
}

export interface LampInstance {
  x: number;
  y: number;
  z: number;
  intensity: number;
  unstable: boolean;
  phase: number;
  coldConcrete?: boolean;
  /** 'desk' renders the 3D brass/emerald desk lamp mesh; 'none' is a pure mounted/architectural light source (never floats!). */
  fixture?: 'desk' | 'none';
}

export interface PlaqueInstance {
  noteId: string;
  loreIdx: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  variant: number;
  codeText: string;
  subText: string;
}

export interface AnomalyChamberInstance {
  id: string;
  cx: number;
  cy: number;
  cz: number;
  roofY: number;
  kind: 'vortex' | 'upward_ash' | 'sanctum';
  isConcrete: boolean;
  phase: number;
}

export interface ShelfBoxSpec {
  cellKey?: string;
  slab?: boolean;
  structuralCore?: boolean;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  topY: number;
  tiltX: number;
  tiltZ: number;
  seedU: number;
  tint: number;
  hasCornice: boolean;
  isConcrete: boolean;
}

export interface ChunkData {
  cx: number;
  cz: number;
  tier: number;
  key: string;
  /** LOD уровня чанка: 0 = только коллайдеры/полки (физика готова мгновенно), 1 = полная деталь (лампы, плакаты,ランドмарки и т.д.). */
  lod: number;
  colliders: AABBCollider[];
  colliderMinY: number;
  colliderMaxY: number;
  shelfBoxes: ShelfBoxSpec[];
  bridgeParts: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }>;
  bridgeSupports: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rotX?: number;
    rotZ?: number;
  }>;
  anomalyChambers: AnomalyChamberInstance[];
  sandDrifts: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rotY: number;
  }>;
  sandStreams: Array<{
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    rotY: number;
    phase: number;
  }>;
  rootTendrils: Array<{
    x: number;
    y: number;
    z: number;
    len: number;
    thick: number;
    rotX: number;
    rotY: number;
    rotZ: number;
  }>;
  lamps: LampInstance[];
  bookStacks: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    rotZ: number;
    scale: number;
    colorIdx: number;
  }>;
  pages: Array<{ x: number; y: number; z: number; rotY: number }>;
  plaques: PlaqueInstance[];
  landmarkParts: LandmarkPart[];
  waterVolumes: WaterVolume[];
  landmarkAnchors: LandmarkAnchor[];
  portalDoors: PortalDoorAnchor[];
  elevators: ElevatorAnchor[];
  biomeTransitions: BiomeTransitionAnchor[];
  biomeAnomalies: BiomeAnomalySpec[];
}

export interface ChunkBuildParams {
  worldSeed: number;
  sectorOffsetX: number;
  sectorOffsetZ: number;
  isAlternateAbyssRealm: boolean;
  plaqueVariantCount: number;
  worldTheme?: WorldBiomeTheme;
  stairwellVariant?: StairwellVariant;
}

const PLAQUE_INSCRIPTIONS = PLAQUE_LORE_ENTRIES;

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

export function getArchitectureBandAtY(y: number): number {
  return Math.floor(y / TIER_STRIDE);
}

export function getTierSeedForWorld(worldSeed: number, tier: number): number {
  return worldSeed + tier * 49157;
}

export function getTierSectorOffsetsForWorld(
  sectorOffsetX: number,
  sectorOffsetZ: number,
  tier: number
): [number, number] {
  return [sectorOffsetX + tier * 117, sectorOffsetZ - tier * 89];
}

export function computeDesolationFactor(
  sgx: number,
  sgz: number,
  rawGX: number,
  rawGZ: number,
  tierSeed: number,
  protectEntrance: boolean,
  isAlternateAbyssRealm: boolean
): number {
  let entranceMask = 1.0;
  if (protectEntrance && !isAlternateAbyssRealm) {
    const distFromBalcony = Math.hypot(rawGX, rawGZ - 1);
    entranceMask = smoothstep(distFromBalcony, 16.0, 28.0);
    if (entranceMask <= 0.001) return 0.0;
  }

  const warpX = (fbm2D(sgx * 0.048 + 31.7, sgz * 0.048 - 19.3, tierSeed + 2203, 2) - 0.5) * 18.5;
  const warpZ = (fbm2D(sgx * 0.048 - 47.1, sgz * 0.048 + 23.9, tierSeed + 2503, 2) - 0.5) * 18.5;
  const wx = sgx + warpX;
  const wz = sgz + warpZ;

  const macro = fbm2D(wx * 0.0155 - 12.4, wz * 0.0155 + 8.6, tierSeed + 3109, 3);
  const veins = fbm2D(wx * 0.068 + 5.2, wz * 0.068 - 9.1, tierSeed + 3517, 2);

  let frontierBoost = 0.0;
  if (protectEntrance && !isAlternateAbyssRealm) {
    const pocketDist = Math.hypot(rawGX + 26, rawGZ + 28);
    frontierBoost = (1.0 - smoothstep(pocketDist, 14.0, 34.0)) * 0.34;
  }

  const combined = macro * 0.82 + veins * 0.24 + frontierBoost;
  const rawFactor = smoothstep(combined, 0.48, 0.67);
  return rawFactor * entranceMask;
}

export function computeDesolationFactorAtWorldPos(
  wx: number,
  wy: number,
  wz: number,
  params: ChunkBuildParams
): number {
  const tier = getArchitectureBandAtY(wy);
  const gx = Math.round(wx / GRID_PITCH);
  const gz = Math.round(wz / GRID_PITCH);
  const [offX, offZ] = getTierSectorOffsetsForWorld(params.sectorOffsetX, params.sectorOffsetZ, tier);
  return computeDesolationFactor(
    gx + offX,
    gz + offZ,
    gx,
    gz,
    getTierSeedForWorld(params.worldSeed, tier),
    tier === 0,
    params.isAlternateAbyssRealm
  );
}

/**
 * Pure deterministic chunk geometry + collider rasterizer.
 * Safe to run identically on both the JS Main Thread and Web Worker threads.
 */
function appendArchitectureCell(
  chunk: ChunkData,
  gx: number,
  gz: number,
  tier: number,
  params: ChunkBuildParams
): void {
  const worldSeed = params.worldSeed;
  const plan = architectureCell(gx, gz, tier, worldSeed);
  const wx = gx * GRID_PITCH;
  const wz = gz * GRID_PITCH;
  const base = tier * TIER_STRIDE;
  const theme: WorldBiomeTheme = params.worldTheme ?? 'archive';
  const desol = computeDesolationFactorAtWorldPos(wx, base, wz, params);
  const concrete = theme !== 'archive' || desol > 0.55;
  const key = `${tier}:${gx}:${gz}`;
  const half = GRID_PITCH / 2;
  const plaqueVariantCount = Math.max(1, params.plaqueVariantCount);
  const rand = (salt: number) => hash3i(gx, tier, gz, worldSeed + Math.round(salt));

  const addSlab = (
    x: number,
    z: number,
    sx: number,
    sz: number,
    top: number,
    thickness: number,
    cellKey?: string,
    stone = false
  ) => {
    const materialConcrete = concrete || stone;
    chunk.shelfBoxes.push({
      slab: true,
      cellKey,
      x,
      y: top - thickness / 2,
      z,
      sx,
      sy: thickness,
      sz,
      topY: top,
      tiltX: 0,
      tiltZ: 0,
      seedU: 0,
      tint: 0.9,
      hasCornice: false,
      isConcrete: materialConcrete,
    });
    chunk.colliders.push({
      minX: x - sx / 2,
      maxX: x + sx / 2,
      minZ: z - sz / 2,
      maxZ: z + sz / 2,
      minY: top - thickness,
      topY: top,
      surface: materialConcrete ? 'concrete' : 'wood',
      cellKey,
      canTip: false,
      isConcrete: materialConcrete,
    });
  };

  const rail = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    chunk.bridgeSupports.push({ x, y, z, sx, sy, sz });
    chunk.colliders.push({
      minX: x - sx / 2,
      maxX: x + sx / 2,
      minZ: z - sz / 2,
      maxZ: z + sz / 2,
      minY: y - sy / 2,
      topY: y + sy / 2,
      surface: 'wood',
      canTip: false,
      railing: true,
    });
  };

  const addBookStep = (
    bx: number,
    top: number,
    bz: number,
    layers: number,
    saltBase: number,
    ancient = false
  ) => {
    const stepH = layers * 0.072 + 0.03;
    for (let i = 0; i < layers; i++) {
      const jitX = (rand(saltBase + i * 13) - 0.5) * 0.045;
      const jitZ = (rand(saltBase + i * 17 + 5) - 0.5) * 0.045;
      const col = concrete
        ? 6 + (i % 2)
        : ancient
        ? i % 2 === 0
          ? 8
          : 9
        : Math.floor(rand(saltBase + i * 23) * 6);
      chunk.bookStacks.push({
        x: bx + jitX,
        y: top + 0.036 + i * 0.072,
        z: bz + jitZ,
        rotY: rand(saltBase + i * 29) * Math.PI,
        rotZ: 0,
        scale: 1.42 + (layers - i) * 0.035,
        colorIdx: col,
      });
    }
    const sideAng = rand(saltBase + 91) * Math.PI * 2;
    for (let j = 0; j < 2; j++) {
      const col = concrete ? 7 : ancient ? 9 : Math.floor(rand(saltBase + 97 + j * 7) * 6);
      chunk.bookStacks.push({
        x: bx + Math.cos(sideAng) * 0.34,
        y: top + 0.036 + j * 0.072,
        z: bz + Math.sin(sideAng) * 0.34,
        rotY: sideAng + j * 0.25,
        rotZ: 0,
        scale: 0.95,
        colorIdx: col,
      });
    }
    chunk.colliders.push({
      minX: bx - 0.36,
      maxX: bx + 0.36,
      minZ: bz - 0.36,
      maxZ: bz + 0.36,
      minY: top,
      topY: top + stepH,
      surface: 'wood',
      canTip: false,
    });
  };

  const addReadingTable = (tx: number, top: number, tz: number, saltBase: number, ancient = false) => {
    const tw = ancient ? 1.62 : 1.45;
    const td = ancient ? 1.12 : 1.05;
    addSlab(tx, tz, tw, td, top + 0.85, 0.12);
    const lx = tw / 2 - 0.18;
    const lz = td / 2 - 0.16;
    for (const dx of [-lx, lx]) {
      for (const dz of [-lz, lz]) {
        chunk.bridgeSupports.push({ x: tx + dx, y: top + 0.36, z: tz + dz, sx: 0.1, sy: 0.72, sz: 0.1 });
        chunk.colliders.push({
          minX: tx + dx - 0.05,
          maxX: tx + dx + 0.05,
          minZ: tz + dz - 0.05,
          maxZ: tz + dz + 0.05,
          minY: top,
          topY: top + 0.72,
          surface: 'wood',
        });
      }
    }
    const stackCount = ancient ? 6 : 4;
    for (let i = 0; i < stackCount; i++) {
      const col = concrete
        ? 6
        : ancient
        ? i % 2 === 0
          ? 8
          : 9
        : Math.floor(rand(saltBase + 19 + i) * 6);
      chunk.bookStacks.push({
        x: tx - 0.28,
        y: top + 0.89 + i * 0.074,
        z: tz + (ancient ? -0.12 : 0),
        rotY: rand(saltBase + 31 + i) * 0.5,
        rotZ: 0,
        scale: ancient ? 1.12 : 0.92,
        colorIdx: col,
      });
    }
    if (ancient) {
      for (let i = 0; i < 3; i++) {
        chunk.bookStacks.push({
          x: tx + 0.22,
          y: top + 0.89 + i * 0.074,
          z: tz + 0.22,
          rotY: rand(saltBase + 43 + i) * 0.8,
          rotZ: 0,
          scale: 1.04,
          colorIdx: i % 2 === 0 ? 9 : 8,
        });
      }
      for (let i = 0; i < 3; i++) {
        chunk.pages.push({
          x: tx + (rand(saltBase + 59 + i) - 0.5) * 1.2,
          y: top + 0.862,
          z: tz + (rand(saltBase + 67 + i) - 0.5) * 0.8,
          rotY: rand(saltBase + 71 + i) * Math.PI * 2,
        });
      }
    }
    chunk.lamps.push({
      x: tx + 0.38,
      y: top + 0.85,
      z: tz - (ancient ? 0.14 : 0),
      intensity: concrete ? 4.2 : ancient ? 5.8 : 5.0,
      unstable: false,
      phase: rand(saltBase + 83) * 20,
      coldConcrete: concrete,
    });
  };

  const itemY =
    isYellowShelf(key, worldSeed) || isRecordShelf(key, worldSeed)
      ? itemFloorHeight(gx, gz, tier, worldSeed)
      : undefined;

  for (const d of plan.decks) {
    const top = base + d.y;
    const salt = Math.round(d.y * 4);
    const free = !plan.shelves.some((s) => s.y <= d.y + 0.01 && s.y + s.height > d.y + 0.01);
    const hasFlightHere = plan.flights.some(
      (f) => Math.abs(f.y - d.y) < 0.001 || Math.abs(f.y + f.rise - d.y) < 0.001
    );
    const hasRoomHere = plan.rooms.some((r) => Math.abs(r.y - d.y) < 0.001);
    const hasDoorHere = plan.rooms.some((r) => r.role === 'door' && Math.abs(r.y - d.y) < 0.001);
    const canRailDeck = !d.bridge && !plan.spawn && !hasFlightHere && free;

    const exposedEdges: Array<{ dx: number; dz: number; wantsRail: boolean; isCliffFace: boolean }> = [];
    let adjWallDir: [number, number] | null = null;
    let hasAdjBridge = false;
    let hasAdjFlight = false;
    if (!d.bridge) {
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const n = architectureCell(gx + dx, gz + dz, tier, worldSeed);
        if (n.decks.some((q) => q.bridge && Math.abs(q.y - d.y) < 0.001)) hasAdjBridge = true;
        const adjFlightAtLevel = n.flights.some(
          (f) => Math.abs(f.y - d.y) < 0.001 || Math.abs(f.y + f.rise - d.y) < 0.001
        );
        if (adjFlightAtLevel) hasAdjFlight = true;
        if (n.shelves.some((s) => s.y <= d.y + 0.5 && s.y + s.height > d.y + 1.8)) adjWallDir = [dx, dz];
        if (n.decks.some((q) => Math.abs(q.y - d.y) < 0.001) || adjFlightAtLevel) continue;
        const isCliffFace =
          d.special === 'precipice' &&
          Boolean(
            d.cliffAxis &&
              d.cliffSide &&
              ((d.cliffAxis === 'x' && dx === d.cliffSide) ||
                (d.cliffAxis === 'z' && dz === d.cliffSide))
          );
        let wantsRail = false;
        if (canRailDeck && !isCliffFace && !hasDoorHere) {
          const runIdx = Math.floor((dx ? gz : gx) / 4);
          const lineRoll = dx
            ? hash3i(gx * 5 + dx, tier * 127 + salt, runIdx, worldSeed + 5211)
            : hash3i(runIdx, tier * 127 + salt, gz * 5 + dz, worldSeed + 5211);
          wantsRail = lineRoll > 0.38;
        }
        exposedEdges.push({ dx, dz, wantsRail, isCliffFace });
      }
    }

    let sx = GRID_PITCH;
    let sz = GRID_PITCH;
    let x = wx;
    let z = wz;
    if (d.bridge) {
      const span = GRID_PITCH - (d.brokenEdge ? 0.4 : 0);
      if (d.axis === 'x') {
        sx = span;
        sz = 1.76;
        x -= d.brokenEdge * 0.2;
      } else {
        sz = span;
        sx = 1.76;
        z -= d.brokenEdge * 0.2;
      }
    } else if (!plan.spawn && !hasRoomHere && free && !hasFlightHere) {
      for (const edge of exposedEdges) {
        if (edge.wantsRail) continue;
        const roll = hash3i(gx * 7 + edge.dx, tier * 127 + salt, gz * 7 + edge.dz, worldSeed + 5369);
        const chip = edge.isCliffFace
          ? roll > 0.2
            ? 0.16 + Math.floor(roll * 4) * 0.12
            : 0
          : roll > 0.45
          ? 0.12 + Math.floor(roll * 3) * 0.11
          : 0;
        if (edge.dx) {
          sx -= chip;
          x -= (edge.dx * chip) / 2;
        } else {
          sz -= chip;
          z -= (edge.dz * chip) / 2;
        }
      }
    }

    if (!d.bridge) {
      addSlab(x, z, sx, sz, top, 0.42, itemY !== undefined && Math.abs(itemY - d.y) < 0.001 ? key : undefined);
    } else {
      if (d.style === 'masonry') addSlab(x, z, sx, sz, top, 0.32, undefined, true);
      else {
        for (let n = 0; n < 5; n++) {
          const offset = ((n - 2) * (d.axis === 'x' ? sx : sz)) / 5;
          const px = x + (d.axis === 'x' ? offset : 0);
          const pz = z + (d.axis === 'z' ? offset : 0);
          const psx = d.axis === 'x' ? sx / 5 - 0.025 : sx;
          const psz = d.axis === 'z' ? sz / 5 - 0.025 : sz;
          chunk.bridgeParts.push({ x: px, y: top - 0.045, z: pz, sx: psx, sy: 0.09, sz: psz });
          chunk.colliders.push({
            minX: px - psx / 2,
            maxX: px + psx / 2,
            minZ: pz - psz / 2,
            maxZ: pz + psz / 2,
            minY: top - 0.09,
            topY: top,
            surface: 'wood',
            canTip: false,
            bridgePlank: true,
          });
        }
      }
      for (const side of [-1, 1]) {
        if (d.style === 'rope') {
          const rx = x + (d.axis === 'z' ? side * 0.8 : 0);
          const rz = z + (d.axis === 'x' ? side * 0.8 : 0);
          rail(rx, top + 0.94, rz, d.axis === 'x' ? sx : 0.06, 0.06, d.axis === 'z' ? sz : 0.06);
          rail(rx, top + 0.48, rz, d.axis === 'x' ? sx : 0.045, 0.045, d.axis === 'z' ? sz : 0.045);
          if ((d.spanIndex ?? 0) % 2 === 0) rail(rx, top + 0.47, rz, 0.08, 0.94, 0.08);
        }
        chunk.bridgeSupports.push({
          x: x + (d.axis === 'z' ? side * 0.7 : 0),
          y: top - 0.18,
          z: z + (d.axis === 'x' ? side * 0.7 : 0),
          sx: d.axis === 'x' ? sx : 0.1,
          sy: 0.16,
          sz: d.axis === 'z' ? sz : 0.1,
        });
        chunk.bridgeSupports.push({
          x: x + (d.axis === 'z' ? side * 0.7 : 0),
          y: top - 0.5,
          z: z + (d.axis === 'x' ? side * 0.7 : 0),
          sx: d.axis === 'x' ? sx * 0.86 : 0.08,
          sy: 0.09,
          sz: d.axis === 'z' ? sz * 0.86 : 0.08,
          rotX: d.axis === 'z' ? 0.26 : 0,
          rotZ: d.axis === 'x' ? 0.26 : 0,
        });
      }
    }

    if (d.bridge && d.style === 'masonry' && d.spanIndex !== undefined && d.spanLength && d.spanDirection) {
      const u = d.spanIndex - 1;
      const v = d.spanIndex;
      const len = d.spanLength;
      const dir = d.spanDirection;
      const thick = 0.16;
      const y1 = top - 1.9 + 1.5 * Math.sin((Math.PI * u) / len);
      const y2 = top - 1.9 + 1.5 * Math.sin((Math.PI * v) / len);
      const angle = Math.atan2(y2 - y1, GRID_PITCH) * dir;
      const length = Math.hypot(GRID_PITCH, y2 - y1);
      const span = Math.abs(Math.cos(angle)) * length + Math.abs(Math.sin(angle)) * thick;
      const high = Math.abs(Math.sin(angle)) * length + Math.abs(Math.cos(angle)) * thick;
      for (const side of [-1, 1]) {
        const px = wx + (d.axis === 'x' ? (dir * GRID_PITCH) / 2 : side * 0.7);
        const pz = wz + (d.axis === 'z' ? (dir * GRID_PITCH) / 2 : side * 0.7);
        const py = (y1 + y2) / 2;
        chunk.bridgeSupports.push({
          x: px,
          y: py,
          z: pz,
          sx: d.axis === 'x' ? length : thick,
          sy: thick,
          sz: d.axis === 'z' ? length : thick,
          rotX: d.axis === 'z' ? -angle : 0,
          rotZ: d.axis === 'x' ? angle : 0,
        });
        chunk.colliders.push({
          minX: px - (d.axis === 'x' ? span : thick) / 2,
          maxX: px + (d.axis === 'x' ? span : thick) / 2,
          minZ: pz - (d.axis === 'z' ? span : thick) / 2,
          maxZ: pz + (d.axis === 'z' ? span : thick) / 2,
          minY: py - high / 2,
          topY: py + high / 2,
          surface: 'concrete',
          arch: true,
        });
      }
    }

    let hasCliffEdgeHere = false;
    for (const edge of exposedEdges) {
      if (edge.wantsRail) {
        const full = edge.dx ? sz : sx;
        const ex = x + edge.dx * (sx / 2 - 0.045);
        const ez = z + edge.dz * (sz / 2 - 0.045);
        rail(ex, top + 0.94, ez, edge.dx ? 0.06 : full, 0.06, edge.dz ? 0.06 : full);
        rail(ex, top + 0.48, ez, edge.dx ? 0.045 : full, 0.045, edge.dz ? 0.045 : full);
        for (const side of [-1, 1]) {
          rail(
            ex + (edge.dz ? side * (full / 2 - 0.045) : 0),
            top + 0.47,
            ez + (edge.dx ? side * (full / 2 - 0.045) : 0),
            0.08,
            0.94,
            0.08
          );
        }
      } else if (edge.isCliffFace) {
        hasCliffEdgeHere = true;
        const beamRoll = hash3i(gx * 11 + edge.dx, tier * 73 + salt, gz * 11 + edge.dz, worldSeed + 7411);
        const jut = 0.55 + beamRoll * 0.55;
        const bx = x + edge.dx * (sx / 2 + jut * 0.35);
        const bz = z + edge.dz * (sz / 2 + jut * 0.35);
        chunk.bridgeSupports.push({
          x: bx,
          y: top - 0.22 - beamRoll * 0.1,
          z: bz,
          sx: edge.dx ? jut : 0.12,
          sy: 0.1,
          sz: edge.dz ? jut : 0.12,
          rotX: edge.dz ? edge.dz * 0.18 : 0,
          rotZ: edge.dx ? -edge.dx * 0.18 : 0,
        });
        if (beamRoll > 0.42) {
          chunk.bridgeParts.push({
            x: x + edge.dx * (sx / 2 + 0.26),
            y: top - 0.04,
            z: z + edge.dz * (sz / 2 + 0.26),
            sx: edge.dx ? 0.78 : 0.32,
            sy: 0.07,
            sz: edge.dz ? 0.78 : 0.32,
          });
        }
      }
      if (desol >= 0.24 && desol <= 0.76 && rand(5953 + salt + edge.dx * 3 + edge.dz * 7) > 0.78) {
        const rx = x + edge.dx * (sx / 2);
        const rz = z + edge.dz * (sz / 2);
        chunk.rootTendrils.push({
          x: rx,
          y: top - 0.35,
          z: rz,
          len: 1.2 + rand(5963 + salt) * 1.4,
          thick: 0.06 + rand(5971 + salt) * 0.05,
          rotX: (rand(5981 + salt) - 0.5) * 0.7,
          rotY: rand(5987 + salt) * Math.PI,
          rotZ: (rand(5993 + salt) - 0.5) * 0.7,
        });
      }
    }

    if (
      plan.spawn &&
      !d.bridge &&
      tier === 0 &&
      gx === -2 &&
      gz === -2 &&
      Math.abs(d.y) < 0.001 &&
      !params.isAlternateAbyssRealm
    ) {
      addBookStep(wx, top, wz, 7, 5699, true);
    }

    let placedFloorProp = false;
    const safeForProp =
      !d.bridge &&
      free &&
      !plan.spawn &&
      !hasFlightHere &&
      !hasAdjFlight &&
      !hasDoorHere &&
      itemY === undefined &&
      !plan.rooms.some((r) => r.table && Math.abs(r.y - d.y) < 0.001);
    if (safeForProp) {
      const isAncient = d.special === 'ancient_vault';
      const isEntranceDemo = Boolean(d.entranceHall && (hasAdjBridge || (adjWallDir && rand(5701 + salt) > 0.72)));
      const nearWallSpot = Boolean(adjWallDir && rand(5717 + salt) > (isAncient ? 0.68 : 0.85));
      const nearLeapSpot = Boolean((hasCliffEdgeHere || hasAdjBridge) && rand(5723 + salt) > 0.64);
      if (isEntranceDemo || nearWallSpot || nearLeapSpot) {
        const offX = adjWallDir ? adjWallDir[0] * 0.38 : (rand(5731 + salt) - 0.5) * 0.45;
        const offZ = adjWallDir ? adjWallDir[1] * 0.38 : (rand(5737 + salt) - 0.5) * 0.45;
        const layers = 6 + Math.floor(rand(5741 + salt) * 3);
        addBookStep(wx + offX, top, wz + offZ, layers, 5743 + salt, isAncient);
        placedFloorProp = true;
      }
    }

    if (safeForProp && !placedFloorProp && !hasRoomHere) {
      if (d.special === 'ancient_vault' && d.blockCenter) {
        addReadingTable(wx, top, wz, 5801 + salt, true);
        const span = ANCIENT_LORE_RANGE[1] - ANCIENT_LORE_RANGE[0];
        const loreIdx = ANCIENT_LORE_RANGE[0] + (Math.floor(rand(5813 + salt) * span) % span);
        const [codeText, subText] = PLAQUE_INSCRIPTIONS[loreIdx];
        chunk.plaques.push({
          noteId: `${worldSeed}:${tier}:${gx}:${gz}:${salt}:av`,
          loreIdx,
          x: wx + 0.12,
          y: top + 0.85,
          z: wz + 0.26,
          rotY: rand(5821 + salt) * Math.PI * 2,
          variant: 0,
          codeText,
          subText,
        });
        placedFloorProp = true;
      } else if (d.special !== 'anomaly_room' && rand(5783 + salt) > 0.978) {
        addReadingTable(wx, top, wz, 5791 + salt, false);
        placedFloorProp = true;
      }
    }

    if (!d.bridge && free && !plan.spawn && !placedFloorProp) {
      const lampThresh = hasCliffEdgeHere ? 0.8 : d.special === 'ancient_vault' ? 0.89 : 0.955;
      if (rand(5231 + salt) > lampThresh) {
        chunk.lamps.push({
          x: wx,
          y: top,
          z: wz,
          intensity: concrete ? 3.6 : hasCliffEdgeHere ? 5.0 : 4.6,
          unstable: false,
          phase: rand(5239 + salt) * 20,
          coldConcrete: concrete,
        });
      }
    }

    if (
      !d.bridge &&
      free &&
      !plan.spawn &&
      !placedFloorProp &&
      rand(5521 + salt) > (d.special === 'ancient_vault' ? 0.76 : 0.958)
    ) {
      const isAncient = d.special === 'ancient_vault';
      const count = (isAncient ? 6 : 4) + Math.floor(rand(5527 + salt) * 5);
      for (let i = 0; i < count; i++) {
        const angle = rand(5531 + i + salt) * Math.PI * 2;
        const radius = 0.18 + rand(5563 + i + salt) * 0.68;
        const col = concrete
          ? 6 + (i % 2)
          : isAncient
          ? i % 2 === 0
            ? 8
            : 9
          : Math.floor(rand(5639 + i) * 6);
        chunk.bookStacks.push({
          x: wx + Math.cos(angle) * radius,
          y: top + 0.04 + (i % 3) * 0.074,
          z: wz + Math.sin(angle) * radius,
          rotY: rand(5591 + i) * Math.PI,
          rotZ: 0,
          scale: 0.85 + rand(5617 + i) * 0.52,
          colorIdx: col,
        });
      }
      const pageCount = isAncient ? 4 : 2;
      for (let i = 0; i < pageCount; i++) {
        chunk.pages.push({
          x: wx + (rand(5651 + i) - 0.5) * 1.6,
          y: top + 0.012,
          z: wz + (rand(5669 + i) - 0.5) * 1.6,
          rotY: rand(5683 + i) * Math.PI * 2,
        });
      }
    }

    if (concrete && !d.bridge && free && !plan.spawn && rand(5279 + salt) > 0.992) {
      const upper = plan.decks
        .filter((q) => !q.bridge && q.y > d.y + 3 && q.y < d.y + 11)
        .sort((a, b) => a.y - b.y)[0];
      if (upper) {
        const source = base + upper.y - 0.42;
        chunk.sandStreams.push({
          x: wx,
          y: (top + source) / 2,
          z: wz,
          width: 0.42,
          height: source - top,
          rotY: 0,
          phase: rand(5281 + salt) * 10,
        });
        chunk.sandDrifts.push({ x: wx, y: top - 0.02, z: wz, sx: 0.84, sy: 0.26, sz: 0.84, rotY: 0 });
      }
    }

    if (
      !d.bridge &&
      free &&
      !plan.spawn &&
      !placedFloorProp &&
      (hasCliffEdgeHere ? rand(5261 + salt) > 0.965 : rand(5261 + salt) > 0.995)
    ) {
      const loreIdx = hasCliffEdgeHere
        ? PRECIPICE_LORE_INDEX
        : Math.floor(rand(5267 + salt) * PLAQUE_INSCRIPTIONS.length) % PLAQUE_INSCRIPTIONS.length;
      const [codeText, subText] = PLAQUE_INSCRIPTIONS[loreIdx];
      chunk.plaques.push({
        noteId: `${worldSeed}:${tier}:${gx}:${gz}:${salt}`,
        loreIdx,
        x: wx,
        y: top,
        z: wz,
        rotY: rand(5273 + salt) * Math.PI * 2,
        variant: concrete ? 2 : loreIdx % plaqueVariantCount,
        codeText,
        subText,
      });
    }
  }

  for (const room of plan.rooms) {
    const top = base + room.y;
    if (!plan.decks.some((d) => Math.abs(d.y - room.y) < 0.001)) continue;
    const roomSalt = Math.round(room.y * 4);
    if (room.role === 'door') {
      const ux = room.axis === 'x' ? 0 : 1;
      const uz = room.axis === 'x' ? 1 : 0;
      const thick = 0.15;
      const segments = 6;
      for (let i = 0; i < segments; i++) {
        const a = Math.PI - (i * Math.PI) / segments;
        const b = Math.PI - ((i + 1) * Math.PI) / segments;
        const p1 = 0.98 * Math.cos(a);
        const p2 = 0.98 * Math.cos(b);
        const y1 = 2.65 + 0.88 * Math.sin(a);
        const y2 = 2.65 + 0.88 * Math.sin(b);
        const du = p2 - p1;
        const dy = y2 - y1;
        const length = Math.hypot(du, dy);
        const angle = Math.atan2(dy, du);
        const px = wx + (ux * (p1 + p2)) / 2;
        const pz = wz + (uz * (p1 + p2)) / 2;
        const py = top + (y1 + y2) / 2;
        const span = Math.abs(Math.cos(angle)) * length + Math.abs(Math.sin(angle)) * thick;
        const high = Math.abs(Math.sin(angle)) * length + Math.abs(Math.cos(angle)) * thick;
        chunk.bridgeSupports.push({
          x: px,
          y: py,
          z: pz,
          sx: ux ? length : thick,
          sy: thick,
          sz: uz ? length : thick,
          rotX: uz ? -angle : 0,
          rotZ: ux ? angle : 0,
        });
        chunk.colliders.push({
          minX: px - (ux ? span : thick) / 2,
          maxX: px + (ux ? span : thick) / 2,
          minZ: pz - (uz ? span : thick) / 2,
          maxZ: pz + (uz ? span : thick) / 2,
          minY: py - high / 2,
          topY: py + high / 2,
          surface: 'wood',
          arch: true,
        });
      }
    }
    if (room.table && !plan.shelves.some((s) => s.y <= room.y + 0.01 && s.y + s.height > room.y + 0.01)) {
      const isAncient = room.special === 'ancient_vault';
      addReadingTable(wx, top, wz, 5420 + roomSalt, isAncient);
      if (isAncient || room.special === 'anomaly_room') {
        const range = isAncient ? ANCIENT_LORE_RANGE : ANOMALY_LORE_RANGE;
        const span = Math.max(1, range[1] - range[0]);
        const loreIdx = range[0] + (Math.floor(rand(5461 + roomSalt) * span) % span);
        const [codeText, subText] = PLAQUE_INSCRIPTIONS[loreIdx];
        chunk.plaques.push({
          noteId: `${worldSeed}:${tier}:${gx}:${gz}:${roomSalt}:rm`,
          loreIdx,
          x: wx + 0.14,
          y: top + 0.85,
          z: wz + 0.24,
          rotY: rand(5471 + roomSalt) * Math.PI * 2,
          variant: concrete ? 2 : 0,
          codeText,
          subText,
        });
      }
    }
    if (room.special === 'anomaly_room' && room.center) {
      chunk.anomalyChambers.push({
        id: `${tier}:${gx}:${gz}:${roomSalt}`,
        cx: wx,
        cy: top,
        cz: wz,
        roofY: top + (room.blockHeight ?? 6.5),
        kind: room.anomalyKind ?? 'vortex',
        isConcrete: concrete,
        phase: rand(5903 + roomSalt) * 12,
      });
      for (let i = 0; i < 4; i++) {
        const ang = i * (Math.PI / 2) + rand(5911 + i + roomSalt) * 0.7;
        chunk.bridgeSupports.push({
          x: wx + Math.cos(ang) * 1.35,
          y: top + 2.2 + i * 0.65,
          z: wz + Math.sin(ang) * 1.35,
          sx: 0.75,
          sy: 0.08,
          sz: 0.24,
          rotX: (rand(5923 + i) - 0.5) * 0.45,
          rotZ: (rand(5931 + i) - 0.5) * 0.45,
        });
      }
      for (let i = 0; i < 5; i++) {
        chunk.pages.push({
          x: wx + (rand(5941 + i) - 0.5) * 1.8,
          y: top + 0.012,
          z: wz + (rand(5947 + i) - 0.5) * 1.8,
          rotY: rand(5951 + i) * Math.PI * 2,
        });
      }
    }
    if (
      room.special === 'ancient_vault' &&
      room.center &&
      !room.table &&
      !plan.shelves.some((s) => s.y <= room.y + 0.01 && s.y + s.height > room.y + 0.01)
    ) {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + rand(5861 + i) * 0.4;
        const r = 0.55 + (i % 2) * 0.28;
        chunk.bookStacks.push({
          x: wx + Math.cos(a) * r,
          y: top + 0.04 + (i % 3) * 0.074,
          z: wz + Math.sin(a) * r,
          rotY: a + 0.4,
          rotZ: 0,
          scale: 1.15,
          colorIdx: i % 2 === 0 ? 8 : 9,
        });
      }
      chunk.lamps.push({
        x: wx,
        y: top,
        z: wz,
        intensity: concrete ? 4.2 : 5.6,
        unstable: false,
        phase: rand(5879 + roomSalt) * 20,
        coldConcrete: concrete,
      });
    }
  }

  for (const shelf of plan.shelves) {
    const bottom = base + shelf.y;
    const top = bottom + shelf.height;
    // If two shelves overlap vertically in the same cell, inset the overlapping visual box slightly
    // to eliminate Z-fighting (Screen 6 fix!) while preserving every physical collider & cellKey.
    const overlapsExisting = chunk.shelfBoxes.some(
      (o) =>
        Math.abs(o.x - wx) < 0.2 &&
        Math.abs(o.z - wz) < 0.2 &&
        o.y + o.sy * 0.5 > bottom + 0.08 &&
        o.y - o.sy * 0.5 < top - 0.08
    );
    const visualInset = overlapsExisting ? 0.04 : 0;
    const cellKey = shelf.keyed ? key : undefined;
    const core = concrete && !!shelf.structural && (shelf.solid || rand(5867) > 0.46);
    chunk.shelfBoxes.push({
      cellKey,
      slab: core,
      structuralCore: core,
      x: wx,
      y: (bottom + top) / 2,
      z: wz,
      sx: GRID_PITCH - visualInset,
      sy: shelf.height,
      sz: GRID_PITCH - visualInset,
      topY: top,
      tiltX: 0,
      tiltZ: 0,
      seedU: rand(5293) * 5,
      tint: 0.9,
      hasCornice: !shelf.structural && !overlapsExisting,
      isConcrete: concrete,
    });
    chunk.colliders.push({
      minX: wx - half,
      maxX: wx + half,
      minZ: wz - half,
      maxZ: wz + half,
      minY: bottom,
      topY: top,
      surface: concrete ? 'concrete' : 'wood',
      cellKey,
      canTip: shelf.tip,
      tipDirX: 0,
      tipDirZ: 1,
      tipRisk: 0.08,
      isConcrete: concrete,
    });
    if (shelf.structural && rand(5503 + Math.round(shelf.y * 4)) > 0.91) {
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = architectureCell(gx + dx, gz + dz, tier, worldSeed);
        const deck = n.decks.find((d) => !d.bridge && base + d.y >= bottom && base + d.y + 2.4 < top);
        if (!deck || n.shelves.some((s) => s.y < deck.y + 2.4 && s.y + s.height > deck.y + 0.1)) continue;
        const ly = base + deck.y + 2.1;
        const lx = wx + dx * (half + 0.18);
        const lz = wz + dz * (half + 0.18);
        // Wall-mounted sconce light (fixture: 'none' so no green desk lamp floats in mid-air!)
        chunk.lamps.push({
          x: lx,
          y: ly,
          z: lz,
          intensity: concrete ? 5.2 : 7,
          unstable: false,
          phase: rand(5519) * 20,
          coldConcrete: concrete,
          fixture: 'none',
        });
        chunk.bridgeSupports.push({
          x: wx + dx * (half + 0.08),
          y: ly - 0.08,
          z: wz + dz * (half + 0.08),
          sx: dx ? 0.35 : 0.18,
          sy: 0.14,
          sz: dz ? 0.35 : 0.18,
        });
        chunk.landmarkParts.push({
          kind: 'emissive_warm',
          x: wx + dx * (half + 0.14),
          y: ly + 0.04,
          z: wz + dz * (half + 0.14),
          sx: 0.16,
          sy: 0.14,
          sz: 0.16,
          color: concrete ? 0xd2e4ef : 0xf0c988,
        });
        break;
      }
    }
  }

  for (const flight of plan.flights) {
    if (flight.along === 2) {
      const rise = flight.rise;
      const run = 6 * CELL_PITCH;
      const length = Math.hypot(run, rise);
      const angle = Math.atan2(rise, run) * flight.direction;
      for (const side of [-1, 1]) {
        chunk.bridgeSupports.push({
          x: wx + (flight.axis === 'x' ? CELL_PITCH / 2 : side * 0.79),
          y: base + flight.y + rise / 2 - 0.22,
          z: wz + (flight.axis === 'z' ? CELL_PITCH / 2 : side * 0.79),
          sx: flight.axis === 'x' ? length : 0.12,
          sy: 0.22,
          sz: flight.axis === 'z' ? length : 0.12,
          rotX: flight.axis === 'z' ? -angle : 0,
          rotZ: flight.axis === 'x' ? angle : 0,
        });
      }
    }
    for (let n = 0; n < 3; n++) {
      const index = flight.direction === 1 ? flight.along * 3 + n + 1 : (5 - flight.along) * 3 + (2 - n) + 1;
      if (flight.broken && (index === flight.gapStart || index === flight.gapStart + 1)) continue;
      const top = base + flight.y + (index * flight.rise) / 18;
      const offset = ((n - 1) * CELL_PITCH) / 3;
      addSlab(
        wx + (flight.axis === 'x' ? offset : 0),
        wz + (flight.axis === 'z' ? offset : 0),
        flight.axis === 'x' ? CELL_PITCH / 3 : 1.78,
        flight.axis === 'z' ? CELL_PITCH / 3 : 1.78,
        top,
        0.18
      );
    }
  }
}

export function buildChunkData(
  cx: number,
  cz: number,
  tier: number,
  params: ChunkBuildParams,
  lod = 1
): ChunkData {
  const chunk: ChunkData = {
    cx,
    cz,
    tier,
    key: `${cx},${cz},${tier}`,
    lod,
    colliders: [],
    colliderMinY: Infinity,
    colliderMaxY: -Infinity,
    shelfBoxes: [],
    bridgeParts: [],
    bridgeSupports: [],
    anomalyChambers: [],
    sandDrifts: [],
    sandStreams: [],
    rootTendrils: [],
    lamps: [],
    bookStacks: [],
    pages: [],
    plaques: [],
    landmarkParts: [],
    waterVolumes: [],
    landmarkAnchors: [],
    portalDoors: [],
    elevators: [],
    biomeTransitions: [],
    biomeAnomalies: [],
  };

  const startGX = cx * CHUNK_CELLS;
  const startGZ = cz * CHUNK_CELLS;
  const theme: WorldBiomeTheme = params.worldTheme ?? 'archive';

  // === LOD 0 и LOD 1: всегда строим коллайдеры + полки (физика должна быть готова мгновенно) ===
  if (theme !== 'archive') {
    buildDedicatedBiomeChunk(
      chunk,
      theme,
      cx,
      cz,
      tier,
      params.worldSeed,
      params.stairwellVariant ?? 'ruined_overgrown'
    );
  } else {
    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      for (let lz = 0; lz < CHUNK_CELLS; lz++) {
        const gx = startGX + lx;
        const gz = startGZ + lz;
        appendArchitectureCell(chunk, gx, gz, tier, params);
      }
    }
  }

  // Intro plaque только для стартового чанка (LOD 1, так как это декорация)
  if (cx === 0 && cz === 0 && tier === 0 && !params.isAlternateAbyssRealm && lod >= 1) {
    const introLoreIdx = INTRO_LORE_INDEX;
    const [codeText, subText] = PLAQUE_INSCRIPTIONS[introLoreIdx];
    chunk.plaques.push({
      noteId: `${params.worldSeed}:balcony:intro`,
      loreIdx: introLoreIdx,
      x: 1.42,
      y: 0.0,
      z: 0.92,
      rotY: -0.35,
      variant: 0,
      codeText,
      subText,
    });
  }

  if (lod >= 1) {
    // === LOD 1: полная деталь (лампы, плакаты,ランドмарки, аномалии, переходы и т.д.) ===
    // Subtle archive parkour wall-markers & hidden cross-biome transitions deep inside Archive
    if (params.worldSeed !== 1337 && Math.abs(cx) + Math.abs(cz) >= 3) {
      const hTr = hash3i(cx, tier, cz, params.worldSeed + 9377);
      const midX = (cx + 0.5) * CHUNK_CELLS * GRID_PITCH;
      const midZ = (cz + 0.5) * CHUNK_CELLS * GRID_PITCH;
      const base = tier * TIER_STRIDE;

      // Subtle faded chalk parkour hint on one tall shelf wall when a gap sits nearby
      if (hTr > 0.72 && chunk.shelfBoxes.length > 0) {
        const sb = chunk.shelfBoxes[Math.floor(hTr * 1000) % chunk.shelfBoxes.length];
        if (sb && !sb.slab && sb.sy >= 3.2) {
          chunk.landmarkParts.push({
            kind: 'parkour_hint_archive',
            x: sb.x + sb.sx * 0.5 + 0.025,
            y: sb.topY - 1.25,
            z: sb.z,
            sx: 0.02,
            sy: 1.15,
            sz: Math.min(2.2, sb.sz * 0.85),
          });
        }
      }

      // NEW Archive Parkour Mezzanines & Hard-to-Reach Secret: "Suspended Obsidian Scriptorium" (+9.2m)!
      if (hTr > 0.81 && hTr <= 0.88) {
        // Elevated wooden reading sky-bridge (+6.4m) with springboard lectern & wallrun panel for vertical Archive parkour!
        const by = base + 6.4;
        chunk.landmarkParts.push(
          { kind: 'prop_accent', x: midX, y: by - 0.18, z: midZ, sx: 6.4, sy: 0.36, sz: 2.8, color: 0x4b3320 },
          { kind: 'prop_accent', x: midX - 2.6, y: by + 0.34, z: midZ, sx: 1.1, sy: 0.68, sz: 1.2, color: 0x614228 },
          { kind: 'parkour_hint_archive', x: midX - 2.02, y: by + 0.34, z: midZ, sx: 0.03, sy: 0.56, sz: 0.95 },
          { kind: 'prop_accent', x: midX + 3.4, y: by + 1.4, z: midZ, sx: 0.32, sy: 3.4, sz: 5.4, color: 0x3e2a1b },
          { kind: 'parkour_hint_archive', x: midX + 3.21, y: by + 1.25, z: midZ, sx: 0.03, sy: 1.15, sz: 4.2 }
        );
        chunk.colliders.push(
          { minX: midX - 3.2, maxX: midX + 3.2, minZ: midZ - 1.4, maxZ: midZ + 1.4, minY: by - 0.36, topY: by, surface: 'wood' },
          { minX: midX - 3.15, maxX: midX - 2.05, minZ: midZ - 0.6, maxZ: midZ + 0.6, minY: by, topY: by + 0.68, surface: 'wood' },
          { minX: midX + 3.24, maxX: midX + 3.56, minZ: midZ - 2.7, maxZ: midZ + 2.7, minY: by - 0.3, topY: by + 3.1, surface: 'wood' }
        );
        chunk.landmarkAnchors.push({ x: midX, y: by + 1.2, z: midZ, kind: 'archive_sky_scriptorium', labelRu: 'Подвесная галерея чтеца' });
      } else if (hTr > 0.875 && hTr <= 0.94) {
        // 4 RARE, DISTINCT, HARD-TO-REACH ARCHIVE SECRETS (~1.6% each — ZERO generic spheres, 100% pure Library!)
        const secPick = Math.abs(cx * 11 + cz * 17 + tier * 5) % 4;
        if (secPick === 0) {
          // ARCHIVE SECRET #1: "Подвесной Читальный Хор" (+9.2m) — Book Vortex Anomaly!
          const midLedgeY = base + 5.8;
          const secY = base + 9.2;
          chunk.landmarkParts.push(
            { kind: 'prop_accent', x: midX - 4.4, y: midLedgeY - 0.18, z: midZ + 2.8, sx: 3.0, sy: 0.36, sz: 3.0, color: 0x4c3421 },
            { kind: 'prop_accent', x: midX - 3.8, y: midLedgeY + 0.34, z: midZ + 1.8, sx: 1.1, sy: 0.68, sz: 1.1, color: 0x62452a },
            { kind: 'prop_accent', x: midX - 5.6, y: base + 8.4, z: midZ - 0.6, sx: 0.36, sy: 6.2, sz: 7.4, color: 0x3b2718 },
            { kind: 'parkour_hint_archive', x: midX - 5.39, y: base + 7.9, z: midZ - 0.6, sx: 0.03, sy: 1.25, sz: 5.2 },
            // Suspended oak choir gallery & central reader's lectern
            { kind: 'prop_accent', x: midX, y: secY - 0.22, z: midZ - 1.2, sx: 6.8, sy: 0.44, sz: 6.8, color: 0x462f1d },
            { kind: 'prop_accent', x: midX - 3.0, y: secY + 1.9, z: midZ - 4.2, sx: 0.42, sy: 3.8, sz: 0.42, color: 0x362315 },
            { kind: 'prop_accent', x: midX + 3.0, y: secY + 1.9, z: midZ - 4.2, sx: 0.42, sy: 3.8, sz: 0.42, color: 0x362315 },
            { kind: 'prop_accent', x: midX - 3.0, y: secY + 1.9, z: midZ + 1.8, sx: 0.42, sy: 3.8, sz: 0.42, color: 0x362315 },
            { kind: 'prop_accent', x: midX + 3.0, y: secY + 1.9, z: midZ + 1.8, sx: 0.42, sy: 3.8, sz: 0.42, color: 0x362315 },
            { kind: 'prop_accent', x: midX, y: secY + 0.62, z: midZ - 1.2, sx: 0.72, sy: 1.24, sz: 0.56, color: 0x5c3a1f }
          );
          chunk.colliders.push(
            { minX: midX - 5.9, maxX: midX - 2.9, minZ: midZ + 1.3, maxZ: midZ + 4.3, minY: midLedgeY - 0.36, topY: midLedgeY, surface: 'wood' },
            { minX: midX - 4.35, maxX: midX - 3.25, minZ: midZ + 1.25, maxZ: midZ + 2.35, minY: midLedgeY, topY: midLedgeY + 0.68, surface: 'wood' },
            { minX: midX - 5.78, maxX: midX - 5.42, minZ: midZ - 4.3, maxZ: midZ + 3.1, minY: base + 5.3, topY: base + 11.5, surface: 'wood' },
            { minX: midX - 3.4, maxX: midX + 3.4, minZ: midZ - 4.6, maxZ: midZ + 2.2, minY: secY - 0.44, topY: secY, surface: 'wood' },
            { minX: midX - 0.36, maxX: midX + 0.36, minZ: midZ - 1.48, maxZ: midZ - 0.92, minY: secY, topY: secY + 1.24, surface: 'wood' }
          );
          chunk.biomeAnomalies.push({
            id: `anom_arch_vortex_${cx}_${cz}_${tier}`,
            kind: 'archive_book_vortex',
            x: midX,
            y: secY + 1.9,
            z: midZ - 1.2,
            radius: 4.8,
            seed: cx * 31 + cz * 17,
            labelRu: 'Книжный Вихрь',
          });
          chunk.plaques.push({
            x: midX,
            y: secY + 0.04,
            z: midZ + 1.1,
            rotY: 0,
            variant: 0,
            codeText: 'СЕКРЕТ АРХИВА · ЧИТАЛЬНЫЙ ХОР',
            subText: 'Тома здесь читают сами себя. Если прислушаться к шёпоту страниц — слышно, как переворачивается чужой сон.',
            noteId: `secret_archive_scriptorium_${cx}_${cz}_${tier}`,
            loreIdx: 21,
          });
          chunk.lamps.push({ x: midX, y: secY + 3.2, z: midZ - 1.2, intensity: 5.4, unstable: false, phase: hTr * 14, fixture: 'none' });
          chunk.landmarkAnchors.push({ x: midX, y: secY + 1.5, z: midZ - 1.2, kind: 'secret_archive_scriptorium', labelRu: 'Подвесной Читальный Хор' });
        } else if (secPick === 1) {
          // ARCHIVE SECRET #2: "Забытый Картотечный Шпиль" (+8.4m) — Living Breathing Drawer Catalog!
          const secY = base + 8.4;
          chunk.landmarkParts.push(
            // Stepping-stone giant pulled-out catalog drawers climbing up to the spire (+4.2, +6.2, +8.4m)
            { kind: 'prop_accent', x: midX + 4.2, y: base + 4.2, z: midZ + 3.4, sx: 2.2, sy: 0.42, sz: 2.0, color: 0x5c3e24 },
            { kind: 'prop_accent', x: midX + 3.6, y: base + 6.2, z: midZ + 0.8, sx: 2.2, sy: 0.42, sz: 2.0, color: 0x543820 },
            { kind: 'prop_accent', x: midX + 3.4, y: base + 6.72, z: midZ + 0.4, sx: 1.0, sy: 0.64, sz: 1.0, color: 0x6b4a2b },
            { kind: 'parkour_hint_archive', x: midX + 3.4, y: base + 6.72, z: midZ + 0.94, sx: 0.82, sy: 0.44, sz: 0.03 },
            // Main Catalog Spire balcony (+8.4m)
            { kind: 'prop_accent', x: midX - 0.6, y: secY - 0.22, z: midZ - 1.6, sx: 6.4, sy: 0.44, sz: 6.4, color: 0x452d1a },
            { kind: 'prop_accent', x: midX - 0.6, y: secY + 2.2, z: midZ - 1.6, sx: 1.55, sy: 4.4, sz: 1.55, color: 0x3b2616 }
          );
          chunk.colliders.push(
            { minX: midX + 3.1, maxX: midX + 5.3, minZ: midZ + 2.4, maxZ: midZ + 4.4, minY: base + 3.99, topY: base + 4.41, surface: 'wood' },
            { minX: midX + 2.5, maxX: midX + 4.7, minZ: midZ - 0.2, maxZ: midZ + 1.8, minY: base + 5.99, topY: base + 6.41, surface: 'wood' },
            { minX: midX + 2.9, maxX: midX + 3.9, minZ: midZ - 0.1, maxZ: midZ + 0.9, minY: base + 6.4, topY: base + 7.04, surface: 'wood' },
            { minX: midX - 3.8, maxX: midX + 2.6, minZ: midZ - 4.8, maxZ: midZ + 1.6, minY: secY - 0.44, topY: secY, surface: 'wood' },
            { minX: midX - 1.38, maxX: midX + 0.18, minZ: midZ - 2.38, maxZ: midZ - 0.82, minY: secY, topY: secY + 4.4, surface: 'wood' }
          );
          chunk.biomeAnomalies.push({
            id: `anom_arch_catalog_${cx}_${cz}_${tier}`,
            kind: 'archive_living_catalog',
            x: midX - 0.6,
            y: secY + 2.2,
            z: midZ - 1.6,
            radius: 4.6,
            seed: cx * 23 + cz * 41,
            labelRu: 'Живой Картотечный Шпиль',
          });
          chunk.plaques.push({
            x: midX - 0.6,
            y: secY + 0.04,
            z: midZ + 0.8,
            rotY: 0,
            variant: 1,
            codeText: 'СЕКРЕТ АРХИВА · КАРТОТЕЧНЫЙ ШПИЛЬ',
            subText: 'Ящики дышат и выдвигаются сами. На каждой карточке — имя человека, который ещё не проснулся.',
            noteId: `secret_archive_card_spire_${cx}_${cz}_${tier}`,
            loreIdx: 22,
          });
          chunk.lamps.push({ x: midX - 0.6, y: secY + 4.0, z: midZ - 1.6, intensity: 5.0, unstable: true, phase: hTr * 19, fixture: 'none' });
          chunk.landmarkAnchors.push({ x: midX - 0.6, y: secY + 1.5, z: midZ - 1.6, kind: 'secret_archive_card_spire', labelRu: 'Забытый Картотечный Шпиль' });
        } else if (secPick === 2) {
          // ARCHIVE SECRET #3: "Скрипторий Застывших Часов" (+7.2m) — 3-Axis Brass Armillary Chronometer!
          const secY = base + 7.2;
          chunk.landmarkParts.push(
            // Low overhead timber beam (1.40m clean slide clearance) gating the hidden bridge approach!
            { kind: 'prop_accent', x: midX, y: secY - 0.22, z: midZ + 3.2, sx: 3.4, sy: 0.44, sz: 4.2, color: 0x4b321e },
            { kind: 'prop_accent', x: midX, y: secY + 2.25, z: midZ + 2.6, sx: 3.6, sy: 1.70, sz: 0.85, color: 0x352213 },
            { kind: 'parkour_hint_archive', x: midX, y: secY + 1.62, z: midZ + 3.05, sx: 2.2, sy: 0.42, sz: 0.03 },
            // Octagonal enclosed oak chronometer vault
            { kind: 'prop_accent', x: midX, y: secY - 0.22, z: midZ - 1.8, sx: 7.2, sy: 0.44, sz: 6.4, color: 0x422b19 },
            { kind: 'prop_accent', x: midX - 3.4, y: secY + 2.1, z: midZ - 1.8, sx: 0.36, sy: 4.2, sz: 6.2, color: 0x332012 },
            { kind: 'prop_accent', x: midX + 3.4, y: secY + 2.1, z: midZ - 1.8, sx: 0.36, sy: 4.2, sz: 6.2, color: 0x332012 },
            { kind: 'prop_accent', x: midX, y: secY + 0.38, z: midZ - 1.8, sx: 1.5, sy: 0.76, sz: 1.5, color: 0x523920 }
          );
          chunk.colliders.push(
            { minX: midX - 1.7, maxX: midX + 1.7, minZ: midZ + 1.1, maxZ: midZ + 5.3, minY: secY - 0.44, topY: secY, surface: 'wood' },
            { minX: midX - 1.8, maxX: midX + 1.8, minZ: midZ + 2.18, maxZ: midZ + 3.02, minY: secY + 1.40, topY: secY + 3.10, surface: 'wood' },
            { minX: midX - 3.6, maxX: midX + 3.6, minZ: midZ - 5.0, maxZ: midZ + 1.4, minY: secY - 0.44, topY: secY, surface: 'wood' },
            { minX: midX - 3.58, maxX: midX - 3.22, minZ: midZ - 4.9, maxZ: midZ + 1.3, minY: secY, topY: secY + 4.2, surface: 'wood' },
            { minX: midX + 3.22, maxX: midX + 3.58, minZ: midZ - 4.9, maxZ: midZ + 1.3, minY: secY, topY: secY + 4.2, surface: 'wood' },
            { minX: midX - 0.75, maxX: midX + 0.75, minZ: midZ - 2.55, maxZ: midZ - 1.05, minY: secY, topY: secY + 0.76, surface: 'stone' }
          );
          chunk.biomeAnomalies.push({
            id: `anom_arch_armillary_${cx}_${cz}_${tier}`,
            kind: 'archive_armillary_clock',
            x: midX,
            y: secY + 2.3,
            z: midZ - 1.8,
            radius: 5.2,
            seed: cx * 19 + cz * 37,
            labelRu: 'Армиллярный Хронометр',
          });
          chunk.plaques.push({
            x: midX + 1.9,
            y: secY + 0.04,
            z: midZ - 0.4,
            rotY: -0.4,
            variant: 2,
            codeText: 'СЕКРЕТ АРХИВА · ЗАСТЫВШИЕ ЧАСЫ',
            subText: 'Три латунных кольца считают секунды, которые выпали из календарного года. Внутри них воздух гуще мёда.',
            noteId: `secret_archive_frozen_clock_${cx}_${cz}_${tier}`,
            loreIdx: 23,
          });
          chunk.lamps.push({ x: midX, y: secY + 3.8, z: midZ - 1.8, intensity: 5.2, unstable: false, phase: hTr * 9, fixture: 'none' });
          chunk.landmarkAnchors.push({ x: midX, y: secY + 1.5, z: midZ - 1.8, kind: 'secret_archive_frozen_clock', labelRu: 'Скрипторий Застывших Часов' });
        } else {
          // ARCHIVE SECRET #4: "Зеркальная Читальная Ротонда" (+8.0m) — Mirror Tri-Fold Candelabra Anomaly!
          const secY = base + 8.0;
          chunk.landmarkParts.push(
            // Twin opposite wallrun timber fins leading onto the elevated reading rotunda
            { kind: 'prop_accent', x: midX - 4.2, y: base + 6.4, z: midZ + 2.6, sx: 0.36, sy: 4.8, sz: 5.8, color: 0x3b2718 },
            { kind: 'parkour_hint_archive', x: midX - 3.99, y: base + 6.6, z: midZ + 2.6, sx: 0.03, sy: 1.2, sz: 4.4 },
            { kind: 'prop_accent', x: midX + 4.2, y: base + 7.6, z: midZ - 0.8, sx: 0.36, sy: 4.8, sz: 5.8, color: 0x3b2718 },
            { kind: 'parkour_hint_archive', x: midX + 3.99, y: base + 7.8, z: midZ - 0.8, sx: 0.03, sy: 1.2, sz: 4.4 },
            // Rotunda gallery floor (+8.0m)
            { kind: 'prop_accent', x: midX, y: secY - 0.22, z: midZ - 2.0, sx: 6.8, sy: 0.44, sz: 6.4, color: 0x48311f }
          );
          chunk.colliders.push(
            { minX: midX - 4.38, maxX: midX - 4.02, minZ: midZ - 0.3, maxZ: midZ + 5.5, minY: base + 4.0, topY: base + 8.8, surface: 'wood' },
            { minX: midX + 4.02, maxX: midX + 4.38, minZ: midZ - 3.7, maxZ: midZ + 2.1, minY: base + 5.2, topY: base + 10.0, surface: 'wood' },
            { minX: midX - 3.4, maxX: midX + 3.4, minZ: midZ - 5.2, maxZ: midZ + 1.2, minY: secY - 0.44, topY: secY, surface: 'wood' }
          );
          chunk.biomeAnomalies.push({
            id: `anom_arch_mirror_${cx}_${cz}_${tier}`,
            kind: 'archive_mirror_candelabra',
            x: midX,
            y: secY + 1.8,
            z: midZ - 2.0,
            radius: 4.8,
            seed: cx * 13 + cz * 29,
            labelRu: 'Колонна Отражений',
          });
          chunk.plaques.push({
            x: midX - 2.0,
            y: secY + 0.04,
            z: midZ + 0.2,
            rotY: 0.4,
            variant: 3,
            codeText: 'СЕКРЕТ АРХИВА · ЗЕРКАЛЬНАЯ РОТОНДА',
            subText: 'Тройное зеркало отражает свечи, которых здесь нет. Не пытайтесь пересчитать тени за спиной.',
            noteId: `secret_archive_mirror_rotunda_${cx}_${cz}_${tier}`,
            loreIdx: 24,
          });
          chunk.lamps.push({ x: midX, y: secY + 3.2, z: midZ - 2.0, intensity: 5.0, unstable: true, phase: hTr * 21, fixture: 'none' });
          chunk.landmarkAnchors.push({ x: midX, y: secY + 1.5, z: midZ - 2.0, kind: 'secret_archive_mirror_rotunda', labelRu: 'Зеркальная Ротонда' });
        }
      }

      // Deeply camouflaged cross-biome wooden cabinet recesses hidden in deep Archive shelves (~6% of chunks)
      // 100% Archive wood styling — ZERO jarring green Door #37 or bright neon arches!
      if (hTr > 0.94 && chunk.colliders.length > 0) {
        const floorCol = chunk.colliders.find(
          (c) => !c.railing && c.maxX - c.minX >= 1.6 && c.maxZ - c.minZ >= 1.6 && c.topY >= base - 2 && c.topY <= base + 14
        );
        if (floorCol) {
          const tx = (floorCol.minX + floorCol.maxX) * 0.5;
          const ty = floorCol.topY;
          const tz = (floorCol.minZ + floorCol.maxZ) * 0.5;
          const pick = Math.abs(cx * 7 + cz * 13 + tier) % 3;
          // Recessed dark-oak false bookcase panel blending seamlessly into Archive woodwork
          chunk.landmarkParts.push(
            { kind: 'prop_accent', x: tx - 0.72, y: ty + 1.35, z: tz, sx: 0.24, sy: 2.70, sz: 0.54, color: 0x3b2617 },
            { kind: 'prop_accent', x: tx + 0.72, y: ty + 1.35, z: tz, sx: 0.24, sy: 2.70, sz: 0.54, color: 0x3b2617 },
            { kind: 'prop_accent', x: tx, y: ty + 2.66, z: tz, sx: 1.68, sy: 0.28, sz: 0.54, color: 0x3b2617 },
            { kind: 'prop_accent', x: tx, y: ty + 1.28, z: tz - 0.14, sx: 1.18, sy: 2.46, sz: 0.10, color: 0x4a311e }
          );
          if (pick === 0) {
            chunk.biomeTransitions.push({
              id: `arch_hidden_stairwell_${cx}_${cz}_${tier}`,
              x: tx,
              y: ty + 1.1,
              z: tz + 0.35,
              radius: 1.15,
              targetTheme: 'stairwell',
              style: 'door37',
              labelRu: 'Потайная створка за стеллажом',
            });
          } else if (pick === 1) {
            chunk.biomeTransitions.push({
              id: `arch_to_atrium_${cx}_${cz}_${tier}`,
              x: tx,
              y: ty + 1.1,
              z: tz + 0.35,
              radius: 1.15,
              targetTheme: 'atrium',
              style: 'skylight_shaft',
              labelRu: 'Потайной проход архива',
            });
          } else {
            chunk.biomeTransitions.push({
              id: `arch_to_sluice_${cx}_${cz}_${tier}`,
              x: tx,
              y: ty + 1.1,
              z: tz + 0.35,
              radius: 1.15,
              targetTheme: 'sluice',
              style: 'drain_tunnel',
              labelRu: 'Тёмный шкаф-лаз',
            });
          }
        }
      }
      void midX;
      void midZ;
    }

    // Prevent sand streams (and their paired floor sand drifts) intersecting shelf bodies (Screen 6 fix)
    if (chunk.sandStreams.length > 0 && chunk.shelfBoxes.length > 0) {
      const removedXZ: Array<[number, number]> = [];
      chunk.sandStreams = chunk.sandStreams.filter((st) => {
        const stBot = st.y - st.height * 0.5;
        const stTop = st.y + st.height * 0.5;
        const hitsShelf = chunk.shelfBoxes.some(
          (sb) =>
            Math.abs(sb.x - st.x) < sb.sx * 0.52 &&
            Math.abs(sb.z - st.z) < sb.sz * 0.52 &&
            sb.y + sb.sy * 0.5 > stBot + 0.1 &&
            sb.y - sb.sy * 0.5 < stTop - 0.1
        );
        if (hitsShelf) removedXZ.push([st.x, st.z]);
        return !hitsShelf;
      });
      if (removedXZ.length > 0) {
        chunk.sandDrifts = chunk.sandDrifts.filter(
          (dr) => !removedXZ.some(([rx, rz]) => Math.abs(dr.x - rx) < 0.05 && Math.abs(dr.z - rz) < 0.05)
        );
      }
    }

    // Archive stays 100% authentic Library — ZERO alien chunks from Atrium, Sluices, or Stairwell #37!
  }

  let cMinY = Infinity;
  let cMaxY = -Infinity;
  for (let i = 0; i < chunk.colliders.length; i++) {
    const c = chunk.colliders[i];
    if (c.minY < cMinY) cMinY = c.minY;
    if (c.topY > cMaxY) cMaxY = c.topY;
  }
  chunk.colliderMinY = cMinY;
  chunk.colliderMaxY = cMaxY;

  return chunk;
}
