import * as THREE from 'three';
import { fbm2D, hash2i, hash3i } from '../utils/noise';
import { LibraryTextureSet } from '../graphics/ProceduralTextures';
import { SurfaceMaterial } from '../audio/AudioEngine';
import {
  PLAQUE_LORE_ENTRIES,
  INTRO_LORE_INDEX,
  ANCIENT_LORE_RANGE,
  ANOMALY_LORE_RANGE,
  PRECIPICE_LORE_INDEX,
} from './PlaqueLore';
import { FallingShelfPhysics, FallingShelfSnapshot, StaticBox } from './FallingShelfPhysics';
import { CollapseArea, CollapseEvent, COLLAPSE_AREA_RADIUS, COLLAPSE_WARNING_SECONDS, COLLAPSE_BLOCK_SECONDS } from './MajorCollapse';
import { architectureCell, itemFloorHeight, CELL_PITCH } from './BlockArchitecture';
import type { EyeTrialStage } from './EyeTrialStage';
import { isRecordShelf, type RecordSite } from './RecordPlayerDirector';
import { isEchoShelf, type EchoSite } from './EchoShelfDirector';
import { isYellowShelf } from './YellowAnomaly';

export const GRID_PITCH = CELL_PITCH;
export const SHELF_WIDTH = 1.10;      // Walkable width of bookshelf roof
export const GAP_WIDTH = 1.00;        // Exact 1.00m chasm between shelves
export const CEILING_Y = 16.8;        // Spacious raised coffered ceiling
export const TIER_STRIDE = 30.0;      // Vertical distance between infinite stacked tiers (...-2, -1, 0, +1, +2...)
export const TIER_BOTTOM_OFFSET = -13.2; // Meets lower tier's ceiling: t*30 - 13.2 === (t-1)*30 + 16.8!
export const UPPER_TIER_BOTTOM_Y = TIER_BOTTOM_OFFSET;
export const ABYSS_DEPTH = 38.0;

const CHUNK_CELLS = 8;                // 16.8m x 16.8m per chunk
export const MIN_RENDER_DISTANCE = 2;
export const MAX_RENDER_DISTANCE = 6;
export const DEFAULT_RENDER_DISTANCE = 4;
const MAX_CHUNKS_PER_FRAME = 3;       // Minecraft-style budgeted radial streaming (zero hitching!)
const STREAM_FRAME_BUDGET_MS = 5.5;
const REBUILD_THROTTLE_MS = 85;

export function getTierIndexAtY(y: number): number {
  return Math.floor((y - TIER_BOTTOM_OFFSET) / TIER_STRIDE);
}

/** Band owning the stacked architecture at a given height. This differs from
 * the legacy nearest-base tier used for floor-bound events and entrance logic. */
