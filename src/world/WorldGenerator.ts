import * as THREE from 'three';
import { fbm2D, hash2i, hash3i } from '../utils/noise';
import { LibraryTextureSet } from '../graphics/ProceduralTextures';
import { SurfaceMaterial } from '../audio/AudioEngine';
import { PLAQUE_LORE_ENTRIES } from './PlaqueLore';
import { FallingShelfPhysics, FallingShelfSnapshot, StaticBox } from './FallingShelfPhysics';
import { CollapseArea, CollapseEvent, COLLAPSE_AREA_RADIUS, COLLAPSE_WARNING_SECONDS, COLLAPSE_BLOCK_SECONDS } from './MajorCollapse';
import { archiveVoidLedge, atriumBalconyHeight, atriumBridge, isArchiveVoid, isAtriumBlock, isAtriumVoid, isDistrictBoundaryCell, isProgressionGap, isStairBlock, isStairShaftCell, megastructureCell, megastructureCeilingHeight, megastructureFloorY, mezzanineHeight, stairCatwalk, stairGallery, stairRingIndex, STRUCTURE_BLOCK } from './MegastructureLayout';
import type { EyeTrialStage } from './EyeTrialStage';
import { isRecordShelf, type RecordSite } from './RecordPlayerDirector';
import { isEchoShelf, type EchoSite } from './EchoShelfDirector';

export const GRID_PITCH = 2.10;       // 1.10m shelf width + 1.00m chasm = 2.10m
export const SHELF_WIDTH = 1.10;      // Walkable width of bookshelf roof
export const GAP_WIDTH = 1.00;        // Exact 1.00m chasm between shelves
export const CEILING_Y = 16.8;        // Spacious raised coffered ceiling
export const TIER_STRIDE = 30.0;      // Vertical distance between infinite stacked tiers (...-2, -1, 0, +1, +2...)
export const TIER_BOTTOM_OFFSET = -13.2; // Meets lower tier's ceiling: t*30 - 13.2 === (t-1)*30 + 16.8!
export const UPPER_TIER_BOTTOM_Y = TIER_BOTTOM_OFFSET;
export const ABYSS_DEPTH = 38.0;

/** A bounded, turning spine, assembled per row so chunks agree at seams. */
export function mainRouteRow(gz: number, tier: number, seed: number): { minX: number; maxX: number; forwardX: number } | null {
  if (!Number.isSafeInteger(gz) || gz > -1) return null;
  const n = -gz - 1;
  const section = Math.floor(n / 7);
  const center = (index: number): number => {
    if (index <= 0) return 0;
    const sign = index % 2 ? 1 : -1;
    return sign * (2 + Math.floor(hash3i(index, tier, 913, seed + 12379) * 3));
  };
  const current = center(section);
  const previous = n % 7 === 0 ? center(section - 1) : current;
  return { minX: Math.min(current, previous), maxX: Math.max(current, previous), forwardX: current };
}

export function isMainRouteCell(gx: number, gz: number, tier: number, seed: number): boolean {
  const row = mainRouteRow(gz, tier, seed);
  return Boolean(row && gx >= row.minX && gx <= row.maxX);
}

const CHUNK_CELLS = 8;                // 16.8m x 16.8m per chunk
const ACTIVE_RADIUS = 6;              // 13x13 real chunks (~109m radius — ZERO fake horizon mirages!)
const WELL_BLOCK = 40;                // Rare macro-spacing (84m) for hidden inter-tier rifts
const BREACH_HALF_WORLD = 1.95 * GRID_PITCH; // Narrow 4.1m half-width irregular ceiling rift

export function getTierIndexAtY(y: number): number {
  return Math.floor((y - TIER_BOTTOM_OFFSET) / TIER_STRIDE);
}

export function getTierBaseY(tier: number): number {
  return tier * TIER_STRIDE;
}

export function getTierCeilingY(tier: number): number {
  return tier * TIER_STRIDE + CEILING_Y;
}

export type SectorKind =
  | 'threshold'
  | 'dense_stacks'
  | 'abyssal_well'
  | 'sunken_ruin'
  | 'ceiling_gallery'
  | 'intertwined_rift'
  | 'desolation_zone'
  | 'anomaly_chamber';

export const SECTOR_NAMES_RU: Record<SectorKind, string> = {
  threshold: 'ВХОДНОЙ КАСКАД',
  dense_stacks: 'УЗКИЕ КАТАЛОГИ',
  abyssal_well: 'КОЛОДЕЦ ПЕРЕХОДА',
  sunken_ruin: 'ПРОСЕВШИЙ АРХИВ',
  ceiling_gallery: 'ВЫСОКИЙ СВОД',
  intertwined_rift: 'ПЕРЕПЛЕТЁННЫЙ РУБЕЖ',
  desolation_zone: 'ЗОНА ОПУСТЕНИЯ',
  anomaly_chamber: 'ЗАМКНУТАЯ КАМЕРА АНОМАЛИИ',
};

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
}

export interface SharedShelfState {
  key: string;
  timer: number;
  released: boolean;
  physics: FallingShelfSnapshot;
}

export interface LampInstance {
  x: number;
  y: number;
  z: number;
  intensity: number;
  unstable: boolean;
  phase: number;
  coldConcrete?: boolean;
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

export interface AcousticEnvironmentSample {
  /** 0 = wooden archive, 1 = stark reflective brutalist concrete hall */
  concreteReflectivity: number;
  /** 0 = open high gallery/chasm, 1 = tight enclosed corridor between tall stacks */
  enclosure: number;
}

interface CellInfo {
  exists: boolean;
  topY: number;
  axis: 'Z' | 'X';
  sector: SectorKind;
  isConcrete: boolean;
  desolationFactor: number;
  hasSandCap: boolean;
  hasSandStream: boolean;
  hasIntertwinedTendril: boolean;
  tiltX: number;
  tiltZ: number;
  connectPosZ: boolean;
  connectPosX: boolean;
  bridgePosXTargetY?: number;
  reachesCeiling: boolean;
  hasLamp: boolean;
  lampUnstable: boolean;
  hasBookStack: boolean;
  scatteredPages: number;
  plaqueVariant: number;
}

interface ShelfBoxSpec {
  cellKey?: string;
  slab?: boolean;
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

interface ChunkData {
  cx: number;
  cz: number;
  tier: number;
  key: string;
  colliders: AABBCollider[];
  shelfBoxes: ShelfBoxSpec[];
  bridgeParts: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }>;
  bridgeSupports: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }>;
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
}

const PLAQUE_INSCRIPTIONS = PLAQUE_LORE_ENTRIES;

export class WorldGenerator {
  private scene: THREE.Scene;
  private textures: LibraryTextureSet;
  private worldSeed = 1337;
  private sectorOffsetX = 0;
  private sectorOffsetZ = 0;
  private isAlternateAbyssRealm = false;
  private readonly experimentalMegastructure: boolean;
  private trialStage: EyeTrialStage | null = null;
  private worldObjects: THREE.Object3D[] = [];
  private trialVisibility = new Map<THREE.Object3D, boolean>();

  private chunks = new Map<string, ChunkData>();
  private lastCenterChunkX = 999999;
  private lastCenterChunkZ = 999999;
  private lastCenterTier = 999999;

  private entranceGroup = new THREE.Group();
  private entranceColliders: AABBCollider[] = [];

  // 3 dynamic tier ceiling planes (centerTier - 1, centerTier, centerTier + 1)

  // Wooden Archive GPU InstancedMeshes
  private shelfBodyInst!: THREE.InstancedMesh;
  private shelfTopCapInst!: THREE.InstancedMesh;
  private shelfCorniceInst!: THREE.InstancedMesh;
  private shelfPilasterInst!: THREE.InstancedMesh;
  private shelfInstanceMetaAttr!: THREE.InstancedBufferAttribute;
  private bridgePartsInst!: THREE.InstancedMesh;
  private bridgeSupportsInst!: THREE.InstancedMesh;
  private woodSlabInst!: THREE.InstancedMesh;
  private concreteSlabInst!: THREE.InstancedMesh;

  // Concrete Desolation GPU InstancedMeshes (cracked concrete + rotting sand-books!)
  private desolShelfBodyInst!: THREE.InstancedMesh;
  private desolTopCapInst!: THREE.InstancedMesh;
  private desolCorniceInst!: THREE.InstancedMesh;
  private desolPilasterInst!: THREE.InstancedMesh;
  private desolInstanceMetaAttr!: THREE.InstancedBufferAttribute;

  // Intertwined Transition Root-Tendrils & Sand Drifts / Falling Sand Streams!
  private rootTendrilInst!: THREE.InstancedMesh;
  private sandDriftInst!: THREE.InstancedMesh;
  private sandStreamInst!: THREE.InstancedMesh;
  private sandStreamTimeUniform = { value: 0 };

  private lampBaseInst!: THREE.InstancedMesh;
  private lampShadeInst!: THREE.InstancedMesh;
  private lampBulbInst!: THREE.InstancedMesh;
  private lampHaloInst!: THREE.InstancedMesh;

  private folioInst!: THREE.InstancedMesh;
  private pageInst!: THREE.InstancedMesh;
  private plaqueStandInst!: THREE.InstancedMesh;
  private plaquePlateMeshes: THREE.InstancedMesh[] = [];

  private lampLights: THREE.PointLight[] = [];
  private activeLamps: LampInstance[] = [];
  private activePlaques: PlaqueInstance[] = [];
  private activeAnomalyChambers: AnomalyChamberInstance[] = [];
  private anomalyGroup = new THREE.Group();
  private anomalyCoreMeshes: THREE.Mesh[] = [];
  private anomalyLights: THREE.PointLight[] = [];
  private anomalyOrbitBooks!: THREE.InstancedMesh;

  // Collectible Notes state
  private collectedWorldNoteIds = new Set<string>();
  private discoveredLoreIndices: number[] = [];

  // Each moving shelf has an independent rigid-body world with fixed neighbours.
  private tippedShelves = new Map<string, {
    cellKey: string;
    physics: FallingShelfPhysics;
    group: THREE.Group;
    timer: number;
    released: boolean;
    boxes: AABBCollider[];
    lastTerrainX: number;
    lastTerrainY: number;
    lastTerrainZ: number;
    isConcrete: boolean;
    tipDirX: number;
    tipDirZ: number;
  }>();
  // Removed after a resting shelf expires; forget it when its origin chunk unloads.
  private spentShelfKeys = new Set<string>();
  private attemptedShelfKeys = new Set<string>();
  private shelfTipCooldown = 8.0;
  /** Guests display authoritative snapshots rather than running a divergent simulation. */
  public replicateShelfState = false;
  public markedEchoShelf: string | null = null;
  private shelfInterestPositions: Array<{ x: number; y: number; z: number }> | null = null;
  private collapseAreas: CollapseArea[] = [];
  private collapseBlocker: AABBCollider | null = null;
  private collapseGeometryKey = '';
  public onShelfTipStarted?: (isConcrete: boolean, wx: number, wy: number, wz: number) => void;
  public onShelfExpired?: (key: string) => void;

  private disturbedLampIndex = -1;
  private disturbedLampTimer = 0;
  private losBuf: AABBCollider[] = [];
  private overheadBuf: AABBCollider[] = [];

  private readonly warmFogNear = new THREE.Color('#162126');
  private readonly warmFogHorizon = new THREE.Color('#22343c');
  private readonly warmFogAbyss = new THREE.Color('#0b151a');

  private readonly coldFogNear = new THREE.Color('#181f20');
  private readonly coldFogHorizon = new THREE.Color('#293638');
  private readonly coldFogAbyss = new THREE.Color('#101819');

  public fogUniforms = {
    uFogNearColor: { value: new THREE.Color('#162126') },
    uFogHorizonColor: { value: new THREE.Color('#22343c') },
    uFogAbyssColor: { value: new THREE.Color('#0b151a') },
    uFogDensity: { value: 0.021 },
    uCameraPos: { value: new THREE.Vector3() },
  };

  constructor(scene: THREE.Scene, textures: LibraryTextureSet, seed = 1337, options: { experimentalMegastructure?: boolean } = {}) {
    this.scene = scene;
    this.textures = textures;
    this.worldSeed = seed;
    this.experimentalMegastructure = options.experimentalMegastructure === true;
    const existingSceneObjects = new Set(scene.children);

    this.loadSavedNotes();
    // Chamber effects are conveyed through refraction, not glowing cores or markers.
    this.anomalyGroup.visible = false;
    this.scene.add(this.anomalyGroup);

    this.buildEntranceBalcony();
    this.buildInstancedPools();
    this.buildLampLightPool(14);
    this.buildAnomalyVisualPool();

    this.updateAroundPlayer(0, 0, 2.35, true);
    this.worldObjects = scene.children.filter(object => !existingSceneObjects.has(object));
  }

  /** Switch only this client's rendered geometry and collision queries. Shared
   * world state remains intact for participants still in the library. */
  public enterEyeTrial(stage: EyeTrialStage): void {
    if (this.trialStage) throw new Error('Eye trial already active');
    this.trialVisibility.clear();
    for (const object of this.worldObjects) {
      this.trialVisibility.set(object, object.visible);
      object.visible = false;
    }
    this.trialStage = stage;
    this.scene.add(stage.group);
  }

  public leaveEyeTrial(x: number, y: number, z: number): void {
    const stage = this.trialStage;
    if (!stage) return;
    this.trialStage = null;
    stage.dispose();
    for (const [object, visible] of this.trialVisibility) object.visible = visible;
    this.trialVisibility.clear();
    this.updateAroundPlayer(x, y, z, true);
  }

  public isEyeTrialActive(): boolean { return this.trialStage !== null; }
  public isRoomMegastructure(): boolean { return this.experimentalMegastructure; }

  public getSeed(): number {
    return this.worldSeed;
  }

  public getIsAlternateAbyssRealm(): boolean {
    return this.isAlternateAbyssRealm;
  }

  /**
   * Computes smooth domain-warped `[0..1]` Concrete Desolation biome factor at grid `(sgx, sgz)`!
   *  - `0.00 .. 0.22`: Pure Wooden Dream Archive
   *  - `0.22 .. 0.78`: Intertwined Frontier (`ПЕРЕПЛЕТЁННЫЙ РУБЕЖ`) — wood & cracked concrete interweaving with gnarled root-bridges!
   *  - `0.78 .. 1.00`: Full Concrete Desolation (`ЗОНА ОПУСТЕНИЯ`) — cracked brutalist concrete, sand drifts, and rotting sand-books!
   */
  private computeDesolationFactor(
    sgx: number,
    sgz: number,
    rawGX: number,
    rawGZ: number,
    tierSeed: number,
    protectEntrance: boolean
  ): number {
    // Keep the immediate Entrance Stone Balcony warm & wooden, while letting an intertwined frontier begin ~56m out!
    let entranceMask = 1.0;
    if (protectEntrance && !this.isAlternateAbyssRealm) {
      const distFromBalcony = Math.hypot(rawGX, rawGZ - 1);
      entranceMask = THREE.MathUtils.smoothstep(distFromBalcony, 16.0, 28.0);
      if (entranceMask <= 0.001) return 0.0;
    }

    // Organic domain-warped fbm tendrils so the two biomes visibly intertwine like roots & fractures!
    const warpX = (fbm2D(sgx * 0.048 + 31.7, sgz * 0.048 - 19.3, tierSeed + 2203, 2) - 0.5) * 18.5;
    const warpZ = (fbm2D(sgx * 0.048 - 47.1, sgz * 0.048 + 23.9, tierSeed + 2503, 2) - 0.5) * 18.5;
    const wx = sgx + warpX;
    const wz = sgz + warpZ;

    const macro = fbm2D(wx * 0.0155 - 12.4, wz * 0.0155 + 8.6, tierSeed + 3109, 3);
    const veins = fbm2D(wx * 0.068 + 5.2, wz * 0.068 - 9.1, tierSeed + 3517, 2);

    // Guarantee a discoverable Desolation region diagonally forward-left/right (~65..120m from balcony) on Tier 0!
    let frontierBoost = 0.0;
    if (protectEntrance && !this.isAlternateAbyssRealm) {
      const pocketDist = Math.hypot(rawGX + 26, rawGZ + 28);
      frontierBoost = (1.0 - THREE.MathUtils.smoothstep(pocketDist, 14.0, 34.0)) * 0.34;
    }

    const combined = macro * 0.82 + veins * 0.24 + frontierBoost;
    const rawFactor = THREE.MathUtils.smoothstep(combined, 0.48, 0.67);
    return rawFactor * entranceMask;
  }

  public getDesolationFactorAtWorldPos(wx: number, wy: number, wz: number): number {
    const tier = getTierIndexAtY(wy);
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    const [offX, offZ] = this.getTierSectorOffsets(tier);
    return this.computeDesolationFactor(
      gx + offX,
      gz + offZ,
      gx,
      gz,
      this.getTierSeed(tier),
      tier === 0
    );
  }

  /**
   * Checks line-of-sight obstacle count & wall thickness between two 3D points (used by VoiceChat & 3D Audio!).
   * Returns `0` when clear, or `[0.25 .. 1.0]` occlusion ratio based on intervening shelves/concrete walls!
   */
  public computeAcousticOcclusion(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number
  ): number {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.8) return 0;

    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    this.queryNearbyColliders(midX, midZ, this.losBuf, Math.min(48, dist * 0.55 + 2.5));

    const steps = Math.min(36, Math.max(6, Math.ceil(dist / 0.85)));
    let blockedSamples = 0;
    let concreteHits = 0;

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = ax + dx * t;
      const py = ay + dy * t;
      const pz = az + dz * t;

