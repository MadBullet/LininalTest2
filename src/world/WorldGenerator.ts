import * as THREE from 'three';
import { hash2i } from '../utils/noise';
import { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { LibraryMaterialSet } from './LibraryMaterials';
import { SurfaceMaterial } from '../audio/AudioEngine';
import { PLAQUE_LORE_ENTRIES } from './PlaqueLore';
import { FallingShelfPhysics, FallingShelfSnapshot, StaticBox } from './FallingShelfPhysics';
import { CollapseArea, CollapseEvent, COLLAPSE_AREA_RADIUS, COLLAPSE_WARNING_SECONDS, COLLAPSE_BLOCK_SECONDS } from './MajorCollapse';
import { architectureCell, itemFloorHeight, CELL_PITCH } from './BlockArchitecture';
import type { EyeTrialStage } from './EyeTrialStage';
import { isRecordShelf, type RecordSite } from './RecordPlayerDirector';
import { isEchoShelf, type EchoSite } from './EchoShelfDirector';
import { isYellowShelf } from './YellowAnomaly';
import type { BiomeAnomalySpec } from './GigastructureLandmarks';
import {
  buildChunkData,
  CHUNK_CELLS,
  computeDesolationFactorAtWorldPos,
  getArchitectureBandAtY,
  getTierSectorOffsetsForWorld,
  getTierSeedForWorld,
  GRID_PITCH,
  TIER_STRIDE,
  type AABBCollider,
  type AnomalyChamberInstance,
  type ChunkBuildParams,
  type ChunkData,
  type LampInstance,
  type PlaqueInstance,
} from './ChunkBuilder';
import { ChunkWorkerPool } from './ChunkWorkerPool';
import {
  RegionMeshBatcher,
  type RegionRenderTotals,
  type RegionSharedAssets,
} from './RegionMeshBatcher';
import {
  BIOME_SUBZONE_NAMES_RU,
  getEffectiveWorldThemePalette,
  pickStairwellVariantForSeed,
  pickThemeForSeed,
  type StairwellVariant,
  type WorldBiomeTheme,
} from './WorldThemes';
import type {
  BiomeTransitionAnchor,
  ElevatorAnchor,
  LandmarkAnchor,
  PortalDoorAnchor,
  WaterKind,
  WaterVolume,
} from './GigastructureLandmarks';
import {
  getBiomeSubzoneAtWorldPos,
} from './biome/biomeDispatcher';
import {
  WAKEUP_DOOR_H,
  WAKEUP_DOOR_HALF_W,
  WAKEUP_DOOR_PLANE_Z,
} from './biome/biomeShared';

export {
  GRID_PITCH,
  TIER_STRIDE,
  getArchitectureBandAtY,
  type AABBCollider,
  type AnomalyChamberInstance,
  type LampInstance,
  type PlaqueInstance,
  type RegionRenderTotals,
};

export const SHELF_WIDTH = 1.10;      // Walkable width of bookshelf roof
export const GAP_WIDTH = 1.00;        // Exact 1.00m chasm between shelves
export const CEILING_Y = 16.8;        // Spacious raised coffered ceiling
export const TIER_BOTTOM_OFFSET = -13.2; // Meets lower tier's ceiling: t*30 - 13.2 === (t-1)*30 + 16.8!
export const UPPER_TIER_BOTTOM_Y = TIER_BOTTOM_OFFSET;
export const ABYSS_DEPTH = 38.0;

export const MIN_RENDER_DISTANCE = 2;
export const MAX_RENDER_DISTANCE = 6;
export const DEFAULT_RENDER_DISTANCE = 4;
const MAX_CHUNKS_PER_FRAME = 3;       // Minecraft-style budgeted radial streaming fallback
const STREAM_FRAME_BUDGET_MS = 5.5;
const REBUILD_THROTTLE_MS = 85;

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

export interface SharedShelfState {
  key: string;
  timer: number;
  released: boolean;
  physics: FallingShelfSnapshot;
}

export interface AcousticEnvironmentSample {
  /** 0 = wooden archive, 1 = stark reflective brutalist concrete hall */
  concreteReflectivity: number;
  /** 0 = open high gallery/chasm, 1 = tight enclosed corridor between tall stacks */
  enclosure: number;
}

const PLAQUE_INSCRIPTIONS = PLAQUE_LORE_ENTRIES;

export class WorldGenerator {
  private scene: THREE.Scene;
  private textures: LibraryTextureSet;
  private libMaterials?: LibraryMaterialSet;
  private worldSeed = 1337;
  private worldTheme: WorldBiomeTheme = 'library';
  private stairwellVariant: StairwellVariant = 'ruined_overgrown';
  private sectorOffsetX = 0;
  private sectorOffsetZ = 0;
  private isAlternateAbyssRealm = false;
  private waterUniforms = {
    uWaterShallow: { value: new THREE.Color(0.05, 0.12, 0.14) },
    uWaterDeep: { value: new THREE.Color(0.012, 0.032, 0.04) },
    uWaterFoam: { value: new THREE.Color(0.22, 0.28, 0.30) },
    uFlashlightPos: { value: new THREE.Vector3(0, 2, 0) },
    uFlashlightDir: { value: new THREE.Vector3(0, 0, -1) },
    uFlashlightOn: { value: 0.0 },
  };
  private externalRoomActive = false;
  private externalRoomColliders: AABBCollider[] = [];
  private externalRoomVisibility = new Map<THREE.Object3D, boolean>();
  private attachedDynamicColliders: AABBCollider[] = [];
  private wakeupRoomAttached = false;
  private libraryClosedDoorMesh: THREE.Mesh | null = null;
  private libraryClosedDoorCollider: AABBCollider | null = null;
  private trialStage: EyeTrialStage | null = null;
  private worldObjects: THREE.Object3D[] = [];
  private trialVisibility = new Map<THREE.Object3D, boolean>();

  private chunks = new Map<string, ChunkData>();
  private lastCenterChunkX = 999999;
  private lastCenterChunkZ = 999999;
  private lastCenterTier = 999999;
  private renderDistanceChunks = DEFAULT_RENDER_DISTANCE;
  private pendingChunkQueue: Array<{ key: string; cx: number; cz: number; tier: number; distSq: number; lod?: number }> = [];
  private pendingChunkSet = new Set<string>();
  private chunkPool = new ChunkWorkerPool();
  private lastPoolAvailable = this.chunkPool.isAvailable();
  private instanceBuffersDirty = false;
  private lastInstanceRebuildMs = 0;
  private lastStreamTickMs = -1000;
  // Предотвращает múltiples вызовы rebuildDirtyRegions за один кадр — избегает накопления работы и фризов!
  private rebuildDoneThisFrame = false;
  // Отслеживание позиции игрока для предсказательной генерации чанков впереди по вектору движения
  private _lastPlayerChunkX: number | null = null;
  private _lastPlayerChunkZ: number | null = null;

  private entranceGroup = new THREE.Group();
  private entranceColliders: AABBCollider[] = [];

  // 2×2-chunk × 1-tier frustum-culled regional InstancedMesh batcher + shared assets
  private regionBatcher!: RegionMeshBatcher;
  private sharedAssets!: RegionSharedAssets;
  private sandStreamTimeUniform = { value: 0 };

  // Compact billboarded halo pool for nearby visible lamps (updated with addUpdateRange)
  private lampHaloInst!: THREE.InstancedMesh;
  private readonly MAX_VISIBLE_LAMP_HALOS = 256;

  private lampLights: THREE.PointLight[] = [];
  private activeLamps: LampInstance[] = [];
  private activePlaques: PlaqueInstance[] = [];
  private activeAnomalyChambers: AnomalyChamberInstance[] = [];
  private anomalyGroup = new THREE.Group();
  private anomalyCoreMeshes: THREE.Mesh[] = [];
  private anomalyLights: THREE.PointLight[] = [];
  private anomalyOrbitBooks!: THREE.InstancedMesh;

  // Allocation-free per-frame scratch buffers
  private readonly frameDummy = new THREE.Object3D();
  private readonly scratchVecA = new THREE.Vector3();
  private readonly scratchVecB = new THREE.Vector3();
  private readonly scratchVecC = new THREE.Vector3();
  // Scratch chunk build params — переиспользуется вместо new {…} каждый кадр в updateAroundPlayer (GC паузы!)
  private chunkBuildParamsScratch: ChunkBuildParams = {
    worldSeed: 0,
    sectorOffsetX: 0,
    sectorOffsetZ: 0,
    isAlternateAbyssRealm: false,
    plaqueVariantCount: 1,
    worldTheme: 'library',
    stairwellVariant: 'ruined_overgrown',
  };
  private readonly nearestLampSlots: Array<{ lp: LampInstance | null; idx: number; d2: number }> = [];
  private readonly nearestAnomalySlots: Array<{ ac: AnomalyChamberInstance | null; d2: number }> = [];
  private readonly collapseDestroyedCache = new Map<string, boolean>();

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

  constructor(
    scene: THREE.Scene,
    textures: LibraryTextureSet,
    seed = 1337,
    options: {
      experimentalMegastructure?: boolean;
      verticalLibrary?: boolean;
      theme?: WorldBiomeTheme;
      libMaterials?: LibraryMaterialSet;
    } = {}
  ) {
    this.scene = scene;
    this.textures = textures;
    this.libMaterials = options.libMaterials;
    this.worldSeed = seed;
    this.worldTheme = options.theme ?? pickThemeForSeed(seed);
    const existingSceneObjects = new Set(scene.children);

    this.applyRenderDistanceFog();
    this.loadSavedNotes();
    // Anomaly rooms show levitating ancient books + subtle refraction haze,
    // while keeping glowing geometric cores hidden.
    this.anomalyGroup.visible = true;
    this.scene.add(this.anomalyGroup);

    this.buildEntranceBalcony();
    this.buildInstancedPools();
    this.buildLampLightPool(8);
    this.buildAnomalyVisualPool();
    this.applyThemeVisualPalette();

    for (let i = 0; i < this.lampLights.length; i++) {
      this.nearestLampSlots.push({ lp: null, idx: -1, d2: Infinity });
    }
    for (let i = 0; i < this.anomalyCoreMeshes.length; i++) {
      this.nearestAnomalySlots.push({ ac: null, d2: Infinity });
    }

    this.updateAroundPlayer(0, 0, 2.35, true);
    this.worldObjects = scene.children.filter(object => !existingSceneObjects.has(object));
  }

  /** Computes uniform circular fog fade bounds that always reach 100% smoothly
   * well inside the circular loaded chunk rim so unloaded horizon grid holes NEVER show (Screen 1 fix). */
  private applyRenderDistanceFog(): void {
    const chunkSpan = CHUNK_CELLS * GRID_PITCH;
    const maxVisibleMeters = (this.renderDistanceChunks - 0.15) * chunkSpan;
    const pal = getEffectiveWorldThemePalette(this.worldTheme, this.stairwellVariant);
    this.fogUniforms.uFogFadeStart.value = Math.max(16.0, maxVisibleMeters * 0.44);
    this.fogUniforms.uFogFadeEnd.value = Math.max(24.0, maxVisibleMeters * 0.78);
    this.fogUniforms.uFogDensity.value = THREE.MathUtils.clamp(
      pal.fogDensity * (DEFAULT_RENDER_DISTANCE / this.renderDistanceChunks),
      0.0135,
      0.034
    );
  }

  public getRenderDistance(): number {
    return this.renderDistanceChunks;
  }

  public getRenderDistanceMeters(): number {
    return Math.round((this.renderDistanceChunks + 0.55) * CHUNK_CELLS * GRID_PITCH);
  }

  public getPendingChunkCount(): number {
    return this.pendingChunkQueue.length + this.chunkPool.getPendingCount();
  }

  public getChunkWorkerCount(): number {
    return this.chunkPool.getWorkerCount();
  }

  public getRegionCount(): number {
    return this.regionBatcher.getRegionCount();
  }

  public getRegionMeshes(): THREE.InstancedMesh[] {
    return this.regionBatcher.getRegionMeshes();
  }

  /**
   * Прекомпилирует шейдеры для новых регионов — ограниченное количество за кадр,
   * чтобы первый рендер не verursacht фриз.
   * Возвращает true, если в очереди ещё есть группы для компиляции.
   */
  public compileShaders(renderer: THREE.WebGLRenderer, camera: THREE.Camera): boolean {
    return this.regionBatcher.compileShaders(renderer, camera);
  }

  public getRenderTotals(): RegionRenderTotals {
    return this.regionBatcher.getRenderTotals();
  }

  public getShelfMaterials(): { wood: THREE.MeshStandardMaterial; concrete: THREE.MeshStandardMaterial } {
    return {
      wood: this.sharedAssets.shelfMat,
      concrete: this.sharedAssets.desolShelfMat,
    };
  }

  public dispose(): void {
    this.chunkPool.dispose();
    this.regionBatcher.dispose();
  }

  public getWorldTheme(): WorldBiomeTheme {
    return this.worldTheme;
  }

  public getStairwellVariant(): StairwellVariant {
    return this.stairwellVariant;
  }

  public getPortalDoors(): PortalDoorAnchor[] {
    return this.regionBatcher.getAllPortalDoors();
  }

  public getElevators(): ElevatorAnchor[] {
    return this.regionBatcher.getAllElevators();
  }

  public getBiomeTransitions(): BiomeTransitionAnchor[] {
    return this.regionBatcher.getAllBiomeTransitions();
  }

  /**
   * Returns clean, biome-native subzone display info so non-library realms NEVER show library names.
   */
  public getSubzoneDisplayAtWorldPos(
    wx: number,
    wy: number,
    wz: number
  ): { biomeTitleRu: string; subzoneRu: string; subzoneKey: string } {
    const pal = getEffectiveWorldThemePalette(this.worldTheme, this.stairwellVariant);
    if (this.worldTheme === 'library') {
      const sec = this.getSectorAtWorldPos(wx, wz, wy);
      return {
        biomeTitleRu: pal.titleRu,
        subzoneRu: SECTOR_NAMES_RU[sec],
        subzoneKey: `library:${sec}`,
      };
    }
    const sub = getBiomeSubzoneAtWorldPos(this.worldTheme, wx, wy, wz, this.worldSeed);
    return {
      biomeTitleRu: pal.titleRu,
      subzoneRu: BIOME_SUBZONE_NAMES_RU[sub],
      subzoneKey: `${this.worldTheme}:${this.stairwellVariant}:${sub}`,
    };
  }

  /**
   * Seamlessly morphs Stairwell #37 into another of its 4 visual/structural variants
   * while keeping the current elevator coordinates intact (triggered behind closed elevator doors!).
   */
  public setStairwellVariant(
    variant: StairwellVariant,
    playerX: number,
    playerY: number,
    playerZ: number
  ): void {
    this.stairwellVariant = variant;
    if (this.worldTheme !== 'stairwell') return;
    this.applyThemeVisualPalette();
    this.chunks.clear();
    this.regionBatcher.clearAll();
    this.pendingChunkQueue.length = 0;
    this.pendingChunkSet.clear();
    this.chunkPool.resetGeneration();
    this.instanceBuffersDirty = false;
    this.lastCenterChunkX = 999999;
    this.lastCenterChunkZ = 999999;
    this.lastCenterTier = 999999;
    this.updateAroundPlayer(playerX, playerY, playerZ, true);
  }

  /**
   * Supplies live colliders from physically attached rooms (SovietWakeupRoom behind z=5.20)
   * and dynamic world interactables (closed elevator doors) WITHOUT hiding the outside world!
   */
  public setAttachedDynamicColliders(colliders: AABBCollider[], wakeupAttached = false): void {
    this.attachedDynamicColliders = colliders;
    this.wakeupRoomAttached = wakeupAttached;
    if (this.libraryClosedDoorMesh) {
      this.libraryClosedDoorMesh.visible = !wakeupAttached;
    }
  }

  private applyThemeVisualPalette(): void {
    const pal = getEffectiveWorldThemePalette(this.worldTheme, this.stairwellVariant);
    this.fogUniforms.uFogNearColor.value.set(pal.fogNearHex);
    this.fogUniforms.uFogHorizonColor.value.set(pal.fogHorizonHex);
    this.fogUniforms.uFogAbyssColor.value.set(pal.fogAbyssHex);
    this.waterUniforms.uWaterShallow.value.setRGB(pal.waterShallow[0], pal.waterShallow[1], pal.waterShallow[2]);
    this.waterUniforms.uWaterDeep.value.setRGB(pal.waterDeep[0], pal.waterDeep[1], pal.waterDeep[2]);
    this.waterUniforms.uWaterFoam.value.setRGB(pal.waterFoam[0], pal.waterFoam[1], pal.waterFoam[2]);
    if (this.sharedAssets) {
      this.sharedAssets.concreteTopMat.color.set(pal.architectureTint);
      this.sharedAssets.concreteTrimMat.color.set(pal.trimTint);
    }
    const lampCol = new THREE.Color(pal.lampColor);
    for (let i = 0; i < this.lampLights.length; i++) {
      this.lampLights[i].color.copy(lampCol);
    }
    this.applyRenderDistanceFog();
  }

  public setFlashlightWaterUniforms(pos: THREE.Vector3, dir: THREE.Vector3, enabled: boolean): void {
    this.waterUniforms.uFlashlightPos.value.copy(pos);
    this.waterUniforms.uFlashlightDir.value.copy(dir);
    this.waterUniforms.uFlashlightOn.value = enabled ? 1.0 : 0.0;
  }

  /** Isolates the player inside an external enclosed room (e.g. Soviet Wakeup Room)
   * while hiding world geometry cleanly and supplying exact room colliders. */
  public setExternalRoomMode(active: boolean, colliders: AABBCollider[] = []): void {
    if (active === this.externalRoomActive) {
      if (active) this.externalRoomColliders = colliders;
      return;
    }
    this.externalRoomActive = active;
    if (active) {
      this.externalRoomColliders = colliders;
      this.externalRoomVisibility.clear();
      for (const obj of this.worldObjects) {
        this.externalRoomVisibility.set(obj, obj.visible);
        obj.visible = false;
      }
      this.entranceGroup.visible = false;
    } else {
      this.externalRoomColliders = [];
      for (const [obj, vis] of this.externalRoomVisibility) {
        obj.visible = vis;
      }
      this.externalRoomVisibility.clear();
      this.entranceGroup.visible = this.worldTheme === 'library' && !this.isAlternateAbyssRealm;
    }
  }

  public isExternalRoomActive(): boolean {
    return this.externalRoomActive;
  }

  private getChunkBuildParams(): ChunkBuildParams {
    const p = this.chunkBuildParamsScratch;
    p.worldSeed = this.worldSeed;
    p.sectorOffsetX = this.sectorOffsetX;
    p.sectorOffsetZ = this.sectorOffsetZ;
    p.isAlternateAbyssRealm = this.isAlternateAbyssRealm;
    p.plaqueVariantCount = Math.max(1, this.textures.plaqueMaps.length);
    p.worldTheme = this.worldTheme;
    p.stairwellVariant = this.stairwellVariant;
    return p;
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

  public getDesolationFactorAtWorldPos(wx: number, wy: number, wz: number): number {
    return computeDesolationFactorAtWorldPos(wx, wy, wz, this.getChunkBuildParams());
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

    const segMinX = ax < bx ? ax : bx;
    const segMaxX = ax > bx ? ax : bx;
    const segMinY = ay < by ? ay : by;
    const segMaxY = ay > by ? ay : by;
    const segMinZ = az < bz ? az : bz;
    const segMaxZ = az > bz ? az : bz;

    const midX = (ax + bx) * 0.5;
    const midZ = (az + bz) * 0.5;
    this.queryNearbyColliders(
      midX,
      midZ,
      this.losBuf,
      Math.min(48, dist * 0.55 + 2.5),
      segMinY,
      segMaxY
    );

    // Compact losBuf in-place to only colliders whose AABB can intersect the 3D segment (bit-identical).
    let candidateCount = 0;
    for (let i = 0; i < this.losBuf.length; i++) {
      const c = this.losBuf[i];
      if (
        c.maxX > segMinX + 0.03 &&
        c.minX < segMaxX - 0.03 &&
        c.maxZ > segMinZ + 0.03 &&
        c.minZ < segMaxZ - 0.03 &&
        c.topY > segMinY + 0.03 &&
        c.minY < segMaxY
      ) {
        this.losBuf[candidateCount++] = c;
      }
    }
    if (candidateCount === 0) return 0;

    const steps = Math.min(36, Math.max(6, Math.ceil(dist / 0.85)));
    let blockedSamples = 0;
    let concreteHits = 0;

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = ax + dx * t;
      const py = ay + dy * t;
      const pz = az + dz * t;

      for (let i = 0; i < candidateCount; i++) {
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
    this.queryNearbyColliders(wx, wz, this.losBuf, 6.5, wy - 0.5, wy + 1.2);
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
    return getTierSeedForWorld(this.worldSeed, tier);
  }

  private getTierSectorOffsets(tier: number): [number, number] {
    return getTierSectorOffsetsForWorld(this.sectorOffsetX, this.sectorOffsetZ, tier);
  }

  public isPointInCeilingHole(wx: number, wz: number, tier: number): boolean {
    return this.collapseAreas.some(area => tier <= area.tier && tier >= area.tier - 2 &&
      Math.abs(wx - area.x) < COLLAPSE_AREA_RADIUS && Math.abs(wz - area.z) < COLLAPSE_AREA_RADIUS);
  }

  public getOverheadCeilingLimitY(wx: number, feetY: number, wz: number): number {
    const colliders = this.overheadBuf;
    this.queryNearbyColliders(wx, wz, colliders, 0.35, feetY + 0.3, Infinity);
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

  private lastSectorCellGX = NaN;
  private lastSectorCellGZ = NaN;
  private lastSectorCellBand = NaN;
  private lastSectorCellSeed = NaN;
  private lastSectorCell: ReturnType<typeof architectureCell> | null = null;

  public getSectorAtWorldPos(wx: number, wz: number, wy = 0): SectorKind {
    if (Math.abs(wx) < 7 && Math.abs(wz) < 10 && Math.abs(wy)<5 && !this.isAlternateAbyssRealm) return 'threshold';
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    const band = getArchitectureBandAtY(wy);
    let cell = this.lastSectorCell;
    if (
      !cell ||
      gx !== this.lastSectorCellGX ||
      gz !== this.lastSectorCellGZ ||
      band !== this.lastSectorCellBand ||
      this.worldSeed !== this.lastSectorCellSeed
    ) {
      cell = architectureCell(gx, gz, band, this.worldSeed);
      this.lastSectorCellGX = gx;
      this.lastSectorCellGZ = gz;
      this.lastSectorCellBand = band;
      this.lastSectorCellSeed = this.worldSeed;
      this.lastSectorCell = cell;
    }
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
    playerZ: number,
    forcedTheme?: WorldBiomeTheme,
    forcedStairwellVariant?: StairwellVariant
  ): void {
    this.isAlternateAbyssRealm = alternateAbyssRealm;
    this.worldSeed = newSeed;
    this.worldTheme = forcedTheme ?? pickThemeForSeed(newSeed);
    this.stairwellVariant = forcedStairwellVariant ?? pickStairwellVariantForSeed(newSeed);
    this.applyThemeVisualPalette();
    const showLibraryBalcony = this.worldTheme === 'library' && !alternateAbyssRealm && !this.externalRoomActive;
    if (alternateAbyssRealm) {
      this.sectorOffsetX = 460;
      this.sectorOffsetZ = -620;
      this.entranceGroup.visible = false;
    } else if (newSeed === 1337) {
      this.sectorOffsetX = 0;
      this.sectorOffsetZ = 0;
      this.entranceGroup.visible = showLibraryBalcony;
    } else {
      this.sectorOffsetX = Math.floor((hash2i(newSeed, 101, newSeed) - 0.5) * 4000);
      this.sectorOffsetZ = Math.floor((hash2i(newSeed, 211, newSeed) - 0.5) * 4000);
      this.entranceGroup.visible = showLibraryBalcony;
    }

    this.clearTippedShelves();
    this.collapseAreas = [];
    this.collapseBlocker = null;
    this.collapseGeometryKey = '';
    this.collapseDestroyedCache.clear();
    this.markedEchoShelf = null;
    this.chunks.clear();
    this.regionBatcher.clearAll();
    this.pendingChunkQueue.length = 0;
    this.pendingChunkSet.clear();
    this.chunkPool.resetGeneration();
    this.instanceBuffersDirty = false;
    this.lastCenterChunkX = 999999;
    this.lastCenterChunkZ = 999999;
    this.lastCenterTier = 999999;
    this.updateAroundPlayer(playerX, 0, playerZ, true);
  }

  /** O(1) water check around world position (x, feetY, z) using only nearby loaded chunks. */
  public queryWaterAt(
    x: number,
    feetY: number,
    z: number,
    eyeOffset = 1.56
  ): {
    inWater: boolean;
    submergedDepth: number;
    eyeSubmerged: boolean;
    surfaceY: number;
    bottomY: number;
    kind: WaterKind;
  } | null {
    const chunkSpan = CHUNK_CELLS * GRID_PITCH;
    const cx0 = Math.floor(x / chunkSpan);
    const cz0 = Math.floor(z / chunkSpan);
    const tier0 = getArchitectureBandAtY(feetY);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dt = -1; dt <= 1; dt++) {
          const ch = this.chunks.get(`${cx0 + dx},${cz0 + dz},${tier0 + dt}`);
          if (!ch || !ch.waterVolumes || ch.waterVolumes.length === 0) continue;
          for (let i = 0; i < ch.waterVolumes.length; i++) {
            const wv = ch.waterVolumes[i];
            if (wv.kind === 'waterfall') continue;
            if (
              x >= wv.minX &&
              x <= wv.maxX &&
              z >= wv.minZ &&
              z <= wv.maxZ &&
              feetY <= wv.surfaceY + 0.08 &&
              feetY + eyeOffset >= wv.bottomY - 0.15
            ) {
              const depth = Math.max(0, wv.surfaceY - feetY);
              return {
                inWater: true,
                submergedDepth: depth,
                eyeSubmerged: feetY + eyeOffset < wv.surfaceY - 0.03,
                surfaceY: wv.surfaceY,
                bottomY: wv.bottomY,
                kind: wv.kind,
              };
            }
          }
        }
      }
    }
    return null;
  }

  /** Returns distance in meters to the closest loaded waterfall curtain (or Infinity). */
  public getNearestWaterfallDistance(x: number, y: number, z: number): number {
    const waters = this.regionBatcher.getAllWaterVolumes();
    let bestD2 = Infinity;
    for (let i = 0; i < waters.length; i++) {
      const wv = waters[i];
      if (wv.kind !== 'waterfall') continue;
      const cx = (wv.minX + wv.maxX) * 0.5;
      const cy = Math.max(wv.bottomY, Math.min(wv.surfaceY, y));
      const cz = (wv.minZ + wv.maxZ) * 0.5;
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) bestD2 = d2;
    }
    return bestD2 === Infinity ? Infinity : Math.sqrt(bestD2);
  }

  /** Finds the nearest generated v1.2 landmark anchor (optionally filtered by kind). */
  public findNearestLandmark(
    x: number,
    y: number,
    z: number,
    kindFilter?: LandmarkAnchor['kind']
  ): LandmarkAnchor | null {
    const anchors = this.regionBatcher.getAllLandmarkAnchors();
    let best: LandmarkAnchor | null = null;
    let bestD2 = Infinity;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      if (kindFilter && a.kind !== kindFilter) continue;
      const dx = a.x - x, dy = a.y - y, dz = a.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = a;
      }
    }
    return best;
  }

  /**
   * Checks whether `(x, floorY, z)` has open, non-cramped breathing room (clearance >= 2.15m horizontally
   * and >= 2.8m vertically) — required so the "Recursion" anomaly only manifests in open spaces.
   */
  public isOpenSpaceForAnomaly(x: number, floorY: number, z: number): boolean {
    const radius = 2.15;
    const minY = floorY + 0.35;
    const maxY = floorY + 2.85;
    const nearby: AABBCollider[] = [];
    this.queryNearbyColliders(x, z, nearby, radius + 1.5, minY, maxY);
    for (let i = 0; i < nearby.length; i++) {
      const c = nearby[i];
      if (c.topY <= minY || c.minY >= maxY) continue;
      if (
        x + radius > c.minX &&
        x - radius < c.maxX &&
        z + radius > c.minZ &&
        z - radius < c.maxZ
      ) {
        return false;
      }
    }
    return true;
  }

  private buildEntranceBalcony(): void {
    this.entranceColliders = [];

    const marbleMat = new THREE.MeshStandardMaterial({
      map: this.textures.marbleMap,
      normalMap: this.textures.marbleNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: this.textures.marbleRoughness,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.textures.marbleMap.repeat.set(3.2, 2.2);
    this.textures.marbleNormal.repeat.set(3.2, 2.2);
    this.textures.marbleRoughness.repeat.set(3.2, 2.2);
    this.applyAtmosphericFogShader(marbleMat, true);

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
      roughness: 0.92,
      metalness: 0.0,
      color: new THREE.Color('#6b635a'),
    });
    this.applyAtmosphericFogShader(curbMat, true);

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

    // Split concrete library entrance portal framing a REAL pass-through doorway at z = 5.20
    // so SovietWakeupRoom attaches flush directly behind it!
    const jambW = 1.08;
    const jambX = WAKEUP_DOOR_HALF_W + jambW * 0.5;
    const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(jambW, 4.8, 0.44), woodTrimMat);
    leftPillar.position.set(-jambX, 2.4, WAKEUP_DOOR_PLANE_Z + 0.16);
    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(jambW, 4.8, 0.44), woodTrimMat);
    rightPillar.position.set(jambX, 2.4, WAKEUP_DOOR_PLANE_Z + 0.16);
    const headerH = 4.8 - WAKEUP_DOOR_H;
    const topLintel = new THREE.Mesh(new THREE.BoxGeometry(WAKEUP_DOOR_HALF_W * 2 + 0.08, headerH, 0.44), woodTrimMat);
    topLintel.position.set(0, WAKEUP_DOOR_H + headerH * 0.5, WAKEUP_DOOR_PLANE_Z + 0.16);
    this.entranceGroup.add(leftPillar, rightPillar, topLintel);

    const doorPanelMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      roughness: 0.68,
      color: new THREE.Color('#1d130b'),
    });
    this.applyAtmosphericFogShader(doorPanelMat);

    // Static closed door filler shown ONLY when SovietWakeupRoom is not attached (e.g. co-op/tests)
    this.libraryClosedDoorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(WAKEUP_DOOR_HALF_W * 2, WAKEUP_DOOR_H, 0.16),
      doorPanelMat
    );
    this.libraryClosedDoorMesh.position.set(0, WAKEUP_DOOR_H * 0.5, WAKEUP_DOOR_PLANE_Z + 0.18);
    this.libraryClosedDoorMesh.visible = !this.wakeupRoomAttached;
    this.entranceGroup.add(this.libraryClosedDoorMesh);

    const entranceSconce = new THREE.PointLight('#ddb27d', 2.1, 18.0, 1.75);
    entranceSconce.position.set(0, 4.2, 4.2);
    this.entranceGroup.add(entranceSconce);

    // Colliders framing the real doorway opening (left/right piers + top header)
    this.entranceColliders.push(
      {
        minX: -1.76,
        maxX: -WAKEUP_DOOR_HALF_W,
        minZ: WAKEUP_DOOR_PLANE_Z - 0.06,
        maxZ: WAKEUP_DOOR_PLANE_Z + 0.40,
        minY: 0.0,
        topY: 4.85,
        surface: 'wood',
      },
      {
        minX: WAKEUP_DOOR_HALF_W,
        maxX: 1.76,
        minZ: WAKEUP_DOOR_PLANE_Z - 0.06,
        maxZ: WAKEUP_DOOR_PLANE_Z + 0.40,
        minY: 0.0,
        topY: 4.85,
        surface: 'wood',
      },
      {
        minX: -WAKEUP_DOOR_HALF_W,
        maxX: WAKEUP_DOOR_HALF_W,
        minZ: WAKEUP_DOOR_PLANE_Z - 0.06,
        maxZ: WAKEUP_DOOR_PLANE_Z + 0.40,
        minY: WAKEUP_DOOR_H,
        topY: 4.85,
        surface: 'wood',
      }
    );
    this.libraryClosedDoorCollider = {
      minX: -WAKEUP_DOOR_HALF_W,
      maxX: WAKEUP_DOOR_HALF_W,
      minZ: WAKEUP_DOOR_PLANE_Z,
      maxZ: WAKEUP_DOOR_PLANE_Z + 0.36,
      minY: 0.0,
      topY: WAKEUP_DOOR_H,
      surface: 'wood',
    };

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
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           // Eliminate center-screen flashlight specular glare on matte wood/concrete shelves
           // while preserving soft diffuse bounce and full normal-map relief.
           reflectedLight.directSpecular *= 0.04;
           reflectedLight.indirectSpecular *= 0.14;`
        )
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
    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    // -------------------------------------------------------------------------
    // 1. Wooden Archive Shared Materials
    // -------------------------------------------------------------------------
    const shelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.shelfMap,
      normalMap: this.textures.shelfNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: this.textures.shelfRoughness,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.configureShelfMaterialShader(shelfMat, '0.085, 0.058, 0.038', this.textures.shelfHeight);

    const topWoodMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.textures.woodRoughness,
      roughness: 0.94,
      metalness: 0.0,
      color: new THREE.Color('#a68767'),
    });
    this.applyWorldPlanarShader(topWoodMat, 0.55);

    const ironMat = new THREE.MeshStandardMaterial({ color: '#514b43', metalness: 0.72, roughness: 0.7 });
    this.applyAtmosphericFogShader(ironMat);

    const corniceMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.94,
      metalness: 0.0,
      color: new THREE.Color('#7c5e41'),
    });
    this.applyWorldPlanarShader(corniceMat, 0.55);

    // -------------------------------------------------------------------------
    // 2. Concrete Desolation Shared Materials (Cracked Brutalist Concrete + Rotting Sand-Books!)
    // -------------------------------------------------------------------------
    const desolShelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.desolationShelfMap,
      normalMap: this.textures.desolationShelfNormal,
      normalScale: new THREE.Vector2(1.65, 1.65),
      roughnessMap: this.textures.desolationShelfRoughness,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.configureShelfMaterialShader(desolShelfMat, '0.16, 0.16, 0.15', this.textures.desolationShelfHeight);

    const concreteTopMat = new THREE.MeshStandardMaterial({
      map: this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: this.textures.concreteRoughness,
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#9e9c96'),
    });
    this.applyWorldPlanarShader(concreteTopMat, 0.36);

    const concreteTrimMat = new THREE.MeshStandardMaterial({
      map: this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#7f7e78'),
    });
    this.applyWorldPlanarShader(concreteTrimMat, 0.34);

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
    tendrilGeo.rotateZ(Math.PI / 2);

    const sandDriftMat = new THREE.MeshStandardMaterial({
      map: this.textures.sandMap,
      normalMap: this.textures.sandNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#a89d88'),
    });
    this.applyWorldPlanarShader(sandDriftMat, 0.65);
    const driftGeo = new THREE.ConeGeometry(0.68, 1.0, 9);
    driftGeo.translate(0, 0.5, 0);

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

    // -------------------------------------------------------------------------
    // 4. Lamps, Folios, Scattered Pages & Plaques
    // -------------------------------------------------------------------------
    const brassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#8c6b32'),
      roughness: 0.34,
      metalness: 0.78,
    });
    this.applyAtmosphericFogShader(brassMat);

    const lampBaseGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.24, 10);
    const emeraldShadeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      emissive: new THREE.Color('#224532'),
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.1,
    });
    const lampShadeGeo = new THREE.CylinderGeometry(0.09, 0.17, 0.12, 12, 1, false);
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe0a6') });
    const lampBulbGeo = new THREE.SphereGeometry(0.048, 8, 8);

    // Compact billboarded halo pool for nearby lamps (only nearby visible lamps updated via addUpdateRange)
    const haloMat = new THREE.MeshBasicMaterial({
      map: this.textures.glowMap,
      color: new THREE.Color('#e8b872'),
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lampHaloInst = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.95, 0.95),
      haloMat,
      this.MAX_VISIBLE_LAMP_HALOS
    );
    this.lampHaloInst.frustumCulled = false;
    this.lampHaloInst.count = 0;
    this.scene.add(this.lampHaloInst);

    const folioMat = new THREE.MeshStandardMaterial({
      roughness: 0.86,
      metalness: 0.04,
    });
    this.applyAtmosphericFogShader(folioMat);
    const folioGeo = new THREE.BoxGeometry(0.28, 0.072, 0.21);

    const pageMat = new THREE.MeshStandardMaterial({
      map: this.textures.pageMap,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.applyAtmosphericFogShader(pageMat);
    const pageGeo = new THREE.PlaneGeometry(0.22, 0.29);
    pageGeo.rotateX(-Math.PI / 2);

    // Slightly arched/curled paper note geometry lying naturally on shelves & balcony!
    const noteGeo = new THREE.PlaneGeometry(0.32, 0.40, 4, 4);
    noteGeo.rotateX(-Math.PI / 2);
    const nPos = noteGeo.attributes.position;
    for (let i = 0; i < nPos.count; i++) {
      const lx = nPos.getX(i);
      const lz = nPos.getZ(i);
      const curl = Math.max(0, lx + 0.08) * Math.max(0, -lz + 0.06) * 0.65 + (0.04 - lx * lx * 0.8) * 0.12;
      nPos.setY(i, nPos.getY(i) + curl);
    }
    noteGeo.computeVertexNormals();

    const plaqueMats = this.textures.plaqueMaps.map((pTex) => {
      const pm = new THREE.MeshStandardMaterial({
        map: pTex,
        roughness: 0.88,
        metalness: 0.02,
        emissive: new THREE.Color('#3d3222'),
        emissiveIntensity: 0.24,
        side: THREE.DoubleSide,
      });
      this.applyAtmosphericFogShader(pm);
      return pm;
    });

    // -------------------------------------------------------------------------
    // 5. v1.3 Bespoke Biome Materials, Natural Obsidian Sphere Reflections & Realistic Translucent Water
    // -------------------------------------------------------------------------
    const sphereGeo = new THREE.SphereGeometry(1, 32, 24);
    const waterPlaneGeo = new THREE.PlaneGeometry(1, 1);

    const atriumConcreteTex = this.textures.atriumConcreteMap ?? this.textures.concreteMap;
    const atriumConcreteMat = new THREE.MeshStandardMaterial({
      map: atriumConcreteTex,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 0.86,
      metalness: 0.0,
      color: new THREE.Color('#c8c1b4'),
    });
    atriumConcreteTex?.repeat?.set(2, 2);
    this.applyAtmosphericFogShader(atriumConcreteMat, true);

    const atriumCeilingMat = new THREE.MeshStandardMaterial({
      map: this.textures.atriumCeilingMap ?? this.textures.ceilingMap,
      emissive: new THREE.Color('#b6a482'),
      emissiveMap: this.textures.atriumCeilingMap ?? this.textures.ceilingMap,
      emissiveIntensity: 0.42,
      roughness: 0.72,
      metalness: 0.0,
    });
    this.applyAtmosphericFogShader(atriumCeilingMat);

    const sluiceConcreteTex = this.textures.sluiceConcreteMap ?? this.textures.concreteMap;
    const sluiceConcreteMat = new THREE.MeshStandardMaterial({
      map: sluiceConcreteTex,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.78,
      metalness: 0.06,
      color: new THREE.Color('#8e9698'),
    });
    sluiceConcreteTex?.repeat?.set(2, 2);
    this.applyAtmosphericFogShader(sluiceConcreteMat, true);

    const stairwellFloorTex = this.textures.stairwellFloorMap ?? this.textures.concreteMap;
    const stairwellFloorMat = new THREE.MeshStandardMaterial({
      map: stairwellFloorTex,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughness: 0.90,
      metalness: 0.02,
      color: new THREE.Color('#8c8982'),
    });
    stairwellFloorTex?.repeat?.set(3, 3);
    this.applyAtmosphericFogShader(stairwellFloorMat, true);

    const poolTileTex = this.textures.poolTileMap ?? this.textures.marbleMap;
    const poolTileMat = new THREE.MeshStandardMaterial({
      map: poolTileTex,
      roughness: 0.38,
      metalness: 0.06,
    });
    poolTileTex?.repeat?.set(4, 4);
    this.applyAtmosphericFogShader(poolTileMat);

    const stairwellWallMat = new THREE.MeshStandardMaterial({
      map: this.textures.stairwellWallMap ?? this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.94,
      metalness: 0.0,
    });
    this.applyAtmosphericFogShader(stairwellWallMat, true);

    const stairwellFreshWallMat = new THREE.MeshStandardMaterial({
      map: this.textures.stairwellFreshWallMap ?? this.textures.concreteMap,
      roughness: 0.78,
      metalness: 0.02,
      color: new THREE.Color('#dfe2de'),
    });
    this.applyAtmosphericFogShader(stairwellFreshWallMat, true);

    const stairwellFreshFloorMat = new THREE.MeshStandardMaterial({
      map: this.textures.stairwellFreshFloorMap ?? this.textures.marbleMap,
      roughness: 0.52,
      metalness: 0.06,
      color: new THREE.Color('#d2d4ce'),
    });
    this.applyAtmosphericFogShader(stairwellFreshFloorMat, true);

    const stairwellRawConcreteMat = new THREE.MeshStandardMaterial({
      map: this.textures.stairwellRawConcreteMap ?? this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.94,
      metalness: 0.0,
      color: new THREE.Color('#8e9296'),
    });
    this.applyAtmosphericFogShader(stairwellRawConcreteMat, true);

    const stairwellBurnedWallMat = new THREE.MeshStandardMaterial({
      map: this.textures.stairwellBurnedWallMap ?? this.textures.concreteMap,
      normalMap: this.textures.concreteNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.90,
      metalness: 0.0,
      color: new THREE.Color('#c8bfb8'),
    });
    this.applyAtmosphericFogShader(stairwellBurnedWallMat, true);

    const vineFoliageMat = new THREE.MeshStandardMaterial({
      map: this.textures.vineFoliageMap ?? this.textures.woodMap,
      roughness: 0.95,
      metalness: 0.0,
      color: new THREE.Color('#ffffff'),
    });
    this.applyAtmosphericFogShader(vineFoliageMat, true);

    const rootBarkMat = new THREE.MeshStandardMaterial({
      map: this.textures.rootBarkMap ?? this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.92,
      metalness: 0.0,
      color: new THREE.Color('#d2c6b8'),
    });
    this.applyAtmosphericFogShader(rootBarkMat, true);

    const rootCylinderGeo = new THREE.CylinderGeometry(0.42, 0.56, 1.0, 9);

    const door37Mat = new THREE.MeshStandardMaterial({
      map: this.textures.door37Map ?? this.textures.woodMap,
      roughness: 0.86,
      metalness: 0.04,
    });
    this.applyAtmosphericFogShader(door37Mat, true);

    const glassCyanMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#a4c4cc'),
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.34,
    });
    this.applyAtmosphericFogShader(glassCyanMat);

    const emissiveWarmMat = new THREE.MeshBasicMaterial({
      map: this.textures.atriumCeilingMap ?? this.textures.ceilingMap,
      color: new THREE.Color('#e0cfa6'),
    });

    const emissiveBlueMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#5a7da8'),
    });

    const emissiveRedMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#cf382a'),
    });

    // Colossal polished Black Monolith Sphere (Screen 2 fix): rich natural obsidian reflections via existing
    // scene.environment CubeCamera with high envMapIntensity & clear specular sheen (ZERO extra render cost!)
    const monolithSphereMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1a2229'),
      roughness: 0.055,
      metalness: 0.94,
      envMapIntensity: 2.85,
    });
    this.applyAtmosphericFogShader(monolithSphereMat);

    const propAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      roughness: 0.82,
      metalness: 0.08,
    });
    this.applyAtmosphericFogShader(propAccentMat, true);

    const chalkTexList =
      Array.isArray(this.textures.chalkMaps) && this.textures.chalkMaps.length > 0
        ? this.textures.chalkMaps
        : [this.textures.plaqueMaps[0], this.textures.plaqueMaps[0]];
    const chalkMats = chalkTexList.map(
      (tex) =>
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.84,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        })
    );

    const makeParkourHintMat = (tex: THREE.Texture | undefined, opacity: number) =>
      new THREE.MeshBasicMaterial({
        map: tex ?? this.textures.plaqueMaps[0],
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });

    const parkourHintAtriumMat = makeParkourHintMat(this.textures.parkourHintAtriumMap, 0.78);
    const parkourHintSluiceMat = makeParkourHintMat(this.textures.parkourHintSluiceMap, 0.74);
    const parkourHintStairwellMat = makeParkourHintMat(this.textures.parkourHintStairwellMap, 0.74);
    const parkourHintArchiveMat = makeParkourHintMat(this.textures.parkourHintArchiveMap, 0.68);

    // Realistic, dark, calm, semi-transparent water shader (Screen 2 fix: zero white neon glare!
    // Clearly reveals basin floor/tiles underneath, adds natural Fresnel dark-sky sheen & real flashlight reflection!)
    const waterSurfaceMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.sandStreamTimeUniform,
        uWaterShallow: this.waterUniforms.uWaterShallow,
        uWaterDeep: this.waterUniforms.uWaterDeep,
        uWaterFoam: this.waterUniforms.uWaterFoam,
        uFlashlightPos: this.waterUniforms.uFlashlightPos,
        uFlashlightDir: this.waterUniforms.uFlashlightDir,
        uFlashlightOn: this.waterUniforms.uFlashlightOn,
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
        uniform vec3 uWaterShallow;
        uniform vec3 uWaterDeep;
        uniform vec3 uWaterFoam;
        uniform vec3 uFlashlightPos;
        uniform vec3 uFlashlightDir;
        uniform float uFlashlightOn;
        uniform vec3 uFogNearColor;
        uniform vec3 uFogHorizonColor;
        uniform float uFogDensity;
        uniform float uFogFadeStart;
        uniform float uFogFadeEnd;
        uniform vec3 uCameraPos;
        varying vec2 vUv;
        varying vec3 vWP;
        void main() {
          vec2 p = vWP.xz * 0.85;
          float w1 = sin(p.x * 2.6 + uTime * 0.95 + sin(p.y * 2.1 - uTime * 0.62));
          float w2 = cos(p.y * 3.3 - uTime * 0.82 + cos(p.x * 2.5 + uTime * 0.74));
          float w3 = sin((p.x - p.y) * 5.2 + uTime * 1.18);
          float ripple = (w1 + w2) * 0.34 + w3 * 0.14;
          vec3 n = normalize(vec3(w1 * 0.065 + w3 * 0.025, 1.0, w2 * 0.065 - w3 * 0.025));

          vec3 viewDir = normalize(uCameraPos - vWP);
          float ndv = max(abs(dot(viewDir, n)), 0.0);
          float fresnel = pow(1.0 - ndv, 3.6);

          // Restrained underwater caustic modulation & subtle wet rim along basin edges
          float caustic = smoothstep(0.36, 0.94, ripple * 0.5 + 0.5);
          float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          float edgeMeniscus = (1.0 - smoothstep(0.0, 0.045, edgeDist)) * 0.24;

          // Natural dark depth color + sky/horizon reflection tint (never blown-out white!)
          vec3 baseCol = mix(uWaterDeep, uWaterShallow, clamp(0.35 + caustic * 0.28, 0.0, 1.0));
          vec3 envRefl = mix(uFogHorizonColor * 1.45, uWaterFoam, 0.32);
          vec3 col = mix(baseCol, envRefl, clamp(fresnel * 0.68 + edgeMeniscus, 0.0, 0.78));

          // Soft overhead ambient glint on wave crests
          vec3 halfUp = normalize(viewDir + normalize(vec3(0.12, 1.0, -0.10)));
          float specUp = pow(max(dot(n, halfUp), 0.0), 48.0) * 0.16;
          col += uWaterFoam * specUp;

          // Real dynamic handheld flashlight reflection dancing on water ripples
          if (uFlashlightOn > 0.5) {
            vec3 toFrag = vWP - uFlashlightPos;
            float fDist = length(toFrag);
            vec3 toFragDir = toFrag / max(fDist, 0.001);
            float cone = smoothstep(0.70, 0.94, dot(toFragDir, normalize(uFlashlightDir)));
            float atten = 1.0 / (1.0 + 0.045 * fDist * fDist);
            vec3 halfFlash = normalize(viewDir - toFragDir);
            float flashSpec = pow(max(dot(n, halfFlash), 0.0), 36.0);
            col += vec3(0.75, 0.68, 0.54) * cone * atten * (0.28 + flashSpec * 1.15);
          }

          float dist = length(vWP - uCameraPos);
          float fogF = clamp(
            max(1.0 - exp(-pow(dist * uFogDensity, 1.32)), smoothstep(uFogFadeStart, uFogFadeEnd, dist)),
            0.0,
            1.0
          );
          vec3 fogCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, dist));
          // True water transparency: ~0.28 looking straight down (see basin tile/concrete!), ~0.62 at grazing Fresnel
          float alpha = clamp(0.28 + fresnel * 0.36 + edgeMeniscus * 0.30, 0.24, 0.66);
          gl_FragColor = vec4(mix(col, fogCol, fogF), alpha * (1.0 - fogF * 0.72));
        }
      `,
    });

    // Dark, translucent, realistic cascading waterfall shader (Screen 8 fix: zero bright neon bar!)
    const waterfallMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.sandStreamTimeUniform,
        uWaterShallow: this.waterUniforms.uWaterShallow,
        uWaterFoam: this.waterUniforms.uWaterFoam,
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
        uniform vec3 uWaterShallow;
        uniform vec3 uWaterFoam;
        uniform vec3 uFogNearColor;
        uniform vec3 uFogHorizonColor;
        uniform float uFogDensity;
        uniform float uFogFadeStart;
        uniform float uFogFadeEnd;
        uniform vec3 uCameraPos;
        varying vec2 vUv;
        varying vec3 vWP;
        void main() {
          float edgeX = smoothstep(0.0, 0.20, vUv.x) * (1.0 - smoothstep(0.80, 1.0, vUv.x));
          float edgeY = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.90, 1.0, vUv.y));
          // Layered falling translucent water filaments moving downward (+vUv.y increases upward)
          float flow1 = 0.5 + 0.5 * sin(vUv.x * 34.0 + sin(vUv.y * 10.0 + uTime * 7.5));
          float flow2 = 0.5 + 0.5 * sin(vUv.x * 68.0 - 1.7 + vUv.y * 18.0 + uTime * 11.2);
          float mist = smoothstep(0.28, 0.90, flow1 * 0.55 + flow2 * 0.45);
          // Restrained moody wet-slate water filaments — never bright cyan/white!
          vec3 darkStream = mix(uWaterShallow * 0.55, uFogHorizonColor * 1.15, 0.35);
          vec3 col = mix(darkStream, uWaterFoam * 0.82, mist * 0.52);
          float dist = length(vWP - uCameraPos);
          float fogF = clamp(
            max(1.0 - exp(-pow(dist * uFogDensity, 1.32)), smoothstep(uFogFadeStart, uFogFadeEnd, dist)),
            0.0,
            1.0
          );
          vec3 fogCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(10.0, uFogFadeEnd, dist));
          float alpha = edgeX * edgeY * (0.14 + mist * 0.28);
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(mix(col, fogCol, fogF), alpha * (1.0 - fogF * 0.85));
        }
      `,
    });

    this.sharedAssets = {
      unitBox,
      rootCylinderGeo,
      tendrilGeo,
      driftGeo,
      streamGeo,
      lampBaseGeo,
      lampShadeGeo,
      lampBulbGeo,
      folioGeo,
      pageGeo,
      noteGeo,
      sphereGeo,
      waterPlaneGeo,
      shelfMat,
      desolShelfMat,
      topWoodMat,
      corniceMat,
      concreteTopMat,
      concreteTrimMat,
      ironMat,
      tendrilMat,
      sandDriftMat,
      sandStreamMat,
      brassMat,
      emeraldShadeMat,
      bulbMat,
      folioMat,
      pageMat,
      plaqueMats,
      atriumConcreteMat,
      atriumCeilingMat,
      sluiceConcreteMat,
      stairwellFloorMat,
      poolTileMat,
      stairwellWallMat,
      stairwellFreshWallMat,
      stairwellFreshFloorMat,
      stairwellRawConcreteMat,
      stairwellBurnedWallMat,
      vineFoliageMat,
      rootBarkMat,
      door37Mat,
      glassCyanMat,
      emissiveWarmMat,
      emissiveBlueMat,
      emissiveRedMat,
      monolithSphereMat,
      propAccentMat,
      chalkMats,
      parkourHintAtriumMat,
      parkourHintSluiceMat,
      parkourHintStairwellMat,
      parkourHintArchiveMat,
      waterSurfaceMat,
      waterfallMat,
      // Library zone-specific materials (from generated PNG textures)
      libConcreteBrutalistMat: this.libMaterials?.concreteBrutalistMat ?? concreteTopMat,
      libConcreteCrackedMat: this.libMaterials?.concreteCrackedMat ?? concreteTopMat,
      libConcreteFloorMat: this.libMaterials?.concreteFloorMat ?? concreteTopMat,
      libConcretePillarMat: this.libMaterials?.concretePillarMat ?? concreteTopMat,
      libConcreteStairTreadMat: this.libMaterials?.concreteStairTreadMat ?? concreteTopMat,
      libConcreteCeilingPanelMat: this.libMaterials?.concreteCeilingPanelMat ?? concreteTopMat,
      libConcreteAbyssDarkMat: this.libMaterials?.concreteAbyssDarkMat ?? concreteTopMat,
      libBookshelfWoodMat: this.libMaterials?.bookshelfWoodMat ?? topWoodMat,
      libBookSpinesCloseupMat: this.libMaterials?.bookSpinesCloseupMat ?? folioMat,
      libLibraryBookPagesMat: this.libMaterials?.libraryBookPagesMat ?? pageMat,
      libLibraryReadingTableMat: this.libMaterials?.libraryReadingTableMat ?? topWoodMat,
      libWoodenCrateMat: this.libMaterials?.woodenCrateMat ?? topWoodMat,
      libWoodenDeskMat: this.libMaterials?.woodenDeskMat ?? topWoodMat,
      libWoodenFloorPlanksMat: this.libMaterials?.woodenFloorPlanksMat ?? topWoodMat,
      libMetalHandrailMat: this.libMaterials?.metalHandrailMat ?? ironMat,
      libMetalShelvingFrameMat: this.libMaterials?.metalShelvingFrameMat ?? ironMat,
      libMetalStairRailingMat: this.libMaterials?.metalStairRailingMat ?? ironMat,
      libIndustrialPipeConduitMat: this.libMaterials?.industrialPipeConduitMat ?? ironMat,
      libGlassSkylightMat: this.libMaterials?.glassSkylightMat ?? glassCyanMat,
      libFogMistMat: this.libMaterials?.fogMistMat ?? concreteTopMat,
      libLibraryCarpetMat: this.libMaterials?.libraryCarpetMat ?? topWoodMat,
      libLibraryCarpetPatternMat: this.libMaterials?.libraryCarpetPatternMat ?? topWoodMat,
    };

    this.regionBatcher = new RegionMeshBatcher(this.sharedAssets);
    this.scene.add(this.regionBatcher.rootGroup);
    // В тестовом окружении (Node.js без requestAnimationFrame) перестраиваем все регионы сразу!
    if (typeof requestAnimationFrame === 'undefined') {
      this.regionBatcher.forceFullRebuild = true;
    }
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

    for (let i = 0; i < 3; i++) {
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
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           // Suppress direct specular glare from flashlight / center-screen bounce on matte wood & concrete.
           reflectedLight.directSpecular *= 0.04;
           reflectedLight.indirectSpecular *= 0.14;`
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

  private applyAtmosphericFogShader(mat: THREE.MeshStandardMaterial, suppressMatteSpecular = false): void {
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

      if (suppressMatteSpecular) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           reflectedLight.directSpecular *= 0.04;
           reflectedLight.indirectSpecular *= 0.14;`
        );
      }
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

  private generateChunk(cx: number, cz: number, tier: number, lod = 1): ChunkData {
    return buildChunkData(cx, cz, tier, this.getChunkBuildParams(), lod);
  }

  public updateAroundPlayer(
    playerX: number,
    playerYOrZ: number,
    maybeZ?: number | boolean,
    maybeForce = false,
    playerVx = 0,
    playerVz = 0,
    playerYaw = 0
  ): void {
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
    this.entranceGroup.visible =
      !this.externalRoomActive &&
      this.worldTheme === 'library' &&
      !this.isAlternateAbyssRealm &&
      Math.abs(centerTier) <= 1;

    const cx = Math.floor(playerX / (CHUNK_CELLS * GRID_PITCH));
    const cz = Math.floor(playerZ / (CHUNK_CELLS * GRID_PITCH));

    // Отслеживаем позицию игрока для предсказательной генерации чанков впереди по вектору движения
    const prevCx = this._lastPlayerChunkX ?? cx;
    const prevCz = this._lastPlayerChunkZ ?? cz;
    const moveDX = cx - prevCx;
    const moveDZ = cz - prevCz;
    this._lastPlayerChunkX = cx;
    this._lastPlayerChunkZ = cz;
    // Направление движения/взгляда в мировых координатах (нормализованное)
    const moveLen = Math.hypot(moveDX, moveDZ);
    const moveDirX = moveLen > 0 ? moveDX / moveLen : Math.sin(playerYaw);
    const moveDirZ = moveLen > 0 ? moveDZ / moveLen : Math.cos(playerYaw);
    const lookDirX = moveLen > 0.001 ? moveDirX : Math.sin(playerYaw);
    const lookDirZ = moveLen > 0.001 ? moveDirZ : Math.cos(playerYaw);

    const poolAvailable = this.chunkPool.isAvailable();
    const poolDroppedToFallback = this.lastPoolAvailable && !poolAvailable;
    this.lastPoolAvailable = poolAvailable;

    const centerMoved =
      force ||
      poolDroppedToFallback ||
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
    // Workers всегда используются, даже при force — иначе смена мира (смерть/биом)
    // generaррит все ~195 чанков синхронно и вызывает фриз 2-3 секунды!
    const useWorkerPool = poolAvailable;

    if (centerMoved) {
      this.lastCenterChunkX = cx;
      this.lastCenterChunkZ = cz;
      this.lastCenterTier = centerTier;
      this.pendingChunkQueue.length = 0;
      this.pendingChunkSet.clear();
      if (force) {
        // Новый мир/сеед — сбрасываем все воркеры!
        this.chunkPool.resetGeneration();
      } else if (useWorkerPool) {
        this.chunkPool.pruneOutside(cx, cz, centerTier, unloadRadiusSq);
      }
      const buildParams = this.getChunkBuildParams();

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
            if (isImmediateCore && !force) {
              // Ядро generaррируется синхронно с полной деталью (LOD 1) — нужно сразу для игры!
              this.chunks.set(key, this.generateChunk(ncx, ncz, t, 1));
              this.regionBatcher.markChunkRegionDirty(ncx, ncz, t);
              coreChanged = true;
            } else {
              // Предсказательный приоритет: чанки впереди по вектору движения получают boost
              const forwardDot = dx * lookDirX + dz * lookDirZ;
              const predictiveBias = -Math.max(0, forwardDot) * 6.0;
              const priority = horizDistSq + dt * dt * 3.5 + predictiveBias;
              if (force && isImmediateCore) {
                // При force (смена мира/смерть): ядро через воркеры с LOD 0 (только коллайдеры, мгновенная физика)
                if (useWorkerPool) {
                  this.chunkPool.enqueue(key, ncx, ncz, t, priority, buildParams, 0);
                } else {
                  this.pendingChunkQueue.push({ key, cx: ncx, cz: ncz, tier: t, distSq: priority, lod: 0 });
                  this.pendingChunkSet.add(key);
                }
              } else if (useWorkerPool) {
                this.chunkPool.enqueue(key, ncx, ncz, t, priority, buildParams, 1);
              } else {
                this.pendingChunkQueue.push({ key, cx: ncx, cz: ncz, tier: t, distSq: priority, lod: 1 });
                this.pendingChunkSet.add(key);
              }
            }
          }
        }
      }

      if (useWorkerPool) {
        this.chunkPool.flush();
      } else if (this.pendingChunkQueue.length > 1) {
        // Minecraft-style radial nearest-first order from the player outward
        this.pendingChunkQueue.sort((a, b) => a.distSq - b.distSq);
      }

      // Unload chunks outside the circular hysteresis radius
      for (const [k, ch] of this.chunks) {
        const dx = ch.cx - cx;
        const dz = ch.cz - cz;
        const dt = ch.tier - centerTier;
        if (Math.abs(dt) > 1 || dx * dx + dz * dz > unloadRadiusSq) {
          this.chunks.delete(k);
          this.regionBatcher.markChunkRegionDirty(ch.cx, ch.cz, ch.tier);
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
            if (
              !this.chunks.has(chunkKey) &&
              !this.pendingChunkSet.has(chunkKey) &&
              !this.chunkPool.hasKey(chunkKey)
            ) {
              collection.delete(key);
            }
          }
        }
      } else {
        this.pruneSharedShelfHistory();
      }
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let streamedAny = false;

    // 1) Harvest outer circular chunks generated in parallel across CPU worker cores
    if (!force && this.chunkPool.isAvailable()) {
      const ready = this.chunkPool.drainCompleted(8);
      for (let i = 0; i < ready.length; i++) {
        const ch = ready[i];
        if (this.chunks.has(ch.key)) continue;
        const dx = ch.cx - this.lastCenterChunkX;
        const dz = ch.cz - this.lastCenterChunkZ;
        const dt = ch.tier - this.lastCenterTier;
        if (Math.abs(dt) <= 1 && dx * dx + dz * dz <= unloadRadiusSq) {
          this.chunks.set(ch.key, ch);
          this.regionBatcher.markChunkRegionDirty(ch.cx, ch.cz, ch.tier);
          streamedAny = true;
        }
      }
    }

    // 2) Fallback: drain outer circular rings smoothly within a strict per-frame budget
    //    when Web Workers are unavailable (e.g. Node unit tests)
    if (!force && this.pendingChunkQueue.length > 0 && nowMs - this.lastStreamTickMs >= 10) {
      this.lastStreamTickMs = nowMs;
      const budgetStart = nowMs;
      let built = 0;
      while (built < MAX_CHUNKS_PER_FRAME && this.pendingChunkQueue.length > 0) {
        const next = this.pendingChunkQueue.shift()!;
        this.pendingChunkSet.delete(next.key);
        if (!this.chunks.has(next.key)) {
          this.chunks.set(next.key, this.generateChunk(next.cx, next.cz, next.tier, next.lod ?? 1));
          this.regionBatcher.markChunkRegionDirty(next.cx, next.cz, next.tier);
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

    if (this.instanceBuffersDirty || this.regionBatcher.hasDirtyRegions()) {
      const queueDone = this.getPendingChunkCount() === 0;
      const throttleElapsed = nowMs - this.lastInstanceRebuildMs >= REBUILD_THROTTLE_MS;
      // Перестраиваем регионы порциями по MAX_REGIONS_PER_FRAME за кадр — предотвращает фризы!
      if (force || coreChanged || queueDone || throttleElapsed) {
        this.rebuildDirtyRegions();
        this.lastInstanceRebuildMs = nowMs;
        // instanceBuffersDirty сбрасывается только если больше нет грязных регионов
        if (!this.regionBatcher.hasDirtyRegions()) {
          this.instanceBuffersDirty = false;
        }
      }
    }
  }

  private markCellRegionDirty(cellKey: string): void {
    const parts = cellKey.split(':');
    if (parts.length !== 3) return;
    const tier = Number(parts[0]);
    const gx = Number(parts[1]);
    const gz = Number(parts[2]);
    if (!Number.isFinite(tier) || !Number.isFinite(gx) || !Number.isFinite(gz)) return;
    this.regionBatcher.markChunkRegionDirty(
      Math.floor(gx / CHUNK_CELLS),
      Math.floor(gz / CHUNK_CELLS),
      tier
    );
  }

  private markWorldPosRegionDirty(x: number, y: number, z: number): void {
    const span = CHUNK_CELLS * GRID_PITCH;
    const minCX = Math.floor((x - 2.0) / span);
    const maxCX = Math.floor((x + 2.0) / span);
    const minCZ = Math.floor((z - 2.0) / span);
    const maxCZ = Math.floor((z + 2.0) / span);
    const band = getArchitectureBandAtY(y);
    const tier = getTierIndexAtY(y);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        this.regionBatcher.markChunkRegionDirty(cx, cz, band);
        if (tier !== band) this.regionBatcher.markChunkRegionDirty(cx, cz, tier);
      }
    }
  }

  private markCollapseAreasDirty(areas: readonly CollapseArea[]): void {
    const span = CHUNK_CELLS * GRID_PITCH;
    for (let i = 0; i < areas.length; i++) {
      const area = areas[i];
      const minCX = Math.floor((area.x - COLLAPSE_AREA_RADIUS - GRID_PITCH) / span);
      const maxCX = Math.floor((area.x + COLLAPSE_AREA_RADIUS + GRID_PITCH) / span);
      const minCZ = Math.floor((area.z - COLLAPSE_AREA_RADIUS - GRID_PITCH) / span);
      const maxCZ = Math.floor((area.z + COLLAPSE_AREA_RADIUS + GRID_PITCH) / span);
      for (let tier = area.tier - 2; tier <= area.tier; tier++) {
        for (let cx = minCX; cx <= maxCX; cx++) {
          for (let cz = minCZ; cz <= maxCZ; cz++) {
            this.regionBatcher.markChunkRegionDirty(cx, cz, tier);
          }
        }
      }
    }
  }

  private rebuildDirtyRegions(): void {
    // Не более одной перестройки регионов за кадр — предотвращает накопление работы и фризы!
    // В тестовом режиме (forceFullRebuild) игнорируем ограничение!
    if (!this.regionBatcher.forceFullRebuild && this.rebuildDoneThisFrame) return;
    this.rebuildDoneThisFrame = true;
    this.regionBatcher.rebuildDirtyRegions(
      this.chunks,
      {
        isShelfHidden: (cellKey) =>
          this.tippedShelves.has(cellKey) ||
          this.spentShelfKeys.has(cellKey) ||
          this.isCollapseDestroyedShelf(cellKey),
        isNoteCollected: (noteId) => this.collectedWorldNoteIds.has(noteId),
      },
      this.activeLamps,
      this.activePlaques,
      this.activeAnomalyChambers
    );
  }
  public updatePerFrame(camera: THREE.Camera, time: number, dt = 0.016): number {
    // Сбрасываем флаг перестройки регионов в начале каждого кадра!
    this.rebuildDoneThisFrame = false;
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

    // Allocation-free single pass: select top-K nearest lamp PointLights (8) AND
    // update billboard halos ONLY for nearby visible lamps (< 46m) with addUpdateRange.
    const slots = this.nearestLampSlots;
    const slotCount = slots.length;
    for (let s = 0; s < slotCount; s++) {
      slots[s].lp = null;
      slots[s].idx = -1;
      slots[s].d2 = Infinity;
    }

    const dummy = this.frameDummy;
    const HALO_RANGE_SQ = 46 * 46;
    const MAX_HALOS = this.MAX_VISIBLE_LAMP_HALOS;
    let haloCount = 0;
    let nearestDistSq = Infinity;

    for (let i = 0; i < this.activeLamps.length; i++) {
      const lp = this.activeLamps[i];
      const dx = lp.x - camPos.x;
      const dy = lp.y - camPos.y;
      const dz = lp.z - camPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;

      if (d2 < nearestDistSq) nearestDistSq = d2;

      // Skip halo sprite for ambient / fixture-less lamps so nothing glows in empty mid-air!
      if ((lp.fixture ?? 'desk') === 'desk' && d2 < HALO_RANGE_SQ && haloCount < MAX_HALOS) {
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
        this.lampHaloInst.setMatrixAt(haloCount++, dummy.matrix);
      }

      if (slotCount > 0 && d2 < slots[slotCount - 1].d2) {
        let pos = slotCount - 1;
        while (pos > 0 && d2 < slots[pos - 1].d2) {
          slots[pos].lp = slots[pos - 1].lp;
          slots[pos].idx = slots[pos - 1].idx;
          slots[pos].d2 = slots[pos - 1].d2;
          pos--;
        }
        slots[pos].lp = lp;
        slots[pos].idx = i;
        slots[pos].d2 = d2;
      }
    }

    this.lampHaloInst.count = haloCount;
    if (haloCount > 0) {
      this.lampHaloInst.instanceMatrix.clearUpdateRanges();
      this.lampHaloInst.instanceMatrix.addUpdateRange(0, haloCount * 16);
      this.lampHaloInst.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < this.lampLights.length; i++) {
      const light = this.lampLights[i];
      const slot = slots[i];
      if (slot && slot.lp && slot.d2 < 34 * 34) {
        const lp = slot.lp;
        light.position.set(lp.x, lp.y + 0.34, lp.z);
        light.color.setHex(lp.coldConcrete ? 0xd2d8d2 : 0xe8b878);
        const fade = 1.0 - Math.min(1.0, Math.sqrt(slot.d2) / 34.0);
        let flicker = 0.96 + 0.04 * Math.sin(time * 5.1 + lp.phase);
        if (slot.idx === this.disturbedLampIndex && this.disturbedLampTimer > 0) {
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

    return Number.isFinite(nearestDistSq) ? Math.sqrt(nearestDistSq) : 999;
  }

  private updateAnomalyChambers(camPos: THREE.Vector3, time: number): void {
    const slots = this.nearestAnomalySlots;
    const slotCount = slots.length;
    for (let s = 0; s < slotCount; s++) {
      slots[s].ac = null;
      slots[s].d2 = Infinity;
    }

    for (let i = 0; i < this.activeAnomalyChambers.length; i++) {
      const ac = this.activeAnomalyChambers[i];
      const dx = ac.cx - camPos.x;
      const dy = ac.cy + 2.2 - camPos.y;
      const dz = ac.cz - camPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (slotCount > 0 && d2 < slots[slotCount - 1].d2) {
        let pos = slotCount - 1;
        while (pos > 0 && d2 < slots[pos - 1].d2) {
          slots[pos].ac = slots[pos - 1].ac;
          slots[pos].d2 = slots[pos - 1].d2;
          pos--;
        }
        slots[pos].ac = ac;
        slots[pos].d2 = d2;
      }
    }

    const dummy = this.frameDummy;
    let bookIdx = 0;

    for (let i = 0; i < this.anomalyCoreMeshes.length; i++) {
      const core = this.anomalyCoreMeshes[i];
      const light = this.anomalyLights[i];
      const slot = slots[i];

      if (slot && slot.ac && slot.d2 < 44 * 44) {
        const ac = slot.ac;
        const fade = 1.0 - Math.min(1.0, Math.sqrt(slot.d2) / 44.0);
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
            const rise = ((time * 0.52 + frac * 4.2 + ac.phase) % 4.4);
            const ang = time * 0.4 + b * 1.15;
            const rad = 0.65 + (b % 3) * 0.42;
            dummy.position.set(ac.cx + Math.cos(ang) * rad, ac.cy + 0.45 + rise, ac.cz + Math.sin(ang) * rad);
            dummy.rotation.set(time * 0.7 + b, ang, 0.4);
          } else {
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
      this.anomalyOrbitBooks.instanceMatrix.clearUpdateRanges();
      this.anomalyOrbitBooks.instanceMatrix.addUpdateRange(0, bookIdx * 16);
      this.anomalyOrbitBooks.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Returns screen-space heat-haze distortion around nearby Anomaly Chambers (`upward_ash` / `vortex`).
   */
  // Scratch for anomaly chamber distortion — переиспользуется вместо аллокации нового объекта каждый вызов (GC паузы!)
  private anomalyChamberScratch = { strength: 0, ndcX: 0.5, ndcY: 0.5 };

  public getAnomalyChamberDistortion(camera: THREE.Camera): {
    strength: number;
    ndcX: number;
    ndcY: number;
  } {
    const out = this.anomalyChamberScratch;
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
    if (!bestAC) {
      out.strength = 0;
      out.ndcX = 0.5;
      out.ndcY = 0.5;
      return out;
    }

    const worldPt = this.scratchVecA.set(bestAC.cx, bestAC.cy + 2.2, bestAC.cz);
    const toPt = this.scratchVecB.copy(worldPt).sub(camera.position);
    const dist = Math.max(0.001, toPt.length());
    const fwd = this.scratchVecC;
    camera.getWorldDirection(fwd);
    const dot = toPt.divideScalar(dist).dot(fwd);
    if (dot <= 0.15) {
      out.strength = 0;
      out.ndcX = 0.5;
      out.ndcY = 0.5;
      return out;
    }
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
      out.strength = 0;
      out.ndcX = 0.5;
      out.ndcY = 0.5;
      return out;
    }

    const proj = worldPt.project(camera);
    const prox = 1.0 - Math.min(1.0, dist / 13.0);
    const baseStr = bestAC.kind === 'upward_ash' ? 0.85 : 0.45;
    out.strength = prox * Math.min(1.0, (dot - 0.15) * 1.6) * baseStr;
    out.ndcX = Math.max(0, Math.min(1, proj.x * 0.5 + 0.5));
    out.ndcY = Math.max(0, Math.min(1, proj.y * 0.5 + 0.5));
    return out;
  }

  /** Update persistent collapse damage and the temporary, traversable-around obstruction. */
  public setCollapseState(areas: readonly CollapseArea[], event: Readonly<CollapseEvent> | null): void {
    const blocking = Boolean(event && event.age >= COLLAPSE_WARNING_SECONDS && event.age < COLLAPSE_BLOCK_SECONDS);
    const key = JSON.stringify([areas, blocking ? event?.id : null]);
    if (key === this.collapseGeometryKey) return;
    this.collapseGeometryKey = key;

    // Mark regions affected by BOTH previous and new collapse areas dirty before replacing state
    this.markCollapseAreasDirty(this.collapseAreas);
    this.collapseAreas = areas.map(area => ({ ...area }));
    this.collapseDestroyedCache.clear();
    this.markCollapseAreasDirty(this.collapseAreas);

    this.collapseBlocker = blocking && event ? {
      minX: event.x - 5.0, maxX: event.x + 5.0,
      minZ: event.z - 1.8, maxZ: event.z + 1.8,
      minY: event.y - 0.5, topY: event.y + 2.3, surface: 'concrete',
    } : null;
    this.rebuildDirtyRegions();
  }

  private isCollapseDestroyedShelf(key: string | undefined): boolean {
    if (!key || this.collapseAreas.length === 0) return false;
    const cached = this.collapseDestroyedCache.get(key);
    if (cached !== undefined) return cached;

    const [tier, gx, gz] = key.split(':').map(Number);
    // Cheap spatial check FIRST so architectureCell() is never called for shelves outside collapse radius!
    let inAnyArea = false;
    const wx = gx * GRID_PITCH;
    const wz = gz * GRID_PITCH;
    for (let i = 0; i < this.collapseAreas.length; i++) {
      const area = this.collapseAreas[i];
      if (
        tier <= area.tier &&
        tier >= area.tier - 2 &&
        Math.abs(wx - area.x) < COLLAPSE_AREA_RADIUS &&
        Math.abs(wz - area.z) < COLLAPSE_AREA_RADIUS
      ) {
        inAnyArea = true;
        break;
      }
    }
    const destroyed = inAnyArea && architectureCell(gx, gz, tier, this.worldSeed).shelves.some(s => s.keyed);
    this.collapseDestroyedCache.set(key, destroyed);
    return destroyed;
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
    this.markCellRegionDirty(key);
    this.rebuildDirtyRegions();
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
    this.markCellRegionDirty(key);
    this.rebuildDirtyRegions();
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
    if (this.worldTheme === 'library' && !this.isAlternateAbyssRealm) this.entranceColliders.forEach(addCollider);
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
        this.markCellRegionDirty(key);
        this.onShelfExpired?.(key);
        rebuild = true;
      }
    }
    if (rebuild) this.rebuildDirtyRegions();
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

  public queryNearbyColliders(
    x: number,
    z: number,
    out: AABBCollider[],
    radius = 2.8,
    minY = -Infinity,
    maxY = Infinity
  ): void {
    if (this.externalRoomActive) {
      out.length = 0;
      for (let i = 0; i < this.externalRoomColliders.length; i++) {
        out.push(this.externalRoomColliders[i]);
      }
      return;
    }
    if (this.trialStage) {
      this.trialStage.queryColliders(x, z, out, radius);
      return;
    }
    out.length = 0;
    const filterY = minY > -Infinity || maxY < Infinity;

    if (this.worldTheme === 'library' && !this.isAlternateAbyssRealm) {
      for (let i = 0; i < this.entranceColliders.length; i++) {
        const c = this.entranceColliders[i];
        if (filterY && (c.topY < minY || c.minY > maxY)) continue;
        if (
          x + radius + 0.7 >= c.minX &&
          x - radius - 0.7 <= c.maxX &&
          z + radius + 0.7 >= c.minZ &&
          z - radius - 0.7 <= c.maxZ
        ) {
          out.push(c);
        }
      }
      if (!this.wakeupRoomAttached && this.libraryClosedDoorCollider) {
        const c = this.libraryClosedDoorCollider;
        if (
          (!filterY || (c.topY >= minY && c.minY <= maxY)) &&
          x + radius + 0.5 >= c.minX &&
          x - radius - 0.5 <= c.maxX &&
          z + radius + 0.5 >= c.minZ &&
          z - radius - 0.5 <= c.maxZ
        ) {
          out.push(c);
        }
      }
    }

    // Include physically attached dynamic colliders (SovietWakeupRoom behind z=5.20 & closed elevator doors)
    for (let i = 0; i < this.attachedDynamicColliders.length; i++) {
      const c = this.attachedDynamicColliders[i];
      if (filterY && (c.topY < minY || c.minY > maxY)) continue;
      if (
        x + radius + 0.6 >= c.minX &&
        x - radius - 0.6 <= c.maxX &&
        z + radius + 0.6 >= c.minZ &&
        z - radius - 0.6 <= c.maxZ
      ) {
        out.push(c);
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
          if (filterY && (chunk.colliderMaxY < minY || chunk.colliderMinY > maxY)) continue;
          for (let i = 0; i < chunk.colliders.length; i++) {
            const c = chunk.colliders[i];
            if (filterY && (c.topY < minY || c.minY > maxY)) continue;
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
    if (
      this.collapseBlocker &&
      (!filterY || (this.collapseBlocker.topY >= minY && this.collapseBlocker.minY <= maxY)) &&
      x + radius >= this.collapseBlocker.minX &&
      x - radius <= this.collapseBlocker.maxX &&
      z + radius >= this.collapseBlocker.minZ &&
      z - radius <= this.collapseBlocker.maxZ
    ) {
      out.push(this.collapseBlocker);
    }
    for (const shelf of this.tippedShelves.values()) {
      for (const c of shelf.boxes) {
        if (filterY && (c.topY < minY || c.minY > maxY)) continue;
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
    this.markWorldPosRegionDirty(pq.x, pq.y, pq.z);
    this.rebuildDirtyRegions();
    return true;
  }

  public getCollectedNotesCount(): number {
    return this.discoveredLoreIndices.length;
  }

  public getTotalLoreNotesCount(): number {
    return PLAQUE_INSCRIPTIONS.length;
  }

  /**
   * Samples real surrounding architectural boxes (shelves, columns, walls, stairs, props)
   * within `radius` around `(cx, floorY, cz)` so the Recursion Anomaly can build an accurate,
   * seamless 3D miniature replica of the immediate room right on the floor!
   */
  public sampleMiniatureGeometry(
    cx: number,
    floorY: number,
    cz: number,
    radius = 12.0,
    maxParts = 160
  ): Array<{
    dx: number;
    dy: number;
    dz: number;
    sx: number;
    sy: number;
    sz: number;
    rotY: number;
    colorHex: number;
  }> {
    const out: Array<{
      dx: number;
      dy: number;
      dz: number;
      sx: number;
      sy: number;
      sz: number;
      rotY: number;
      colorHex: number;
    }> = [];
    const r2 = radius * radius;
    const theme = this.worldTheme;
    const defaultWallColor =
      theme === 'atrium'
        ? 0xa29c90
        : theme === 'sluice'
          ? 0x5c686a
          : theme === 'stairwell'
            ? this.stairwellVariant === 'fresh_renovated'
              ? 0xb8beb6
              : this.stairwellVariant === 'burned_emergency'
                ? 0x544842
                : this.stairwellVariant === 'unfinished_concrete'
                  ? 0x7a7e82
                  : 0x627364
            : 0x6b4d33;

    const kindColor = (kind: string, override?: number): number => {
      if (override !== undefined) return override;
      if (kind === 'atrium_concrete' || kind === 'atrium_ceiling') return 0xaba598;
      if (kind === 'sluice_concrete') return 0x586669;
      if (kind === 'pool_tile') return 0x3b8a99;
      if (kind === 'stairwell_fresh_wall' || kind === 'stairwell_fresh_floor') return 0xbec2ba;
      if (kind === 'stairwell_burned_wall') return 0x4f443e;
      if (kind === 'stairwell_raw_concrete') return 0x7b8085;
      if (kind === 'stairwell_wall') return 0x58705c;
      if (kind === 'stairwell_floor') return 0x6f7470;
      if (kind === 'root_bark') return 0x4a3828;
      if (kind === 'emissive_warm') return 0xf2cf8a;
      if (kind === 'emissive_blue') return 0x6ea8c9;
      if (kind === 'emissive_red') return 0xd44b3c;
      return defaultWallColor;
    };

    const chunkSpan = CHUNK_CELLS * GRID_PITCH;
    for (const ch of this.chunks.values()) {
      const chCenterX = (ch.cx + 0.5) * chunkSpan;
      const chCenterZ = (ch.cz + 0.5) * chunkSpan;
      if (Math.abs(chCenterX - cx) > radius + chunkSpan || Math.abs(chCenterZ - cz) > radius + chunkSpan) {
        continue;
      }

      // 1. Archive bookshelves & structural cores (skip flat floor slabs)
      for (let i = 0; i < ch.shelfBoxes.length && out.length < maxParts; i++) {
        const sh = ch.shelfBoxes[i];
        if (sh.slab && sh.sy < 0.85) continue;
        const dx = sh.x - cx;
        const dz = sh.z - cz;
        if (dx * dx + dz * dz > r2) continue;
        const relBot = sh.y - sh.sy * 0.5 - floorY;
        const relTop = sh.y + sh.sy * 0.5 - floorY;
        if (relBot > 3.6 || relTop < -0.5) continue;
        const cBot = Math.max(0.0, relBot);
        const cTop = Math.min(4.8, relTop);
        const effSy = cTop - cBot;
        if (effSy < 0.08) continue;
        out.push({
          dx,
          dy: (cBot + cTop) * 0.5,
          dz,
          sx: Math.min(sh.sx, 8.5),
          sy: effSy,
          sz: Math.min(sh.sz, 8.5),
          rotY: 0,
          colorHex: sh.isConcrete ? 0x6c6860 : 0x6b4b31,
        });
      }

      // 2. Landmark architectural parts (walls, stairs, columns, roots, props — skip flat ceilings/floor slabs)
      if (ch.landmarkParts) {
        for (let i = 0; i < ch.landmarkParts.length && out.length < maxParts; i++) {
          const lp = ch.landmarkParts[i];
          if (lp.kind.startsWith('parkour_hint_') || lp.kind.startsWith('chalk_')) continue;
          const dx = lp.x - cx;
          const dz = lp.z - cz;
          if (dx * dx + dz * dz > r2) continue;
          const relBottom = lp.y - lp.sy * 0.5 - floorY;
          const relTop = lp.y + lp.sy * 0.5 - floorY;
          if (relBottom > 3.6 || relTop < -0.6) continue;
          if (lp.sx > 12 && lp.sz > 12 && lp.sy < 0.9) continue;
          const clampedTop = Math.min(4.8, relTop);
          const clampedBot = Math.max(0.0, relBottom);
          const effSy = clampedTop - clampedBot;
          if (effSy < 0.08) continue;
          out.push({
            dx,
            dy: (clampedBot + clampedTop) * 0.5,
            dz,
            sx: Math.min(lp.sx, 9.0),
            sy: effSy,
            sz: Math.min(lp.sz, 9.0),
            rotY: lp.rotY ?? 0,
            colorHex: kindColor(lp.kind, lp.color),
          });
        }
      }

      // 3. Elevated bridge decks / walkways
      for (let i = 0; i < ch.bridgeParts.length && out.length < maxParts; i++) {
        const bp = ch.bridgeParts[i];
        const dx = bp.x - cx;
        const dz = bp.z - cz;
        if (dx * dx + dz * dz > r2) continue;
        const dy = bp.y - floorY;
        if (dy < 0.25 || dy > 4.6) continue;
        out.push({
          dx,
          dy,
          dz,
          sx: Math.min(bp.sx, 8.5),
          sy: Math.min(bp.sy, 4.4),
          sz: Math.min(bp.sz, 8.5),
          rotY: 0,
          colorHex: defaultWallColor,
        });
      }
    }

    return out;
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

  /** Collects all unique thematic 3D biome anomalies across currently loaded chunks. */
  public getLoadedBiomeAnomalies(): BiomeAnomalySpec[] {
    const out: BiomeAnomalySpec[] = [];
    for (const ch of this.chunks.values()) {
      if (ch.biomeAnomalies && ch.biomeAnomalies.length > 0) {
        for (let i = 0; i < ch.biomeAnomalies.length; i++) {
          out.push(ch.biomeAnomalies[i]);
        }
      }
    }
    return out;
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