export function getArchitectureBandAtY(y: number): number {
  return Math.floor(y / TIER_STRIDE);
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
  | 'anomaly_chamber'
  | 'ancient_vault'
  | 'precipice';

export const SECTOR_NAMES_RU: Record<SectorKind, string> = {
  threshold: 'ВХОДНОЙ КАСКАД',
  dense_stacks: 'УЗКИЕ КАТАЛОГИ',
  abyssal_well: 'КОЛОДЕЦ ПЕРЕХОДА',
  sunken_ruin: 'ПРОСЕВШИЙ АРХИВ',
  ceiling_gallery: 'ВЫСОКИЙ СВОД',
  intertwined_rift: 'ПЕРЕПЛЕТЁННЫЙ РУБЕЖ',
  desolation_zone: 'ЗОНА ОПУСТЕНИЯ',
  anomaly_chamber: 'ЗАМКНУТАЯ КАМЕРА АНОМАЛИИ',
  ancient_vault: 'ЗАЛ ЗАБЫТЫХ ДРЕВНИХ КНИГ',
  precipice: 'ОБРЫВ АРХИВА',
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
  /** Visible railing member, with a matching physical box. */
  railing?: boolean;
  arch?: boolean;
  bridgePlank?: boolean;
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

interface ShelfBoxSpec {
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

interface ChunkData {
  cx: number;
  cz: number;
  tier: number;
  key: string;
  colliders: AABBCollider[];
  shelfBoxes: ShelfBoxSpec[];
  bridgeParts: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }>;
  bridgeSupports: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rotX?: number; rotZ?: number }>;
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
  private trialStage: EyeTrialStage | null = null;
  private worldObjects: THREE.Object3D[] = [];
  private trialVisibility = new Map<THREE.Object3D, boolean>();

  private chunks = new Map<string, ChunkData>();
  private lastCenterChunkX = 999999;
  private lastCenterChunkZ = 999999;
  private lastCenterTier = 999999;
  private renderDistanceChunks = DEFAULT_RENDER_DISTANCE;
  private pendingChunkQueue: Array<{ key: string; cx: number; cz: number; tier: number; distSq: number }> = [];
  private pendingChunkSet = new Set<string>();
  private instanceBuffersDirty = false;
  private lastInstanceRebuildMs = 0;
  private lastStreamTickMs = -1000;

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

  private readonly warmFogNear = new THREE.Color('#091116');
  private readonly warmFogHorizon = new THREE.Color('#0f1b22');
  private readonly warmFogAbyss = new THREE.Color('#030609');

  private readonly coldFogNear = new THREE.Color('#0b1011');
  private readonly coldFogHorizon = new THREE.Color('#131b1d');
  private readonly coldFogAbyss = new THREE.Color('#050809');

  public fogUniforms = {
    uFogNearColor: { value: new THREE.Color('#091116') },
    uFogHorizonColor: { value: new THREE.Color('#0f1b22') },
    uFogAbyssColor: { value: new THREE.Color('#030609') },
    uFogDensity: { value: 0.0175 },
    uFogFadeStart: { value: 44.0 },
    uFogFadeEnd: { value: 66.0 },
    uCameraPos: { value: new THREE.Vector3() },
  };

  constructor(scene: THREE.Scene, textures: LibraryTextureSet, seed = 1337, _options: { experimentalMegastructure?: boolean; verticalLibrary?: boolean } = {}) {
    this.scene = scene;
    this.textures = textures;
    this.worldSeed = seed;
    const existingSceneObjects = new Set(scene.children);

    this.applyRenderDistanceFog();
    this.loadSavedNotes();
    // Anomaly rooms show levitating ancient books + subtle refraction haze,
    // while keeping glowing geometric cores hidden.
    this.anomalyGroup.visible = true;
    this.scene.add(this.anomalyGroup);

    this.buildEntranceBalcony();
    this.buildInstancedPools();
    this.buildLampLightPool(14);
    this.buildAnomalyVisualPool();

    this.updateAroundPlayer(0, 0, 2.35, true);
    this.worldObjects = scene.children.filter(object => !existingSceneObjects.has(object));
  }

  /** Computes uniform circular fog fade bounds that always reach 100% smoothly
   * inside the circular loaded chunk rim — identical visibility in all 360° directions. */
  private applyRenderDistanceFog(): void {
    const chunkSpan = CHUNK_CELLS * GRID_PITCH;
    const maxVisibleMeters = (this.renderDistanceChunks - 0.1) * chunkSpan;
    this.fogUniforms.uFogFadeStart.value = Math.max(20.0, maxVisibleMeters * 0.64);
    this.fogUniforms.uFogFadeEnd.value = Math.max(30.0, maxVisibleMeters * 0.96);
    this.fogUniforms.uFogDensity.value = THREE.MathUtils.clamp(
      0.0175 * (DEFAULT_RENDER_DISTANCE / this.renderDistanceChunks),
      0.0125,
      0.030
    );
  }

  public getRenderDistance(): number {
    return this.renderDistanceChunks;
  }

  public getRenderDistanceMeters(): number {
    return Math.round((this.renderDistanceChunks + 0.55) * CHUNK_CELLS * GRID_PITCH);
  }

  public getPendingChunkCount(): number {
    return this.pendingChunkQueue.length;
  }

  /** Adjusts circular chunk render distance (2–6 chunks) and aligns distance fog uniformly. */
  public setRenderDistance(chunks: number, immediate = false): void {
    const clamped = Math.max(
      MIN_RENDER_DISTANCE,
      Math.min(MAX_RENDER_DISTANCE, Math.round(chunks))
    );
    if (clamped === this.renderDistanceChunks && !immediate) return;
    this.renderDistanceChunks = clamped;
    this.applyRenderDistanceFog();

    if (this.lastCenterChunkX !== 999999 && this.lastCenterChunkZ !== 999999) {
      const span = CHUNK_CELLS * GRID_PITCH;
      const px = (this.lastCenterChunkX + 0.5) * span;
      const pz = (this.lastCenterChunkZ + 0.5) * span;
      const py = this.lastCenterTier * TIER_STRIDE;
      // Force re-evaluation of circular chunk set around current center
      this.lastCenterChunkX = 999999;
      this.updateAroundPlayer(px, py, pz, immediate);
    }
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
    // Geometry and biome lighting must use the same 30m bands. The older
    // nearest-base tier switches at +16.8m and selected a different biome
    // halfway through a six-level architectural band.
    const tier = getArchitectureBandAtY(wy);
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

  public isPointInCeilingHole(wx: number, wz: number, tier: number): boolean {
    return this.collapseAreas.some(area => tier <= area.tier && tier >= area.tier - 2 &&
      Math.abs(wx - area.x) < COLLAPSE_AREA_RADIUS && Math.abs(wz - area.z) < COLLAPSE_AREA_RADIUS);
  }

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
    if (Math.abs(wx) < 7 && Math.abs(wz) < 10 && Math.abs(wy)<5 && !this.isAlternateAbyssRealm) return 'threshold';
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    const band = getArchitectureBandAtY(wy);
    const cell = architectureCell(gx, gz, band, this.worldSeed);
    const localY = wy - band * TIER_STRIDE;
    const activeRoom = cell.rooms.find(r => localY >= r.y - 0.8 && localY <= r.y + (r.blockHeight ?? 6.5));
    if (activeRoom?.special === 'anomaly_room') return 'anomaly_chamber';
    if (activeRoom?.special === 'ancient_vault') return 'ancient_vault';
    const activeDeck = cell.decks.find(d => Math.abs(localY - d.y) < 3.6 && d.special);
    if (activeDeck?.special === 'anomaly_room') return 'anomaly_chamber';
    if (activeDeck?.special === 'ancient_vault') return 'ancient_vault';
    if (activeDeck?.special === 'precipice') return 'precipice';
    const concrete = this.getDesolationFactorAtWorldPos(wx, wy, wz);
    return concrete >= 0.72 ? 'desolation_zone' : concrete >= 0.24 ? 'intertwined_rift' : 'dense_stacks';
  }

  public getLowerSectorAtWorldPos(wx: number, wz: number): SectorKind {
    return this.getSectorAtWorldPos(wx, wz, -TIER_STRIDE);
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
    this.pendingChunkQueue.length = 0;
    this.pendingChunkSet.clear();
    this.instanceBuffersDirty = false;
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

  private configureShelfMaterialShader(mat: THREE.MeshStandardMaterial, capRgb: string, heightMap: THREE.Texture): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogAbyssColor = this.fogUniforms.uFogAbyssColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uFogFadeStart = this.fogUniforms.uFogFadeStart;
      shader.uniforms.uFogFadeEnd = this.fogUniforms.uFogFadeEnd;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;
      shader.uniforms.uShelfHeight = { value: heightMap };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute vec4 aInstanceMeta;
           varying vec3 vWorldPosShelf;
           varying vec4 vInstanceMeta;
           varying float vIsCapFace;
           varying vec3 vShelfFaceNormal;`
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
           vec3 shelfFace = normal;
           #ifdef USE_INSTANCING
             shelfFace = mat3(instanceMatrix) * shelfFace;
           #endif
           vShelfFaceNormal = normalize(mat3(modelMatrix) * shelfFace);

           float horizC = abs(normal.x) > 0.5 ? wpShelf.z : wpShelf.x;
           vec2 sUV = abs(normal.y) > 0.5
             ? wpShelf.xz * 0.35
             : vec2(
                 horizC * 0.303 + aInstanceMeta.y,
                 // Canvas textures run bottom-to-top in UV space: increasing
                 // world height must increase V so books rest on the boards.
                 (wpShelf.y - aInstanceMeta.x) * 0.3472
               );
           #ifdef USE_MAP
             vMapUv = sUV;
           #endif
           #ifdef USE_NORMALMAP
             vNormalMapUv = sUV;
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
           uniform float uFogFadeStart;
           uniform float uFogFadeEnd;
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosShelf;
           varying vec4 vInstanceMeta;
           varying float vIsCapFace;
           varying vec3 vShelfFaceNormal;
           uniform sampler2D uShelfHeight;`
        )
        .replace(
          '#include <map_fragment>',
          `// Optimized distance-LOD parallax relief for both wooden and concrete shelves:
           // - Distant (>= 13.5m) or cap faces: 0 extra fetches
           // - Mid-range (6.8..13.5m): crisp 1-tap depth offset
           // - Close-up (< 6.8m): 6-step relief march against a 512px non-anisotropic
           //   height atlas, smoothly cross-fading into mid-range with zero hard angle cutoffs.
           vec2 shelfUV = vMapUv;
           vec3 toCamShelf = uCameraPos - vWorldPosShelf;
           float viewDistSq = dot(toCamShelf, toCamShelf);
           if (vIsCapFace < 0.5 && viewDistSq < 182.25) {
             float viewDistance = sqrt(viewDistSq);
             vec3 viewWorld = toCamShelf / max(viewDistance, 0.0001);
             vec3 face = normalize(vShelfFaceNormal);
             float facing = max(abs(dot(viewWorld, face)), 0.30);
             vec2 sideways = abs(face.x) > abs(face.z)
               ? vec2(viewWorld.z * 0.303, viewWorld.y * 0.3472)
               : vec2(viewWorld.x * 0.303, viewWorld.y * 0.3472);
             vec2 ray = clamp(sideways / facing, vec2(-1.65), vec2(1.65)) * 0.175;
             ray *= 1.0 - smoothstep(8.5, 13.5, viewDistance);
             if (viewDistance >= 6.8) {
               float midDepth = 1.0 - texture2D(uShelfHeight, shelfUV).r;
               shelfUV = vMapUv - ray * (midDepth * 0.72);
             } else {
               float depth = 0.0;
               for (int stepIndex = 0; stepIndex < 6; stepIndex++) {
                 float surfaceDepth = 1.0 - texture2D(uShelfHeight, shelfUV).r;
                 if (depth >= surfaceDepth) break;
                 depth += 0.1666667;
                 shelfUV = vMapUv - ray * depth;
               }
               float lodBlend = smoothstep(5.5, 6.8, viewDistance);
               if (lodBlend > 0.001) {
                 float midDepth = 1.0 - texture2D(uShelfHeight, vMapUv).r;
                 vec2 midUV = vMapUv - ray * (midDepth * 0.72);
                 shelfUV = mix(shelfUV, midUV, lodBlend);
               }
             }
           }
           #ifdef USE_MAP
             diffuseColor *= texture2D(map, shelfUV);
           #endif
           if (vIsCapFace > 0.5) {
             diffuseColor.rgb = vec3(${capRgb});
           }
           diffuseColor.rgb *= vInstanceMeta.z;
           float localDepth = max(0.0, vInstanceMeta.x - vWorldPosShelf.y);
           float nearTopAO = smoothstep(0.0, 0.35, localDepth) * 0.14 + 0.86;
           float chasmDepthAO = clamp(1.0 - max(0.0, localDepth - 3.5) * 0.015, 0.42, 1.0);
           diffuseColor.rgb *= nearTopAO * chasmDepthAO;`
        )
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(/vNormalMapUv/g, 'shelfUV'))
        .replace('#include <roughnessmap_fragment>', THREE.ShaderChunk.roughnessmap_fragment.replace(/vRoughnessMapUv/g, 'shelfUV'))
        .replace(
          '#include <fog_fragment>',
          `float distS = length(vWorldPosShelf - uCameraPos);
           float distFog = max(
             1.0 - exp(-pow(distS * uFogDensity, 1.32)),
             smoothstep(uFogFadeStart, uFogFadeEnd, distS)
           );
           float relDrop = uCameraPos.y - vWorldPosShelf.y;
           float abyssT = smoothstep(38.0, 68.0, relDrop);
           vec3 upperFog = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, distS));
           vec3 targetFog = mix(upperFog, uFogAbyssColor, abyssT * 0.85);
           float totalFog = clamp(max(distFog, abyssT * 0.84), 0.0, 1.0);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, targetFog, totalFog);`
        );
    };
  }

  private buildInstancedPools(): void {
    const MAX_SHELVES = 82000;
    const MAX_PILASTERS = 98000;
    const MAX_DESOL_SHELVES = 50000;
    const MAX_DESOL_PILASTERS = 66000;
    const MAX_TENDRILS = 9600;
    const MAX_SAND_DRIFTS = 13500;
    const MAX_SAND_STREAMS = 2600;
    const MAX_LAMPS = 7600;
    const MAX_FOLIOS = 52000;
    const MAX_PAGES = 14000;
    const MAX_PLAQUES = 2000;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    // -------------------------------------------------------------------------
    // 1. Wooden Archive Shelves
    // -------------------------------------------------------------------------
    const shelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.shelfMap,
      normalMap: this.textures.shelfNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: this.textures.shelfRoughness,
      roughness: 0.88,
      metalness: 0.03,
    });
    this.configureShelfMaterialShader(shelfMat, '0.085, 0.058, 0.038', this.textures.shelfHeight);

    this.shelfBodyInst = new THREE.InstancedMesh(unitBox, shelfMat, MAX_SHELVES);
    this.shelfBodyInst.castShadow = true;
    this.shelfBodyInst.receiveShadow = true;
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
    this.woodSlabInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), topWoodMat, 90000);
    this.woodSlabInst.castShadow = true;
    this.woodSlabInst.receiveShadow = true;
    this.woodSlabInst.frustumCulled = false;
    this.woodSlabInst.count = 0;
    this.scene.add(this.woodSlabInst);

    // Thin planks and support stringers are separate from the blocky shelf
    // atlas, but share the same inexpensive world-space wood material.
    this.bridgePartsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), topWoodMat, 40000);
    this.bridgePartsInst.castShadow = true;
    this.bridgePartsInst.receiveShadow = true;
    this.bridgePartsInst.frustumCulled = false;
    this.bridgePartsInst.count = 0;
    this.scene.add(this.bridgePartsInst);
    const ironMat = new THREE.MeshStandardMaterial({ color: '#514b43', metalness: 0.72, roughness: 0.7 });
    this.applyAtmosphericFogShader(ironMat);
    this.bridgeSupportsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), ironMat, 110000);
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
      normalMap: this.textures.desolationShelfNormal,
      normalScale: new THREE.Vector2(1.65, 1.65),
      roughnessMap: this.textures.desolationShelfRoughness,
      roughness: 0.93,
      metalness: 0.02,
    });
    this.configureShelfMaterialShader(desolShelfMat, '0.16, 0.16, 0.15', this.textures.desolationShelfHeight);

    this.desolShelfBodyInst = new THREE.InstancedMesh(desolBodyGeo, desolShelfMat, MAX_DESOL_SHELVES);
    this.desolShelfBodyInst.castShadow = true;
    this.desolShelfBodyInst.receiveShadow = true;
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
    this.concreteSlabInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), concreteTopMat, 90000);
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
        uFogFadeStart: this.fogUniforms.uFogFadeStart,
        uFogFadeEnd: this.fogUniforms.uFogFadeEnd,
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
        uniform float uFogFadeStart;
        uniform float uFogFadeEnd;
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
          float vertFade = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
          float streak1 = h12(vec2(floor(vUv.x * 26.0), floor(vUv.y * 18.0 + uTime * 7.5)));
          float streak2 = 0.5 + 0.5 * sin(vUv.x * 42.0 + sin(vUv.y * 8.0 + uTime * 4.2));
          float alpha = edgeFade * edgeFade * vertFade * (0.09 + streak1 * 0.14) * streak2;
          if (alpha < 0.01) discard;

          float dist = length(vWP - uCameraPos);
          float fogF = clamp(
            max(1.0 - exp(-pow(dist * uFogDensity, 1.32)), smoothstep(uFogFadeStart, uFogFadeEnd, dist)),
            0.0,
            1.0
          );
          vec3 sandCol = vec3(0.64, 0.60, 0.52);
          vec3 fogCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, dist));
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
      180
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
      shader.uniforms.uFogFadeStart = this.fogUniforms.uFogFadeStart;
      shader.uniforms.uFogFadeEnd = this.fogUniforms.uFogFadeEnd;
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
           uniform float uFogFadeStart;
           uniform float uFogFadeEnd;
           uniform vec3 uCameraPos;
           varying vec3 vWPWood;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distW = length(vWPWood - uCameraPos);
           float fW = max(
             1.0 - exp(-pow(distW * uFogDensity, 1.32)),
             smoothstep(uFogFadeStart, uFogFadeEnd, distW)
           );
           float abW = smoothstep(38.0, 68.0, uCameraPos.y - vWPWood.y);
           vec3 uFogW = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, distW));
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
      shader.uniforms.uFogFadeStart = this.fogUniforms.uFogFadeStart;
      shader.uniforms.uFogFadeEnd = this.fogUniforms.uFogFadeEnd;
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
           uniform float uFogFadeStart;
           uniform float uFogFadeEnd;
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosCustom;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distP = length(vWorldPosCustom - uCameraPos);
           float distFogP = max(
             1.0 - exp(-pow(distP * uFogDensity, 1.32)),
             smoothstep(uFogFadeStart, uFogFadeEnd, distP)
           );
           float abyssTP = smoothstep(38.0, 68.0, uCameraPos.y - vWorldPosCustom.y);
           vec3 upperFogP = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, distP));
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

  /** Rasterize a cell of the 3D feature plan into its owning stream chunk. */
  private appendArchitectureCell(chunk: ChunkData, gx: number, gz: number, tier: number): void {
    const plan=architectureCell(gx,gz,tier,this.worldSeed),wx=gx*GRID_PITCH,wz=gz*GRID_PITCH,base=tier*TIER_STRIDE;
    const desol=this.getDesolationFactorAtWorldPos(wx,base,wz);
    const concrete=desol>0.55;
    const key=`${tier}:${gx}:${gz}`,half=GRID_PITCH/2;
    const rand=(salt:number)=>hash3i(gx,tier,gz,this.worldSeed+Math.round(salt));
    const addSlab=(x:number,z:number,sx:number,sz:number,top:number,thickness:number,cellKey?:string,stone=false)=>{
      const materialConcrete=concrete||stone;
      chunk.shelfBoxes.push({slab:true,cellKey,x,y:top-thickness/2,z,sx,sy:thickness,sz,topY:top,
        tiltX:0,tiltZ:0,seedU:0,tint:.9,hasCornice:false,isConcrete:materialConcrete});
      chunk.colliders.push({minX:x-sx/2,maxX:x+sx/2,minZ:z-sz/2,maxZ:z+sz/2,
        minY:top-thickness,topY:top,surface:materialConcrete?'concrete':'wood',cellKey,canTip:false,isConcrete:materialConcrete});
    };
    const rail=(x:number,y:number,z:number,sx:number,sy:number,sz:number)=>{
      chunk.bridgeSupports.push({x,y,z,sx,sy,sz});
      chunk.colliders.push({minX:x-sx/2,maxX:x+sx/2,minZ:z-sz/2,maxZ:z+sz/2,minY:y-sy/2,topY:y+sy/2,
        surface:'wood',canTip:false,railing:true});
    };
    // Sturdy climbable stack of books with a physical collider (0.46..0.60m high)
    // specifically usable for upward (Space) and forward (E) springboard vaults!
    const addBookStep=(bx:number,top:number,bz:number,layers:number,saltBase:number,ancient=false)=>{
      const stepH=layers*0.072+0.03;
      for(let i=0;i<layers;i++){
        const jitX=(rand(saltBase+i*13)-.5)*0.045;
        const jitZ=(rand(saltBase+i*17+5)-.5)*0.045;
        const col=concrete?6+(i%2):ancient?(i%2===0?8:9):Math.floor(rand(saltBase+i*23)*6);
        chunk.bookStacks.push({
          x:bx+jitX,y:top+0.036+i*0.072,z:bz+jitZ,
          rotY:rand(saltBase+i*29)*Math.PI,rotZ:0,
          scale:1.42+(layers-i)*0.035,colorIdx:col,
        });
      }
      // Small flanking base stack for natural, grounded visual weight
      const sideAng=rand(saltBase+91)*Math.PI*2;
      for(let j=0;j<2;j++){
        const col=concrete?7:ancient?9:Math.floor(rand(saltBase+97+j*7)*6);
        chunk.bookStacks.push({
          x:bx+Math.cos(sideAng)*0.34,y:top+0.036+j*0.072,z:bz+Math.sin(sideAng)*0.34,
          rotY:sideAng+j*0.25,rotZ:0,scale:0.95,colorIdx:col,
        });
      }
      chunk.colliders.push({
        minX:bx-0.36,maxX:bx+0.36,minZ:bz-0.36,maxZ:bz+0.36,
        minY:top,topY:top+stepH,surface:'wood',canTip:false,
      });
    };
    const addReadingTable=(tx:number,top:number,tz:number,saltBase:number,ancient=false)=>{
      const tw=ancient?1.62:1.45,td=ancient?1.12:1.05;
      addSlab(tx,tz,tw,td,top+.85,.12);
      const lx=tw/2-0.18,lz=td/2-0.16;
      for(const dx of [-lx,lx])for(const dz of [-lz,lz]){
        chunk.bridgeSupports.push({x:tx+dx,y:top+.36,z:tz+dz,sx:.10,sy:.72,sz:.10});
        chunk.colliders.push({minX:tx+dx-.05,maxX:tx+dx+.05,minZ:tz+dz-.05,maxZ:tz+dz+.05,minY:top,topY:top+.72,surface:'wood'});
      }
      const stackCount=ancient?6:4;
      for(let i=0;i<stackCount;i++){
        const col=concrete?6:ancient?(i%2===0?8:9):Math.floor(rand(saltBase+19+i)*6);
        chunk.bookStacks.push({x:tx-.28,y:top+.89+i*.074,z:tz+(ancient?-.12:0),rotY:rand(saltBase+31+i)*.5,rotZ:0,scale:ancient?1.12:.92,colorIdx:col});
      }
      if(ancient){
        for(let i=0;i<3;i++)chunk.bookStacks.push({x:tx+.22,y:top+.89+i*.074,z:tz+.22,rotY:rand(saltBase+43+i)*.8,rotZ:0,scale:1.04,colorIdx:i%2===0?9:8});
        for(let i=0;i<3;i++)chunk.pages.push({x:tx+(rand(saltBase+59+i)-.5)*1.2,y:top+.862,z:tz+(rand(saltBase+67+i)-.5)*.8,rotY:rand(saltBase+71+i)*Math.PI*2});
      }
      chunk.lamps.push({x:tx+.38,y:top+.85,z:tz-(ancient?.14:0),intensity:concrete?4.2:ancient?5.8:5.0,unstable:false,phase:rand(saltBase+83)*20,coldConcrete:concrete});
    };
    const itemY=(isYellowShelf(key,this.worldSeed)||isRecordShelf(key,this.worldSeed))
      ? itemFloorHeight(gx,gz,tier,this.worldSeed) : undefined;
    for(const d of plan.decks) {
      const top=base+d.y,salt=Math.round(d.y*4);
      const free=!plan.shelves.some(s=>s.y<=d.y+.01&&s.y+s.height>d.y+.01);
      const hasFlightHere=plan.flights.some(f=>Math.abs(f.y-d.y)<.001||Math.abs(f.y+f.rise-d.y)<.001);
      const hasRoomHere=plan.rooms.some(r=>Math.abs(r.y-d.y)<.001);
      const hasDoorHere=plan.rooms.some(r=>r.role==='door'&&Math.abs(r.y-d.y)<.001);
      const canRailDeck=!d.bridge&&!plan.spawn&&!hasFlightHere&&free;

      // Determine exposed edges & line-coherent railings BEFORE chipping so
      // railed platform sides stay perfectly straight and aligned end-to-end!
      const exposedEdges:Array<{dx:number;dz:number;wantsRail:boolean;isCliffFace:boolean}>=[];
      let adjWallDir:[number,number]|null=null;
      let hasAdjBridge=false;
      let hasAdjFlight=false;
      if(!d.bridge){
        for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
          const n=architectureCell(gx+dx,gz+dz,tier,this.worldSeed);
          if(n.decks.some(q=>q.bridge&&Math.abs(q.y-d.y)<.001))hasAdjBridge=true;
          const adjFlightAtLevel=n.flights.some(f=>Math.abs(f.y-d.y)<.001||Math.abs(f.y+f.rise-d.y)<.001);
          if(adjFlightAtLevel)hasAdjFlight=true;
          if(n.shelves.some(s=>s.y<=d.y+.5&&s.y+s.height>d.y+1.8))adjWallDir=[dx,dz];
          if(n.decks.some(q=>Math.abs(q.y-d.y)<.001)||adjFlightAtLevel)continue;
          const isCliffFace=d.special==='precipice'&&Boolean(d.cliffAxis&&d.cliffSide&&
            ((d.cliffAxis==='x'&&dx===d.cliffSide)||(d.cliffAxis==='z'&&dz===d.cliffSide)));
          let wantsRail=false;
          if(canRailDeck&&!isCliffFace&&!hasDoorHere){
            // Coherent 4-cell runs along the same edge line instead of jagged per-cell coin flips.
            const runIdx=Math.floor((dx?gz:gx)/4);
            const lineRoll=dx
              ? hash3i(gx*5+dx,tier*127+salt,runIdx,this.worldSeed+5211)
              : hash3i(runIdx,tier*127+salt,gz*5+dz,this.worldSeed+5211);
            wantsRail=lineRoll>0.38;
          }
          exposedEdges.push({dx,dz,wantsRail,isCliffFace});
        }
      }

      let sx=GRID_PITCH,sz=GRID_PITCH,x=wx,z=wz;
      if(d.bridge){
        const span=GRID_PITCH-(d.brokenEdge?0.4:0);
        if(d.axis==='x'){sx=span;sz=1.76;x-=d.brokenEdge*.2;}else{sz=span;sx=1.76;z-=d.brokenEdge*.2;}
      } else if(!plan.spawn&&!hasRoomHere&&free&&!hasFlightHere) {
        for(const edge of exposedEdges) {
          // Never chip edges that carry an aligned railing! Only weather open unrailed edges.
          if(edge.wantsRail)continue;
          const roll=hash3i(gx*7+edge.dx,tier*127+salt,gz*7+edge.dz,this.worldSeed+5369);
          const chip=edge.isCliffFace
            ? (roll>.20?.16+Math.floor(roll*4)*.12:0)
            : (roll>.45?.12+Math.floor(roll*3)*.11:0);
          if(edge.dx){sx-=chip;x-=edge.dx*chip/2;}else{sz-=chip;z-=edge.dz*chip/2;}
        }
      }
      if(!d.bridge)addSlab(x,z,sx,sz,top,.42,itemY!==undefined&&Math.abs(itemY-d.y)<.001?key:undefined);
      else {
        if(d.style==='masonry')addSlab(x,z,sx,sz,top,.32,undefined,true);
        else for(let n=0;n<5;n++) {
          const offset=(n-2)*(d.axis==='x'?sx:sz)/5,px=x+(d.axis==='x'?offset:0),pz=z+(d.axis==='z'?offset:0);
          const psx=d.axis==='x'?sx/5-.025:sx,psz=d.axis==='z'?sz/5-.025:sz;
          chunk.bridgeParts.push({x:px,y:top-.045,z:pz,sx:psx,sy:.09,sz:psz});
          chunk.colliders.push({minX:px-psx/2,maxX:px+psx/2,minZ:pz-psz/2,maxZ:pz+psz/2,
            minY:top-.09,topY:top,surface:'wood',canTip:false,bridgePlank:true});
        }
        for(const side of [-1,1]) {
          if(d.style==='rope') {
            // Aligned with platform balustrade height (top + 0.94 handrail, top + 0.48 mid rail, flush posts).
            const rx=x+(d.axis==='z'?side*.80:0),rz=z+(d.axis==='x'?side*.80:0);
            rail(rx,top+.94,rz,d.axis==='x'?sx:.06,.06,d.axis==='z'?sz:.06);
            rail(rx,top+.48,rz,d.axis==='x'?sx:.045,.045,d.axis==='z'?sz:.045);
            if((d.spanIndex??0)%2===0)rail(rx,top+.47,rz,.08,.94,.08);
          }
          chunk.bridgeSupports.push({x:x+(d.axis==='z'?side*.70:0),y:top-.18,z:z+(d.axis==='x'?side*.70:0),
            sx:d.axis==='x'?sx:.10,sy:.16,sz:d.axis==='z'?sz:.10});
          chunk.bridgeSupports.push({x:x+(d.axis==='z'?side*.70:0),y:top-.50,z:z+(d.axis==='x'?side*.70:0),
            sx:d.axis==='x'?sx*.86:.08,sy:.09,sz:d.axis==='z'?sz*.86:.08,
            rotX:d.axis==='z'?.26:0,rotZ:d.axis==='x'?.26:0});
        }
      }
      if(d.bridge && d.style==='masonry' && d.spanIndex!==undefined && d.spanLength && d.spanDirection) {
        // Each chunk owns one chord of the arch below the real stone deck.
        const u=d.spanIndex-1,v=d.spanIndex,len=d.spanLength,dir=d.spanDirection,thick=.16;
        const y1=top-1.9+1.5*Math.sin(Math.PI*u/len),y2=top-1.9+1.5*Math.sin(Math.PI*v/len);
        const angle=Math.atan2(y2-y1,GRID_PITCH)*dir,length=Math.hypot(GRID_PITCH,y2-y1);
        const span=Math.abs(Math.cos(angle))*length+Math.abs(Math.sin(angle))*thick,high=Math.abs(Math.sin(angle))*length+Math.abs(Math.cos(angle))*thick;
        for(const side of [-1,1]){
          const px=wx+(d.axis==='x'?dir*GRID_PITCH/2:side*.7),pz=wz+(d.axis==='z'?dir*GRID_PITCH/2:side*.7),py=(y1+y2)/2;
          chunk.bridgeSupports.push({x:px,y:py,z:pz,sx:d.axis==='x'?length:thick,sy:thick,sz:d.axis==='z'?length:thick,
            rotX:d.axis==='z'?-angle:0,rotZ:d.axis==='x'?angle:0});
          chunk.colliders.push({minX:px-(d.axis==='x'?span:thick)/2,maxX:px+(d.axis==='x'?span:thick)/2,
            minZ:pz-(d.axis==='z'?span:thick)/2,maxZ:pz+(d.axis==='z'?span:thick)/2,minY:py-high/2,topY:py+high/2,surface:'concrete',arch:true});
        }
      }

      // Build straight, flush, aligned platform railings (top rail + mid rail + flush joint posts)
      // and dramatic protruding broken cliff beams on precipice edges!
      let hasCliffEdgeHere=false;
      for(const edge of exposedEdges) {
        if(edge.wantsRail){
          const full=edge.dx?sz:sx;
          const ex=x+edge.dx*(sx/2-.045),ez=z+edge.dz*(sz/2-.045);
          rail(ex,top+.94,ez,edge.dx?.06:full,.06,edge.dz?.06:full);
          rail(ex,top+.48,ez,edge.dx?.045:full,.045,edge.dz?.045:full);
          for(const side of [-1,1]){
            rail(ex+(edge.dz?side*(full/2-.045):0),top+.47,ez+(edge.dx?side*(full/2-.045):0),.08,.94,.08);
          }
        } else if(edge.isCliffFace) {
          hasCliffEdgeHere=true;
          // Dramatic precipice overhang: snapped timber planks & tilted steel girders jutting into the void!
          const beamRoll=hash3i(gx*11+edge.dx,tier*73+salt,gz*11+edge.dz,this.worldSeed+7411);
          const jut=0.55+beamRoll*0.55;
          const bx=x+edge.dx*(sx/2+jut*0.35),bz=z+edge.dz*(sz/2+jut*0.35);
          chunk.bridgeSupports.push({
            x:bx,y:top-0.22-beamRoll*0.10,z:bz,
            sx:edge.dx?jut:.12,sy:.10,sz:edge.dz?jut:.12,
            rotX:edge.dz?edge.dz*0.18:0,rotZ:edge.dx?-edge.dx*0.18:0,
          });
          if(beamRoll>.42){
            chunk.bridgeParts.push({
              x:x+edge.dx*(sx/2+0.26),y:top-.04,z:z+edge.dz*(sz/2+0.26),
              sx:edge.dx?0.78:0.32,sy:.07,sz:edge.dz?0.78:0.32,
            });
          }
        }
        // Gnarled creeping roots along exposed edges in the Intertwined Frontier!
        if(desol>=0.24&&desol<=0.76&&rand(5953+salt+edge.dx*3+edge.dz*7)>.78){
          const rx=x+edge.dx*(sx/2),rz=z+edge.dz*(sz/2);
          chunk.rootTendrils.push({
            x:rx,y:top-0.35,z:rz,
            len:1.2+rand(5963+salt)*1.4,thick:0.06+rand(5971+salt)*0.05,
            rotX:(rand(5981+salt)-.5)*0.7,rotY:rand(5987+salt)*Math.PI,rotZ:(rand(5993+salt)-.5)*0.7,
          });
        }
      }

      // Welcoming starter springboard book stack off to the left of the entrance
      // terrace (clear of the central spawn lanes) so players can try Space/E vaults right away.
      if(plan.spawn&&!d.bridge&&tier===0&&gx===-2&&gz===-2&&Math.abs(d.y)<.001&&!this.isAlternateAbyssRealm){
        addBookStep(wx,top,wz,7,5699,true);
      }

      // Climbable springboard book stacks placed strategically for upward (Space) & forward (E) vaults!
      let placedFloorProp=false;
      const safeForProp=!d.bridge&&free&&!plan.spawn&&!hasFlightHere&&!hasAdjFlight&&!hasDoorHere&&itemY===undefined&&!plan.rooms.some(r=>r.table&&Math.abs(r.y-d.y)<.001);
      if(safeForProp){
        const isAncient=d.special==='ancient_vault';
        const isEntranceDemo=Boolean(d.entranceHall&&(hasAdjBridge||(adjWallDir&&rand(5701+salt)>.72)));
        const nearWallSpot=Boolean(adjWallDir&&rand(5717+salt)>(isAncient?0.68:0.85));
        const nearLeapSpot=Boolean((hasCliffEdgeHere||hasAdjBridge)&&rand(5723+salt)>0.64);
        if(isEntranceDemo||nearWallSpot||nearLeapSpot){
          const offX=adjWallDir?adjWallDir[0]*0.38:(rand(5731+salt)-.5)*0.45;
          const offZ=adjWallDir?adjWallDir[1]*0.38:(rand(5737+salt)-.5)*0.45;
          const layers=6+Math.floor(rand(5741+salt)*3);
          addBookStep(wx+offX,top,wz+offZ,layers,5743+salt,isAncient);
          placedFloorProp=true;
        }
      }

      // Open-hall Ancient Vaults (large grand scriptorium halls) & occasional quiet reading desks!
      if(safeForProp&&!placedFloorProp&&!hasRoomHere){
        if(d.special==='ancient_vault'&&d.blockCenter){
          addReadingTable(wx,top,wz,5801+salt,true);
          const span=ANCIENT_LORE_RANGE[1]-ANCIENT_LORE_RANGE[0];
          const loreIdx=ANCIENT_LORE_RANGE[0]+(Math.floor(rand(5813+salt)*span)%span);
          const [codeText,subText]=PLAQUE_INSCRIPTIONS[loreIdx];
          chunk.plaques.push({noteId:`${this.worldSeed}:${tier}:${gx}:${gz}:${salt}:av`,loreIdx,
            x:wx+0.12,y:top+0.85,z:wz+0.26,rotY:rand(5821+salt)*Math.PI*2,variant:0,codeText,subText});
          placedFloorProp=true;
        } else if(d.special!=='anomaly_room'&&rand(5783+salt)>0.978){
          addReadingTable(wx,top,wz,5791+salt,false);
          placedFloorProp=true;
        }
      }

      // Lamps: warm library beacons on walkways, cliff edges, ancient vaults, and quiet corners!
      if(!d.bridge&&free&&!plan.spawn&&!placedFloorProp){
        const lampThresh=hasCliffEdgeHere?0.80:d.special==='ancient_vault'?0.89:0.955;
        if(rand(5231+salt)>lampThresh){
          chunk.lamps.push({x:wx,y:top,z:wz,intensity:concrete?3.6:hasCliffEdgeHere?5.0:4.6,unstable:false,phase:rand(5239+salt)*20,coldConcrete:concrete});
        }
      }

      // Lively decorative scattered books & parchment pages across the archive!
      if(!d.bridge&&free&&!plan.spawn&&!placedFloorProp&&rand(5521+salt)>(d.special==='ancient_vault'?0.76:0.958)){
        const isAncient=d.special==='ancient_vault';
        const count=(isAncient?6:4)+Math.floor(rand(5527+salt)*5);
        for(let i=0;i<count;i++){
          const angle=rand(5531+i+salt)*Math.PI*2,radius=0.18+rand(5563+i+salt)*.68;
          const col=concrete?6+(i%2):isAncient?(i%2===0?8:9):Math.floor(rand(5639+i)*6);
          chunk.bookStacks.push({x:wx+Math.cos(angle)*radius,y:top+.04+(i%3)*.074,z:wz+Math.sin(angle)*radius,
            rotY:rand(5591+i)*Math.PI,rotZ:0,scale:.85+rand(5617+i)*.52,colorIdx:col});
        }
        const pageCount=isAncient?4:2;
        for(let i=0;i<pageCount;i++)chunk.pages.push({x:wx+(rand(5651+i)-.5)*1.6,y:top+.012,z:wz+(rand(5669+i)-.5)*1.6,rotY:rand(5683+i)*Math.PI*2});
      }

      // Sand only accumulates beneath a real overhead slab, never as a
      // free-standing floor decoration. Both objects share a world position.
      if(concrete&&!d.bridge&&free&&!plan.spawn&&rand(5279+salt)>.992){
        const upper=plan.decks.filter(q=>!q.bridge&&q.y>d.y+3&&q.y<d.y+11).sort((a,b)=>a.y-b.y)[0];
        if(upper){
          const source=base+upper.y-.42;
          chunk.sandStreams.push({x:wx,y:(top+source)/2,z:wz,width:.42,height:source-top,rotY:0,phase:rand(5281+salt)*10});
          chunk.sandDrifts.push({x:wx,y:top-.02,z:wz,sx:.84,sy:.26,sz:.84,rotY:0});
        }
      }

      // Lore plaques/notes — themed on precipices and scattered throughout halls
      if(!d.bridge&&free&&!plan.spawn&&!placedFloorProp&&(hasCliffEdgeHere?rand(5261+salt)>.965:rand(5261+salt)>.995)){
        const loreIdx=hasCliffEdgeHere
          ? PRECIPICE_LORE_INDEX
          : Math.floor(rand(5267+salt)*PLAQUE_INSCRIPTIONS.length)%PLAQUE_INSCRIPTIONS.length;
        const [codeText,subText]=PLAQUE_INSCRIPTIONS[loreIdx];
        chunk.plaques.push({noteId:`${this.worldSeed}:${tier}:${gx}:${gz}:${salt}`,loreIdx,x:wx,y:top,z:wz,
          rotY:rand(5273+salt)*Math.PI*2,variant:concrete?2:loreIdx%this.textures.plaqueMaps.length,codeText,subText});
      }
    }
    for(const room of plan.rooms) {
      const top=base+room.y;
      if(!plan.decks.some(d=>Math.abs(d.y-room.y)<.001))continue;
      const roomSalt=Math.round(room.y*4);
      if(room.role==='door') {
        // Physical segmented lintel, in addition to the solid header above it.
        const ux=room.axis==='x'?0:1,uz=room.axis==='x'?1:0,thick=.15,segments=6;
        for(let i=0;i<segments;i++){
          const a=Math.PI-i*Math.PI/segments,b=Math.PI-(i+1)*Math.PI/segments;
          const p1=.98*Math.cos(a),p2=.98*Math.cos(b),y1=2.65+.88*Math.sin(a),y2=2.65+.88*Math.sin(b);
          const du=p2-p1,dy=y2-y1,length=Math.hypot(du,dy),angle=Math.atan2(dy,du);
          const px=wx+ux*(p1+p2)/2,pz=wz+uz*(p1+p2)/2,py=top+(y1+y2)/2;
          const span=Math.abs(Math.cos(angle))*length+Math.abs(Math.sin(angle))*thick,high=Math.abs(Math.sin(angle))*length+Math.abs(Math.cos(angle))*thick;
          chunk.bridgeSupports.push({x:px,y:py,z:pz,sx:ux?length:thick,sy:thick,sz:uz?length:thick,rotX:uz?-angle:0,rotZ:ux?angle:0});
          chunk.colliders.push({minX:px-(ux?span:thick)/2,maxX:px+(ux?span:thick)/2,minZ:pz-(uz?span:thick)/2,maxZ:pz+(uz?span:thick)/2,minY:py-high/2,topY:py+high/2,surface:'wood',arch:true});
        }
      }
      if(room.table && !plan.shelves.some(s=>s.y<=room.y+.01&&s.y+s.height>room.y+.01)){
        const isAncient=room.special==='ancient_vault';
        addReadingTable(wx,top,wz,5420+roomSalt,isAncient);
        if(isAncient||room.special==='anomaly_room'){
          const range=isAncient?ANCIENT_LORE_RANGE:ANOMALY_LORE_RANGE;
          const span=Math.max(1,range[1]-range[0]);
          const loreIdx=range[0]+(Math.floor(rand(5461+roomSalt)*span)%span);
          const [codeText,subText]=PLAQUE_INSCRIPTIONS[loreIdx];
          chunk.plaques.push({noteId:`${this.worldSeed}:${tier}:${gx}:${gz}:${roomSalt}:rm`,loreIdx,
            x:wx+0.14,y:top+0.85,z:wz+0.24,rotY:rand(5471+roomSalt)*Math.PI*2,variant:concrete?2:0,codeText,subText});
        }
      }
      // Anomaly Room centerpiece: orbiting levitating books, spatial heat-haze distortion & tilted floating debris!
      if(room.special==='anomaly_room'&&room.center){
        chunk.anomalyChambers.push({
          id:`${tier}:${gx}:${gz}:${roomSalt}`,
          cx:wx,cy:top,cz:wz,
          roofY:top+(room.blockHeight??6.5),
          kind:room.anomalyKind??'vortex',
          isConcrete:concrete,
          phase:rand(5903+roomSalt)*12,
        });
        // Eerie suspended / tilted wooden planks drifting above the anomaly room floor
        for(let i=0;i<4;i++){
          const ang=i*(Math.PI/2)+rand(5911+i+roomSalt)*0.7;
          chunk.bridgeSupports.push({
            x:wx+Math.cos(ang)*1.35,y:top+2.2+i*0.65,z:wz+Math.sin(ang)*1.35,
            sx:0.75,sy:0.08,sz:0.24,
            rotX:(rand(5923+i)-.5)*0.45,rotZ:(rand(5931+i)-.5)*0.45,
          });
        }
        for(let i=0;i<5;i++){
          chunk.pages.push({x:wx+(rand(5941+i)-.5)*1.8,y:top+.012,z:wz+(rand(5947+i)-.5)*1.8,rotY:rand(5951+i)*Math.PI*2});
        }
      }
      // Ancient Forgotten Books Vault interior atmosphere: extra golden tomes & warm sanctuary light!
      if(room.special==='ancient_vault'&&room.center&&!room.table&&!plan.shelves.some(s=>s.y<=room.y+.01&&s.y+s.height>room.y+.01)){
        for(let i=0;i<7;i++){
          const a=(i/7)*Math.PI*2+rand(5861+i)*0.4,r=0.55+(i%2)*0.28;
          chunk.bookStacks.push({x:wx+Math.cos(a)*r,y:top+0.04+(i%3)*0.074,z:wz+Math.sin(a)*r,
            rotY:a+0.4,rotZ:0,scale:1.15,colorIdx:i%2===0?8:9});
        }
        chunk.lamps.push({x:wx,y:top,z:wz,intensity:concrete?4.2:5.6,unstable:false,phase:rand(5879+roomSalt)*20,coldConcrete:concrete});
      }
    }
    for(const shelf of plan.shelves) {
      const bottom=base+shelf.y,top=bottom+shelf.height,cellKey=shelf.keyed?key:undefined;
      const core=concrete && !!shelf.structural && (shelf.solid||rand(5867)>.46);
      chunk.shelfBoxes.push({cellKey,slab:core,structuralCore:core,x:wx,y:(bottom+top)/2,z:wz,sx:GRID_PITCH,sy:shelf.height,sz:GRID_PITCH,
        topY:top,tiltX:0,tiltZ:0,seedU:rand(5293)*5,tint:.9,hasCornice:!shelf.structural,isConcrete:concrete});
      chunk.colliders.push({minX:wx-half,maxX:wx+half,minZ:wz-half,maxZ:wz+half,minY:bottom,topY:top,
        surface:concrete?'concrete':'wood',cellKey,canTip:shelf.tip,tipDirX:0,tipDirZ:1,tipRisk:.08,isConcrete:concrete});
      // Lamps attach to an actual accessible neighbouring floor at any height.
      if(shelf.structural&&rand(5503+Math.round(shelf.y*4))>.91){
        for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
          const n=architectureCell(gx+dx,gz+dz,tier,this.worldSeed);
          const deck=n.decks.find(d=>!d.bridge&&base+d.y>=bottom&&base+d.y+2.4<top);
          if(!deck||n.shelves.some(s=>s.y<deck.y+2.4&&s.y+s.height>deck.y+.1))continue;
          const ly=base+deck.y+2.1,lx=wx+dx*(half+.18),lz=wz+dz*(half+.18);
          chunk.lamps.push({x:lx,y:ly,z:lz,intensity:concrete?5.2:7,unstable:false,phase:rand(5519)*20,coldConcrete:concrete});
          chunk.bridgeSupports.push({x:wx+dx*(half+.08),y:ly-.08,z:wz+dz*(half+.08),sx:dx?.35:.18,sy:.14,sz:dz?.35:.18});break;
        }
      }
    }
    for(const flight of plan.flights) {
      if(flight.along===2){
        const rise=flight.rise,run=6*CELL_PITCH,length=Math.hypot(run,rise),angle=Math.atan2(rise,run)*flight.direction;
        for(const side of [-1,1])chunk.bridgeSupports.push({x:wx+(flight.axis==='x'?CELL_PITCH/2:side*.79),y:base+flight.y+rise/2-.22,
          z:wz+(flight.axis==='z'?CELL_PITCH/2:side*.79),sx:flight.axis==='x'?length:.12,sy:.22,sz:flight.axis==='z'?length:.12,
          rotX:flight.axis==='z'?-angle:0,rotZ:flight.axis==='x'?angle:0});
      }
      for(let n=0;n<3;n++){
        const index=flight.direction===1?flight.along*3+n+1:(5-flight.along)*3+(2-n)+1;
        if(flight.broken&&(index===flight.gapStart||index===flight.gapStart+1))continue;
        const top=base+flight.y+index*flight.rise/18,offset=(n-1)*CELL_PITCH/3;
        addSlab(wx+(flight.axis==='x'?offset:0),wz+(flight.axis==='z'?offset:0),
          flight.axis==='x'?CELL_PITCH/3:1.78,flight.axis==='z'?CELL_PITCH/3:1.78,top,.18);
      }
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
      const introLoreIdx = INTRO_LORE_INDEX; // «ЗАПИСКА СТРАННИКА №6 // ТИХИЙ ПРИВАЛ»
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
        this.appendArchitectureCell(chunk, startGX + lx, startGZ + lz, tier);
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

    const centerMoved =
      force ||
      cx !== this.lastCenterChunkX ||
      cz !== this.lastCenterChunkZ ||
      centerTier !== this.lastCenterTier;

    const r = this.renderDistanceChunks;
    const loadRadius = r + 0.55;
    const loadRadiusSq = loadRadius * loadRadius;
    const unloadRadius = force ? loadRadius : r + 1.15;
    const unloadRadiusSq = unloadRadius * unloadRadius;
    const bound = Math.ceil(loadRadius);

    let coreChanged = false;
    let unloadedAny = false;

    if (centerMoved) {
      this.lastCenterChunkX = cx;
      this.lastCenterChunkZ = cz;
      this.lastCenterTier = centerTier;
      this.pendingChunkQueue.length = 0;
      this.pendingChunkSet.clear();

      for (let dt = -1; dt <= 1; dt++) {
        const t = centerTier + dt;
        for (let dx = -bound; dx <= bound; dx++) {
          for (let dz = -bound; dz <= bound; dz++) {
            const horizDistSq = dx * dx + dz * dz;
            // Uniform circular radius (identical visibility in N/S/E/W and all diagonals!)
            if (horizDistSq > loadRadiusSq) continue;

            const ncx = cx + dx;
            const ncz = cz + dz;
            const key = `${ncx},${ncz},${t}`;
            if (this.chunks.has(key)) continue;

            const isImmediateCore =
              (dt === 0 && horizDistSq <= 2) ||
              (Math.abs(dt) === 1 && horizDistSq <= 1);
            if (force || isImmediateCore) {
              this.chunks.set(key, this.generateChunk(ncx, ncz, t));
              coreChanged = true;
            } else {
              const priority = horizDistSq + dt * dt * 3.5;
              this.pendingChunkQueue.push({ key, cx: ncx, cz: ncz, tier: t, distSq: priority });
              this.pendingChunkSet.add(key);
            }
          }
        }
      }

      // Minecraft-style radial nearest-first order from the player outward
      if (this.pendingChunkQueue.length > 1) {
        this.pendingChunkQueue.sort((a, b) => a.distSq - b.distSq);
      }

      // Unload chunks outside the circular hysteresis radius
      for (const [k, ch] of this.chunks) {
        const dx = ch.cx - cx;
        const dz = ch.cz - cz;
        const dt = ch.tier - centerTier;
        if (Math.abs(dt) > 1 || dx * dx + dz * dz > unloadRadiusSq) {
          this.chunks.delete(k);
          unloadedAny = true;
        }
      }

      // A vanished shelf stays absent while its origin chunk remains loaded;
      // once that chunk unloads it can be generated anew on a future visit.
      if (!this.shelfInterestPositions) {
        for (const collection of [this.spentShelfKeys, this.attemptedShelfKeys]) {
          for (const key of collection) {
            const [tier, gx, gz] = key.split(':').map(Number);
            const chunkKey = `${Math.floor(gx / CHUNK_CELLS)},${Math.floor(gz / CHUNK_CELLS)},${tier}`;
            if (!this.chunks.has(chunkKey) && !this.pendingChunkSet.has(chunkKey)) {
              collection.delete(key);
            }
          }
        }
      } else {
        this.pruneSharedShelfHistory();
      }
    }

    // Drain outer circular rings smoothly within a strict per-frame budget
    // (at most once per animation frame so physics substeps never stall the frame!)
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let streamedAny = false;
    if (!force && this.pendingChunkQueue.length > 0 && nowMs - this.lastStreamTickMs >= 10) {
      this.lastStreamTickMs = nowMs;
      const budgetStart = nowMs;
      let built = 0;
      while (built < MAX_CHUNKS_PER_FRAME && this.pendingChunkQueue.length > 0) {
        const next = this.pendingChunkQueue.shift()!;
        this.pendingChunkSet.delete(next.key);
        if (!this.chunks.has(next.key)) {
          this.chunks.set(next.key, this.generateChunk(next.cx, next.cz, next.tier));
          streamedAny = true;
          built++;
        }
        const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - budgetStart;
        if (elapsedMs >= STREAM_FRAME_BUDGET_MS) break;
      }
    }

    if (coreChanged || unloadedAny || streamedAny) {
      this.instanceBuffersDirty = true;
    }

    if (this.instanceBuffersDirty) {
      const queueDone = this.pendingChunkQueue.length === 0;
      const throttleElapsed = nowMs - this.lastInstanceRebuildMs >= REBUILD_THROTTLE_MS;
      if (force || coreChanged || queueDone || throttleElapsed) {
        this.rebuildInstanceBuffers();
        this.instanceBuffersDirty = false;
        this.lastInstanceRebuildMs = nowMs;
      }
    }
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
      new THREE.Color('#5a1e18'), // Ancient imperial crimson leather tome
      new THREE.Color('#6e5529'), // Ancient gilded parchment-leather folio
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
        dummy.rotation.set(part.rotX ?? 0, 0, part.rotZ ?? 0);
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
            // Corner posts, not a full-width opaque slab across the books.
            dummy.position.set(pilPivotX - sb.sx * 0.5 + 0.09, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.09);
            dummy.scale.set(0.18, pilH, 0.18);
            dummy.updateMatrix();
            this.desolPilasterInst.setMatrixAt(dPilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX + sb.sx * 0.5 - 0.09, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.09);
            dummy.scale.set(0.18, pilH, 0.18);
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
            // Full-width trim used to cover the book textures on two faces.
            // Keep thin corner posts so the shelving is actually visible.
            dummy.position.set(pilPivotX - sb.sx * 0.5 + 0.09, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.09);
            dummy.scale.set(0.18, pilH, 0.18);
            dummy.updateMatrix();
            this.shelfPilasterInst.setMatrixAt(pilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX + sb.sx * 0.5 - 0.09, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.09);
            dummy.scale.set(0.18, pilH, 0.18);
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

        // Keep geometric core markers invisible — convey anomaly rooms purely
        // through levitating/orbiting books, refraction distortion, and moody dim light.
        core.visible = false;

        if (ac.kind === 'vortex') {
          light.color.setHex(0xc99c62);
          light.intensity = 1.15 * fade;
        } else if (ac.kind === 'upward_ash') {
          light.color.setHex(0x8e9da0);
          light.intensity = 0.95 * fade;
        } else {
          light.color.setHex(0x6e9a84);
          light.intensity = 1.05 * fade;
        }
        light.position.set(ac.cx, coreY, ac.cz);

        // Orbiting / levitating books inside the anomaly room!
        const count = ac.kind === 'vortex' ? 18 : 12;
        for (let b = 0; b < count && bookIdx < 180; b++) {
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
    if (
      this.computeAcousticOcclusion(
        camera.position.x,
        camera.position.y,
        camera.position.z,
        worldPt.x,
        worldPt.y,
        worldPt.z
      ) > 0
    ) {
      return { strength: 0, ndcX: 0.5, ndcY: 0.5 };
    }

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
    // Only generated shelf bodies are removed; their supporting decks stay.
    if (!architectureCell(gx,gz,tier,this.worldSeed).shelves.some(s=>s.keyed)) return false;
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

  /** Floor-bound objects never appear inside a bookcase or stair flight. */
  public isClearItemShelf(key: string): boolean {
    const parts=key.split(':').map(Number);
    if(parts.length!==3 || !parts.every(Number.isSafeInteger))return false;
    const [band,x,z]=parts;
    return itemFloorHeight(x,z,band,this.worldSeed)!==undefined;
  }

  /** Choose a floor with an actual generated surface above it as the source. */
  public findCollapseSiteAhead(x:number,y:number,z:number,yaw:number): Omit<CollapseArea,'id'>|null {
    const band=getArchitectureBandAtY(y),fx=-Math.sin(yaw),fz=-Math.cos(yaw);
    const gx0=Math.round((x+fx*12)/GRID_PITCH),gz0=Math.round((z+fz*12)/GRID_PITCH);
    for(let r=0;r<=7;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++) {
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const gx=gx0+dx,gz=gz0+dz,wx=gx*GRID_PITCH,wz=gz*GRID_PITCH;
      if((wx-x)*fx+(wz-z)*fz<5)continue;
      // Floors and overhead structures can belong to different streamed
      // bands, especially around y = n * 30. Retain the floor's owner in the
      // event while searching all nearby bands for a real overhead source.
      const candidates: Array<{tier:number; collider:AABBCollider}>=[];
      for(const tier of [band,band-1,band+1]) {
        const cx=Math.floor(gx/CHUNK_CELLS),cz=Math.floor(gz/CHUNK_CELLS);
        const chunk=this.chunks.get(`${cx},${cz},${tier}`) ?? this.generateChunk(cx,cz,tier);
        for(const collider of chunk.colliders) {
          if(collider.cellKey && (this.tippedShelves.has(collider.cellKey) || this.spentShelfKeys.has(collider.cellKey) || this.isCollapseDestroyedShelf(collider.cellKey)))continue;
          if(collider.minX<wx&&collider.maxX>wx&&collider.minZ<wz&&collider.maxZ>wz)candidates.push({tier,collider});
        }
      }
      for(const {tier,collider:floor} of candidates) {
        if(Math.abs(floor.topY-y)>2 || floor.topY-floor.minY>0.5)continue;
        const source=candidates.map(c=>c.collider).filter(c=>c.minY>floor.topY+3&&c.minY<floor.topY+16).sort((a,b)=>a.minY-b.minY)[0];
        if(source)return {x:wx,y:floor.topY,z:wz,tier,sourceY:source.minY};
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
    for (let ownerTier=tier-1;ownerTier<=tier+1;ownerTier++) for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${ownerTier}`) ?? this.generateChunk(cx, cz, ownerTier);
        for (const c of chunk.colliders) {
          if (!c.cellKey || c.canTip || !isRecordShelf(c.cellKey, this.worldSeed) || !this.isShelfAvailable(c.cellKey) ||
              Math.abs(c.topY - y) > 3 || c.topY > getTierCeilingY(getTierIndexAtY(c.topY)) - 4) continue;
          const sx = (c.minX + c.maxX) / 2, sz = (c.minZ + c.maxZ) / 2;
          if (!this.isClearItemShelf(c.cellKey)) continue;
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
    for (let ownerTier=tier-1;ownerTier<=tier+1;ownerTier++) for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${ownerTier}`) ?? this.generateChunk(cx, cz, ownerTier);
        for (const c of chunk.colliders) {
          if (!c.canTip || !c.cellKey || !isEchoShelf(c.cellKey, this.worldSeed) || !this.isShelfAvailable(c.cellKey)) continue;
          const baseY = c.minY;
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
    for (let ownerTier=tier-1;ownerTier<=tier+1;ownerTier++) for (let cx = Math.floor((x - radius) / span); cx <= Math.floor((x + radius) / span); cx++) {
      for (let cz = Math.floor((z - radius) / span); cz <= Math.floor((z + radius) / span); cz++) {
        const chunk = this.chunks.get(`${cx},${cz},${ownerTier}`) ?? this.generateChunk(cx, cz, ownerTier);
        for (const c of chunk.colliders) {
          if (!c.canTip || !c.cellKey || this.tippedShelves.has(c.cellKey) || this.spentShelfKeys.has(c.cellKey) || this.isCollapseDestroyedShelf(c.cellKey) || Math.abs(c.minY - y) > 2.5) continue;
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
    const keepRadiusSq = (this.renderDistanceChunks + 1.15) ** 2;
    for (const collection of [this.spentShelfKeys, this.attemptedShelfKeys]) {
      for (const key of collection) {
        const [tier, gx, gz] = key.split(':').map(Number);
        const cx = Math.floor(gx / CHUNK_CELLS), cz = Math.floor(gz / CHUNK_CELLS);
        const nearby = this.shelfInterestPositions.some((p) => {
          const dx = Math.floor(p.x / span) - cx;
          const dz = Math.floor(p.z / span) - cz;
          return dx * dx + dz * dz <= keepRadiusSq && Math.abs(getTierIndexAtY(p.y) - tier) <= 1;
        });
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
        shelf.physics.release(shelf.tipDirX, shelf.tipDirZ, 3);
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
    // Some architectural members (arch chords, ledges, rail ends) extend
    // beyond their owner cell. Search one extra cell around chunk boundaries,
    // then filter by the actual AABB below.
    const searchRadius = radius + GRID_PITCH;
    const minCX = Math.floor((x - searchRadius) / chunkSpan);
    const maxCX = Math.floor((x + searchRadius) / chunkSpan);
    const minCZ = Math.floor((z - searchRadius) / chunkSpan);
    const maxCZ = Math.floor((z + searchRadius) / chunkSpan);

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
        // Notes in enclosed rooms must not be read through the surrounding
        // solid walls. The endpoint sits just above the paper and table.
        if (this.computeAcousticOcclusion(camPos.x,camPos.y,camPos.z,pq.x,pq.y+0.08,pq.z)>0) continue;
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