      for (let i = 0; i < this.losBuf.length; i++) {
        const c = this.losBuf[i];
        if (
          px > c.minX + 0.03 &&
          px < c.maxX - 0.03 &&
          pz > c.minZ + 0.03 &&
          pz < c.maxZ - 0.03 &&
          py > c.minY &&
          py < c.topY - 0.03
        ) {
          blockedSamples++;
          if (c.surface === 'concrete' || c.surface === 'stone') {
            concreteHits++;
          }
          break;
        }
      }
    }

    if (blockedSamples === 0) return 0;
    // Heavy concrete walls muffle high frequencies even more strongly than wooden shelves!
    const baseOcc = Math.min(1.0, 0.32 + blockedSamples * 0.16 + concreteHits * 0.08);
    return baseOcc;
  }

  /**
   * Estimates local acoustic properties around `(wx, wy, wz)` for dynamic voice reverb & echo!
   */
  public sampleAcousticEnvironment(wx: number, wy: number, wz: number): AcousticEnvironmentSample {
    const concreteReflectivity = this.getDesolationFactorAtWorldPos(wx, wy, wz);
    this.queryNearbyColliders(wx, wz, this.losBuf, 6.5);
    let tallWallsNear = 0;
    for (let i = 0; i < this.losBuf.length; i++) {
      const c = this.losBuf[i];
      if (c.topY > wy + 1.2 && c.minY < wy - 0.5) {
        tallWallsNear++;
      }
    }
    const enclosure = THREE.MathUtils.clamp(tallWallsNear / 8.0, 0, 1);
    return { concreteReflectivity, enclosure };
  }

  public triggerNearbyLampDisturbance(wx: number, wy: number, wz: number): boolean {
    let bestIdx = -1;
    let bestD2 = 24 * 24;
    for (let i = 0; i < this.activeLamps.length; i++) {
      const lp = this.activeLamps[i];
      const dx = lp.x - wx;
      const dy = lp.y - wy;
      const dz = lp.z - wz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 4.5 * 4.5 && d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      this.disturbedLampIndex = bestIdx;
      this.disturbedLampTimer = 4.2;
      return true;
    }
    return false;
  }

  private getTierSeed(tier: number): number {
    return this.worldSeed + tier * 49157;
  }

  private getTierSectorOffsets(tier: number): [number, number] {
    return [this.sectorOffsetX + tier * 117, this.sectorOffsetZ - tier * 89];
  }

  private getDreamArchetype(): number {
    const cycleIdx = Math.max(0, Math.round((this.worldSeed - 1337) / 7919));
    return cycleIdx % 5;
  }

  private getSpiralWellForBlock(mx: number, mz: number, tier: number): [number, number] | null {
    if (
      !this.isAlternateAbyssRealm &&
      mx === 0 &&
      (mz === 0 || mz === -1) &&
      (tier === 0 || tier === -1)
    ) {
      return null;
    }

    const seedParity = Math.floor(hash2i(this.worldSeed, 97, this.worldSeed) * 2);
    if (((mx + mz + tier + seedParity) & 1) !== 0) {
      return null;
    }

    if (hash3i(mx, tier, mz, this.worldSeed + 6151) > 0.52) {
      return null;
    }

    const jx = -11 + Math.floor(hash3i(mx, tier, mz, this.worldSeed + 7103) * 23);
    const jz = -11 + Math.floor(hash3i(mx, tier, mz, this.worldSeed + 7919) * 23);
    const cx = mx * WELL_BLOCK + jx;
    const cz = mz * WELL_BLOCK + jz;

    // Leave the through-route clear of vertical rifts on every tier.
    if (Math.abs(cx) <= 12 && cz <= 6) return null;
    if (!this.isAlternateAbyssRealm && (tier === 0 || tier === -1) && Math.hypot(cx, cz) < 20) {
      return null;
    }
    return [cx, cz];
  }

  private orientRiftDelta(
    dx: number,
    dz: number,
    rx: number,
    rz: number,
    tier: number
  ): [number, number] {
    const flipX = hash3i(rx, tier, rz, this.worldSeed + 3301) >= 0.5 ? -1 : 1;
    const flipZ = hash3i(rx, tier, rz, this.worldSeed + 3917) >= 0.5 ? -1 : 1;
    const swap = hash3i(rx, tier, rz, this.worldSeed + 4409) >= 0.5;
    const sx = dx * flipX;
    const sz = dz * flipZ;
    return swap ? [sz, sx] : [sx, sz];
  }

  private findNearbyWellCenter(gx: number, gz: number, tier: number): [number, number] | null {
    const baseMX = Math.round(gx / WELL_BLOCK);
    const baseMZ = Math.round(gz / WELL_BLOCK);
    for (let dmx = -1; dmx <= 1; dmx++) {
      for (let dmz = -1; dmz <= 1; dmz++) {
        const c = this.getSpiralWellForBlock(baseMX + dmx, baseMZ + dmz, tier);
        if (c && Math.abs(gx - c[0]) <= 3 && Math.abs(gz - c[1]) <= 3) {
          return c;
        }
      }
    }
    return null;
  }

  public isPointInCeilingHole(wx: number, wz: number, tier: number): boolean {
    for (const area of this.collapseAreas) {
      if (tier <= area.tier && tier >= area.tier - 2 &&
          Math.abs(wx - area.x) < COLLAPSE_AREA_RADIUS && Math.abs(wz - area.z) < COLLAPSE_AREA_RADIUS) return true;
    }
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    const well = this.findNearbyWellCenter(gx, gz, tier);
    if (!well) return false;
    const centerWX = well[0] * GRID_PITCH;
    const centerWZ = well[1] * GRID_PITCH;
    return (
      Math.abs(wx - centerWX) < BREACH_HALF_WORLD - 0.12 &&
      Math.abs(wz - centerWZ) < BREACH_HALF_WORLD - 0.12
    );
  }

  /**
   * Deterministic 5x5 Enclosed Shelf Sanctum / Anomaly Chamber helper!
   * Spawns enclosed rooms made of towering shelves with narrow doorways and an interior anomaly.
   */
  private getChamberSpecAtCell(
    sgx: number,
    sgz: number,
    rawGX: number,
    rawGZ: number,
    tier: number
  ): {
    centerGX: number;
    centerGZ: number;
    dx: number;
    dz: number;
    floorY: number;
    roofY: number;
    doorAlongZ: boolean;
    kind: 'vortex' | 'upward_ash' | 'sanctum';
    isConcrete: boolean;
  } | null {
    const BLOCK = 24;
    const cSGX = Math.round(sgx / BLOCK) * BLOCK;
    const cSGZ = Math.round(sgz / BLOCK) * BLOCK;
    const dx = sgx - cSGX;
    const dz = sgz - cSGZ;
    if (Math.abs(dx) > 3 || Math.abs(dz) > 3) return null;

    const [offX, offZ] = this.getTierSectorOffsets(tier);
    const centerGX = cSGX - offX;
    const centerGZ = cSGZ - offZ;

    // Enclosed roofs and walls must not cut across the guaranteed forward route.
    if (Math.abs(centerGX) <= 10 && centerGZ <= 5) return null;
    // Keep immediate entrance balcony & inter-tier rift shafts clear
    if (tier === 0 && !this.isAlternateAbyssRealm && Math.hypot(centerGX, centerGZ - 1) < 55) {
      return null;
    }
    if (this.findNearbyWellCenter(centerGX, centerGZ, tier) || this.findNearbyWellCenter(centerGX, centerGZ, tier - 1)) {
      return null;
    }

    const tierSeed = this.getTierSeed(tier);
    const spawnRoll = hash2i(cSGX, cSGZ, tierSeed + 6101);
    // Previously 54% of eligible blocks contained a chamber. Keep the same
    // deterministic hash, but make encounters approximately three times rarer.
    if (spawnRoll < 0.82) return null;

    const yBase = getTierBaseY(tier);
    const rawFloor = Math.round((-2.8 + hash2i(cSGX, cSGZ, tierSeed + 6133) * 4.8) / 0.72) * 0.72;
    const floorY = yBase + rawFloor;
    const roofY = floorY + 6.4;
    const doorAlongZ = hash2i(cSGX, cSGZ, tierSeed + 6151) > 0.5;
    const desol = this.computeDesolationFactor(cSGX, cSGZ, centerGX, centerGZ, tierSeed, tier === 0);
    const isConcrete = desol >= 0.48;

    const kindRoll = hash2i(cSGX, cSGZ, tierSeed + 6173);
    const kind: 'vortex' | 'upward_ash' | 'sanctum' = isConcrete
      ? kindRoll > 0.42
        ? 'upward_ash'
        : 'vortex'
      : kindRoll < 0.45
      ? 'vortex'
      : kindRoll < 0.76
      ? 'sanctum'
      : 'upward_ash';

    return {
      centerGX,
      centerGZ,
      dx,
      dz,
      floorY,
      roofY,
      doorAlongZ,
      kind,
      isConcrete,
    };
  }

  /** Nearest actual overhead collider, not a synthetic tier-wide ceiling. */
  public getOverheadCeilingLimitY(wx: number, feetY: number, wz: number): number {
    const colliders = this.overheadBuf;
    this.queryNearbyColliders(wx, wz, colliders, 0.35);
    let limit = Infinity;
    for (const c of colliders) {
      if (wx + 0.24 <= c.minX || wx - 0.24 >= c.maxX || wz + 0.24 <= c.minZ || wz - 0.24 >= c.maxZ) continue;
      if (c.minY > feetY + 0.3 && c.minY < limit) limit = c.minY;
    }
    return limit;
  }

  /**
   * Returns localized gravity scale (`< 1.0` inside Zero-Gravity Vortex Anomaly Chambers!).
   */
  public getGravityMultiplierAt(wx: number, wy: number, wz: number): number {
    if (this.trialStage) return 1;
    for (let i = 0; i < this.activeAnomalyChambers.length; i++) {
      const ac = this.activeAnomalyChambers[i];
      if (ac.kind !== 'vortex') continue;
      if (
        Math.abs(wx - ac.cx) < 3.6 &&
        Math.abs(wz - ac.cz) < 3.6 &&
        wy >= ac.cy - 0.5 &&
        wy <= ac.roofY
      ) {
        return 0.44;
      }
    }
    return 1.0;
  }

  public getSectorAtWorldPos(wx: number, wz: number, wy = 0): SectorKind {
    const tier = getTierIndexAtY(wy);
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    if (this.experimentalMegastructure) {
      if (tier === 0 && !this.isAlternateAbyssRealm && Math.abs(gx) <= 3 && gz >= -2 && gz <= 4) return 'threshold';
      if (isStairBlock(Math.floor(gx / STRUCTURE_BLOCK), Math.floor(gz / STRUCTURE_BLOCK))) return 'abyssal_well';
      const desol = this.getDesolationFactorAtWorldPos(wx, wy, wz);
      return desol >= 0.72 ? 'desolation_zone' : desol >= 0.24 ? 'intertwined_rift' : 'dense_stacks';
    }
    const [offX, offZ] = this.getTierSectorOffsets(tier);
    const ch = this.getChamberSpecAtCell(gx + offX, gz + offZ, gx, gz, tier);
    if (ch && Math.abs(ch.dx) <= 2 && Math.abs(ch.dz) <= 2) {
      return 'anomaly_chamber';
    }
    return this.classifySectorWithSeed(
      gx + offX,
      gz + offZ,
      gx,
      gz,
      this.getTierSeed(tier),
      tier === 0
    );
  }

  public getLowerSectorAtWorldPos(wx: number, wz: number): SectorKind {
    return this.getSectorAtWorldPos(wx, wz, -TIER_STRIDE);
  }

  private classifySectorWithSeed(
    sgx: number,
    sgz: number,
    rawGX: number,
    rawGZ: number,
    seed: number,
    allowThreshold: boolean
  ): SectorKind {
    if (allowThreshold && !this.isAlternateAbyssRealm && Math.abs(rawGX) <= 3 && rawGZ >= -2 && rawGZ <= 4) {
      return 'threshold';
    }

    const desol = this.computeDesolationFactor(sgx, sgz, rawGX, rawGZ, seed, allowThreshold);
    if (desol >= 0.72) {
      return 'desolation_zone';
    }
    if (desol >= 0.24) {
      return 'intertwined_rift';
    }

    const n1 = fbm2D(sgx * 0.032 + 11.3, sgz * 0.032 - 7.1, seed + 401, 3);
    const n2 = fbm2D(sgx * 0.028 - 23.7, sgz * 0.028 + 19.4, seed + 809, 3);

    const wellCellX = Math.round(sgx / 22) * 22;
    const wellCellZ = Math.round(sgz / 22) * 22;
    const wellHash = hash2i(wellCellX, wellCellZ, seed + 1901);
    const distToWell = Math.hypot(sgx - wellCellX, sgz - wellCellZ);
    if (wellHash > 0.64 && distToWell < 7.8) {
      return 'abyssal_well';
    }

    if (n1 > 0.62) return 'dense_stacks';
    if (n1 < 0.36) return 'sunken_ruin';
    if (n2 > 0.61) return 'ceiling_gallery';
    return n2 < 0.42 ? 'sunken_ruin' : 'dense_stacks';
  }

  public switchRealm(
    alternateAbyssRealm: boolean,
    newSeed: number,
    playerX: number,
    playerZ: number
  ): void {
    this.isAlternateAbyssRealm = alternateAbyssRealm;
    this.worldSeed = newSeed;
    if (alternateAbyssRealm) {
      this.sectorOffsetX = 460;
      this.sectorOffsetZ = -620;
      this.entranceGroup.visible = false;
    } else if (newSeed === 1337) {
      this.sectorOffsetX = 0;
      this.sectorOffsetZ = 0;
      this.entranceGroup.visible = true;
    } else {
      this.sectorOffsetX = Math.floor((hash2i(newSeed, 101, newSeed) - 0.5) * 4000);
      this.sectorOffsetZ = Math.floor((hash2i(newSeed, 211, newSeed) - 0.5) * 4000);
      this.entranceGroup.visible = true;
    }

    this.clearTippedShelves();
    this.collapseAreas = [];
    this.collapseBlocker = null;
    this.collapseGeometryKey = '';
    this.markedEchoShelf = null;
    this.chunks.clear();
    this.lastCenterChunkX = 999999;
    this.lastCenterChunkZ = 999999;
    this.lastCenterTier = 999999;
    this.updateAroundPlayer(playerX, 0, playerZ, true);
  }

  private buildEntranceBalcony(): void {
    this.entranceColliders = [];

    const marbleMat = new THREE.MeshStandardMaterial({
      map: this.textures.marbleMap,
      normalMap: this.textures.marbleNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: this.textures.marbleRoughness,
      roughness: 0.54,
      metalness: 0.05,
    });
    this.textures.marbleMap.repeat.set(3.2, 2.2);
    this.textures.marbleNormal.repeat.set(3.2, 2.2);
    this.textures.marbleRoughness.repeat.set(3.2, 2.2);
    this.applyAtmosphericFogShader(marbleMat);

    const balcW = 11.30;
    const balcD = 7.15;
    const balcH = -TIER_BOTTOM_OFFSET;
    const balcZCenter = (-1.55 + 5.60) * 0.5;

    const balcMesh = new THREE.Mesh(new THREE.BoxGeometry(balcW, balcH, balcD), marbleMat);
    balcMesh.position.set(0, -balcH * 0.5, balcZCenter);
    this.entranceGroup.add(balcMesh);

    const curbMat = new THREE.MeshStandardMaterial({
      map: this.textures.marbleMap,
      normalMap: this.textures.marbleNormal,
      roughness: 0.78,
      color: new THREE.Color('#6b635a'),
    });
    this.applyAtmosphericFogShader(curbMat);

    const curbTop = new THREE.Mesh(new THREE.BoxGeometry(balcW, 0.06, 0.34), curbMat);
    curbTop.position.set(0, 0.02, -1.39);
    this.entranceGroup.add(curbTop);

    const underMolding = new THREE.Mesh(new THREE.BoxGeometry(balcW + 0.14, 0.28, 0.22), curbMat);
    underMolding.position.set(0, -0.14, -1.52);
    this.entranceGroup.add(underMolding);

    [-4.85, 4.85].forEach((px) => {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.85, 0.75), curbMat);
      plinth.position.set(px, 0.42, -1.12);
      this.entranceGroup.add(plinth);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.10, 0.86), curbMat);
      cap.position.set(px, 0.88, -1.12);
      this.entranceGroup.add(cap);
    });

    this.entranceColliders.push({
      minX: -balcW * 0.5,
      maxX: balcW * 0.5,
      minZ: -1.55,
      maxZ: 5.60,
      minY: TIER_BOTTOM_OFFSET,
      topY: 0.0,
      surface: 'stone',
    });

    const woodTrimMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      roughness: 0.72,
      color: new THREE.Color('#3b291a'),
    });
    this.applyAtmosphericFogShader(woodTrimMat);

    const portalFrame = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.8, 0.48), woodTrimMat);
    portalFrame.position.set(0, 2.4, 5.52);
    this.entranceGroup.add(portalFrame);

    const doorPanelMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      roughness: 0.68,
      color: new THREE.Color('#1d130b'),
    });
    this.applyAtmosphericFogShader(doorPanelMat);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(2.55, 4.2, 0.58), doorPanelMat);
    doorPanel.position.set(0, 2.1, 5.48);
    this.entranceGroup.add(doorPanel);

    const entranceSconce = new THREE.PointLight('#ddb27d', 2.1, 18.0, 1.75);
    entranceSconce.position.set(0, 4.2, 4.2);
    this.entranceGroup.add(entranceSconce);

    this.entranceColliders.push({
      minX: -8.0,
      maxX: 8.0,
      minZ: 5.35,
      maxZ: 7.5,
      minY: TIER_BOTTOM_OFFSET,
      topY: CEILING_Y,
      surface: 'wood',
    });

    this.scene.add(this.entranceGroup);
  }

  private configureShelfMaterialShader(mat: THREE.MeshStandardMaterial, capRgb: string): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogAbyssColor = this.fogUniforms.uFogAbyssColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute vec4 aInstanceMeta;
           varying vec3 vWorldPosShelf;
           varying vec4 vInstanceMeta;
           varying float vIsCapFace;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 wpShelf = vec4( transformed, 1.0 );
           #ifdef USE_INSTANCING
             wpShelf = instanceMatrix * wpShelf;
           #endif
           wpShelf = modelMatrix * wpShelf;
           vWorldPosShelf = wpShelf.xyz;
           vInstanceMeta = aInstanceMeta;
           vIsCapFace = abs(normal.y) > 0.5 ? 1.0 : 0.0;

           float horizC = abs(normal.x) > 0.5 ? wpShelf.z : wpShelf.x;
           vec2 sUV = abs(normal.y) > 0.5
             ? wpShelf.xz * 0.35
             : vec2(
                 horizC * 0.303 + aInstanceMeta.y,
                 (aInstanceMeta.x - wpShelf.y) * 0.3472
               );
           #ifdef USE_MAP
             vMapUv = sUV;
           #endif
           #ifdef USE_NORMALMAP
             vNormalMapUv = sUV;
           #endif
           #ifdef USE_ALPHAMAP
             vAlphaMapUv = sUV;
           #endif
           #ifdef USE_ROUGHNESSMAP
             vRoughnessMapUv = sUV;
           #endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uFogNearColor;
           uniform vec3 uFogHorizonColor;
           uniform vec3 uFogAbyssColor;
           uniform float uFogDensity;
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosShelf;
           varying vec4 vInstanceMeta;
           varying float vIsCapFace;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           if (vIsCapFace > 0.5) {
             diffuseColor.rgb = vec3(${capRgb});
           }
           diffuseColor.rgb *= vInstanceMeta.z;
           float localDepth = max(0.0, vInstanceMeta.x - vWorldPosShelf.y);
           float nearTopAO = smoothstep(0.0, 0.35, localDepth) * 0.14 + 0.86;
           float chasmDepthAO = clamp(1.0 - max(0.0, localDepth - 3.5) * 0.015, 0.42, 1.0);
           diffuseColor.rgb *= nearTopAO * chasmDepthAO;`
        )
        .replace(
          '#include <alphamap_fragment>',
          `#ifdef USE_ALPHAMAP
             if (vIsCapFace < 0.5) diffuseColor.a *= texture2D(alphaMap, vAlphaMapUv).g;
           #endif`
        )
        .replace(
          '#include <fog_fragment>',
          `float distS = length(vWorldPosShelf - uCameraPos);
           float distFog = max(
             1.0 - exp(-pow(distS * uFogDensity, 1.32)),
             smoothstep(74.0, 106.0, distS)
           );
           float relDrop = uCameraPos.y - vWorldPosShelf.y;
           float abyssT = smoothstep(38.0, 68.0, relDrop);
           vec3 upperFog = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 96.0, distS));
           vec3 targetFog = mix(upperFog, uFogAbyssColor, abyssT * 0.85);
           float totalFog = clamp(max(distFog, abyssT * 0.84), 0.0, 1.0);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, targetFog, totalFog);`
        );
    };
  }

  private buildInstancedPools(): void {
    const MAX_SHELVES = 56000;
    const MAX_PILASTERS = 72000;
    const MAX_DESOL_SHELVES = 34000;
    const MAX_DESOL_PILASTERS = 46000;
    const MAX_TENDRILS = 6400;
    const MAX_SAND_DRIFTS = 9000;
    const MAX_SAND_STREAMS = 1800;
    const MAX_LAMPS = 2600;
    const MAX_FOLIOS = 4800;
    const MAX_PAGES = 3200;
    const MAX_PLAQUES = 760;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    // -------------------------------------------------------------------------
    // 1. Wooden Archive Shelves
    // -------------------------------------------------------------------------
    const shelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.shelfMap,
      alphaMap: this.textures.shelfAlpha,
      alphaTest: 0.5,
      normalMap: this.textures.shelfNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: this.textures.shelfRoughness,
      roughness: 0.88,
      metalness: 0.03,
    });
    this.configureShelfMaterialShader(shelfMat, '0.085, 0.058, 0.038');

    this.shelfBodyInst = new THREE.InstancedMesh(unitBox, shelfMat, MAX_SHELVES);
    this.shelfBodyInst.castShadow = true;
    this.shelfBodyInst.receiveShadow = true;
    // Shadow depth uses the same cutouts and world UVs as the visible shelves.
    const shelfDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaMap: this.textures.shelfAlpha, alphaTest: 0.5 });
    shelfDepth.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aInstanceMeta; varying float vShelfCap;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 shelfWorld = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            shelfWorld = instanceMatrix * shelfWorld;
          #endif
          shelfWorld = modelMatrix * shelfWorld;
          vShelfCap = abs(normal.y) > 0.5 ? 1.0 : 0.0;
          float horiz = abs(normal.x) > 0.5 ? shelfWorld.z : shelfWorld.x;
          #ifdef USE_ALPHAMAP
            vAlphaMapUv = vec2(horiz * 0.303 + aInstanceMeta.y, (aInstanceMeta.x - shelfWorld.y) * 0.3472);
          #endif`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vShelfCap;')
        .replace('#include <alphamap_fragment>', `#ifdef USE_ALPHAMAP
          if (vShelfCap < 0.5) diffuseColor.a *= texture2D(alphaMap, vAlphaMapUv).g;
        #endif`);
    };
    this.shelfBodyInst.customDepthMaterial = shelfDepth;
    this.shelfBodyInst.frustumCulled = false;
    this.shelfBodyInst.count = 0;
    this.shelfInstanceMetaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SHELVES * 4),
      4
    );
    this.shelfBodyInst.geometry.setAttribute('aInstanceMeta', this.shelfInstanceMetaAttr);
    this.scene.add(this.shelfBodyInst);

    const topWoodMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.textures.woodRoughness,
      roughness: 0.72,
      metalness: 0.04,
      color: new THREE.Color('#a68767'),
    });
    this.applyWorldPlanarShader(topWoodMat, 0.55);
    this.woodSlabInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), topWoodMat, 56000);
    this.woodSlabInst.castShadow = true;
    this.woodSlabInst.receiveShadow = true;
    this.woodSlabInst.frustumCulled = false;
    this.woodSlabInst.count = 0;
    this.scene.add(this.woodSlabInst);

    // Thin planks and support stringers are separate from the blocky shelf
    // atlas, but share the same inexpensive world-space wood material.
    this.bridgePartsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), topWoodMat, 20000);
    this.bridgePartsInst.castShadow = true;
    this.bridgePartsInst.receiveShadow = true;
    this.bridgePartsInst.frustumCulled = false;
    this.bridgePartsInst.count = 0;
    this.scene.add(this.bridgePartsInst);
    const ironMat = new THREE.MeshStandardMaterial({ color: '#514b43', metalness: 0.72, roughness: 0.7 });
    this.applyAtmosphericFogShader(ironMat);
    this.bridgeSupportsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), ironMat, 14000);
    this.bridgeSupportsInst.castShadow = true;
    this.bridgeSupportsInst.receiveShadow = true;
    this.bridgeSupportsInst.frustumCulled = false;
    this.bridgeSupportsInst.count = 0;
    this.scene.add(this.bridgeSupportsInst);

    this.shelfTopCapInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), topWoodMat, MAX_SHELVES);
    this.shelfTopCapInst.receiveShadow = true;
    this.shelfTopCapInst.frustumCulled = false;
    this.shelfTopCapInst.count = 0;
    this.scene.add(this.shelfTopCapInst);

    const corniceMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.78,
      metalness: 0.05,
      color: new THREE.Color('#7c5e41'),
    });
    this.applyWorldPlanarShader(corniceMat, 0.55);

    this.shelfCorniceInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), corniceMat, MAX_SHELVES);
    this.shelfCorniceInst.frustumCulled = false;
    this.shelfCorniceInst.count = 0;
    this.scene.add(this.shelfCorniceInst);

    this.shelfPilasterInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), corniceMat, MAX_PILASTERS);
    this.shelfPilasterInst.frustumCulled = false;
    this.shelfPilasterInst.count = 0;
    this.scene.add(this.shelfPilasterInst);

    // -------------------------------------------------------------------------
    // 2. Concrete Desolation Shelves (Cracked Brutalist Concrete + Rotting Sand-Books!)
    // -------------------------------------------------------------------------
    const desolBodyGeo = new THREE.BoxGeometry(1, 1, 1);
    const desolShelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.desolationShelfMap,
      alphaMap: this.textures.desolationShelfAlpha,
      alphaTest: 0.5,
      normalMap: this.textures.desolationShelfNormal,
      normalScale: new THREE.Vector2(1.65, 1.65),
      roughnessMap: this.textures.desolationShelfRoughness,
      roughness: 0.93,
      metalness: 0.02,
    });
    this.configureShelfMaterialShader(desolShelfMat, '0.16, 0.16, 0.15');

    this.desolShelfBodyInst = new THREE.InstancedMesh(desolBodyGeo, desolShelfMat, MAX_DESOL_SHELVES);
    this.desolShelfBodyInst.castShadow = true;
    this.desolShelfBodyInst.receiveShadow = true;
    const desolDepth = shelfDepth.clone();
    desolDepth.alphaMap = this.textures.desolationShelfAlpha;
    // Material.clone does not copy shader hooks.
    desolDepth.onBeforeCompile = shelfDepth.onBeforeCompile;
    this.desolShelfBodyInst.customDepthMaterial = desolDepth;
    this.desolShelfBodyInst.frustumCulled = false;
    this.desolShelfBodyInst.count = 0;
    this.desolInstanceMetaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_DESOL_SHELVES * 4),
      4
    );
    desolBodyGeo.setAttribute('aInstanceMeta', this.desolInstanceMetaAttr);
    this.scene.add(this.desolShelfBodyInst);

    const concreteTopMat = new THREE.MeshStandardMaterial({
      map: this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: this.textures.concreteRoughness,
      roughness: 0.89,
      metalness: 0.03,
      color: new THREE.Color('#9e9c96'),
    });
    this.applyWorldPlanarShader(concreteTopMat, 0.36);
    this.concreteSlabInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), concreteTopMat, 34000);
    this.concreteSlabInst.castShadow = true;
    this.concreteSlabInst.receiveShadow = true;
    this.concreteSlabInst.frustumCulled = false;
    this.concreteSlabInst.count = 0;
    this.scene.add(this.concreteSlabInst);

    this.desolTopCapInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      concreteTopMat,
      MAX_DESOL_SHELVES
    );
    this.desolTopCapInst.receiveShadow = true;
    this.desolTopCapInst.frustumCulled = false;
    this.desolTopCapInst.count = 0;
    this.scene.add(this.desolTopCapInst);

    const concreteTrimMat = new THREE.MeshStandardMaterial({
      map: this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.92,
      metalness: 0.03,
      color: new THREE.Color('#7f7e78'),
    });
    this.applyWorldPlanarShader(concreteTrimMat, 0.34);

    this.desolCorniceInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      concreteTrimMat,
      MAX_DESOL_SHELVES
    );
    this.desolCorniceInst.frustumCulled = false;
    this.desolCorniceInst.count = 0;
    this.scene.add(this.desolCorniceInst);

    this.desolPilasterInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      concreteTrimMat,
      MAX_DESOL_PILASTERS
    );
    this.desolPilasterInst.frustumCulled = false;
    this.desolPilasterInst.count = 0;
    this.scene.add(this.desolPilasterInst);

    // -------------------------------------------------------------------------
    // 3. Intertwined Petrified Root-Tendrils & Sand Drifts + Cascading Sand Streams!
    // -------------------------------------------------------------------------
    const tendrilMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.88,
      color: new THREE.Color('#4a3c2f'),
    });
    this.applyAtmosphericFogShader(tendrilMat);
    const tendrilGeo = new THREE.CylinderGeometry(0.42, 0.58, 1.0, 7);
    tendrilGeo.rotateZ(Math.PI / 2); // Aligned along X before rotation
    this.rootTendrilInst = new THREE.InstancedMesh(tendrilGeo, tendrilMat, MAX_TENDRILS);
    this.rootTendrilInst.frustumCulled = false;
    this.rootTendrilInst.count = 0;
    this.scene.add(this.rootTendrilInst);

    const sandDriftMat = new THREE.MeshStandardMaterial({
      map: this.textures.sandMap,
      normalMap: this.textures.sandNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#a89d88'),
    });
    this.applyWorldPlanarShader(sandDriftMat, 0.65);
    // Low organic dune cone/mound geometry
    const driftGeo = new THREE.ConeGeometry(0.68, 1.0, 9);
    driftGeo.translate(0, 0.5, 0);
    this.sandDriftInst = new THREE.InstancedMesh(driftGeo, sandDriftMat, MAX_SAND_DRIFTS);
    this.sandDriftInst.frustumCulled = false;
    this.sandDriftInst.count = 0;
    this.scene.add(this.sandDriftInst);

    // Animated vertical cascading sand curtains pouring from ceiling/shelf cracks!
    const sandStreamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.sandStreamTimeUniform,
        uFogNearColor: this.fogUniforms.uFogNearColor,
        uFogHorizonColor: this.fogUniforms.uFogHorizonColor,
        uFogDensity: this.fogUniforms.uFogDensity,
        uCameraPos: this.fogUniforms.uCameraPos,
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWP;
        void main() {
          vUv = uv;
          vec4 wp = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          wp = modelMatrix * wp;
          vWP = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uFogNearColor;
        uniform vec3 uFogHorizonColor;
        uniform float uFogDensity;
        uniform vec3 uCameraPos;
        varying vec2 vUv;
        varying vec3 vWP;

        float h12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          float edgeFade = sin(vUv.x * 3.14159265);
          float vertFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
          float streak1 = h12(vec2(floor(vUv.x * 26.0), floor(vUv.y * 18.0 + uTime * 7.5)));
          float streak2 = 0.5 + 0.5 * sin(vUv.x * 42.0 + sin(vUv.y * 8.0 + uTime * 4.2));
          float alpha = edgeFade * edgeFade * vertFade * (0.09 + streak1 * 0.14) * streak2;
          if (alpha < 0.01) discard;

          float dist = length(vWP - uCameraPos);
          float fogF = clamp(
            max(1.0 - exp(-pow(dist * uFogDensity, 1.32)), smoothstep(74.0, 106.0, dist)),
            0.0,
            1.0
          );
          vec3 sandCol = vec3(0.64, 0.60, 0.52);
          vec3 fogCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 96.0, dist));
          gl_FragColor = vec4(mix(sandCol, fogCol, fogF), alpha * (1.0 - fogF * 0.85));
        }
      `,
    });
    const streamGeo = new THREE.PlaneGeometry(1, 1);
    this.sandStreamInst = new THREE.InstancedMesh(streamGeo, sandStreamMat, MAX_SAND_STREAMS);
    this.sandStreamInst.frustumCulled = false;
    this.sandStreamInst.count = 0;
    this.scene.add(this.sandStreamInst);

    // -------------------------------------------------------------------------
    // 4. Lamps, Folios, Scattered Pages & Plaques
    // -------------------------------------------------------------------------
    const brassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#8c6b32'),
      roughness: 0.34,
      metalness: 0.78,
    });
    this.applyAtmosphericFogShader(brassMat);

    const baseGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.24, 10);
    this.lampBaseInst = new THREE.InstancedMesh(baseGeo, brassMat, MAX_LAMPS);
    this.lampBaseInst.frustumCulled = false;
    this.lampBaseInst.count = 0;
    this.scene.add(this.lampBaseInst);

    const emeraldShadeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#224532'),
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.1,
    });
    const shadeGeo = new THREE.CylinderGeometry(0.09, 0.17, 0.12, 12, 1, false);
    this.lampShadeInst = new THREE.InstancedMesh(shadeGeo, emeraldShadeMat, MAX_LAMPS);
    this.lampShadeInst.frustumCulled = false;
    this.lampShadeInst.count = 0;
    this.scene.add(this.lampShadeInst);

    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffe0a6'),
    });
    this.lampBulbInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.048, 8, 8), bulbMat, MAX_LAMPS);
    this.lampBulbInst.frustumCulled = false;
    this.lampBulbInst.count = 0;
    this.scene.add(this.lampBulbInst);

    const haloMat = new THREE.MeshBasicMaterial({
      map: this.textures.glowMap,
      color: new THREE.Color('#e8b872'),
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lampHaloInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.95, 0.95), haloMat, MAX_LAMPS);
    this.lampHaloInst.frustumCulled = false;
    this.lampHaloInst.count = 0;
    this.scene.add(this.lampHaloInst);

    const folioMat = new THREE.MeshStandardMaterial({
      roughness: 0.86,
      metalness: 0.04,
    });
    this.applyAtmosphericFogShader(folioMat);
    this.folioInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 0.072, 0.21), folioMat, MAX_FOLIOS);
    this.folioInst.frustumCulled = false;
    this.folioInst.count = 0;
    this.scene.add(this.folioInst);

    const pageMat = new THREE.MeshStandardMaterial({
      map: this.textures.pageMap,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.applyAtmosphericFogShader(pageMat);
    const pageGeo = new THREE.PlaneGeometry(0.22, 0.29);
    pageGeo.rotateX(-Math.PI / 2);
    this.pageInst = new THREE.InstancedMesh(pageGeo, pageMat, MAX_PAGES);
    this.pageInst.frustumCulled = false;
    this.pageInst.count = 0;
    this.scene.add(this.pageInst);

    const standGeo = new THREE.CylinderGeometry(0.02, 0.07, 0.42, 8);
    this.plaqueStandInst = new THREE.InstancedMesh(standGeo, brassMat, MAX_PLAQUES);
    this.plaqueStandInst.frustumCulled = false;
    this.plaqueStandInst.count = 0; // Stands disabled — replaced by weathered paper notes!
    this.scene.add(this.plaqueStandInst);

    // Slightly arched/curled paper note geometry lying naturally on shelves & balcony!
    const noteGeo = new THREE.PlaneGeometry(0.32, 0.40, 4, 4);
    noteGeo.rotateX(-Math.PI / 2);
    const nPos = noteGeo.attributes.position;
    for (let i = 0; i < nPos.count; i++) {
      const lx = nPos.getX(i);
      const lz = nPos.getZ(i);
      // Subtle lifted paper corner curl
      const curl = Math.max(0, lx + 0.08) * Math.max(0, -lz + 0.06) * 0.65 + (0.04 - lx * lx * 0.8) * 0.12;
      nPos.setY(i, nPos.getY(i) + curl);
    }
    noteGeo.computeVertexNormals();

    this.plaquePlateMeshes = this.textures.plaqueMaps.map((pTex) => {
      const pm = new THREE.MeshStandardMaterial({
        map: pTex,
        roughness: 0.88,
        metalness: 0.02,
        emissive: new THREE.Color('#3d3222'),
        emissiveIntensity: 0.24,
        side: THREE.DoubleSide,
      });
      this.applyAtmosphericFogShader(pm);
      const im = new THREE.InstancedMesh(noteGeo, pm, MAX_PLAQUES);
      im.frustumCulled = false;
      im.count = 0;
      this.scene.add(im);
      return im;
    });
  }

  private buildAnomalyVisualPool(): void {
    const coreMat = new THREE.MeshStandardMaterial({
      color: '#2c2926',
      emissive: '#9a7e52',
      emissiveIntensity: 0.55,
      roughness: 0.35,
      metalness: 0.4,
    });
    const coreGeo = new THREE.OctahedronGeometry(0.42, 1);

    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(coreGeo, coreMat.clone());
      mesh.visible = false;
      this.anomalyGroup.add(mesh);
      this.anomalyCoreMeshes.push(mesh);

      const pl = new THREE.PointLight('#dec396', 0, 12.0, 1.5);
      this.anomalyGroup.add(pl);
      this.anomalyLights.push(pl);
    }

    const orbitMat = new THREE.MeshStandardMaterial({
      color: '#6b533b',
      emissive: '#2c2115',
      emissiveIntensity: 0.22,
      roughness: 0.82,
    });
    this.applyAtmosphericFogShader(orbitMat);
    this.anomalyOrbitBooks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.28, 0.065, 0.21),
      orbitMat,
      120
    );
    this.anomalyOrbitBooks.frustumCulled = false;
    this.anomalyOrbitBooks.count = 0;
    this.anomalyGroup.add(this.anomalyOrbitBooks);
  }

  private applyWorldPlanarShader(mat: THREE.MeshStandardMaterial, uvScale: number): void {
    const scaleStr = uvScale.toFixed(3);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogAbyssColor = this.fogUniforms.uFogAbyssColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWPWood;`)
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 wpW = vec4( transformed, 1.0 );
           #ifdef USE_INSTANCING
             wpW = instanceMatrix * wpW;
           #endif
           wpW = modelMatrix * wpW;
           vWPWood = wpW.xyz;
           vec2 wUV = abs(normal.y) > 0.5
             ? wpW.xz * ${scaleStr}
             : vec2((wpW.x + wpW.z) * ${scaleStr}, wpW.y * ${scaleStr});
           #ifdef USE_MAP
             vMapUv = wUV;
           #endif
           #ifdef USE_NORMALMAP
             vNormalMapUv = wUV;
           #endif
           #ifdef USE_ROUGHNESSMAP
             vRoughnessMapUv = wUV;
           #endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uFogNearColor;
           uniform vec3 uFogHorizonColor;
           uniform vec3 uFogAbyssColor;
           uniform float uFogDensity;
           uniform vec3 uCameraPos;
           varying vec3 vWPWood;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distW = length(vWPWood - uCameraPos);
           float fW = max(
             1.0 - exp(-pow(distW * uFogDensity, 1.32)),
             smoothstep(74.0, 106.0, distW)
           );
           float abW = smoothstep(38.0, 68.0, uCameraPos.y - vWPWood.y);
           vec3 uFogW = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 96.0, distW));
           vec3 tFogW = mix(uFogW, uFogAbyssColor, abW * 0.85);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, tFogW, clamp(max(fW, abW * 0.84), 0.0, 1.0));`
        );
    };
  }

  private applyAtmosphericFogShader(mat: THREE.MeshStandardMaterial): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogAbyssColor = this.fogUniforms.uFogAbyssColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWorldPosCustom;`)
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 wpC = vec4( transformed, 1.0 );
           #ifdef USE_INSTANCING
             wpC = instanceMatrix * wpC;
           #endif
           wpC = modelMatrix * wpC;
           vWorldPosCustom = wpC.xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uFogNearColor;
           uniform vec3 uFogHorizonColor;
           uniform vec3 uFogAbyssColor;
           uniform float uFogDensity;
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosCustom;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distP = length(vWorldPosCustom - uCameraPos);
           float distFogP = max(
             1.0 - exp(-pow(distP * uFogDensity, 1.32)),
             smoothstep(74.0, 106.0, distP)
           );
           float abyssTP = smoothstep(38.0, 68.0, uCameraPos.y - vWorldPosCustom.y);
           vec3 upperFogP = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 96.0, distP));
           vec3 targetFogP = mix(upperFogP, uFogAbyssColor, abyssTP * 0.85);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, targetFogP, clamp(max(distFogP, abyssTP * 0.84), 0.0, 1.0));`
        );
    };
  }

  private buildLampLightPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const pl = new THREE.PointLight('#e8b878', 0, 16.5, 1.7);
      this.scene.add(pl);
      this.lampLights.push(pl);
    }
  }

  /**
   * Computes procedural cell info at `(gx, gz)` on ANY vertical `tier ∈ ℤ`, including:
   *  - Hidden Inter-Tier Rifts (`tier <-> tier + 1`) with just slightly more staggered ledges (`~2.2m..2.45m` climbable jumps!)
   *  - Intertwined Frontier & Concrete Desolation Zone (`Зона опустения`)!
   */
  private sampleCellRaw(gx: number, gz: number, tier = 0): CellInfo {
    const tierSeed = this.getTierSeed(tier);
    const yBaseOffset = getTierBaseY(tier);
    const tierCeilY = getTierCeilingY(tier);
    const [offX, offZ] = this.getTierSectorOffsets(tier);
    const sgx = gx + offX;
    const sgz = gz + offZ;
    const desolationFactor = this.computeDesolationFactor(sgx, sgz, gx, gz, tierSeed, tier === 0);
    const sector = this.classifySectorWithSeed(sgx, sgz, gx, gz, tierSeed, tier === 0);

    // Intertwined dithering: in the border zone (0.22..0.78), wooden & concrete stacks interweave organically!
    const interweaveRoll = hash2i(sgx * 3 + 7, sgz * 3 - 11, tierSeed + 4721);
    const isConcrete =
      desolationFactor >= 0.78 ||
      (desolationFactor >= 0.22 && desolationFactor > 0.22 + interweaveRoll * 0.54);

    const empty: CellInfo = {
      exists: false,
      topY: -999999,
      axis: 'Z',
      sector,
      isConcrete,
      desolationFactor,
      hasSandCap: false,
      hasSandStream: false,
      hasIntertwinedTendril: false,
      tiltX: 0,
      tiltZ: 0,
      connectPosZ: false,
      connectPosX: false,
      reachesCeiling: false,
      hasLamp: false,
      lampUnstable: false,
      hasBookStack: false,
      scatteredPages: 0,
      plaqueVariant: -1,
    };

    // The through-route turns across the grid instead of drawing a straight
    // runway from the balcony. Adjacent generated cells still form branches.
    if (isMainRouteCell(gx, gz, tier, this.worldSeed)) {
      const along = -gz - 1;
      return {
        ...empty,
        exists: true,
        topY: yBaseOffset + 2.16 * Math.sin(along / 28),
        axis: 'Z',
        isConcrete,
        hasSandCap: false,
      };
    }

    // -------------------------------------------------------------------------
    // A. HIDDEN INTER-TIER RIFT: ASYMMETRIC PARKOUR CHIMNEY (`tier` -> `tier + 1`)
    //    Rare, concealed behind monolith stacks, with JUST enough extra ledges
    //    (~2.2m .. 2.45m vertical spacing from surrounding floor) to be reliably climbable!
    // -------------------------------------------------------------------------
    const upWell = this.findNearbyWellCenter(gx, gz, tier);
    if (upWell) {
      const [ux, uz] = this.orientRiftDelta(
        gx - upWell[0],
        gz - upWell[1],
        upWell[0],
        upWell[1],
        tier
      );
      const hTilt = hash2i(gx, gz, tierSeed + 613) - 0.5;

      // Towering floor-to-ceiling monoliths on 3 sides conceal the rift & provide wallrun walls!
      if (
        (ux === -2 && uz >= -1 && uz <= 1) ||
        (ux === 2 && (uz === 0 || uz === -1)) ||
        (uz === -2 && (ux === -1 || ux === 1))
      ) {
        return {
          ...empty,
          exists: true,
          topY: tierCeilY,
          axis: Math.abs(ux) === 2 ? 'Z' : 'X',
          reachesCeiling: true,
        };
      }

      // Open vertical rift core (drop shaft / parkour jump space)
      if ((ux === 0 && (uz === 0 || uz === -1)) || (ux === -1 && uz === 2)) {
        return empty;
      }

      // Subtle staggered ledges starting right from surrounding sunken floor (-4.2m) up to +19.4m!
      // Every step is +2.1m .. +2.45m vertically (no staircase look, 100% climbable via jump + mantle / wallrun!)
      let riftRelY: number | null = null;
      let axis: 'X' | 'Z' = 'Z';
      let hasDimLamp = false;

      if (ux === 2 && uz === 3) {
        riftRelY = -4.2;
        axis = 'Z';
      } else if (ux === 1 && uz === 3) {
        riftRelY = -1.8;
        axis = 'X';
      } else if (ux === 0 && uz === 3) {
        riftRelY = 0.6;
        axis = 'X';
      } else if (ux === -1 && uz === 3) {
        riftRelY = 3.0;
        axis = 'Z';
      } else if (ux === 0 && uz === 2) {
        riftRelY = 5.4;
        axis = 'X';
      } else if (ux === 1 && uz === 2) {
        riftRelY = 7.7;
        axis = 'Z';
        hasDimLamp = true;
      } else if (ux === 1 && uz === 1) {
        riftRelY = 10.1;
        axis = 'Z';
      } else if (ux === 0 && uz === 1) {
        riftRelY = 12.4;
        axis = 'X';
      } else if (ux === -1 && uz === 1) {
        riftRelY = 14.7;
        axis = 'X';
      } else if (ux === -1 && uz === 0) {
        riftRelY = 17.0;
        axis = 'Z';
        hasDimLamp = true;
      } else if (ux === 1 && uz === 0) {
        riftRelY = 19.3; // Emerges cleanly into upper tier's sunken fault (= nextTierBase - 10.7m -> -8.4m -> -6.0m)!
        axis = 'Z';
      }

      if (riftRelY !== null) {
        return {
          ...empty,
          exists: true,
          topY: yBaseOffset + riftRelY,
          axis,
          tiltX: hTilt * 0.016,
          tiltZ: -hTilt * 0.014,
          hasLamp: hasDimLamp,
          lampUnstable: true,
          hasSandCap: isConcrete && hash2i(gx, gz, tierSeed + 619) > 0.45,
          scatteredPages: !isConcrete && ux === 1 && uz === 2 ? 2 : 0,
        };
      }
    }

    // -------------------------------------------------------------------------
    // B. SUNKEN FAULT EMERGENCE FROM `tier - 1` INTO `tier`
    // -------------------------------------------------------------------------
    const downWell = this.findNearbyWellCenter(gx, gz, tier - 1);
    if (downWell) {
      const [ux, uz] = this.orientRiftDelta(
        gx - downWell[0],
        gz - downWell[1],
        downWell[0],
        downWell[1],
        tier - 1
      );
      const hTilt = hash2i(gx, gz, tierSeed + 877) - 0.5;

      if (Math.abs(ux) <= 1 && Math.abs(uz) <= 1) {
        return empty;
      }

      if (ux === 1 && uz === -2) {
        return {
          ...empty,
          exists: true,
          topY: yBaseOffset - 8.5,
          axis: 'Z',
          tiltX: hTilt * 0.018,
          tiltZ: hTilt * 0.014,
          hasSandCap: isConcrete,
          scatteredPages: isConcrete ? 0 : 1,
        };
      }
      if ((ux === 2 && uz === -1) || (ux === 0 && uz === -2)) {
        return {
          ...empty,
          exists: true,
          topY: yBaseOffset - 6.2,
          axis: 'X',
          tiltX: -hTilt * 0.015,
          hasLamp: ux === 2 && uz === -1,
          lampUnstable: true,
        };
      }
      if (ux === -1 && uz === -2) {
        return {
          ...empty,
          exists: true,
          topY: yBaseOffset - 4.0,
          axis: 'X',
        };
      }
    }

    // -------------------------------------------------------------------------
    // C. SEED-MUTATING DREAM ENTRANCE ("threshold")
    // -------------------------------------------------------------------------
    if (tier === 0 && !this.isAlternateAbyssRealm) {
      if (Math.abs(gx) <= 2 && gz >= 0 && gz <= 2) {
        return empty; // Stone Balcony
      }

      if (Math.abs(gx) <= 5 && gz === 3) {
        return { ...empty, exists: true, isConcrete: false, topY: tierCeilY, axis: 'X', reachesCeiling: true };
      }

      if ((Math.abs(gx) === 3 || Math.abs(gx) === 4) && gz >= 0 && gz <= 2) {
        return { ...empty, exists: true, isConcrete: false, topY: tierCeilY, axis: 'Z', reachesCeiling: true };
      }

      if (Math.abs(gx) <= 4 && gz <= -1 && gz >= -10) {
        const archetype = this.getDreamArchetype();
        const distForward = -gz;
        const absX = Math.abs(gx);
        const hCell = hash2i(gx, gz, tierSeed + 71);
        const hAlt = hash2i(gx + 19, gz - 13, tierSeed + 193);

        if (archetype === 0) {
          if (gx === 0 && distForward >= 7 && distForward <= 9) return empty;
          if (absX === 2 && distForward === 6) return empty;
          const axis: 'Z' | 'X' = distForward === 5 || distForward === 10 ? 'X' : 'Z';
          let topY =
            absX <= 1
              ? -0.22 - (distForward - 1) * 0.44 - (absX === 0 ? 0.14 : 0)
              : Math.min(CEILING_Y - 5.2, (absX - 1) * 2.1 + 2.8) - distForward * 0.68;
          topY = Math.round(topY / 0.36) * 0.36;
          return {
            ...empty,
            exists: true,
            isConcrete: false,
            topY,
            axis,
            hasLamp: (gx === -3 && gz === -3) || (gx === 2 && gz === -5) || (gx === -1 && gz === -7),
            lampUnstable: gx === 2 && gz === -5,
            hasBookStack: absX <= 2 && hCell > 0.82,
            scatteredPages: distForward <= 4 && absX <= 2 ? 2 : 0,
            plaqueVariant: gx === 1 && gz === -4 ? 0 : -1,
          };
        }

        if (archetype === 1) {
          if (absX <= 1 && distForward >= 2 && distForward <= 8) return empty;
          if (gx === 0 && distForward === 1) return empty;
          if (absX === 3 && distForward % 3 === 0) {
            return { ...empty, exists: true, isConcrete: false, topY: tierCeilY, axis: 'Z', reachesCeiling: true };
          }
          const axis: 'Z' | 'X' = distForward === 9 ? 'X' : 'Z';
          const wave = (hCell - 0.5) * 1.4;
          const topY =
            distForward === 1
              ? -0.36 + (gx > 0 ? 0.36 : 0)
              : Math.round((-0.5 - distForward * 0.25 + wave) / 0.36) * 0.36;
          return {
            ...empty,
            exists: true,
            isConcrete: false,
            topY,
            axis,
            hasLamp: absX === 2 && (distForward === 2 || distForward === 6 || distForward === 9),
            lampUnstable: hAlt > 0.7,
            hasBookStack: hCell > 0.78,
            plaqueVariant: absX === 2 && distForward === 4 ? Math.abs(tierSeed) % 4 : -1,
          };
        }

        if (archetype === 2) {
          if (distForward >= 3 && hCell < 0.22 && absX !== 1) return empty;
          const axis: 'Z' | 'X' = distForward % 2 === 0 ? 'X' : 'Z';
          const climbY =
            distForward === 1
              ? 0.36 + (absX === 0 ? 0.36 : 0)
              : Math.min(CEILING_Y - 5.4, 0.4 + distForward * 0.82 + (hAlt - 0.4) * 1.2 - absX * 0.35);
          const topY = Math.round(climbY / 0.36) * 0.36;
          return {
            ...empty,
            exists: true,
            isConcrete: false,
            topY,
            axis,
            hasLamp: hCell > 0.82,
            lampUnstable: false,
            hasBookStack: hAlt > 0.80,
            scatteredPages: hCell < 0.35 ? 1 : 0,
            plaqueVariant: gx === 0 && distForward === 3 ? (Math.abs(tierSeed) + 1) % 4 : -1,
          };
        }

        if (archetype === 3) {
          if (distForward === 1 && absX <= 1) {
            return {
              ...empty,
              exists: true,
              isConcrete: false,
              topY: gx === 0 ? 0.0 : -0.36,
              axis: 'X',
              hasLamp: gx === -1,
            };
          }
          if (
            (distForward === 3 && (gx === -1 || gx === 2)) ||
            (distForward === 5 && (gx === 0 || gx === -3)) ||
            (distForward === 7 && (gx === 1 || gx === -2)) ||
            (distForward === 9 && absX === 2)
          ) {
            return { ...empty, exists: true, isConcrete: false, topY: tierCeilY, axis: 'Z', reachesCeiling: true };
          }
          if (hCell < 0.28) return empty;
          const topY = Math.round((-1.1 + hAlt * 3.4 - distForward * 0.28) / 0.36) * 0.36;
          return {
            ...empty,
            exists: true,
            isConcrete: false,
            topY,
            axis: hCell > 0.5 ? 'Z' : 'X',
            hasLamp: hCell > 0.84,
            lampUnstable: hAlt > 0.8,
            hasBookStack: hCell > 0.72 && hCell <= 0.84,
          };
        }

        if (distForward === 1) {
          if (gx === -1 || gx === 1) {
            return {
              ...empty,
              exists: true,
              isConcrete: false,
              topY: gx < 0 ? -0.72 : 0.0,
              axis: 'Z',
              tiltX: (hCell - 0.5) * 0.02,
              tiltZ: (hAlt - 0.5) * 0.02,
              scatteredPages: 2,
            };
          }
          return empty;
        }
        if (hCell < 0.36) return empty;
        const ruinY = Math.round((-1.8 - distForward * 0.42 + (hAlt - 0.35) * 3.6) / 0.36) * 0.36;
        return {
          ...empty,
          exists: true,
          isConcrete: false,
          topY: ruinY,
          axis: hAlt > 0.5 ? 'X' : 'Z',
          tiltX: (hCell - 0.5) * 0.022,
          tiltZ: (hAlt - 0.5) * 0.022,
          hasLamp: hCell > 0.83,
          lampUnstable: true,
          hasBookStack: hAlt > 0.76,
          scatteredPages: hCell > 0.65 ? 2 : 0,
          plaqueVariant: distForward === 4 && absX <= 2 && hCell > 0.75 ? (Math.abs(tierSeed) + 2) % 4 : -1,
        };
      }
    }

    // -------------------------------------------------------------------------
    // C2. ENCLOSED SHELF SANCTUMS / ANOMALY CHAMBERS («ЗАМКНУТАЯ КАМЕРА АНОМАЛИИ»)
    // -------------------------------------------------------------------------
    const ch = this.getChamberSpecAtCell(sgx, sgz, gx, gz, tier);
    if (ch) {
      const { dx, dz, floorY, roofY, doorAlongZ, isConcrete: chConc } = ch;

      // Exterior stepping-stone porches right outside the 2 doorways (|dx|===3 or |dz|===3)
      if (Math.abs(dx) === 3 || Math.abs(dz) === 3) {
        const isPorch =
          (doorAlongZ && dx === 0 && Math.abs(dz) === 3) ||
          (!doorAlongZ && dz === 0 && Math.abs(dx) === 3);
        if (isPorch) {
          return {
            ...empty,
            exists: true,
            sector: 'anomaly_chamber',
            isConcrete: chConc,
            topY: floorY - 0.36,
            axis: doorAlongZ ? 'Z' : 'X',
            hasLamp: true,
            lampUnstable: true,
          };
        }
      } else {
        // Inside 5x5 chamber footprint (|dx| <= 2 && |dz| <= 2)
        const isPerimeter = Math.abs(dx) === 2 || Math.abs(dz) === 2;
        const isDoorway =
          (doorAlongZ && dx === 0 && Math.abs(dz) === 2) ||
          (!doorAlongZ && dz === 0 && Math.abs(dx) === 2);

        if (isPerimeter && !isDoorway) {
          // Tall solid enclosing bookcase / concrete wall rising all the way to chamber roof!
          return {
            ...empty,
            exists: true,
            sector: 'anomaly_chamber',
            isConcrete: chConc,
            topY: roofY,
            axis: Math.abs(dx) === 2 ? 'Z' : 'X',
            hasSandCap: chConc,
            reachesCeiling: false,
          };
        }

        // Interior 3x3 courtyard + open doorway threshold -> flat walkable floor!
        const isCenter = dx === 0 && dz === 0;
        const isNoteSpot = (doorAlongZ && dx === 1 && dz === 0) || (!doorAlongZ && dx === 0 && dz === 1);
        return {
          ...empty,
          exists: true,
          sector: 'anomaly_chamber',
          isConcrete: chConc,
          topY: floorY,
          axis: 'Z',
          hasSandCap: chConc && !isCenter,
          hasSandStream: ch.kind === 'upward_ash' && isCenter,
          hasLamp: Math.abs(dx) === 1 && Math.abs(dz) === 1 && ch.kind === 'sanctum',
          lampUnstable: true,
          hasBookStack: Math.abs(dx) === 1 && dz === 0 && !isNoteSpot,
          scatteredPages: isCenter ? 3 : 1,
          plaqueVariant: isNoteSpot ? 2 : -1,
        };
      }
    }

    // -------------------------------------------------------------------------
    // D. CONCRETE DESOLATION ZONE («ЗОНА ОПУСТЕНИЯ») & INTERTWINED FRONTIER!
    //    Ancient collapsed topology: wide empty chasms, narrow wallrun concrete fins,
    //    tilted sunken monoliths, dead lamps, and parkour-only crossings!
    // -------------------------------------------------------------------------
    const macroX = Math.floor(sgx / 6);
    const macroZ = Math.floor(sgz / 6);
    const macroHash = hash2i(macroX, macroZ, tierSeed + 101);
    const cellHash = hash2i(sgx, sgz, tierSeed + 303);

    const localX = ((sgx % 6) + 6) % 6;
    const localZ = ((sgz % 6) + 6) % 6;
    const isArteryBorder = localX === 0 || localZ === 0;

    if (sector === 'desolation_zone' || (sector === 'intertwined_rift' && isConcrete)) {
      const isDeepDesolation = sector === 'desolation_zone';
      const localX10 = ((sgx % 10) + 10) % 10;
      const localZ10 = ((sgz % 10) + 10) % 10;
      const ruinBlockX = Math.floor(sgx / 10);
      const ruinBlockZ = Math.floor(sgz / 10);
      const ruinHash = hash2i(ruinBlockX, ruinBlockZ, tierSeed + 2909);

      // 1) Tall Cracked Concrete Wallrun Curtain Fins bordering wide chasms!
      //    Players must sprint + horizontal-wallrun along these concrete fins to cross 6–8m voids!
      const isWallrunFinZ =
        isDeepDesolation &&
        localX10 === 0 &&
        localZ10 >= 2 &&
        localZ10 <= 7 &&
        ruinHash > 0.34;
      const isWallrunFinX =
        isDeepDesolation &&
        localZ10 === 0 &&
        localX10 >= 2 &&
        localX10 <= 7 &&
        ruinHash <= 0.66;

      if (isWallrunFinZ || isWallrunFinX) {
        return {
          ...empty,
          exists: true,
          topY: tierCeilY,
          axis: isWallrunFinZ ? 'Z' : 'X',
          sector,
          isConcrete: true,
          desolationFactor,
          reachesCeiling: true,
        };
      }

      // 2) Vast collapsed chasms & sunken voids (~50% empty in deep Desolation!)
      //    Clears wide spaces right beside wallrun fins AND carves large eroded craters.
      if (isDeepDesolation) {
        const besideFinVoid =
          (localX10 === 1 || localX10 === 9) && localZ10 >= 2 && localZ10 <= 7 && ruinHash > 0.34;
        const centerCrater =
          localX10 >= 3 && localX10 <= 7 && localZ10 >= 3 && localZ10 <= 7 && cellHash < 0.64;
        const erosionNoise = fbm2D(sgx * 0.095 - 14.2, sgz * 0.095 + 9.7, tierSeed + 3701, 2);

        if (besideFinVoid || centerCrater || erosionNoise < 0.43 || cellHash < 0.34) {
          return empty;
        }
      } else {
        // Intertwined frontier: moderately fractured (more gaps than archive, transitioning to desolation)
        if (!isArteryBorder && cellHash < 0.28) {
          return empty;
        }
      }

      const axis: 'Z' | 'X' =
        localZ10 === 0 ? 'X' : localX10 === 0 ? 'Z' : ruinHash < 0.5 ? 'Z' : 'X';

      const slabWave = fbm2D(sgx * 0.042, sgz * 0.042, tierSeed + 1505, 3);
      const stepJitter = fbm2D(sgx * 0.14, sgz * 0.14, tierSeed + 1707, 2);

      // Sharper vertical parkour elevation steps in abandoned concrete ruins
      let rawY = -6.8 + slabWave * 11.2 + (stepJitter - 0.5) * 5.2;
      let reachesCeiling = false;

      if (localX10 === 5 && localZ10 === 5 && cellHash > 0.84) {
        rawY = CEILING_Y;
        reachesCeiling = true;
      } else {
        rawY = Math.round(rawY / 0.72) * 0.72;
        rawY = Math.max(-11.2, Math.min(CEILING_Y - 5.2, rawY));
      }

      // Visibly crooked, sunken, centuries-abandoned concrete lean!
      const tiltMag = isDeepDesolation ? 0.115 : 0.045;
      const tiltX = reachesCeiling ? 0 : (hash2i(sgx, sgz, 2451) - 0.5) * tiltMag;
      const tiltZ = reachesCeiling ? 0 : (hash2i(sgx, sgz, 2783) - 0.5) * tiltMag;

      // Almost all lamps in Desolation died ages ago — only rare dying sputtering cold lamps remain!
      const hasLamp = !reachesCeiling && cellHash > (isDeepDesolation ? 0.968 : 0.925);
      const hasSandCap = !reachesCeiling && hash2i(sgx, sgz, tierSeed + 3391) > 0.26;
      const hasSandStream =
        !reachesCeiling && desolationFactor > 0.52 && hash2i(sgx, sgz, tierSeed + 3911) > 0.915;
      const hasIntertwinedTendril =
        !reachesCeiling &&
        ((desolationFactor >= 0.18 && desolationFactor <= 0.86 && hash2i(sgx, sgz, tierSeed + 4111) > 0.56) ||
          (isDeepDesolation && hash2i(sgx, sgz, tierSeed + 4129) > 0.82));

      const noteRoll = hash2i(sgx, sgz, tierSeed + 4889);
      const plaqueVariant = !reachesCeiling && !hasLamp && noteRoll > 0.925 ? 2 : -1;

      return {
        exists: true,
        topY: yBaseOffset + rawY,
        axis,
        sector,
        isConcrete: true,
        desolationFactor,
        hasSandCap,
        hasSandStream,
        hasIntertwinedTendril,
        tiltX,
        tiltZ,
        connectPosZ: false,
        connectPosX: false,
        reachesCeiling,
        hasLamp,
        lampUnstable: true,
        hasBookStack: !reachesCeiling && !hasLamp && cellHash > 0.74 && cellHash <= 0.90,
        scatteredPages: !reachesCeiling && cellHash > 0.82 ? 1 : 0,
        plaqueVariant,
      };
    }

    // -------------------------------------------------------------------------
    // E. ENDLESS WOODEN ARCHIVE HALLS (with gnarled root tendrils near the border!)
    // -------------------------------------------------------------------------
    if (sector === 'abyssal_well') {
      const wellCellX = Math.round(sgx / 22) * 22;
      const wellCellZ = Math.round(sgz / 22) * 22;
      const dxW = sgx - wellCellX;
      const dzW = sgz - wellCellZ;
      const distW = Math.hypot(dxW, dzW);

      if (distW < 4.2) {
        return empty;
      }

      const axis: 'Z' | 'X' = Math.abs(dxW) > Math.abs(dzW) ? 'Z' : 'X';
      const ringHeight = -9.6 + (distW - 4.2) * 1.85;
      const localTopY = Math.max(-10.8, Math.min(5.04, Math.round(ringHeight / 0.72) * 0.72));
      return {
        ...empty,
        exists: true,
        isConcrete: false,
        topY: yBaseOffset + localTopY,
        axis,
        hasLamp: cellHash > 0.85,
        lampUnstable: cellHash > 0.95,
        hasBookStack: cellHash > 0.78 && cellHash <= 0.85,
        plaqueVariant: distW >= 5.0 && distW < 6.0 && cellHash > 0.92 ? 3 : -1,
      };
    }

    if (
      !isArteryBorder &&
      sector !== 'dense_stacks' &&
      macroHash > 0.72 &&
      localX >= 2 &&
      localX <= 4 &&
      localZ >= 2 &&
      localZ <= 4
    ) {
      return empty;
    }
    const gapChance = sector === 'sunken_ruin' ? 0.17 : sector === 'dense_stacks' ? 0.08 : 0.12;
    if (!isArteryBorder && cellHash < gapChance) {
      return empty;
    }

    const axis: 'Z' | 'X' =
      localZ === 0 ? 'X' : localX === 0 ? 'Z' : macroHash < 0.5 ? 'Z' : 'X';

    const basinWave = fbm2D(sgx * 0.042, sgz * 0.042, tierSeed + 505, 3);
    const detailStep = fbm2D(sgx * 0.12, sgz * 0.12, tierSeed + 707, 2);

    let biomeBias = 0;
    if (sector === 'ceiling_gallery') {
      biomeBias = 5.8;
    } else if (sector === 'dense_stacks') {
      biomeBias = 2.6;
    } else if (sector === 'sunken_ruin') {
      biomeBias = -2.2;
    }

    const smoothBiasWeight = fbm2D(sgx * 0.032 + 11.3, sgz * 0.032 - 7.1, tierSeed + 401, 2);
    let rawY =
      -5.8 + basinWave * 9.6 + (detailStep - 0.5) * 3.8 + biomeBias * (0.55 + smoothBiasWeight * 0.65);

    let reachesCeiling = false;
    if (!isArteryBorder && sector === 'dense_stacks' && localX === 3 && cellHash > 0.68) {
      rawY = CEILING_Y;
      reachesCeiling = true;
    } else if (!isArteryBorder && localX === 3 && localZ === 3 && macroHash < 0.16 && cellHash > 0.65) {
      rawY = CEILING_Y;
      reachesCeiling = true;
    } else {
      rawY = Math.round(rawY / 0.72) * 0.72;
      rawY = Math.max(-10.8, Math.min(CEILING_Y - 5.8, rawY));
    }

    let tiltX = 0;
    let tiltZ = 0;
    if ((sector === 'sunken_ruin' || sector === 'intertwined_rift') && !reachesCeiling) {
      tiltX = (hash2i(sgx, sgz, 1451) - 0.5) * 0.016;
      tiltZ = (hash2i(sgx, sgz, 1783) - 0.5) * 0.016;
    }

    const lampThresh = 0.905;
    const hasLamp = !reachesCeiling && cellHash > lampThresh;
    const lampUnstable = sector === 'sunken_ruin' || sector === 'intertwined_rift' || cellHash > 0.965;
    const hasBookStack =
      !reachesCeiling &&
      !hasLamp &&
      cellHash > (sector === 'sunken_ruin' ? 0.72 : 0.81) &&
      cellHash <= lampThresh;
    const scatteredPages =
      !reachesCeiling && sector === 'sunken_ruin' && cellHash > 0.66
        ? 1 + Math.floor(hash2i(sgx, sgz, 2027) * 2)
        : !reachesCeiling && cellHash > 0.89
        ? 1
        : 0;
    const plaqueVariant =
      !reachesCeiling && !hasLamp && cellHash > 0.745 && cellHash <= 0.805
        ? Math.floor(hash2i(sgx, sgz, tierSeed + 999) * 4)
        : -1;

    const hasIntertwinedTendril =
      !reachesCeiling &&
      desolationFactor >= 0.18 &&
      desolationFactor <= 0.82 &&
      hash2i(sgx, sgz, tierSeed + 4111) > 0.64;

    return {
      exists: true,
      topY: yBaseOffset + rawY,
      axis,
      sector,
      isConcrete: false,
      desolationFactor,
      hasSandCap: desolationFactor > 0.35 && !reachesCeiling && hash2i(sgx, sgz, tierSeed + 4177) > 0.65,
      hasSandStream: false,
      hasIntertwinedTendril,
      tiltX,
      tiltZ,
      connectPosZ: false,
      connectPosX: false,
      reachesCeiling,
      hasLamp,
      lampUnstable,
      hasBookStack,
      scatteredPages,
      plaqueVariant,
    };
  }

  private getCellWithConnections(gx: number, gz: number, tier = 0): CellInfo {
    const c = this.sampleCellRaw(gx, gz, tier);
    if (!c.exists) return c;
    if (isMainRouteCell(gx, gz, tier, this.worldSeed)) {
      // Turns are connected side-to-side; one gap on each straight section
      // needs a jump. Both sides of every gap remain stable and level enough.
      const n = -gz - 1;
      c.connectPosX = isMainRouteCell(gx + 1, gz, tier, this.worldSeed);
      c.connectPosZ = isMainRouteCell(gx, gz + 1, tier, this.worldSeed) && n % 7 !== 4;
      return c;
    }

    // Seamless solid floor & walls inside 5x5 Anomaly Chambers!
    const [offX, offZ] = this.getTierSectorOffsets(tier);
    const ch = this.getChamberSpecAtCell(gx + offX, gz + offZ, gx, gz, tier);
    if (ch && Math.abs(ch.dx) <= 2 && Math.abs(ch.dz) <= 2) {
      const nz = this.sampleCellRaw(gx, gz + 1, tier);
      const chZ = this.getChamberSpecAtCell(gx + offX, gz + 1 + offZ, gx, gz + 1, tier);
      if (nz.exists && chZ && Math.abs(chZ.dx) <= 2 && Math.abs(chZ.dz) <= 2 && Math.abs(c.topY - nz.topY) < 0.25) {
        c.connectPosZ = true;
      }
      const nx = this.sampleCellRaw(gx + 1, gz, tier);
      const chX = this.getChamberSpecAtCell(gx + 1 + offX, gz + offZ, gx + 1, gz, tier);
      if (nx.exists && chX && Math.abs(chX.dx) <= 2 && Math.abs(chX.dz) <= 2 && Math.abs(c.topY - nx.topY) < 0.25) {
        c.connectPosX = true;
      }
      return c;
    }

    // Keep rift ledges isolated so rifts never turn into staircases!
    const upWell = this.findNearbyWellCenter(gx, gz, tier);
    if (upWell && Math.abs(gx - upWell[0]) <= 3 && Math.abs(gz - upWell[1]) <= 3) {
      return c;
    }
    const downWell = this.findNearbyWellCenter(gx, gz, tier - 1);
    if (downWell && Math.abs(gx - downWell[0]) <= 2 && Math.abs(gz - downWell[1]) <= 2) {
      return c;
    }

    // In Concrete Desolation, spans collapsed long ago — almost zero automatic bridges!
    if (c.sector === 'desolation_zone') {
      return c;
    }

    const tierSeed = this.getTierSeed(tier);
    const minBreakRoll = c.sector === 'intertwined_rift' ? 0.62 : 0.25;

    if (c.axis === 'Z') {
      const nz = this.sampleCellRaw(gx, gz + 1, tier);
      const breakHash = hash2i(gx + offX, gz + offZ, tierSeed + 1231);
      if (nz.exists && nz.axis === 'Z' && Math.abs(c.topY - nz.topY) <= 1.85 && breakHash > minBreakRoll) {
        c.connectPosZ = true;
      }
    }

    if (c.axis === 'X') {
      const nx = this.sampleCellRaw(gx + 1, gz, tier);
      const breakHash = hash2i(gx + offX, gz + offZ, tierSeed + 1619);
      if (nx.exists && nx.axis === 'X' && Math.abs(c.topY - nx.topY) <= 1.85 && breakHash > minBreakRoll) {
        c.connectPosX = true;
      }
    }

    return c;
  }

  private appendTierCellToChunk(chunk: ChunkData, gx: number, gz: number, tier: number): void {
    const cell = this.getCellWithConnections(gx, gz, tier);
    if (!cell.exists) return;

    const wx = gx * GRID_PITCH;
    const wz = gz * GRID_PITCH;
    const tierBottomY = getTierBaseY(tier) + TIER_BOTTOM_OFFSET;
    const tierCeilingY = getTierCeilingY(tier);
    const tierSeed = this.getTierSeed(tier);
    const sy = Math.max(6.0, cell.topY - tierBottomY);
    const cellKey = `${tier}:${gx}:${gz}`;

    const seedU = hash2i(gx, gz, tierSeed + 41) * 5.0;
    const tint = cell.isConcrete
      ? 0.82 + hash2i(gx, gz, tierSeed + 83) * 0.28
      : 0.80 + hash2i(gx, gz, tierSeed + 83) * 0.34;

    const surfaceMat: SurfaceMaterial = cell.hasSandCap && cell.hasSandStream
      ? 'sand'
      : cell.isConcrete
      ? 'concrete'
      : 'wood';

    // Determine if this standalone shelf borders a chasm and is eligible for the single-shelf tipping event!
    let canTip = false;
    let tipDirX = 0;
    let tipDirZ = 0;
    let tipRisk = 0;
    if (
      !isMainRouteCell(gx, gz, tier, this.worldSeed) &&
      !cell.reachesCeiling &&
      !cell.connectPosX &&
      !cell.connectPosZ &&
      !cell.hasLamp && !cell.hasBookStack && cell.plaqueVariant < 0 && !cell.hasSandCap &&
      cell.sector !== 'threshold' &&
      cell.sector !== 'anomaly_chamber' &&
      !(tier === 0 && Math.hypot(gx, gz - 2) < 6)
    ) {
      const nPosX = this.sampleCellRaw(gx + 1, gz, tier);
      const nNegX = this.sampleCellRaw(gx - 1, gz, tier);
      const nPosZ = this.sampleCellRaw(gx, gz + 1, tier);
      const nNegZ = this.sampleCellRaw(gx, gz - 1, tier);

      if (!nPosX.exists) {
        canTip = true;
        tipDirX = 1;
      } else if (!nNegX.exists) {
        canTip = true;
        tipDirX = -1;
      } else if (!nPosZ.exists) {
        canTip = true;
        tipDirZ = 1;
      } else if (!nNegZ.exists) {
        canTip = true;
        tipDirZ = -1;
      }

      if (canTip) {
        tipRisk =
          cell.sector === 'desolation_zone' || cell.sector === 'sunken_ruin'
            ? 0.14
            : cell.sector === 'intertwined_rift'
            ? 0.09
            : 0.038;
      }
    }

    chunk.shelfBoxes.push({
      cellKey,
      x: wx,
      y: cell.topY - sy * 0.5,
      z: wz,
      sx: SHELF_WIDTH,
      sy,
      sz: SHELF_WIDTH,
      topY: cell.topY,
      tiltX: cell.tiltX,
      tiltZ: cell.tiltZ,
      seedU,
      tint,
      hasCornice: !cell.reachesCeiling,
      isConcrete: cell.isConcrete,
    });

    chunk.colliders.push({
      minX: wx - SHELF_WIDTH * 0.5,
      maxX: wx + SHELF_WIDTH * 0.5,
      minZ: wz - SHELF_WIDTH * 0.5,
      maxZ: wz + SHELF_WIDTH * 0.5,
      minY: tierBottomY,
      topY: cell.topY,
      surface: surfaceMat,
      cellKey,
      canTip,
      tipDirX,
      tipDirZ,
      isConcrete: cell.isConcrete,
      tipRisk,
    });

    // Enclosed Anomaly Chamber roof slab & central anomaly registration!
    const [offX, offZ] = this.getTierSectorOffsets(tier);
    const ch = this.getChamberSpecAtCell(gx + offX, gz + offZ, gx, gz, tier);
    if (ch && Math.abs(ch.dx) <= 2 && Math.abs(ch.dz) <= 2) {
      // Lintel over doorway + solid roof slab over interior so the room is truly enclosed!
      const isPerimeterNonDoor =
        (Math.abs(ch.dx) === 2 || Math.abs(ch.dz) === 2) && cell.topY >= ch.roofY - 0.1;
      if (!isPerimeterNonDoor) {
        const roofThick = 0.68;
        chunk.shelfBoxes.push({
          x: wx,
          y: ch.roofY - roofThick * 0.5,
          z: wz,
          sx: GRID_PITCH + 0.04,
          sy: roofThick,
          sz: GRID_PITCH + 0.04,
          topY: ch.roofY,
          tiltX: 0,
          tiltZ: 0,
          seedU: seedU + 0.55,
          tint: tint * 0.92,
          hasCornice: true,
          isConcrete: ch.isConcrete,
        });
        chunk.colliders.push({
          minX: wx - GRID_PITCH * 0.5,
          maxX: wx + GRID_PITCH * 0.5,
          minZ: wz - GRID_PITCH * 0.5,
          maxZ: wz + GRID_PITCH * 0.5,
          minY: ch.roofY - roofThick,
          topY: ch.roofY,
          surface: ch.isConcrete ? 'concrete' : 'wood',
        });
      }

      if (ch.dx === 0 && ch.dz === 0) {
        // A continuous slab bridges both axes, including the gaps at tile intersections.
        const floorWidth = GRID_PITCH * 3;
        chunk.shelfBoxes.push({
          x: wx, y: ch.floorY - 0.14, z: wz, sx: floorWidth, sy: 0.28, sz: floorWidth,
          topY: ch.floorY, tiltX: 0, tiltZ: 0, seedU, tint, hasCornice: false, isConcrete: ch.isConcrete,
        });
        chunk.colliders.push({
          minX: wx - floorWidth / 2, maxX: wx + floorWidth / 2,
          minZ: wz - floorWidth / 2, maxZ: wz + floorWidth / 2,
          minY: ch.floorY - 0.28, topY: ch.floorY, surface: ch.isConcrete ? "concrete" : "wood",
        });
        chunk.anomalyChambers.push({
          id: `${tier}:${gx}:${gz}`,
          cx: wx,
          cy: ch.floorY,
          cz: wz,
          roofY: ch.roofY,
          kind: ch.kind,
          isConcrete: ch.isConcrete,
          phase: hash2i(gx, gz, tierSeed + 6199) * Math.PI * 2,
        });
      }
    }

    if (cell.connectPosZ) {
      const nz = this.sampleCellRaw(gx, gz + 1, tier);
      const spanTopY =
        Math.abs(cell.topY - nz.topY) > 0.45
          ? (cell.topY + nz.topY) * 0.5
          : Math.min(cell.topY, nz.topY);
      const spanSy = Math.max(6.0, spanTopY - tierBottomY);
      const spanZ = wz + GRID_PITCH * 0.5;
      const spanConcrete = cell.isConcrete || nz.isConcrete;
      chunk.shelfBoxes.push({
        x: wx,
        y: spanTopY - spanSy * 0.5,
        z: spanZ,
        sx: SHELF_WIDTH,
        sy: spanSy,
        sz: GAP_WIDTH + 0.02,
        topY: spanTopY,
        tiltX: cell.tiltX * 0.5,
        tiltZ: cell.tiltZ * 0.5,
        seedU: seedU + 0.33,
        tint,
        hasCornice: spanTopY < tierCeilingY - 0.25,
        isConcrete: spanConcrete,
      });

      chunk.colliders.push({
        minX: wx - SHELF_WIDTH * 0.5,
        maxX: wx + SHELF_WIDTH * 0.5,
        minZ: spanZ - GAP_WIDTH * 0.5,
        maxZ: spanZ + GAP_WIDTH * 0.5,
        minY: tierBottomY,
        topY: spanTopY,
        surface: spanConcrete ? (cell.hasSandCap && cell.hasSandStream ? 'sand' : 'concrete') : 'wood',
      });
    }

    if (cell.connectPosX || cell.bridgePosXTargetY !== undefined) {
      const nxCell = this.sampleCellRaw(gx + 1, gz, tier);
      const targetY =
        cell.bridgePosXTargetY !== undefined ? cell.bridgePosXTargetY : nxCell.topY;
      const spanTopY =
        Math.abs(cell.topY - targetY) > 0.45
          ? (cell.topY + targetY) * 0.5
          : Math.min(cell.topY, targetY);
      const spanSy = Math.max(6.0, spanTopY - tierBottomY);
      const spanX = wx + GRID_PITCH * 0.5;
      const spanConcrete = cell.isConcrete || nxCell.isConcrete;
      chunk.shelfBoxes.push({
        x: spanX,
        y: spanTopY - spanSy * 0.5,
        z: wz,
        sx: GAP_WIDTH + 0.02,
        sy: spanSy,
        sz: SHELF_WIDTH,
        topY: spanTopY,
        tiltX: cell.tiltX * 0.5,
        tiltZ: cell.tiltZ * 0.5,
        seedU: seedU + 0.33,
        tint,
        hasCornice: spanTopY < tierCeilingY - 0.25,
        isConcrete: spanConcrete,
      });

      chunk.colliders.push({
        minX: spanX - GAP_WIDTH * 0.5,
        maxX: spanX + GAP_WIDTH * 0.5,
        minZ: wz - SHELF_WIDTH * 0.5,
        maxZ: wz + SHELF_WIDTH * 0.5,
        minY: tierBottomY,
        topY: spanTopY,
        surface: spanConcrete ? (cell.hasSandCap && cell.hasSandStream ? 'sand' : 'concrete') : 'wood',
      });
    }

    // Sand piles only where a ceiling stream is visibly depositing it.
    if (cell.hasSandCap && cell.hasSandStream) {
      const driftCount = 1 + Math.floor(hash2i(gx, gz, tierSeed + 5101) * 2);
      for (let d = 0; d < driftCount; d++) {
        const dx = (hash3i(gx, d, gz, 5113) - 0.5) * 0.46;
        const dz = (hash3i(gx, d, gz, 5147) - 0.5) * 0.46;
        chunk.sandDrifts.push({
          x: wx + dx,
          y: cell.topY - 0.015,
          z: wz + dz,
          sx: 0.48 + hash3i(gx, d, gz, 5171) * 0.42,
          sy: 0.08 + hash3i(gx, d, gz, 5189) * 0.14,
          sz: 0.46 + hash3i(gx, d, gz, 5209) * 0.44,
          rotY: hash3i(gx, d, gz, 5231) * Math.PI * 2,
        });
      }
    }

    // Vertical Cascading Sand Streams pouring from ceiling fractures onto concrete stacks!
    if (cell.hasSandStream) {
      const streamH = Math.max(4.5, tierCeilingY - cell.topY);
      chunk.sandStreams.push({
        x: wx + (hash2i(gx, gz, 5303) - 0.5) * 0.35,
        y: cell.topY + streamH * 0.5,
        z: wz + (hash2i(gx, gz, 5323) - 0.5) * 0.35,
        width: 0.38 + hash2i(gx, gz, 5347) * 0.34,
        height: streamH,
        rotY: hash2i(gx, gz, 5381) * Math.PI,
        phase: hash2i(gx, gz, 5399) * 10.0,
      });
      // Always form a taller sand cone right where the sand cascade lands!
      chunk.sandDrifts.push({
        x: wx,
        y: cell.topY - 0.02,
        z: wz,
        sx: 0.84,
        sy: 0.26,
        sz: 0.84,
        rotY: 0,
      });
    }

    // Intertwined Gnarled Root-Tendril Arches bridging wood & cracked concrete at the frontier!
    if (cell.hasIntertwinedTendril) {
      const alongX = hash2i(gx, gz, tierSeed + 5417) > 0.5;
      const nx = alongX ? gx + 1 : gx;
      const nz = alongX ? gz : gz + 1;
      const neighbor = this.sampleCellRaw(nx, nz, tier);
      if (neighbor.exists && !neighbor.reachesCeiling && Math.abs(neighbor.topY - cell.topY) < 4.5) {
        const midX = (wx + nx * GRID_PITCH) * 0.5;
        const midZ = (wz + nz * GRID_PITCH) * 0.5;
        const midY = (cell.topY + neighbor.topY) * 0.5 - 0.18;
        const dy = neighbor.topY - cell.topY;
        const pitchAng = Math.atan2(dy, GRID_PITCH);
        const strands = 2 + Math.floor(hash2i(gx, gz, tierSeed + 5441) * 2);

        for (let st = 0; st < strands; st++) {
          const lateral = (st - (strands - 1) * 0.5) * 0.24;
          const sag = -0.10 - hash3i(gx, st, gz, 5471) * 0.28;
          chunk.rootTendrils.push({
            x: midX + (alongX ? 0 : lateral),
            y: midY + sag,
            z: midZ + (alongX ? lateral : 0),
            len: Math.hypot(GRID_PITCH, dy) + 0.35,
            thick: 0.08 + hash3i(gx, st, gz, 5483) * 0.075,
            rotX: (hash3i(gx, st, gz, 5501) - 0.5) * 0.22,
            rotY: (alongX ? 0 : Math.PI / 2) + (hash3i(gx, st, gz, 5519) - 0.5) * 0.18,
            rotZ: pitchAng + (hash3i(gx, st, gz, 5531) - 0.5) * 0.14,
          });
        }
      }
    }

    if (cell.hasLamp) {
      const offX = (hash2i(gx, gz, tierSeed + 17) - 0.5) * 0.36;
      const offZ = (hash2i(gx, gz, tierSeed + 29) - 0.5) * 0.36;
      chunk.lamps.push({
        x: wx + offX,
        y: cell.topY,
        z: wz + offZ,
        intensity: cell.isConcrete ? 2.35 : 2.75,
        unstable: cell.lampUnstable,
        phase: hash2i(gx, gz, tierSeed + 91) * 20.0,
        coldConcrete: cell.isConcrete,
      });
    }

    if (cell.hasBookStack) {
      const stackCount = 2 + Math.floor(hash2i(gx, gz, tierSeed + 61) * 4);
      const baseX = wx + (hash2i(gx, gz, tierSeed + 67) - 0.5) * 0.44;
      const baseZ = wz + (hash2i(gx, gz, tierSeed + 73) - 0.5) * 0.44;
      const toppled =
        cell.isConcrete ||
        (cell.sector === 'sunken_ruin' && hash2i(gx, gz, tierSeed + 79) > 0.55);

      for (let s = 0; s < stackCount; s++) {
        chunk.bookStacks.push({
          x: baseX + (hash3i(gx, s, gz, 11) - 0.5) * (toppled ? 0.30 : 0.06),
          y: toppled ? cell.topY + 0.042 : cell.topY + 0.038 + s * 0.076,
          z: baseZ + (hash3i(gx, s, gz, 19) - 0.5) * (toppled ? 0.30 : 0.06),
          rotY: hash3i(gx, s, gz, 23) * Math.PI,
          rotZ: toppled && s >= stackCount - 2 ? 0.32 : 0,
          scale: 0.85 + hash3i(gx, s, gz, 31) * 0.32,
          colorIdx: cell.isConcrete ? 6 + (s % 2) : Math.floor(hash3i(gx, s, gz, 37) * 6),
        });
      }
    }

    for (let p = 0; p < cell.scatteredPages; p++) {
      chunk.pages.push({
        x: wx + (hash3i(gx, p, gz, 311) - 0.5) * 0.68,
        y: cell.topY + 0.008 + p * 0.003,
        z: wz + (hash3i(gx, p, gz, 317) - 0.5) * 0.68,
        rotY: hash3i(gx, p, gz, 331) * Math.PI * 2,
      });
    }

    if (cell.plaqueVariant >= 0) {
      const totalLore = PLAQUE_INSCRIPTIONS.length;
      // Bias Desolation & Anomaly Chambers toward our special Desolation/Anomaly diary notes!
      let loreIdx: number;
      if (
        (cell.sector === 'desolation_zone' || cell.sector === 'anomaly_chamber') &&
        totalLore >= 8 &&
        hash2i(gx, gz, tierSeed + 4219) > 0.32
      ) {
        const specialCount = 8;
        loreIdx =
          totalLore -
          specialCount +
          (Math.floor(hash2i(gx + tier * 17, gz - tier * 23, tierSeed + 4231) * specialCount) %
            specialCount);
      } else {
        loreIdx =
          Math.floor(hash2i(gx + tier * 31, gz - tier * 19, tierSeed + 4241) * totalLore) %
          totalLore;
      }
      const [codeText, subText] = PLAQUE_INSCRIPTIONS[loreIdx];
      const texVariant = cell.isConcrete ? 2 : loreIdx % this.textures.plaqueMaps.length;
      chunk.plaques.push({
        noteId: `${this.worldSeed}:${tier}:${gx}:${gz}`,
        loreIdx,
        x: wx,
        y: cell.topY,
        z: wz,
        rotY: hash2i(gx, gz, 515) * Math.PI * 2,
        variant: texVariant,
        codeText,
        subText,
      });
    }
  }

  /** Experimental physical realization of the connected room plan. It remains
   * opt-in until rifts, special chambers and decorations are integrated. */
  private appendMegastructureCell(chunk: ChunkData, gx: number, gz: number, tier: number): void {
    const entrance = tier === 0 && !this.isAlternateAbyssRealm && Math.abs(gx) <= 2 && gz >= -1 && gz <= 2;
    const kind = entrance ? 'floor' : megastructureCell(gx, gz, tier, this.worldSeed);
    const wx = gx * GRID_PITCH, wz = gz * GRID_PITCH;
    const balcony = isAtriumVoid(gx, gz, this.worldSeed) ? atriumBalconyHeight(gx, gz, tier, this.worldSeed) : null;
    const bridge = atriumBridge(gx, gz, tier, this.worldSeed);
    const ledge = archiveVoidLedge(gx, gz, tier, this.worldSeed) ?? bridge ??
      (balcony === null ? null : { axis: 'x' as const, top: megastructureFloorY(gx, gz, tier) + balcony });
    const ledgeHeights = ledge ? [ledge.top] : [];
    // A raised side gallery may cross over the lower bridge. Both need real
    // colliders rather than choosing one and leaving the other disconnected.
    if (bridge && balcony !== null) ledgeHeights.push(megastructureFloorY(gx, gz, tier) + balcony);
    const catwalk = stairCatwalk(gx, gz, tier) ?? stairGallery(gx, gz, tier) ??
      (ledge ? { heights: ledgeHeights, axis: ledge.axis, support: false } : null);
    if (kind === 'jump' && !catwalk) return;
    if (catwalk) {
      const width = 1.76;
      const gapEdge = bridge?.gapEdge ?? 0;
      const span = GRID_PITCH - (gapEdge ? 0.4 : 0);
      const centerX = wx - (catwalk.axis === 'x' ? gapEdge * 0.2 : 0);
      const centerZ = wz - (catwalk.axis === 'z' ? gapEdge * 0.2 : 0);
      if (catwalk.support) {
        // Thin hanging rods connect the lower deck to the upper crossing.
        // They are visual details, not collision rails.
        for (const side of [-1, 1]) chunk.bridgeSupports.push({
          x: wx + (catwalk.axis === 'z' ? side * 0.82 : 0),
          y: (catwalk.heights[0] + catwalk.heights[1] - 0.31) / 2,
          z: wz + (catwalk.axis === 'x' ? side * 0.82 : 0),
          sx: 0.045, sy: 14.69, sz: 0.045 });
      }
      for (const top of catwalk.heights) {
        // Closely spaced boards are supported by two longitudinal timbers.
        // The continuous collision deck deliberately spans their small gaps.
        for (let i = 0; i < 4; i++) {
          const along = (i - 1.5) * span / 4;
          chunk.bridgeParts.push({ x: centerX + (catwalk.axis === 'x' ? along : 0), y: top - 0.08,
            z: centerZ + (catwalk.axis === 'z' ? along : 0),
            sx: catwalk.axis === 'x' ? span / 4 - 0.025 : width, sy: 0.16, sz: catwalk.axis === 'z' ? span / 4 - 0.025 : width });
        }
        for (const side of [-1, 1]) chunk.bridgeParts.push({
          x: centerX + (catwalk.axis === 'z' ? side * 0.69 : 0), y: top - 0.22,
          z: centerZ + (catwalk.axis === 'x' ? side * 0.69 : 0),
          sx: catwalk.axis === 'x' ? span : 0.12, sy: 0.17,
          sz: catwalk.axis === 'z' ? span : 0.12 });
        const halfX = catwalk.axis === 'x' ? span / 2 : width / 2;
        const halfZ = catwalk.axis === 'z' ? span / 2 : width / 2;
        chunk.colliders.push({ minX: centerX - halfX, maxX: centerX + halfX, minZ: centerZ - halfZ, maxZ: centerZ + halfZ,
          minY: top - 0.31, topY: top, surface: 'wood', canTip: false });
      }
    }
    // A few warm lights belong to upper balconies, not just the lower floor.
    // The small fixture is positioned on its actual generated deck.
    if (kind === 'jump' && balcony !== null && balcony >= 3.4 &&
        hash3i(gx, tier, gz, this.worldSeed + 23819) > 0.82) {
      chunk.lamps.push({ x: wx, y: megastructureFloorY(gx, gz, tier) + balcony,
        z: wz, intensity: 4.2, unstable: false,
        phase: hash3i(gx, tier, gz, this.worldSeed + 23827) * 20 });
    }
    // An overlook may project into a broken-out floor cell; it must not
    // accidentally recreate the regular floor underneath the gallery.
    if (kind === 'jump') return;
    if (isStairShaftCell(gx, gz)) {
      const index = stairRingIndex(gx, gz);
      if (index < 0) return;
      // Two turns of sixteen steps rise exactly one tier. The top joins the
      // first step of the next tier; the middle remains a true open shaft.
      for (let lap = 0; lap < 2; lap++) {
        const stepY = getTierBaseY(tier) + (lap * 16 + index) * TIER_STRIDE / 32;
        const width = 1.84, thickness = 0.55, half = width / 2;
        const isConcrete = this.getDesolationFactorAtWorldPos(wx, stepY, wz) > 0.55;
        chunk.shelfBoxes.push({ slab: true, x: wx, y: stepY - thickness / 2, z: wz, sx: width, sy: thickness, sz: width,
          topY: stepY, tiltX: 0, tiltZ: 0, seedU: 0, tint: 0.9, hasCornice: false, isConcrete });
        chunk.colliders.push({ minX: wx - half, maxX: wx + half, minZ: wz - half, maxZ: wz + half,
          minY: stepY - thickness, topY: stepY, surface: isConcrete ? 'concrete' : 'wood', canTip: false });
      }
      return;
    }
    const floor = entrance ? getTierBaseY(tier) : megastructureFloorY(gx, gz, tier);
    const half = GRID_PITCH / 2;
    const key = `${tier}:${gx}:${gz}`;
    const desolation = this.getDesolationFactorAtWorldPos(wx, floor, wz);
    const isConcrete = desolation > 0.55;
    const seedU = hash3i(gx, tier, gz, this.worldSeed + 42) * 5;
    // Keep a separate physical base under each wall. A toppled or collapsed
    // shelf can disappear without opening a fatal hole in the room floor.
    const floorKey = kind === 'wall' ? undefined : key;
    let floorMinX = wx - half, floorMaxX = wx + half, floorMinZ = wz - half, floorMaxZ = wz + half;
    let gapAxis: 'x' | 'z' | null = null;
    if (kind === 'floor' && !entrance) {
      // A one-cell opening alone may be sprinted over without jumping. Recess
      // both landing edges, leaving a genuine gap and room for a ledge grab.
      const recess = 0.4;
      if (isProgressionGap(gx - 1, gz, tier, this.worldSeed)) { floorMinX += recess; gapAxis = 'x'; }
      if (isProgressionGap(gx + 1, gz, tier, this.worldSeed)) { floorMaxX -= recess; gapAxis = 'x'; }
      if (isProgressionGap(gx, gz - 1, tier, this.worldSeed)) { floorMinZ += recess; gapAxis = 'z'; }
      if (isProgressionGap(gx, gz + 1, tier, this.worldSeed)) { floorMaxZ -= recess; gapAxis = 'z'; }
    }
    // Walkways around the big halls are thin slabs, not four-metre-thick
    // shelf-textured blocks. Sheltered legacy pockets keep their heavier bases.
    const thinDeck = !entrance && isAtriumBlock(Math.floor(gx / STRUCTURE_BLOCK), Math.floor(gz / STRUCTURE_BLOCK), this.worldSeed);
    const floorThickness = thinDeck ? 0.7 : 4;
    chunk.shelfBoxes.push({ slab: true, cellKey: floorKey, x: (floorMinX + floorMaxX) / 2, y: floor - floorThickness / 2, z: (floorMinZ + floorMaxZ) / 2,
      sx: floorMaxX - floorMinX, sy: floorThickness, sz: floorMaxZ - floorMinZ, topY: floor, tiltX: 0, tiltZ: 0,
      seedU, tint: 0.9, hasCornice: false, isConcrete });
    chunk.colliders.push({ minX: floorMinX, maxX: floorMaxX, minZ: floorMinZ, maxZ: floorMaxZ,
      minY: floor - floorThickness, topY: floor, surface: isConcrete ? 'concrete' : 'wood', cellKey: floorKey, canTip: false, isConcrete });
    if (gapAxis && ((gx + gz) % 4 + 4) % 4 === 0) {
      const cx = (floorMinX + floorMaxX) / 2, cz = (floorMinZ + floorMaxZ) / 2;
      const span = gapAxis === 'x' ? floorMaxX - floorMinX : floorMaxZ - floorMinZ;
      for (let i = 0; i < 5; i++) {
        const along = (i - 2) * span / 5;
        chunk.bridgeParts.push({ x: cx + (gapAxis === 'x' ? along : 0), y: floor - 0.045,
          z: cz + (gapAxis === 'z' ? along : 0), sx: gapAxis === 'x' ? span / 5 - 0.02 : 1.72,
          sy: 0.1, sz: gapAxis === 'z' ? span / 5 - 0.02 : 1.72 });
      }
      for (const side of [-1, 1]) chunk.bridgeParts.push({
        x: cx + (gapAxis === 'z' ? side * 0.70 : 0), y: floor - 0.15,
        z: cz + (gapAxis === 'x' ? side * 0.70 : 0),
        sx: gapAxis === 'x' ? span : 0.1, sy: 0.18, sz: gapAxis === 'z' ? span : 0.1 });
    }
    if (kind === 'floor' && !entrance && !catwalk) {
      // Broken structural iron protrudes below the floor edge into the well.
      // It is deliberately narrow, below foot level, and not a walkable deck.
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!isArchiveVoid(gx + dx, gz + dz, this.worldSeed) && !isAtriumVoid(gx + dx, gz + dz, this.worldSeed)) continue;
        if (hash3i(gx, tier, gz, this.worldSeed + 23501 + dx * 7 + dz * 13) < 0.4) continue;
        for (const side of [-1, 1]) chunk.bridgeSupports.push({
          x: wx + dx * (half + 0.08) + dz * side * 0.53,
          y: floor - 0.32,
          z: wz + dz * (half + 0.08) + dx * side * 0.53,
          sx: dx ? 1.05 : 0.09, sy: 0.18, sz: dz ? 1.05 : 0.09 });
      }
    }
    const mezzanine = entrance ? null : mezzanineHeight(gx, gz, tier, this.worldSeed);
    if (mezzanine !== null) {
      const top = floor + mezzanine, thickness = 0.55;
      chunk.shelfBoxes.push({ slab: true, x: wx, y: top - thickness / 2, z: wz,
        sx: GRID_PITCH, sy: thickness, sz: GRID_PITCH, topY: top,
        tiltX: 0, tiltZ: 0, seedU, tint: 0.88, hasCornice: false, isConcrete });
      chunk.colliders.push({ minX: wx - half, maxX: wx + half, minZ: wz - half, maxZ: wz + half,
        minY: top - thickness, topY: top, surface: isConcrete ? 'concrete' : 'wood', canTip: false, isConcrete });
      if (thinDeck && mezzanine >= 3.4 && hash3i(gx, tier, gz, this.worldSeed + 23819) > 0.82) {
        chunk.lamps.push({ x: wx, y: top, z: wz, intensity: isConcrete ? 3.4 : 4.2,
          unstable: false, phase: hash3i(gx, tier, gz, this.worldSeed + 23827) * 20, coldConcrete: isConcrete });
      }
      if (thinDeck && mezzanine >= 1.7 && hash3i(gx, tier, gz, this.worldSeed + 23801) > 0.35) {
        // Light framing under the raised balcony ties it to its actual floor.
        // Narrow visual-only metalwork avoids invisible rail collisions.
        const supportH = mezzanine - thickness;
        for (const side of [-1, 1]) chunk.bridgeSupports.push({ x: wx + side * 0.82,
          y: floor + supportH / 2, z: wz, sx: 0.09, sy: supportH, sz: 0.09 });
      }
    }
    const ceilingHeight = entrance ? null : megastructureCeilingHeight(gx, gz, tier, this.worldSeed);
    if (ceilingHeight !== null) {
      // Actual overhead geometry, rather than a screen-space fake or a full
      // tier-wide ceiling. It participates in head collision and acoustics.
      const bottom = floor + ceilingHeight, thickness = 0.65;
      chunk.shelfBoxes.push({ slab: true, x: wx, y: bottom + thickness / 2, z: wz,
        sx: GRID_PITCH, sy: thickness, sz: GRID_PITCH, topY: bottom + thickness,
        tiltX: 0, tiltZ: 0, seedU, tint: 0.82, hasCornice: false, isConcrete });
      chunk.colliders.push({ minX: wx - half, maxX: wx + half, minZ: wz - half, maxZ: wz + half,
        minY: bottom, topY: bottom + thickness, surface: isConcrete ? 'concrete' : 'wood', canTip: false, isConcrete });
    }
    if (kind === 'wall') {
      const bx = Math.floor(gx / STRUCTURE_BLOCK), bz = Math.floor(gz / STRUCTURE_BLOCK);
      const openHeight = 7 + Math.floor(hash3i(bx, tier, bz, this.worldSeed + 22211) * 5) * 1.5;
      // Some groups of shelving rise into the underside of a higher slab,
      // making vertical volumes read as one interwoven structure rather than
      // disconnected, identically tall rows. Coarse clusters avoid a noisy
      // alternating picket fence. Low covered rooms keep their own ceiling.
      const tower = hash3i(Math.floor(gx / 4), tier, Math.floor(gz / 4), this.worldSeed + 22231) > 0.78;
      const isolated = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) =>
        megastructureCell(gx + dx, gz + dz, tier, this.worldSeed) === 'floor' && !isStairShaftCell(gx + dx, gz + dz));
      // In the large halls continuous shelf masses actually meet the upper
      // gallery slab instead of ending as isolated pillars halfway up.
      // Independent low shelves remain available for physical tipping events.
      const tiedMass = thinDeck && !isolated && hash3i(bx, tier, bz, this.worldSeed + 22243) > 0.25;
      const wallHeight = ceilingHeight === null ? (tiedMass ? 29.45 : tower ? 28.4 : openHeight) : ceilingHeight + 0.65;
      const topY = floor + wallHeight;
      const unstable = isolated && wallHeight < 14 && !isDistrictBoundaryCell(gx, gz, this.worldSeed) && hash3i(gx, tier, gz, this.worldSeed + 22171) > 0.55;
      chunk.shelfBoxes.push({ cellKey: key, x: wx, y: floor + wallHeight / 2, z: wz,
        sx: GRID_PITCH, sy: wallHeight, sz: GRID_PITCH, topY, tiltX: 0, tiltZ: 0,
        seedU, tint: 0.9, hasCornice: true, isConcrete });
      chunk.colliders.push({ minX: wx - half, maxX: wx + half, minZ: wz - half, maxZ: wz + half,
        minY: floor, topY, surface: isConcrete ? 'concrete' : 'wood', cellKey: key, canTip: unstable,
        tipDirX: 1, tipDirZ: 0, tipRisk: 0.08, isConcrete });
    }
    const topY = floor;

    // Dress stable floors, not walls or the gaps needed for parkour. Decorations
    // are derived solely from world coordinates, so neighbouring chunks and
    // co-op clients agree without network traffic.
    if (kind !== 'floor' || entrance || mezzanine !== null || catwalk !== null) return;
    const r = (salt: number) => hash3i(gx, tier, gz, this.worldSeed + salt);
    const nearShelf = thinDeck && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) =>
      megastructureCell(gx + dx, gz + dz, tier, this.worldSeed) === 'wall');
    if (r(22001) > 0.978 || (nearShelf && r(22079) > 0.90)) {
      chunk.lamps.push({ x: wx + (r(22003) - 0.5) * 0.45, y: topY,
        z: wz + (r(22007) - 0.5) * 0.45, intensity: isConcrete ? 3.4 : 4.2,
        unstable: r(22013) > 0.86, phase: r(22019) * 20, coldConcrete: isConcrete });
    }
    if (r(22031) > 0.96) {
      const count = 2 + Math.floor(r(22037) * 3);
      for (let i = 0; i < count; i++) chunk.bookStacks.push({
        x: wx + (r(22041 + i) - 0.5) * 0.35, y: topY + 0.038 + i * 0.076,
        z: wz + (r(22051 + i) - 0.5) * 0.35, rotY: r(22061 + i) * Math.PI,
        rotZ: 0, scale: 0.85 + r(22071 + i) * 0.3,
        colorIdx: isConcrete ? 6 + i % 2 : Math.floor(r(22081 + i) * 6),
      });
    }
    if (r(22103) > 0.94) chunk.pages.push({ x: wx + (r(22109) - 0.5) * 0.6,
      y: topY + 0.008, z: wz + (r(22111) - 0.5) * 0.6, rotY: r(22123) * Math.PI * 2 });
    if (r(22129) > 0.9975) {
      const loreIdx = Math.floor(r(22133) * PLAQUE_INSCRIPTIONS.length) % PLAQUE_INSCRIPTIONS.length;
      const [codeText, subText] = PLAQUE_INSCRIPTIONS[loreIdx];
      chunk.plaques.push({ noteId: `${this.worldSeed}:${tier}:${gx}:${gz}`, loreIdx,
        x: wx, y: topY, z: wz, rotY: r(22147) * Math.PI * 2,
        variant: isConcrete ? 2 : loreIdx % this.textures.plaqueMaps.length, codeText, subText });
    }
    // The source is the underside of the physical floor of the tier above.
    // Never create a sand pile without a matching falling stream.
    if (isConcrete && r(22153) > 0.994 && (ceilingHeight !== null || megastructureCell(gx, gz, tier + 1, this.worldSeed) !== 'jump')) {
      const streamH = ceilingHeight ?? TIER_STRIDE - floorThickness;
      chunk.sandStreams.push({ x: wx, y: topY + streamH / 2, z: wz, width: 0.42,
        height: streamH, rotY: r(22157) * Math.PI, phase: r(22159) * 10 });
      chunk.sandDrifts.push({ x: wx, y: topY - 0.02, z: wz, sx: 0.84, sy: 0.26, sz: 0.84, rotY: 0 });
    }
  }

  private generateChunk(cx: number, cz: number, tier: number): ChunkData {
    const chunk: ChunkData = {
      cx,
      cz,
      tier,
      key: `${cx},${cz},${tier}`,
      colliders: [],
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
    };

    // Place 1 welcoming readable & collectible Note right on the front edge of the Entrance Stone Balcony!
    if (cx === 0 && cz === 0 && tier === 0 && !this.isAlternateAbyssRealm) {
      const introLoreIdx = PLAQUE_INSCRIPTIONS.length - 3; // «ЗАПИСКА СТРАННИКА №6 // ТИХИЙ ПРИВАЛ»
      const [codeText, subText] = PLAQUE_INSCRIPTIONS[introLoreIdx];
      chunk.plaques.push({
        noteId: `${this.worldSeed}:balcony:intro`,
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

    const startGX = cx * CHUNK_CELLS;
    const startGZ = cz * CHUNK_CELLS;

    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      for (let lz = 0; lz < CHUNK_CELLS; lz++) {
        if (this.experimentalMegastructure) this.appendMegastructureCell(chunk, startGX + lx, startGZ + lz, tier);
        else this.appendTierCellToChunk(chunk, startGX + lx, startGZ + lz, tier);
      }
    }

    return chunk;
  }

  public updateAroundPlayer(playerX: number, playerYOrZ: number, maybeZ?: number | boolean, maybeForce = false): void {
    if (this.trialStage) return;
    let playerY = 0;
    let playerZ: number;
    let force = false;
    if (typeof maybeZ === 'number') {
      playerY = playerYOrZ;
      playerZ = maybeZ;
      force = maybeForce;
    } else {
      playerZ = playerYOrZ;
      force = Boolean(maybeZ);
    }

    const centerTier = getTierIndexAtY(playerY);
    this.entranceGroup.visible = !this.isAlternateAbyssRealm && Math.abs(centerTier) <= 1;


    const cx = Math.floor(playerX / (CHUNK_CELLS * GRID_PITCH));
    const cz = Math.floor(playerZ / (CHUNK_CELLS * GRID_PITCH));

    if (
      !force &&
      cx === this.lastCenterChunkX &&
      cz === this.lastCenterChunkZ &&
      centerTier === this.lastCenterTier
    ) {
      return;
    }
    this.lastCenterChunkX = cx;
    this.lastCenterChunkZ = cz;
    this.lastCenterTier = centerTier;

    const neededKeys = new Set<string>();
    for (let dt = -1; dt <= 1; dt++) {
      const t = centerTier + dt;
      for (let dx = -ACTIVE_RADIUS; dx <= ACTIVE_RADIUS; dx++) {
        for (let dz = -ACTIVE_RADIUS; dz <= ACTIVE_RADIUS; dz++) {
          const ncx = cx + dx;
          const ncz = cz + dz;
          const key = `${ncx},${ncz},${t}`;
          neededKeys.add(key);
          if (!this.chunks.has(key)) {
            this.chunks.set(key, this.generateChunk(ncx, ncz, t));
          }
        }
      }
    }

    for (const k of this.chunks.keys()) {
      if (!neededKeys.has(k)) {
        this.chunks.delete(k);
      }
    }
    // A vanished shelf stays absent while its origin chunk remains loaded;
    // once that chunk unloads it can be generated anew on a future visit.
    if (!this.shelfInterestPositions) {
      for (const collection of [this.spentShelfKeys, this.attemptedShelfKeys]) {
        for (const key of collection) {
          const [tier, gx, gz] = key.split(':').map(Number);
          const chunkKey = `${Math.floor(gx / CHUNK_CELLS)},${Math.floor(gz / CHUNK_CELLS)},${tier}`;
          if (!neededKeys.has(chunkKey)) collection.delete(key);
        }
      }
    } else {
      this.pruneSharedShelfHistory();
    }

    this.rebuildInstanceBuffers();
  }

  private rebuildInstanceBuffers(): void {
    const dummy = new THREE.Object3D();
    const folioPalette = [
      new THREE.Color('#3b1815'),
      new THREE.Color('#1c2633'),
      new THREE.Color('#42301b'),
      new THREE.Color('#232e20'),
      new THREE.Color('#4f3e29'),
      new THREE.Color('#291f24'),
      new THREE.Color('#6b665b'), // Rotting ash-grey Desolation tome
      new THREE.Color('#807868'), // Sand-crusted decayed volume
    ];
    const emeraldShadeColor = new THREE.Color('#194d30');
    const concreteShadeColor = new THREE.Color('#5a625e');

    let shelfIdx = 0;
    let capIdx = 0;
    let corniceIdx = 0;
    let pilasterIdx = 0;

    let dShelfIdx = 0;
    let dCapIdx = 0;
    let dCorniceIdx = 0;
    let dPilasterIdx = 0;

    let tendrilIdx = 0;
    let driftIdx = 0;
    let streamIdx = 0;
    let lampIdx = 0;
    let folioIdx = 0;
    let pageIdx = 0;
    let bridgeIdx = 0;
    let supportIdx = 0;
    let woodSlabIdx = 0, concreteSlabIdx = 0;
    const standIdx = 0;
    const plateCounts = this.plaquePlateMeshes.map(() => 0);

    const maxShelves = this.shelfBodyInst.instanceMatrix.count;
    const maxPilasters = this.shelfPilasterInst.instanceMatrix.count;
    const maxDesolShelves = this.desolShelfBodyInst.instanceMatrix.count;
    const maxDesolPilasters = this.desolPilasterInst.instanceMatrix.count;
    const maxTendrils = this.rootTendrilInst.instanceMatrix.count;
    const maxDrifts = this.sandDriftInst.instanceMatrix.count;
    const maxStreams = this.sandStreamInst.instanceMatrix.count;
    const maxLamps = this.lampBaseInst.instanceMatrix.count;
    const maxFolios = this.folioInst.instanceMatrix.count;
    const maxPages = this.pageInst.instanceMatrix.count;
    const maxPlaques = this.plaqueStandInst.instanceMatrix.count;

    const metaArray = this.shelfInstanceMetaAttr.array as Float32Array;
    const dMetaArray = this.desolInstanceMetaAttr.array as Float32Array;

    this.activeLamps = [];
    this.activePlaques = [];
    this.activeAnomalyChambers = [];

    for (const chunk of this.chunks.values()) {
      for (const ac of chunk.anomalyChambers) {
        this.activeAnomalyChambers.push(ac);
      }

      for (const part of chunk.bridgeSupports) {
        if (supportIdx >= this.bridgeSupportsInst.instanceMatrix.count) break;
        dummy.position.set(part.x, part.y, part.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(part.sx, part.sy, part.sz);
        dummy.updateMatrix();
        this.bridgeSupportsInst.setMatrixAt(supportIdx++, dummy.matrix);
      }
      for (const part of chunk.bridgeParts) {
        if (bridgeIdx >= this.bridgePartsInst.instanceMatrix.count) break;
        dummy.position.set(part.x, part.y, part.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(part.sx, part.sy, part.sz);
        dummy.updateMatrix();
        this.bridgePartsInst.setMatrixAt(bridgeIdx++, dummy.matrix);
      }
      for (const sb of chunk.shelfBoxes) {
        // Hide static shelf instances for any single shelf that has dynamically tipped sideways!
        if (sb.cellKey && (this.tippedShelves.has(sb.cellKey) || this.spentShelfKeys.has(sb.cellKey) || this.isCollapseDestroyedShelf(sb.cellKey))) {
          continue;
        }
        if (sb.slab) {
          const mesh = sb.isConcrete ? this.concreteSlabInst : this.woodSlabInst;
          const index = sb.isConcrete ? concreteSlabIdx : woodSlabIdx;
          if (index < mesh.instanceMatrix.count) {
            dummy.position.set(sb.x, sb.y, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx, sb.sy, sb.sz);
            dummy.updateMatrix();
            mesh.setMatrixAt(index, dummy.matrix);
            if (sb.isConcrete) concreteSlabIdx++; else woodSlabIdx++;
          }
          continue;
        }
        const bodyHalfDrop = sb.sy * 0.5 + 0.04;
        const bodyPivotX = sb.x + Math.sin(sb.tiltZ) * bodyHalfDrop;
        const bodyPivotZ = sb.z - Math.sin(sb.tiltX) * bodyHalfDrop;

        if (sb.isConcrete) {
          if (dShelfIdx >= maxDesolShelves) continue;

          dummy.position.set(bodyPivotX, sb.topY - bodyHalfDrop, bodyPivotZ);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx - 0.04, sb.sy, sb.sz - 0.04);
          dummy.updateMatrix();
          this.desolShelfBodyInst.setMatrixAt(dShelfIdx, dummy.matrix);

          dMetaArray[dShelfIdx * 4 + 0] = sb.topY;
          dMetaArray[dShelfIdx * 4 + 1] = sb.seedU;
          dMetaArray[dShelfIdx * 4 + 2] = sb.tint;
          dMetaArray[dShelfIdx * 4 + 3] = 1;
          dShelfIdx++;

          if (dCapIdx < maxDesolShelves) {
            dummy.position.set(sb.x, sb.topY - 0.045, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.04, 0.09, sb.sz + 0.04);
            dummy.updateMatrix();
            this.desolTopCapInst.setMatrixAt(dCapIdx++, dummy.matrix);
          }

          if (sb.hasCornice && dCorniceIdx < maxDesolShelves) {
            dummy.position.set(sb.x, sb.topY - 0.14, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.13, 0.16, sb.sz + 0.13);
            dummy.updateMatrix();
            this.desolCorniceInst.setMatrixAt(dCorniceIdx++, dummy.matrix);
          }

          if (dPilasterIdx + 2 <= maxDesolPilasters && sb.sx >= 1.05 && sb.sz >= 1.05) {
            const pilH = Math.min(sb.sy - 0.2, 28.0);
            const pilHalfDrop = pilH * 0.5 + 0.15;
            const pilPivotX = sb.x + Math.sin(sb.tiltZ) * pilHalfDrop;
            const pilPivotZ = sb.z - Math.sin(sb.tiltX) * pilHalfDrop;

            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.position.set(pilPivotX, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.04);
            dummy.scale.set(sb.sx + 0.06, pilH, 0.13);
            dummy.updateMatrix();
            this.desolPilasterInst.setMatrixAt(dPilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.04);
            dummy.scale.set(sb.sx + 0.06, pilH, 0.13);
            dummy.updateMatrix();
            this.desolPilasterInst.setMatrixAt(dPilasterIdx++, dummy.matrix);
          }
        } else {
          if (shelfIdx >= maxShelves) continue;

          dummy.position.set(bodyPivotX, sb.topY - bodyHalfDrop, bodyPivotZ);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx - 0.05, sb.sy, sb.sz - 0.05);
          dummy.updateMatrix();
          this.shelfBodyInst.setMatrixAt(shelfIdx, dummy.matrix);

          metaArray[shelfIdx * 4 + 0] = sb.topY;
          metaArray[shelfIdx * 4 + 1] = sb.seedU;
          metaArray[shelfIdx * 4 + 2] = sb.tint;
          metaArray[shelfIdx * 4 + 3] = 0;
          shelfIdx++;

          if (capIdx < maxShelves) {
            dummy.position.set(sb.x, sb.topY - 0.035, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.02, 0.07, sb.sz + 0.02);
            dummy.updateMatrix();
            this.shelfTopCapInst.setMatrixAt(capIdx++, dummy.matrix);
          }

          if (sb.hasCornice && corniceIdx < maxShelves) {
            dummy.position.set(sb.x, sb.topY - 0.12, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.11, 0.14, sb.sz + 0.11);
            dummy.updateMatrix();
            this.shelfCorniceInst.setMatrixAt(corniceIdx++, dummy.matrix);
          }

          if (pilasterIdx + 2 <= maxPilasters && sb.sx >= 1.05 && sb.sz >= 1.05) {
            const pilH = Math.min(sb.sy - 0.2, 28.0);
            const pilHalfDrop = pilH * 0.5 + 0.15;
            const pilPivotX = sb.x + Math.sin(sb.tiltZ) * pilHalfDrop;
            const pilPivotZ = sb.z - Math.sin(sb.tiltX) * pilHalfDrop;

            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.position.set(pilPivotX, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.04);
            dummy.scale.set(sb.sx + 0.04, pilH, 0.11);
            dummy.updateMatrix();
            this.shelfPilasterInst.setMatrixAt(pilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.04);
            dummy.scale.set(sb.sx + 0.04, pilH, 0.11);
            dummy.updateMatrix();
            this.shelfPilasterInst.setMatrixAt(pilasterIdx++, dummy.matrix);
          }
        }
      }

      for (const td of chunk.rootTendrils) {
        if (tendrilIdx >= maxTendrils) break;
        dummy.position.set(td.x, td.y, td.z);
        dummy.rotation.set(td.rotX, td.rotY, td.rotZ);
        dummy.scale.set(td.len, td.thick, td.thick);
        dummy.updateMatrix();
        this.rootTendrilInst.setMatrixAt(tendrilIdx++, dummy.matrix);
      }

      for (const sd of chunk.sandDrifts) {
        if (driftIdx >= maxDrifts) break;
        dummy.position.set(sd.x, sd.y, sd.z);
        dummy.rotation.set(0, sd.rotY, 0);
        dummy.scale.set(sd.sx, sd.sy, sd.sz);
        dummy.updateMatrix();
        this.sandDriftInst.setMatrixAt(driftIdx++, dummy.matrix);
      }

      for (const ss of chunk.sandStreams) {
        if (streamIdx >= maxStreams) break;
        dummy.position.set(ss.x, ss.y, ss.z);
        dummy.rotation.set(0, ss.rotY, 0);
        dummy.scale.set(ss.width, ss.height, 1);
        dummy.updateMatrix();
        this.sandStreamInst.setMatrixAt(streamIdx++, dummy.matrix);
      }

      for (const lp of chunk.lamps) {
        if (lampIdx >= maxLamps) break;
        this.activeLamps.push(lp);

        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);

        dummy.position.set(lp.x, lp.y + 0.12, lp.z);
        dummy.updateMatrix();
        this.lampBaseInst.setMatrixAt(lampIdx, dummy.matrix);

        dummy.position.set(lp.x, lp.y + 0.25, lp.z);
        dummy.updateMatrix();
        this.lampShadeInst.setMatrixAt(lampIdx, dummy.matrix);
        this.lampShadeInst.setColorAt(
          lampIdx,
          lp.coldConcrete ? concreteShadeColor : emeraldShadeColor
        );

        dummy.position.set(lp.x, lp.y + 0.21, lp.z);
        dummy.updateMatrix();
        this.lampBulbInst.setMatrixAt(lampIdx, dummy.matrix);
        this.lampHaloInst.setMatrixAt(lampIdx, dummy.matrix);

        lampIdx++;
      }

      for (const fl of chunk.bookStacks) {
        if (folioIdx >= maxFolios) break;
        dummy.position.set(fl.x, fl.y, fl.z);
        dummy.rotation.set(0, fl.rotY, fl.rotZ);
        dummy.scale.set(fl.scale, 1.0, fl.scale);
        dummy.updateMatrix();
        this.folioInst.setMatrixAt(folioIdx, dummy.matrix);
        this.folioInst.setColorAt(folioIdx, folioPalette[fl.colorIdx % folioPalette.length]);
        folioIdx++;
      }

      for (const pg of chunk.pages) {
        if (pageIdx >= maxPages) break;
        dummy.position.set(pg.x, pg.y, pg.z);
        dummy.rotation.set(0, pg.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.pageInst.setMatrixAt(pageIdx++, dummy.matrix);
      }

      for (const pq of chunk.plaques) {
        if (this.collectedWorldNoteIds.has(pq.noteId)) continue;
        this.activePlaques.push(pq);

        const v = pq.variant % this.plaquePlateMeshes.length;
        const pCount = plateCounts[v];
        if (pCount < maxPlaques) {
          dummy.position.set(pq.x, pq.y + 0.015, pq.z);
          dummy.rotation.set(0, pq.rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          this.plaquePlateMeshes[v].setMatrixAt(pCount, dummy.matrix);
          plateCounts[v] = pCount + 1;
        }
      }
    }

    this.bridgePartsInst.count = bridgeIdx;
    this.bridgePartsInst.instanceMatrix.needsUpdate = true;
    this.bridgeSupportsInst.count = supportIdx;
    this.bridgeSupportsInst.instanceMatrix.needsUpdate = true;
    this.woodSlabInst.count = woodSlabIdx;
    this.woodSlabInst.instanceMatrix.needsUpdate = true;
    this.concreteSlabInst.count = concreteSlabIdx;
    this.concreteSlabInst.instanceMatrix.needsUpdate = true;
    this.shelfBodyInst.count = shelfIdx;
    this.shelfBodyInst.instanceMatrix.needsUpdate = true;
    this.shelfInstanceMetaAttr.needsUpdate = true;

    this.shelfTopCapInst.count = capIdx;
    this.shelfTopCapInst.instanceMatrix.needsUpdate = true;
    this.shelfCorniceInst.count = corniceIdx;
    this.shelfCorniceInst.instanceMatrix.needsUpdate = true;
    this.shelfPilasterInst.count = pilasterIdx;
    this.shelfPilasterInst.instanceMatrix.needsUpdate = true;

    this.desolShelfBodyInst.count = dShelfIdx;
    this.desolShelfBodyInst.instanceMatrix.needsUpdate = true;
    this.desolInstanceMetaAttr.needsUpdate = true;

    this.desolTopCapInst.count = dCapIdx;
    this.desolTopCapInst.instanceMatrix.needsUpdate = true;
    this.desolCorniceInst.count = dCorniceIdx;
    this.desolCorniceInst.instanceMatrix.needsUpdate = true;
    this.desolPilasterInst.count = dPilasterIdx;
    this.desolPilasterInst.instanceMatrix.needsUpdate = true;

    this.rootTendrilInst.count = tendrilIdx;
    this.rootTendrilInst.instanceMatrix.needsUpdate = true;

    this.sandDriftInst.count = driftIdx;
    this.sandDriftInst.instanceMatrix.needsUpdate = true;

    this.sandStreamInst.count = streamIdx;
    this.sandStreamInst.instanceMatrix.needsUpdate = true;

    this.lampBaseInst.count = lampIdx;
    this.lampShadeInst.count = lampIdx;
    this.lampBulbInst.count = lampIdx;
    this.lampHaloInst.count = lampIdx;
    this.lampBaseInst.instanceMatrix.needsUpdate = true;
    this.lampShadeInst.instanceMatrix.needsUpdate = true;
    if (this.lampShadeInst.instanceColor) this.lampShadeInst.instanceColor.needsUpdate = true;
    this.lampBulbInst.instanceMatrix.needsUpdate = true;
    this.lampHaloInst.instanceMatrix.needsUpdate = true;

    this.folioInst.count = folioIdx;
    this.folioInst.instanceMatrix.needsUpdate = true;
    if (this.folioInst.instanceColor) this.folioInst.instanceColor.needsUpdate = true;

    this.pageInst.count = pageIdx;
    this.pageInst.instanceMatrix.needsUpdate = true;

    this.plaqueStandInst.count = standIdx;
    this.plaqueStandInst.instanceMatrix.needsUpdate = true;
    this.plaquePlateMeshes.forEach((pm, v) => {
      pm.count = plateCounts[v];
      pm.instanceMatrix.needsUpdate = true;
    });
  }

  public updatePerFrame(camera: THREE.Camera, time: number, dt = 0.016): number {
    const camPos = camera.position;
    this.fogUniforms.uCameraPos.value.copy(camPos);
    this.sandStreamTimeUniform.value = time;

    // Smoothly blend fog colors between warm sepia Archive & dusty ash Concrete Desolation!
    const desolBlend = this.getDesolationFactorAtWorldPos(camPos.x, camPos.y, camPos.z);
    this.fogUniforms.uFogNearColor.value.lerpColors(this.warmFogNear, this.coldFogNear, desolBlend);
    this.fogUniforms.uFogHorizonColor.value.lerpColors(this.warmFogHorizon, this.coldFogHorizon, desolBlend);
    this.fogUniforms.uFogAbyssColor.value.lerpColors(this.warmFogAbyss, this.coldFogAbyss, desolBlend);

    if (this.disturbedLampTimer > 0) {
      this.disturbedLampTimer = Math.max(0, this.disturbedLampTimer - dt);
      if (this.disturbedLampTimer <= 0) {
        this.disturbedLampIndex = -1;
      }
    }

    const dummy = new THREE.Object3D();
    for (let i = 0; i < this.activeLamps.length; i++) {
      const lp = this.activeLamps[i];
      dummy.position.set(lp.x, lp.y + 0.22, lp.z);
      dummy.quaternion.copy(camera.quaternion);

      let flicker = 0.95 + Math.sin(time * 3.2 + lp.phase) * 0.05;
      if (i === this.disturbedLampIndex && this.disturbedLampTimer > 0) {
        const sputter = Math.sin(time * 47.0) * Math.cos(time * 19.0);
        flicker = sputter > 0.35 ? 0.35 : 0.06;
      } else if (lp.unstable) {
        const glitch = Math.sin(time * 23.0 + lp.phase * 3.1) * Math.sin(time * 7.3 + lp.phase);
        if (glitch > 0.72) flicker = 0.22;
      }
      dummy.scale.setScalar(flicker);
      dummy.updateMatrix();
      this.lampHaloInst.setMatrixAt(i, dummy.matrix);
    }
    if (this.activeLamps.length > 0) {
      this.lampHaloInst.instanceMatrix.needsUpdate = true;
    }

    const scored = this.activeLamps.map((lp, idx) => {
      const dx = lp.x - camPos.x;
      const dy = lp.y - camPos.y;
      const dz = lp.z - camPos.z;
      return { lp, idx, d2: dx * dx + dy * dy + dz * dz };
    });
    scored.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.lampLights.length; i++) {
      const light = this.lampLights[i];
      if (i < scored.length && scored[i].d2 < 34 * 34) {
        const { lp, idx, d2 } = scored[i];
        light.position.set(lp.x, lp.y + 0.34, lp.z);
        light.color.setHex(lp.coldConcrete ? 0xd2d8d2 : 0xe8b878);
        const fade = 1.0 - Math.min(1.0, Math.sqrt(d2) / 34.0);
        let flicker = 0.96 + 0.04 * Math.sin(time * 5.1 + lp.phase);
        if (idx === this.disturbedLampIndex && this.disturbedLampTimer > 0) {
          const sputter = Math.sin(time * 47.0) * Math.cos(time * 19.0);
          flicker = sputter > 0.35 ? 0.3 : 0.04;
        } else if (lp.unstable) {
          const g = Math.sin(time * 23.0 + lp.phase * 3.1) * Math.sin(time * 7.3 + lp.phase);
          if (g > 0.72) flicker = 0.15;
        }
        light.intensity = lp.intensity * fade * flicker;
      } else {
        light.intensity = 0;
      }
    }

    if (this.shelfTipCooldown > 0) {
      this.shelfTipCooldown = Math.max(0, this.shelfTipCooldown - dt);
    }
    this.updateTippingShelves(dt);
    this.updateAnomalyChambers(camPos, time);

    return scored.length > 0 ? Math.sqrt(scored[0].d2) : 999;
  }

  private updateAnomalyChambers(camPos: THREE.Vector3, time: number): void {
    const sorted = this.activeAnomalyChambers
      .map((ac) => {
        const dx = ac.cx - camPos.x;
        const dy = ac.cy + 2.2 - camPos.y;
        const dz = ac.cz - camPos.z;
        return { ac, d2: dx * dx + dy * dy + dz * dz };
      })
      .sort((a, b) => a.d2 - b.d2);

    const dummy = new THREE.Object3D();
    let bookIdx = 0;

    for (let i = 0; i < this.anomalyCoreMeshes.length; i++) {
      const core = this.anomalyCoreMeshes[i];
      const light = this.anomalyLights[i];

      if (i < sorted.length && sorted[i].d2 < 44 * 44) {
        const { ac, d2 } = sorted[i];
        const fade = 1.0 - Math.min(1.0, Math.sqrt(d2) / 44.0);
        const coreY = ac.cy + 2.35 + Math.sin(time * 1.45 + ac.phase) * 0.24;

        core.visible = true;
        core.position.set(ac.cx, coreY, ac.cz);
        core.rotation.set(time * 0.55 + ac.phase, time * 0.85, time * 0.35);

        const cMat = core.material as THREE.MeshStandardMaterial;
        if (ac.kind === 'vortex') {
          core.scale.setScalar(0.55 + Math.sin(time * 2.8 + ac.phase) * 0.06);
          cMat.color.setHex(0x3a2a1d);
          cMat.emissive.setHex(0xd4a45e);
          light.color.setHex(0xe8be7b);
          light.intensity = 2.8 * fade;
        } else if (ac.kind === 'upward_ash') {
          core.scale.set(0.68, 1.45, 0.68);
          cMat.color.setHex(0x282a29);
          cMat.emissive.setHex(0x8c9692);
          light.color.setHex(0xcbd4cf);
          light.intensity = 2.4 * fade;
        } else {
          core.scale.setScalar(0.42 + Math.sin(time * 1.9 + ac.phase) * 0.08);
          cMat.color.setHex(0x26352c);
          cMat.emissive.setHex(0x6fb38c);
          light.color.setHex(0x9adbb5);
          light.intensity = 2.5 * fade;
        }
        light.position.set(ac.cx, coreY, ac.cz);

        // Orbiting / levitating books inside the chamber!
        const count = ac.kind === 'vortex' ? 16 : 10;
        for (let b = 0; b < count && bookIdx < 120; b++) {
          const frac = b / count;
          if (ac.kind === 'vortex') {
            const ang = time * (0.95 + (b % 3) * 0.22) + frac * Math.PI * 2 + ac.phase;
            const rad = 0.85 + (b % 4) * 0.38 + Math.sin(time * 1.7 + b) * 0.12;
            const by = ac.cy + 0.95 + frac * 3.6 + Math.sin(time * 2.1 + b * 1.3) * 0.22;
            dummy.position.set(ac.cx + Math.cos(ang) * rad, by, ac.cz + Math.sin(ang) * rad);
            dummy.rotation.set(Math.sin(time + b) * 0.45, -ang, Math.cos(time * 0.8 + b) * 0.35);
          } else if (ac.kind === 'upward_ash') {
            // Slow upward-rising ash slabs / pages spiraling into the ceiling
            const rise = ((time * 0.52 + frac * 4.2 + ac.phase) % 4.4);
            const ang = time * 0.4 + b * 1.15;
            const rad = 0.65 + (b % 3) * 0.42;
            dummy.position.set(ac.cx + Math.cos(ang) * rad, ac.cy + 0.45 + rise, ac.cz + Math.sin(ang) * rad);
            dummy.rotation.set(time * 0.7 + b, ang, 0.4);
          } else {
            // Breathing sanctum ring
            const ang = frac * Math.PI * 2 + time * 0.28 + ac.phase;
            const rad = 1.65 + Math.sin(time * 1.3 + ac.phase) * 0.22;
            dummy.position.set(
              ac.cx + Math.cos(ang) * rad,
              ac.cy + 1.55 + Math.sin(time * 2.0 + b) * 0.14,
              ac.cz + Math.sin(ang) * rad
            );
            dummy.rotation.set(0.25, -ang + Math.PI * 0.5, 0);
          }
          dummy.scale.setScalar(1.05);
          dummy.updateMatrix();
          this.anomalyOrbitBooks.setMatrixAt(bookIdx++, dummy.matrix);
        }
      } else {
        core.visible = false;
        light.intensity = 0;
      }
    }

    this.anomalyOrbitBooks.count = bookIdx;
    if (bookIdx > 0) {
      this.anomalyOrbitBooks.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Returns screen-space heat-haze distortion around nearby Anomaly Chambers (`upward_ash` / `vortex`).
   */
  public getAnomalyChamberDistortion(camera: THREE.Camera): {
    strength: number;
    ndcX: number;
    ndcY: number;
  } {
    let bestD2 = 13 * 13;
    let bestAC: AnomalyChamberInstance | null = null;
    for (let i = 0; i < this.activeAnomalyChambers.length; i++) {
      const ac = this.activeAnomalyChambers[i];
      const dx = ac.cx - camera.position.x;
      const dy = ac.cy + 2.2 - camera.position.y;
      const dz = ac.cz - camera.position.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestAC = ac;
      }
    }
    if (!bestAC) return { strength: 0, ndcX: 0.5, ndcY: 0.5 };

    const worldPt = new THREE.Vector3(bestAC.cx, bestAC.cy + 2.2, bestAC.cz);
    const toPt = worldPt.clone().sub(camera.position);
    const dist = Math.max(0.001, toPt.length());
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const dot = toPt.divideScalar(dist).dot(fwd);
    if (dot <= 0.15) return { strength: 0, ndcX: 0.5, ndcY: 0.5 };

    const proj = worldPt.project(camera);
    const prox = 1.0 - Math.min(1.0, dist / 13.0);
    const baseStr = bestAC.kind === 'upward_ash' ? 0.85 : 0.45;
    return {
      strength: prox * Math.min(1.0, (dot - 0.15) * 1.6) * baseStr,
      ndcX: Math.max(0, Math.min(1, proj.x * 0.5 + 0.5)),
      ndcY: Math.max(0, Math.min(1, proj.y * 0.5 + 0.5)),
    };
  }

  /** Update persistent collapse damage and the temporary, traversable-around obstruction. */
  public setCollapseState(areas: readonly CollapseArea[], event: Readonly<CollapseEvent> | null): void {
    const blocking = Boolean(event && event.age >= COLLAPSE_WARNING_SECONDS && event.age < COLLAPSE_BLOCK_SECONDS);
    const key = JSON.stringify([areas, blocking ? event?.id : null]);
    if (key === this.collapseGeometryKey) return;
    this.collapseGeometryKey = key;
    this.collapseAreas = areas.map(area => ({ ...area }));
    this.collapseBlocker = blocking && event ? {
      minX: event.x - 5.0, maxX: event.x + 5.0,
      minZ: event.z - 1.8, maxZ: event.z + 1.8,
      minY: event.y - 0.5, topY: event.y + 2.3, surface: 'concrete',
    } : null;
    this.rebuildInstanceBuffers();
  }

  private isCollapseDestroyedShelf(key: string | undefined): boolean {
    if (!key || this.collapseAreas.length === 0) return false;
    const [tier, gx, gz] = key.split(':').map(Number);
    // In the room plan only wall bodies may be lost; floor slabs and jump
    // approaches are never destroyed by a collapse. Wall bases have no key.
    if (this.experimentalMegastructure) {
      if (megastructureCell(gx, gz, tier, this.worldSeed) !== 'wall') return false;
      // Breaking a separator would leave its protected base as a walkable
      // bridge and silently bypass every required gap in this district.
      if (isDistrictBoundaryCell(gx, gz, this.worldSeed)) return false;
    }
    // Keep the legacy guaranteed through-route stable even after debris settles.
    if (!this.experimentalMegastructure && isMainRouteCell(gx, gz, tier, this.worldSeed)) return false;
    return this.collapseAreas.some(area => tier <= area.tier && tier >= area.tier - 2 &&
      Math.abs(gx * GRID_PITCH - area.x) < COLLAPSE_AREA_RADIUS &&
      Math.abs(gz * GRID_PITCH - area.z) < COLLAPSE_AREA_RADIUS);
  }

  /** Check a deterministic shelf without resurrecting a fallen or destroyed one. */
  public isShelfAvailable(key: string): boolean {
    return !this.tippedShelves.has(key) && !this.spentShelfKeys.has(key) && !this.isCollapseDestroyedShelf(key);
  }

  /** Find a deterministic shelf even when its chunk is outside this player's view. */
  public getShelfCollider(key: string): AABBCollider | null {
    if (!/^-?\d+:-?\d+:-?\d+$/.test(key)) return null;
    const parts = key.split(':').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isSafeInteger(n) || Math.abs(n) > 1000000)) return null;
    const [tier, gx, gz] = parts;
    const cx = Math.floor(gx / CHUNK_CELLS), cz = Math.floor(gz / CHUNK_CELLS);
    const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
    return chunk.colliders.find(c => c.cellKey === key) ?? null;
  }

  /** Avoid placing floor objects inside the optional raised gallery geometry. */
  public isClearItemShelf(key: string): boolean {
    if (!this.experimentalMegastructure) return true;
    const parts = key.split(':').map(Number);
    if (parts.length !== 3 || !parts.every(Number.isSafeInteger)) return false;
    const [tier, gx, gz] = parts;
    return megastructureCell(gx, gz, tier, this.worldSeed) === 'floor' &&
      mezzanineHeight(gx, gz, tier, this.worldSeed) === null && stairCatwalk(gx, gz, tier) === null && stairGallery(gx, gz, tier) === null;
  }

  /** Find a supported floor ahead with a physical upper shelf to fall from. */
  public findCollapseSiteAhead(x: number, y: number, z: number, yaw: number): Omit<CollapseArea, 'id'> | null {
    const tier = getTierIndexAtY(y);
    const forwardX = -Math.sin(yaw), forwardZ = -Math.cos(yaw);
    const desiredX = x + forwardX * 12, desiredZ = z + forwardZ * 12;
    if (!this.experimentalMegastructure) return { x: desiredX, y, z: desiredZ, tier };
    const startX = Math.round(desiredX / GRID_PITCH), startZ = Math.round(desiredZ / GRID_PITCH);
    for (let radius = 0; radius <= 4; radius++) {
      for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const gx = startX + dx, gz = startZ + dz, sx = gx * GRID_PITCH, sz = gz * GRID_PITCH;
        if ((sx - x) * forwardX + (sz - z) * forwardZ < 5 || isStairShaftCell(gx, gz) ||
            stairCatwalk(gx, gz, tier) !== null || mezzanineHeight(gx, gz, tier, this.worldSeed) !== null ||
            megastructureCell(gx, gz, tier, this.worldSeed) !== 'floor') continue;
        const entrance = tier === 0 && !this.isAlternateAbyssRealm && Math.abs(gx) <= 2 && gz >= -1 && gz <= 2;
        const floor = entrance ? 0 : megastructureFloorY(gx, gz, tier);
        if (Math.abs(floor - y) > 3) continue;
        const upperEntrance = tier + 1 === 0 && !this.isAlternateAbyssRealm && Math.abs(gx) <= 2 && gz >= -1 && gz <= 2;
        const ceilingHeight = entrance ? null : megastructureCeilingHeight(gx, gz, tier, this.worldSeed);
        if (ceilingHeight === null && !upperEntrance && megastructureCell(gx, gz, tier + 1, this.worldSeed) === 'jump') continue;
        const upperThickness = !upperEntrance && isAtriumBlock(Math.floor(gx / STRUCTURE_BLOCK), Math.floor(gz / STRUCTURE_BLOCK), this.worldSeed) ? 0.7 : 4;
        const sourceY = ceilingHeight === null
          ? (upperEntrance ? 0 : megastructureFloorY(gx, gz, tier + 1)) - upperThickness
          : floor + ceilingHeight;
        return { x: sx, y: floor, z: sz, tier, sourceY };
      }
    }
    return null;
  }

  /** Select a pre-existing, seed-defined shelf within hearing range. */
  public findRecordSiteNear(x: number, y: number, z: number): RecordSite | null {
    const radius = 60, minDistance = 24, span = CHUNK_CELLS * GRID_PITCH;
    const tier = getTierIndexAtY(y);
    let best: RecordSite | null = null;
    let bestDistance = Infinity;
    for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
        for (const c of chunk.colliders) {
          if (!c.cellKey || c.canTip || !isRecordShelf(c.cellKey, this.worldSeed) || !this.isShelfAvailable(c.cellKey) ||
              Math.abs(c.topY - y) > 3 || c.topY > getTierCeilingY(tier) - 4) continue;
          const sx = (c.minX + c.maxX) / 2, sz = (c.minZ + c.maxZ) / 2;
          if (this.experimentalMegastructure && !this.isClearItemShelf(c.cellKey)) continue;
          const distance = Math.hypot(sx - x, sz - z);
          if (distance < minDistance || distance > radius || distance >= bestDistance) continue;
          best = { shelfKey: c.cellKey, x: sx, y: c.topY, z: sz };
          bestDistance = distance;
        }
      }
    }
    return best;
  }

  /** A rare predetermined unstable shelf can resonate when someone approaches.
   * Selection reads the plan, so it never places an object by the participant. */
  public findEchoShelfNear(x: number, y: number, z: number): EchoSite | null {
    const radius = 28, span = CHUNK_CELLS * GRID_PITCH, tier = getTierIndexAtY(y);
    let best: EchoSite | null = null, bestDistance = Infinity;
    for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
        for (const c of chunk.colliders) {
          if (!c.canTip || !c.cellKey || !isEchoShelf(c.cellKey, this.worldSeed) || !this.isShelfAvailable(c.cellKey)) continue;
          const baseY = this.experimentalMegastructure ? c.minY : c.topY;
          if (Math.abs(baseY - y) > 3) continue;
          const sx = (c.minX + c.maxX) / 2, sz = (c.minZ + c.maxZ) / 2;
          const distance = Math.hypot(sx - x, sz - z);
          if (distance < 12 || distance > radius || distance >= bestDistance) continue;
          best = { shelfKey: c.cellKey, x: sx, y: baseY, z: sz }; bestDistance = distance;
        }
      }
    }
    return best;
  }

  /** Find an isolated unstable shelf near an arbitrary participant. */
  public findUnstableShelfNear(x: number, y: number, z: number, radius = 11): AABBCollider | null {
    const span = CHUNK_CELLS * GRID_PITCH;
    const tier = getTierIndexAtY(y);
    let best: AABBCollider | null = null;
    let bestDistance = radius * radius;
    for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
        for (const c of chunk.colliders) {
          if (!c.canTip || !c.cellKey || this.tippedShelves.has(c.cellKey) || this.spentShelfKeys.has(c.cellKey) || this.isCollapseDestroyedShelf(c.cellKey) || Math.abs(c.topY - y) > 2.5) continue;
          const sx = (c.minX + c.maxX) / 2, sz = (c.minZ + c.maxZ) / 2;
          const d2 = (sx - x) ** 2 + (sz - z) ** 2;
          if (d2 > 3 * 3 && d2 < bestDistance) { best = c; bestDistance = d2; }
        }
      }
    }
    return best;
  }

  /** An eligible shelf becomes an independent physical body, without dominoes. */
  public tryTriggerShelfTip(collider: AABBCollider, forceTrigger = false, silent = false): boolean {
    if ((!collider.canTip && !forceTrigger) || !collider.cellKey || this.tippedShelves.has(collider.cellKey) || this.spentShelfKeys.has(collider.cellKey) || this.isCollapseDestroyedShelf(collider.cellKey)) return false;
    if (!forceTrigger && collider.cellKey === this.markedEchoShelf) return false;
    if (!forceTrigger) {
      if (this.shelfTipCooldown > 0 || this.attemptedShelfKeys.has(collider.cellKey)) return false;
      if (Math.random() > (collider.tipRisk ?? 0.05)) {
        this.attemptedShelfKeys.add(collider.cellKey);
        collider.canTip = false;
        return false;
      }
    }
    const key = collider.cellKey;
    const parts = key.split(':').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return false;
    const [tier, gx, gz] = parts;
    const cx = Math.floor(gx / CHUNK_CELLS), cz = Math.floor(gz / CHUNK_CELLS);
    const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
    const spec = chunk.shelfBoxes.find(box => box.cellKey === key);
    if (!spec) return false;
    collider.canTip = false;
    this.shelfTipCooldown = 22;

    const physics = new FallingShelfPhysics({
      center: { x: spec.x, y: spec.topY - spec.sy / 2, z: spec.z },
      width: spec.sx - 0.04, height: spec.sy, depth: spec.sz - 0.04,
      mass: spec.isConcrete ? 600 : 180,
    });
    const material = new THREE.MeshStandardMaterial({
      map: spec.isConcrete ? this.textures.desolationShelfMap : this.textures.shelfMap,
      normalMap: spec.isConcrete ? this.textures.desolationShelfNormal : this.textures.shelfNormal,
      roughness: 0.9,
      color: spec.isConcrete ? '#8b8880' : '#7a5c42',
    });
    this.applyAtmosphericFogShader(material);
    const capMaterial = new THREE.MeshStandardMaterial({
      map: spec.isConcrete ? this.textures.concreteMap : this.textures.woodMap,
      roughness: 0.9,
      color: spec.isConcrete ? '#96938a' : '#5e432c',
    });
    this.applyAtmosphericFogShader(capMaterial);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(spec.sx - 0.04, spec.sy, spec.sz - 0.04), material));
    const cap = new THREE.Mesh(new THREE.BoxGeometry(spec.sx + 0.08, 0.12, spec.sz + 0.08), capMaterial);
    cap.position.y = spec.sy / 2 - 0.06;
    group.add(cap);
    group.position.set(spec.x, spec.topY - spec.sy / 2, spec.z);
    this.scene.add(group);

    const moving = {
      cellKey: key, physics, group, timer: 0, released: false,
      boxes: [] as AABBCollider[],
      lastTerrainX: Infinity, lastTerrainY: Infinity, lastTerrainZ: Infinity,
      isConcrete: spec.isConcrete,
      tipDirX: collider.tipDirX ?? 0,
      tipDirZ: collider.tipDirZ ?? 0,
    };
    this.tippedShelves.set(key, moving);
    this.refreshFallingShelfTerrain(moving);
    this.updateFallingShelfBoxes(moving);
    this.rebuildInstanceBuffers();
    if (!silent) this.onShelfTipStarted?.(spec.isConcrete, spec.x, spec.topY, spec.z);
    return true;
  }

  /** Current world state can be replayed for a late join or host transfer. */
  public getSharedShelfStates(): SharedShelfState[] {
    return Array.from(this.tippedShelves.values(), shelf => ({
      key: shelf.cellKey, timer: shelf.timer, released: shelf.released,
      physics: shelf.physics.snapshot(),
    }));
  }

  public getSpentShelfKeys(): string[] { return [...this.spentShelfKeys]; }

  /** Keep vanished shelves while their origin remains close to any participant. */
  public setShelfInterestPositions(positions: Array<{ x: number; y: number; z: number }> | null): void {
    this.shelfInterestPositions = positions;
    if (positions) this.pruneSharedShelfHistory();
  }

  private pruneSharedShelfHistory(): void {
    if (!this.shelfInterestPositions) return;
    const span = CHUNK_CELLS * GRID_PITCH;
    for (const collection of [this.spentShelfKeys, this.attemptedShelfKeys]) {
      for (const key of collection) {
        const [tier, gx, gz] = key.split(':').map(Number);
        const cx = Math.floor(gx / CHUNK_CELLS), cz = Math.floor(gz / CHUNK_CELLS);
        const nearby = this.shelfInterestPositions.some(p =>
          Math.abs(Math.floor(p.x / span) - cx) <= ACTIVE_RADIUS &&
          Math.abs(Math.floor(p.z / span) - cz) <= ACTIVE_RADIUS &&
          Math.abs(getTierIndexAtY(p.y) - tier) <= 1);
        if (!nearby) collection.delete(key);
      }
    }
  }

  /** Apply a single host snapshot. The sender is validated by the relay/client. */
  public applySharedShelfState(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const state = value as Partial<SharedShelfState>;
    if (typeof state.key !== 'string' || typeof state.timer !== 'number' ||
        !Number.isFinite(state.timer) || state.timer < 0 ||
        typeof state.released !== 'boolean' || !state.physics ||
        state.released !== state.physics.released) return false;
    const validator = new FallingShelfPhysics({ center: { x: 0, y: 0, z: 0 }, width: 1, height: 1, depth: 1 });
    if (!validator.restore(state.physics)) return false;
    const collider = this.getShelfCollider(state.key);
    if (!collider) return false;
    let shelf = this.tippedShelves.get(state.key);
    if (!shelf) {
      this.spentShelfKeys.delete(state.key);
      if (!this.tryTriggerShelfTip(collider, true, state.timer > 1)) return false;
      shelf = this.tippedShelves.get(state.key)!;
    }
    if (!shelf.physics.restore(state.physics)) return false;
    shelf.timer = state.timer;
    shelf.released = state.released;
    const p = shelf.physics.getPosition(), q = shelf.physics.getQuaternion();
    shelf.group.position.set(p.x, p.y, p.z);
    shelf.group.quaternion.set(q.x, q.y, q.z, q.w);
    if (!shelf.released) {
      shelf.group.rotation.z = -shelf.tipDirX * Math.sin(shelf.timer * 58) * 0.012;
      shelf.group.rotation.x = shelf.tipDirZ * Math.sin(shelf.timer * 58) * 0.012;
    }
    this.updateFallingShelfBoxes(shelf);
    return true;
  }

  /** Collapse a pre-marked unstable shelf when a footstep echo reaches it. */
  public crumbleMarkedShelf(key: string): boolean {
    const collider = this.getShelfCollider(key);
    if (!collider?.canTip || this.tippedShelves.has(key) || this.spentShelfKeys.has(key)) return false;
    if (!this.applySharedShelfExpired(key)) return false;
    this.onShelfExpired?.(key);
    return true;
  }

  public applySharedShelfExpired(key: string): boolean {
    if (this.spentShelfKeys.has(key) && !this.tippedShelves.has(key)) return true;
    if (!this.getShelfCollider(key)) return false;
    const shelf = this.tippedShelves.get(key);
    if (shelf) {
      this.scene.remove(shelf.group);
      this.disposeFallingShelf(shelf.group);
      this.tippedShelves.delete(key);
    }
    this.spentShelfKeys.add(key);
    this.rebuildInstanceBuffers();
    return true;
  }

  private refreshFallingShelfTerrain(shelf: (typeof this.tippedShelves extends Map<string, infer V> ? V : never)): void {
    const pos = shelf.physics.getPosition();
    const boxes: StaticBox[] = [];
    const addCollider = (c: AABBCollider) => {
      if (c.cellKey === shelf.cellKey || c.dynamicShelf ||
          (c.cellKey && (this.tippedShelves.has(c.cellKey) || this.spentShelfKeys.has(c.cellKey) || this.isCollapseDestroyedShelf(c.cellKey))) ||
          c.topY < pos.y - 32 || c.minY > pos.y + 32 ||
          c.maxX < pos.x - 14 || c.minX > pos.x + 14 || c.maxZ < pos.z - 14 || c.minZ > pos.z + 14) return;
      boxes.push({ minX: c.minX, maxX: c.maxX, minY: c.minY, maxY: c.topY, minZ: c.minZ, maxZ: c.maxZ });
    };
    if (!this.isAlternateAbyssRealm) this.entranceColliders.forEach(addCollider);
    // Simulate terrain at the shelf, not the host's camera. Distant cooperative
    // players may disturb a shelf in a chunk the host has not rendered.
    const span = CHUNK_CELLS * GRID_PITCH;
    const minCX = Math.floor((pos.x - 14) / span), maxCX = Math.floor((pos.x + 14) / span);
    const minCZ = Math.floor((pos.z - 14) / span), maxCZ = Math.floor((pos.z + 14) / span);
    const physicsTier = getTierIndexAtY(pos.y);
    for (let tier = physicsTier - 1; tier <= physicsTier + 1; tier++) {
      for (let cx = minCX; cx <= maxCX; cx++) for (let cz = minCZ; cz <= maxCZ; cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx, cz, tier);
        chunk.colliders.forEach(addCollider);
      }
    }
    shelf.physics.setStaticBoxes(boxes);
    shelf.lastTerrainX = pos.x; shelf.lastTerrainY = pos.y; shelf.lastTerrainZ = pos.z;
  }

  private updateFallingShelfBoxes(shelf: (typeof this.tippedShelves extends Map<string, infer V> ? V : never)): void {
    const velocity = shelf.physics.getVelocity();
    shelf.boxes = shelf.physics.getCollisionSlices().map(box => ({
      minX: box.minX, maxX: box.maxX, minY: box.minY, topY: box.maxY,
      minZ: box.minZ, maxZ: box.maxZ,
      surface: shelf.isConcrete ? 'concrete' : 'wood',
      dynamicShelf: true,
      slidePushX: velocity.x * 0.4, slidePushZ: velocity.z * 0.4,
    }));
  }

  private updateTippingShelves(dt: number): void {
    if (dt <= 0 || this.replicateShelfState) return;
    let rebuild = false;
    for (const [key, shelf] of this.tippedShelves) {
      shelf.timer += dt;
      if (!shelf.released && shelf.timer >= 0.42) {
        shelf.released = true;
        shelf.physics.release(shelf.tipDirX, shelf.tipDirZ);
      }
      if (shelf.released) {
        shelf.physics.step(dt);
        const p = shelf.physics.getPosition();
        const q = shelf.physics.getQuaternion();
        shelf.group.position.set(p.x, p.y, p.z);
        shelf.group.quaternion.set(q.x, q.y, q.z, q.w);
        if (Math.hypot(p.x - shelf.lastTerrainX, p.y - shelf.lastTerrainY, p.z - shelf.lastTerrainZ) > 4) {
          this.refreshFallingShelfTerrain(shelf);
        }
      } else {
        // An audible, brief warning before the rigid body is released.
        shelf.group.rotation.z = -shelf.tipDirX * Math.sin(shelf.timer * 58) * 0.012;
        shelf.group.rotation.x = shelf.tipDirZ * Math.sin(shelf.timer * 58) * 0.012;
      }
      this.updateFallingShelfBoxes(shelf);
      if (shelf.physics.getStoppedSeconds() >= 40) {
        this.scene.remove(shelf.group);
        this.disposeFallingShelf(shelf.group);
        this.tippedShelves.delete(key);
        this.spentShelfKeys.add(key);
        this.onShelfExpired?.(key);
        rebuild = true;
      }
    }
    if (rebuild) this.rebuildInstanceBuffers();
  }

  private disposeFallingShelf(group: THREE.Group): void {
    group.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach(material => material.dispose());
    });
  }

  private clearTippedShelves(): void {
    for (const shelf of this.tippedShelves.values()) {
      this.scene.remove(shelf.group);
      this.disposeFallingShelf(shelf.group);
    }
    this.tippedShelves.clear();
    this.spentShelfKeys.clear();
    this.attemptedShelfKeys.clear();
  }

  public queryNearbyColliders(x: number, z: number, out: AABBCollider[], radius = 2.8): void {
    if (this.trialStage) {
      this.trialStage.queryColliders(x, z, out, radius);
      return;
    }
    out.length = 0;

    if (!this.isAlternateAbyssRealm) {
      for (let i = 0; i < this.entranceColliders.length; i++) {
        const c = this.entranceColliders[i];
        if (
          x + radius + 0.7 >= c.minX &&
          x - radius - 0.7 <= c.maxX &&
          z + radius + 0.7 >= c.minZ &&
          z - radius - 0.7 <= c.maxZ
        ) {
          out.push(c);
        }
      }
    }

    const chunkSpan = CHUNK_CELLS * GRID_PITCH;
    const minCX = Math.floor((x - radius) / chunkSpan);
    const maxCX = Math.floor((x + radius) / chunkSpan);
    const minCZ = Math.floor((z - radius) / chunkSpan);
    const maxCZ = Math.floor((z + radius) / chunkSpan);

    for (let t = this.lastCenterTier - 1; t <= this.lastCenterTier + 1; t++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const chunk = this.chunks.get(`${cx},${cz},${t}`);
          if (!chunk) continue;
          for (let i = 0; i < chunk.colliders.length; i++) {
            const c = chunk.colliders[i];
            if (c.cellKey && (this.tippedShelves.has(c.cellKey) || this.spentShelfKeys.has(c.cellKey) || this.isCollapseDestroyedShelf(c.cellKey))) continue;
            if (
              x + radius >= c.minX &&
              x - radius <= c.maxX &&
              z + radius >= c.minZ &&
              z - radius <= c.maxZ
            ) {
              out.push(c);
            }
          }
        }
      }
    }
    if (this.collapseBlocker && x + radius >= this.collapseBlocker.minX && x - radius <= this.collapseBlocker.maxX &&
        z + radius >= this.collapseBlocker.minZ && z - radius <= this.collapseBlocker.maxZ) out.push(this.collapseBlocker);
    for (const shelf of this.tippedShelves.values()) {
      for (const c of shelf.boxes) {
        if (x + radius >= c.minX && x - radius <= c.maxX && z + radius >= c.minZ && z - radius <= c.maxZ) out.push(c);
      }
    }
  }

  /**
   * Immediate-Read Note Detection!
   * Shows the note's text automatically whenever the player looks toward a note within 4.2m
   * OR stands right beside/over it (< 1.85m) — NO button press required to read!
   */
  public findFocusedPlaque(camPos: THREE.Vector3, camDir: THREE.Vector3): PlaqueInstance | null {
    let best: PlaqueInstance | null = null;
    let bestMetric = -999;

    for (let i = 0; i < this.activePlaques.length; i++) {
      const pq = this.activePlaques[i];
      const dx = pq.x - camPos.x;
      const dy = pq.y + 0.04 - camPos.y;
      const dz = pq.z - camPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > 4.25 * 4.25 || distSq < 0.02) continue;

      const dist = Math.sqrt(distSq);
      const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / dist;

      // Wide natural reading cone (dot > 0.68 within 4.25m, or dot > 0.25 when right at your feet < 1.9m)
      const minDot = dist < 1.9 ? 0.25 : 0.68;
      if (dist < 1.9 || dot > minDot) {
        const metric = dot - dist * 0.08;
        if (metric > bestMetric) {
          bestMetric = metric;
          best = pq;
        }
      }
    }
    return best;
  }

  public collectNote(pq: PlaqueInstance): boolean {
    if (this.collectedWorldNoteIds.has(pq.noteId)) return false;
    this.collectedWorldNoteIds.add(pq.noteId);
    if (!this.discoveredLoreIndices.includes(pq.loreIdx)) {
      this.discoveredLoreIndices.unshift(pq.loreIdx);
    }
    this.saveNotes();
    this.rebuildInstanceBuffers();
    return true;
  }

  public getCollectedNotesCount(): number {
    return this.discoveredLoreIndices.length;
  }

  public getTotalLoreNotesCount(): number {
    return PLAQUE_INSCRIPTIONS.length;
  }

  public getDiscoveredNotes(): Array<{ loreIdx: number; title: string; body: string }> {
    return this.discoveredLoreIndices
      .filter((idx) => idx >= 0 && idx < PLAQUE_INSCRIPTIONS.length)
      .map((idx) => ({
        loreIdx: idx,
        title: PLAQUE_INSCRIPTIONS[idx][0],
        body: PLAQUE_INSCRIPTIONS[idx][1],
      }));
  }

  private loadSavedNotes(): void {
    try {
      const raw = localStorage.getItem('liminal_collected_notes_v10');
      if (!raw) return;
      const parsed = JSON.parse(raw) as { worldIds?: string[]; loreIndices?: number[] };
      if (Array.isArray(parsed.worldIds)) {
        parsed.worldIds.forEach((id) => this.collectedWorldNoteIds.add(id));
      }
      if (Array.isArray(parsed.loreIndices)) {
        this.discoveredLoreIndices = parsed.loreIndices.filter((n) => typeof n === 'number');
      }
    } catch {
      // Ignore storage errors
    }
  }

  private saveNotes(): void {
    try {
      localStorage.setItem(
        'liminal_collected_notes_v10',
        JSON.stringify({
          worldIds: Array.from(this.collectedWorldNoteIds),
          loreIndices: this.discoveredLoreIndices,
        })
      );
    } catch {
      // Ignore storage errors
    }
  }
}
