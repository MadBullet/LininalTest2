import * as THREE from 'three';
import type {
  AnomalyChamberInstance,
  ChunkData,
  LampInstance,
  PlaqueInstance,
} from './ChunkBuilder';
import type {
  BiomeTransitionAnchor,
  ElevatorAnchor,
  LandmarkAnchor,
  LandmarkPartKind,
  PortalDoorAnchor,
  WaterVolume,
} from './GigastructureLandmarks';

export const REGION_CHUNKS = 2;

export function getRegionCoords(cx: number, cz: number, tier: number): [number, number, number] {
  return [Math.floor(cx / REGION_CHUNKS), Math.floor(cz / REGION_CHUNKS), tier];
}

export function getRegionKey(cx: number, cz: number, tier: number): string {
  return `${Math.floor(cx / REGION_CHUNKS)},${Math.floor(cz / REGION_CHUNKS)},${tier}`;
}

export interface RegionSharedAssets {
  unitBox: THREE.BoxGeometry;
  rootCylinderGeo: THREE.CylinderGeometry;
  tendrilGeo: THREE.CylinderGeometry;
  driftGeo: THREE.ConeGeometry;
  streamGeo: THREE.PlaneGeometry;
  lampBaseGeo: THREE.CylinderGeometry;
  lampShadeGeo: THREE.CylinderGeometry;
  lampBulbGeo: THREE.SphereGeometry;
  folioGeo: THREE.BoxGeometry;
  pageGeo: THREE.PlaneGeometry;
  noteGeo: THREE.PlaneGeometry;
  sphereGeo: THREE.SphereGeometry;
  waterPlaneGeo: THREE.PlaneGeometry;

  shelfMat: THREE.MeshStandardMaterial;
  desolShelfMat: THREE.MeshStandardMaterial;
  topWoodMat: THREE.MeshStandardMaterial;
  corniceMat: THREE.MeshStandardMaterial;
  concreteTopMat: THREE.MeshStandardMaterial;
  concreteTrimMat: THREE.MeshStandardMaterial;
  ironMat: THREE.MeshStandardMaterial;
  tendrilMat: THREE.MeshStandardMaterial;
  sandDriftMat: THREE.MeshStandardMaterial;
  sandStreamMat: THREE.ShaderMaterial;
  brassMat: THREE.MeshStandardMaterial;
  emeraldShadeMat: THREE.MeshStandardMaterial;
  bulbMat: THREE.MeshBasicMaterial;
  folioMat: THREE.MeshStandardMaterial;
  pageMat: THREE.MeshStandardMaterial;
  plaqueMats: THREE.MeshStandardMaterial[];

  // v1.2 / v1.3 Gigastructure landmark & water materials (all shared across regions)
  atriumConcreteMat: THREE.MeshStandardMaterial;
  atriumCeilingMat: THREE.MeshStandardMaterial;
  sluiceConcreteMat: THREE.MeshStandardMaterial;
  stairwellFloorMat: THREE.MeshStandardMaterial;
  poolTileMat: THREE.MeshStandardMaterial;
  stairwellWallMat: THREE.MeshStandardMaterial;
  stairwellFreshWallMat: THREE.MeshStandardMaterial;
  stairwellFreshFloorMat: THREE.MeshStandardMaterial;
  stairwellRawConcreteMat: THREE.MeshStandardMaterial;
  stairwellBurnedWallMat: THREE.MeshStandardMaterial;
  vineFoliageMat: THREE.MeshStandardMaterial;
  rootBarkMat: THREE.MeshStandardMaterial;
  door37Mat: THREE.MeshStandardMaterial;
  glassCyanMat: THREE.MeshStandardMaterial;
  emissiveWarmMat: THREE.MeshBasicMaterial;
  emissiveBlueMat: THREE.MeshBasicMaterial;
  emissiveRedMat: THREE.MeshBasicMaterial;
  monolithSphereMat: THREE.MeshStandardMaterial;
  propAccentMat: THREE.MeshStandardMaterial;

  // === Library zone-specific materials (from generated PNG textures) ===
  libConcreteBrutalistMat: THREE.MeshStandardMaterial;
  libConcreteCrackedMat: THREE.MeshStandardMaterial;
  libConcreteFloorMat: THREE.MeshStandardMaterial;
  libConcretePillarMat: THREE.MeshStandardMaterial;
  libConcreteStairTreadMat: THREE.MeshStandardMaterial;
  libConcreteCeilingPanelMat: THREE.MeshStandardMaterial;
  libConcreteAbyssDarkMat: THREE.MeshStandardMaterial;
  libBookshelfWoodMat: THREE.MeshStandardMaterial;
  libBookSpinesCloseupMat: THREE.MeshStandardMaterial;
  libLibraryBookPagesMat: THREE.MeshStandardMaterial;
  libLibraryReadingTableMat: THREE.MeshStandardMaterial;
  libWoodenCrateMat: THREE.MeshStandardMaterial;
  libWoodenDeskMat: THREE.MeshStandardMaterial;
  libWoodenFloorPlanksMat: THREE.MeshStandardMaterial;
  libMetalHandrailMat: THREE.MeshStandardMaterial;
  libMetalShelvingFrameMat: THREE.MeshStandardMaterial;
  libMetalStairRailingMat: THREE.MeshStandardMaterial;
  libIndustrialPipeConduitMat: THREE.MeshStandardMaterial;
  libGlassSkylightMat: THREE.MeshStandardMaterial;
  libFogMistMat: THREE.MeshStandardMaterial;
  libLibraryCarpetMat: THREE.MeshStandardMaterial;
  libLibraryCarpetPatternMat: THREE.MeshStandardMaterial;

  chalkMats: THREE.MeshBasicMaterial[];
  parkourHintAtriumMat: THREE.MeshBasicMaterial;
  parkourHintSluiceMat: THREE.MeshBasicMaterial;
  parkourHintStairwellMat: THREE.MeshBasicMaterial;
  parkourHintArchiveMat: THREE.MeshBasicMaterial;
  waterSurfaceMat: THREE.ShaderMaterial;
  waterfallMat: THREE.ShaderMaterial;
}

export interface RegionRenderTotals {
  shelfBody: number;
  shelfTopCap: number;
  shelfCornice: number;
  shelfPilaster: number;
  desolShelfBody: number;
  desolTopCap: number;
  desolCornice: number;
  desolPilaster: number;
  woodSlab: number;
  concreteSlab: number;
  bridgeParts: number;
  bridgeSupports: number;
  rootTendril: number;
  sandDrift: number;
  sandStream: number;
  lampBase: number;
  folio: number;
  page: number;
  plaque: number;
  landmarks: number;
  waters: number;
}

export interface RegionBuildFilters {
  isShelfHidden: (cellKey: string) => boolean;
  isNoteCollected: (noteId: string) => boolean;
}

interface RegionBucket {
  key: string;
  rx: number;
  rz: number;
  tier: number;
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
  ownedGeometries: THREE.BufferGeometry[];
  boundingSphere: THREE.Sphere;
  totals: RegionRenderTotals;
  lamps: LampInstance[];
  plaques: PlaqueInstance[];
  anomalyChambers: AnomalyChamberInstance[];
  landmarkAnchors: LandmarkAnchor[];
  waterVolumes: WaterVolume[];
  portalDoors: PortalDoorAnchor[];
  elevators: ElevatorAnchor[];
  biomeTransitions: BiomeTransitionAnchor[];
}

const FOLIO_PALETTE = [
  new THREE.Color('#3b1815'),
  new THREE.Color('#1c2633'),
  new THREE.Color('#42301b'),
  new THREE.Color('#232e20'),
  new THREE.Color('#4f3e29'),
  new THREE.Color('#291f24'),
  new THREE.Color('#6b665b'),
  new THREE.Color('#807868'),
  new THREE.Color('#5a1e18'),
  new THREE.Color('#6e5529'),
];
const EMERALD_SHADE_COLOR = new THREE.Color('#194d30');
const CONCRETE_SHADE_COLOR = new THREE.Color('#5a625e');

function emptyTotals(): RegionRenderTotals {
  return {
    shelfBody: 0,
    shelfTopCap: 0,
    shelfCornice: 0,
    shelfPilaster: 0,
    desolShelfBody: 0,
    desolTopCap: 0,
    desolCornice: 0,
    desolPilaster: 0,
    woodSlab: 0,
    concreteSlab: 0,
    bridgeParts: 0,
    bridgeSupports: 0,
    rootTendril: 0,
    sandDrift: 0,
    sandStream: 0,
    lampBase: 0,
    folio: 0,
    page: 0,
    plaque: 0,
    landmarks: 0,
    waters: 0,
  };
}

/**
 * Shares base vertex attributes (position/normal/uv/index) by reference with the
 * shared unit BoxGeometry while attaching a dedicated per-region InstancedBufferAttribute
 * (`aInstanceMeta`) so shelf metadata never collides across regions and vertex data is
 * never duplicated.
 */
function createInstancedMetaGeometry(
  sharedUnitBox: THREE.BoxGeometry,
  metaArray: Float32Array
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(sharedUnitBox.getIndex());
  for (const attrName of Object.keys(sharedUnitBox.attributes)) {
    geo.setAttribute(attrName, sharedUnitBox.attributes[attrName]);
  }
  geo.setAttribute('aInstanceMeta', new THREE.InstancedBufferAttribute(metaArray, 4));
  return geo;
}

/**
 * Spatial 2×2-chunk × 1-tier mesh batcher.
 *
 * Replaces giant world-wide non-culled InstancedMeshes with compact per-region
 * InstancedMeshes sized strictly to actual instance counts, each carrying a tight
 * world-space boundingSphere and `frustumCulled = true`.
 *
 * Benefits:
 * - True GPU Frustum Culling in the main camera, SpotLight shadow pass, and CubeCamera reflections.
 * - Incremental updates: streaming a chunk or tipping a shelf rebuilds ONLY its 2×2 region (~1–2% of the world).
 * - Dramatic RAM/VRAM reduction: allocates only used instances instead of ~700k preallocated global slots.
 * - Zero impact on co-op or world mechanics: gameplay/networking continue operating on full 360° ChunkData.
 */
export class RegionMeshBatcher {
  public readonly rootGroup = new THREE.Group();
  private readonly regions = new Map<string, RegionBucket>();
  private readonly dirtyRegions = new Set<string>();
  private readonly dummy = new THREE.Object3D();
  private readonly scratchBox = new THREE.Box3();
  private readonly scratchPoint = new THREE.Vector3();
  // Очередь групп регионов, которым требуется прекомпиляция шейдеров (чтобы избежать фризов при первом рендере!)
  private readonly pendingShaderCompile: THREE.Group[] = [];
  // Сколько групп компилировать за один кадр — предотвращает большой единовременный фриз!
  public static readonly MAX_SHADER_COMPILE_PER_FRAME = 1;
  // Scratch-объект итогов — переиспользуется вместо emptyTotals() каждый вызов (GC паузы!)
  private readonly scratchTotals: RegionRenderTotals = {
    shelfBody: 0,
    shelfTopCap: 0,
    shelfCornice: 0,
    shelfPilaster: 0,
    desolShelfBody: 0,
    desolTopCap: 0,
    desolCornice: 0,
    desolPilaster: 0,
    woodSlab: 0,
    concreteSlab: 0,
    bridgeParts: 0,
    bridgeSupports: 0,
    rootTendril: 0,
    sandDrift: 0,
    sandStream: 0,
    lampBase: 0,
    folio: 0,
    page: 0,
    plaque: 0,
    landmarks: 0,
    waters: 0,
  };
  private resetTotals(out: RegionRenderTotals): void {
    out.shelfBody = 0;
    out.shelfTopCap = 0;
    out.shelfCornice = 0;
    out.shelfPilaster = 0;
    out.desolShelfBody = 0;
    out.desolTopCap = 0;
    out.desolCornice = 0;
    out.desolPilaster = 0;
    out.woodSlab = 0;
    out.concreteSlab = 0;
    out.bridgeParts = 0;
    out.bridgeSupports = 0;
    out.rootTendril = 0;
    out.sandDrift = 0;
    out.sandStream = 0;
    out.lampBase = 0;
    out.folio = 0;
    out.page = 0;
    out.plaque = 0;
    out.landmarks = 0;
    out.waters = 0;
  }
  // Второй scratch для накопления итогов по всем регионам в rebuildDirtyRegions
  // (buildRegionBucket использует scratchTotals, они не пересекаются по времени!)
  private readonly regionTotalsScratch: RegionRenderTotals = {
    shelfBody: 0,
    shelfTopCap: 0,
    shelfCornice: 0,
    shelfPilaster: 0,
    desolShelfBody: 0,
    desolTopCap: 0,
    desolCornice: 0,
    desolPilaster: 0,
    woodSlab: 0,
    concreteSlab: 0,
    bridgeParts: 0,
    bridgeSupports: 0,
    rootTendril: 0,
    sandDrift: 0,
    sandStream: 0,
    lampBase: 0,
    folio: 0,
    page: 0,
    plaque: 0,
    landmarks: 0,
    waters: 0,
  };

  constructor(private readonly assets: RegionSharedAssets) {
    this.rootGroup.name = 'WorldRegionsRoot';
  }

  public markRegionDirty(regionKey: string): void {
    this.dirtyRegions.add(regionKey);
  }

  public markChunkRegionDirty(cx: number, cz: number, tier: number): void {
    this.dirtyRegions.add(getRegionKey(cx, cz, tier));
  }

  public markAllLoadedRegionsDirty(chunks: Iterable<ChunkData>): void {
    for (const key of this.regions.keys()) {
      this.dirtyRegions.add(key);
    }
    for (const ch of chunks) {
      this.dirtyRegions.add(getRegionKey(ch.cx, ch.cz, ch.tier));
    }
  }

  public hasDirtyRegions(): boolean {
    return this.dirtyRegions.size > 0;
  }

  public getRegionCount(): number {
    return this.regions.size;
  }

  /**
   * Прекомпилирует шейдеры для ограниченного количества групп регионов за один кадр.
   * Вызывается из анимационного цикла, чтобы первый рендер нового региона не verursacht фриз.
   * Возвращает true, если в очереди ещё есть нескомпилированные группы.
   */
  public compileShaders(renderer: THREE.WebGLRenderer, camera: THREE.Camera, maxPerFrame = RegionMeshBatcher.MAX_SHADER_COMPILE_PER_FRAME): boolean {
    let compiled = 0;
    while (this.pendingShaderCompile.length > 0 && compiled < maxPerFrame) {
      const group = this.pendingShaderCompile.shift()!;
      try {
        renderer.compile(group, camera);
      } catch {
        // Игнорируем ошибки компиляции отдельных шейдеров — игра продолжится без них.
      }
      compiled++;
    }
    return this.pendingShaderCompile.length > 0;
  }

  public getRegionMeshes(): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.meshes.length; i++) {
        out.push(bucket.meshes[i]);
      }
    }
    return out;
  }

  public getRenderTotals(): RegionRenderTotals {
    const sum = this.regionTotalsScratch;
    this.resetTotals(sum);
    for (const bucket of this.regions.values()) {
      const t = bucket.totals;
      sum.shelfBody += t.shelfBody;
      sum.shelfTopCap += t.shelfTopCap;
      sum.shelfCornice += t.shelfCornice;
      sum.shelfPilaster += t.shelfPilaster;
      sum.desolShelfBody += t.desolShelfBody;
      sum.desolTopCap += t.desolTopCap;
      sum.desolCornice += t.desolCornice;
      sum.desolPilaster += t.desolPilaster;
      sum.woodSlab += t.woodSlab;
      sum.concreteSlab += t.concreteSlab;
      sum.bridgeParts += t.bridgeParts;
      sum.bridgeSupports += t.bridgeSupports;
      sum.rootTendril += t.rootTendril;
      sum.sandDrift += t.sandDrift;
      sum.sandStream += t.sandStream;
      sum.lampBase += t.lampBase;
      sum.folio += t.folio;
      sum.page += t.page;
      sum.plaque += t.plaque;
      sum.landmarks += t.landmarks;
      sum.waters += t.waters;
    }
    return sum;
  }

  public getAllLandmarkAnchors(): LandmarkAnchor[] {
    const out: LandmarkAnchor[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.landmarkAnchors.length; i++) {
        out.push(bucket.landmarkAnchors[i]);
      }
    }
    return out;
  }

  public getAllWaterVolumes(): WaterVolume[] {
    const out: WaterVolume[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.waterVolumes.length; i++) {
        out.push(bucket.waterVolumes[i]);
      }
    }
    return out;
  }

  public getAllPortalDoors(): PortalDoorAnchor[] {
    const out: PortalDoorAnchor[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.portalDoors.length; i++) {
        out.push(bucket.portalDoors[i]);
      }
    }
    return out;
  }

  public getAllElevators(): ElevatorAnchor[] {
    const out: ElevatorAnchor[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.elevators.length; i++) {
        out.push(bucket.elevators[i]);
      }
    }
    return out;
  }

  public getAllBiomeTransitions(): BiomeTransitionAnchor[] {
    const out: BiomeTransitionAnchor[] = [];
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.biomeTransitions.length; i++) {
        out.push(bucket.biomeTransitions[i]);
      }
    }
    return out;
  }

  /**
   * Rebuilds only regions marked dirty since the last call, disposing empty regions
   * cleanly and returning refreshed world-wide interactive lists (lamps, notes, anomalies).
   */
  // Максимум регионов, перестраиваемых за один кадр — предотвращает фризы при массовой подгрузке чанков!
  public static readonly MAX_REGIONS_PER_FRAME = 2;
  // Бюджет времени на перестройку регионов за кадр (мс) — после достижения выходим, остальное пойдёт в следующий кадр!
  public static readonly REBUILD_FRAME_BUDGET_MS = 4.0;
  // Принудительная полная перестройка всех регионов за один кадр (используется в тестах и при смене мира)
  public forceFullRebuild = false;

  public rebuildDirtyRegions(
    chunks: Map<string, ChunkData>,
    filters: RegionBuildFilters,
    outLamps: LampInstance[],
    outPlaques: PlaqueInstance[],
    outAnomalies: AnomalyChamberInstance[]
  ): boolean {
    if (this.dirtyRegions.size === 0) return false;

    const toRebuild = Array.from(this.dirtyRegions);
    // Оставляем необработанные регионы в dirtyRegions на следующий кадр!
    this.dirtyRegions.clear();

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const budgetEnd = nowMs + RegionMeshBatcher.REBUILD_FRAME_BUDGET_MS;
    let rebuilt = 0;
    // В тестах и при forced перестройке — обрабатываем все регионы сразу!
    const maxRegions = this.forceFullRebuild ? toRebuild.length : RegionMeshBatcher.MAX_REGIONS_PER_FRAME;

    // Group chunks belonging only to the dirty regions (fast O(dirty) lookup via 2x2 coordinates)
    for (let r = 0; r < toRebuild.length && rebuilt < maxRegions; r++) {
      const regionKey = toRebuild[r];
      const parts = regionKey.split(',');
      const rx = Number(parts[0]);
      const rz = Number(parts[1]);
      const tier = Number(parts[2]);

      const regionChunks: ChunkData[] = [];
      const baseCX = rx * REGION_CHUNKS;
      const baseCZ = rz * REGION_CHUNKS;
      for (let lx = 0; lx < REGION_CHUNKS; lx++) {
        for (let lz = 0; lz < REGION_CHUNKS; lz++) {
          const ch = chunks.get(`${baseCX + lx},${baseCZ + lz},${tier}`);
          if (ch) regionChunks.push(ch);
        }
      }

      this.disposeRegion(regionKey);
      if (regionChunks.length > 0) {
        const bucket = this.buildRegionBucket(regionKey, rx, rz, tier, regionChunks, filters);
        this.regions.set(regionKey, bucket);
        this.rootGroup.add(bucket.group);
        // Ставим группу в очередь на прекомпиляцию шейдеров — первый рендер не должен powodować фриза!
        this.pendingShaderCompile.push(bucket.group);
      }
      rebuilt++;

      // Проверяем бюджет времени — если превышен, останавливаемся и оставляем остаток на следующий кадр!
      // В forceFullRebuild режиме (тесты) игнорируем бюджет — перестраиваем все сразу!
      if (!this.forceFullRebuild) {
        const elapsedMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (elapsedMs >= budgetEnd) break;
      }
    }

    // Возвращаем необработанные регионы обратно в dirtyRegions!
    for (let r = rebuilt; r < toRebuild.length; r++) {
      this.dirtyRegions.add(toRebuild[r]);
    }

    // Refresh compact flat lists of interactive objects from all active regions
    outLamps.length = 0;
    outPlaques.length = 0;
    outAnomalies.length = 0;
    for (const bucket of this.regions.values()) {
      for (let i = 0; i < bucket.lamps.length; i++) outLamps.push(bucket.lamps[i]);
      for (let i = 0; i < bucket.plaques.length; i++) outPlaques.push(bucket.plaques[i]);
      for (let i = 0; i < bucket.anomalyChambers.length; i++) outAnomalies.push(bucket.anomalyChambers[i]);
    }
    return true;
  }

  public clearAll(): void {
    for (const key of Array.from(this.regions.keys())) {
      this.disposeRegion(key);
    }
    this.dirtyRegions.clear();
  }

  public dispose(): void {
    this.clearAll();
  }

  private disposeRegion(regionKey: string): void {
    const prev = this.regions.get(regionKey);
    if (!prev) return;
    this.rootGroup.remove(prev.group);
    for (let i = 0; i < prev.meshes.length; i++) {
      prev.meshes[i].dispose();
    }
    for (let i = 0; i < prev.ownedGeometries.length; i++) {
      // Detach shared attributes before disposing owned aInstanceMeta wrapper geometry
      const g = prev.ownedGeometries[i];
      g.setIndex(null);
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'aInstanceMeta') {
          g.deleteAttribute(name);
        }
      }
      g.dispose();
    }
    this.regions.delete(regionKey);
  }

  private buildRegionBucket(
    key: string,
    rx: number,
    rz: number,
    tier: number,
    regionChunks: ChunkData[],
    filters: RegionBuildFilters
  ): RegionBucket {
    // Pass 1: count exact visible instances per category & compute tight world bounds
    const totals = this.scratchTotals;
    this.resetTotals(totals);
    const plateCounts = new Array<number>(this.assets.plaqueMats.length).fill(0);
    const lamps: LampInstance[] = [];
    const plaques: PlaqueInstance[] = [];
    const anomalyChambers: AnomalyChamberInstance[] = [];
    const landmarkAnchors: LandmarkAnchor[] = [];
    const waterVolumes: WaterVolume[] = [];
    const portalDoors: PortalDoorAnchor[] = [];
    const elevators: ElevatorAnchor[] = [];
    const biomeTransitions: BiomeTransitionAnchor[] = [];

    const landmarkCounts: Record<LandmarkPartKind, number> = {
      concrete: 0,
      atrium_concrete: 0,
      atrium_ceiling: 0,
      sluice_concrete: 0,
      stairwell_floor: 0,
      pool_tile: 0,
      stairwell_wall: 0,
      stairwell_fresh_wall: 0,
      stairwell_fresh_floor: 0,
      stairwell_raw_concrete: 0,
      stairwell_burned_wall: 0,
      vine_foliage: 0,
      root_bark: 0,
      door_37: 0,
      glass_cyan: 0,
      emissive_warm: 0,
      emissive_blue: 0,
      emissive_red: 0,
      monolith_sphere: 0,
      prop_accent: 0,
      chalk_0: 0,
      chalk_1: 0,
      parkour_hint_atrium: 0,
      parkour_hint_sluice: 0,
      parkour_hint_stairwell: 0,
      parkour_hint_archive: 0,
      parkour_hint_library: 0,
      library_concrete: 0,
      library_wood: 0,
      library_books: 0,
      library_glass: 0,
      library_teleport: 0,
      lib_concrete_brutalist: 0,
      lib_concrete_cracked: 0,
      lib_concrete_floor: 0,
      lib_concrete_pillar: 0,
      lib_concrete_stair_tread: 0,
      lib_concrete_ceiling_panel: 0,
      lib_concrete_abyss_dark: 0,
      lib_bookshelf_wood: 0,
      lib_book_spines_closeup: 0,
      lib_library_book_pages: 0,
      lib_library_reading_table: 0,
      lib_wooden_crate: 0,
      lib_wooden_desk: 0,
      lib_wooden_floor_planks: 0,
      lib_metal_handrail: 0,
      lib_metal_shelving_frame: 0,
      lib_metal_stair_railing: 0,
      lib_industrial_pipe_conduit: 0,
      lib_glass_skylight: 0,
      lib_fog_mist: 0,
      lib_library_carpet: 0,
      lib_library_carpet_pattern: 0,
    };
    let waterSurfaceCount = 0;
    let waterfallCount = 0;

    const box = this.scratchBox;
    const pt = this.scratchPoint;
    box.makeEmpty();
    const expandBox = (x: number, y: number, z: number, hx: number, hy: number, hz: number) => {
      pt.set(x - hx, y - hy, z - hz);
      box.expandByPoint(pt);
      pt.set(x + hx, y + hy, z + hz);
      box.expandByPoint(pt);
    };

    for (let ci = 0; ci < regionChunks.length; ci++) {
      const ch = regionChunks[ci];
      for (let i = 0; i < ch.anomalyChambers.length; i++) {
        anomalyChambers.push(ch.anomalyChambers[i]);
      }

      totals.bridgeSupports += ch.bridgeSupports.length;
      for (let i = 0; i < ch.bridgeSupports.length; i++) {
        const p = ch.bridgeSupports[i];
        expandBox(p.x, p.y, p.z, p.sx * 0.5 + 0.5, p.sy * 0.5 + 0.5, p.sz * 0.5 + 0.5);
      }

      totals.bridgeParts += ch.bridgeParts.length;
      for (let i = 0; i < ch.bridgeParts.length; i++) {
        const p = ch.bridgeParts[i];
        expandBox(p.x, p.y, p.z, p.sx * 0.5, p.sy * 0.5, p.sz * 0.5);
      }

      for (let i = 0; i < ch.shelfBoxes.length; i++) {
        const sb = ch.shelfBoxes[i];
        if (sb.cellKey && filters.isShelfHidden(sb.cellKey)) continue;
        if (sb.slab) {
          if (sb.isConcrete) totals.concreteSlab++;
          else totals.woodSlab++;
          expandBox(sb.x, sb.y, sb.z, sb.sx * 0.5 + 0.3, sb.sy * 0.5 + 0.3, sb.sz * 0.5 + 0.3);
        } else {
          const bodyHalfDrop = sb.sy * 0.5 + 0.04;
          expandBox(
            sb.x,
            sb.topY - bodyHalfDrop,
            sb.z,
            sb.sx * 0.5 + 0.4,
            bodyHalfDrop + 0.4,
            sb.sz * 0.5 + 0.4
          );
          if (sb.isConcrete) {
            totals.desolShelfBody++;
            totals.desolTopCap++;
            if (sb.hasCornice) totals.desolCornice++;
            if (sb.sx >= 1.05 && sb.sz >= 1.05) totals.desolPilaster += 2;
          } else {
            totals.shelfBody++;
            totals.shelfTopCap++;
            if (sb.hasCornice) totals.shelfCornice++;
            if (sb.sx >= 1.05 && sb.sz >= 1.05) totals.shelfPilaster += 2;
          }
        }
      }

      totals.rootTendril += ch.rootTendrils.length;
      for (let i = 0; i < ch.rootTendrils.length; i++) {
        const td = ch.rootTendrils[i];
        const r = td.len * 0.5 + td.thick;
        expandBox(td.x, td.y, td.z, r, r, r);
      }

      totals.sandDrift += ch.sandDrifts.length;
      for (let i = 0; i < ch.sandDrifts.length; i++) {
        const sd = ch.sandDrifts[i];
        expandBox(sd.x, sd.y + sd.sy * 0.5, sd.z, sd.sx, sd.sy * 0.6, sd.sz);
      }

      totals.sandStream += ch.sandStreams.length;
      for (let i = 0; i < ch.sandStreams.length; i++) {
        const ss = ch.sandStreams[i];
        expandBox(ss.x, ss.y, ss.z, ss.width, ss.height * 0.5, ss.width);
      }

      for (let i = 0; i < ch.lamps.length; i++) {
        const lp = ch.lamps[i];
        lamps.push(lp);
        if ((lp.fixture ?? 'desk') === 'desk') {
          totals.lampBase++;
          expandBox(lp.x, lp.y + 0.25, lp.z, 0.5, 0.5, 0.5);
        }
      }

      totals.folio += ch.bookStacks.length;
      for (let i = 0; i < ch.bookStacks.length; i++) {
        const fl = ch.bookStacks[i];
        expandBox(fl.x, fl.y, fl.z, 0.4, 0.2, 0.4);
      }

      totals.page += ch.pages.length;
      for (let i = 0; i < ch.pages.length; i++) {
        const pg = ch.pages[i];
        expandBox(pg.x, pg.y, pg.z, 0.3, 0.1, 0.3);
      }

      for (let i = 0; i < ch.plaques.length; i++) {
        const pq = ch.plaques[i];
        if (filters.isNoteCollected(pq.noteId)) continue;
        plaques.push(pq);
        const v = pq.variant % plateCounts.length;
        plateCounts[v]++;
        totals.plaque++;
        expandBox(pq.x, pq.y + 0.05, pq.z, 0.4, 0.2, 0.4);
      }

      if (ch.landmarkAnchors) {
        for (let i = 0; i < ch.landmarkAnchors.length; i++) {
          landmarkAnchors.push(ch.landmarkAnchors[i]);
        }
      }
      if (ch.portalDoors) {
        for (let i = 0; i < ch.portalDoors.length; i++) portalDoors.push(ch.portalDoors[i]);
      }
      if (ch.elevators) {
        for (let i = 0; i < ch.elevators.length; i++) elevators.push(ch.elevators[i]);
      }
      if (ch.biomeTransitions) {
        for (let i = 0; i < ch.biomeTransitions.length; i++) biomeTransitions.push(ch.biomeTransitions[i]);
      }
      if (ch.landmarkParts) {
        totals.landmarks += ch.landmarkParts.length;
        for (let i = 0; i < ch.landmarkParts.length; i++) {
          const lp = ch.landmarkParts[i];
          landmarkCounts[lp.kind]++;
          const rad = lp.kind === 'monolith_sphere' ? lp.sx + 0.5 : 0;
          expandBox(
            lp.x,
            lp.y,
            lp.z,
            rad || lp.sx * 0.5 + 0.25,
            rad || lp.sy * 0.5 + 0.25,
            rad || lp.sz * 0.5 + 0.25
          );
        }
      }
      if (ch.waterVolumes) {
        totals.waters += ch.waterVolumes.length;
        for (let i = 0; i < ch.waterVolumes.length; i++) {
          const wv = ch.waterVolumes[i];
          waterVolumes.push(wv);
          if (wv.kind === 'waterfall') waterfallCount++;
          else waterSurfaceCount++;
          expandBox(
            (wv.minX + wv.maxX) * 0.5,
            (wv.bottomY + wv.surfaceY) * 0.5,
            (wv.minZ + wv.maxZ) * 0.5,
            (wv.maxX - wv.minX) * 0.5 + 0.4,
            (wv.surfaceY - wv.bottomY) * 0.5 + 0.4,
            (wv.maxZ - wv.minZ) * 0.5 + 0.4
          );
        }
      }
    }

    const boundingSphere = new THREE.Sphere();
    if (!box.isEmpty()) {
      box.getBoundingSphere(boundingSphere);
      // Generous safety margin for tilted shelves, overhanging cornices, and SpotLight shadow frustums
      boundingSphere.radius += 2.0;
    } else {
      boundingSphere.set(new THREE.Vector3(0, 0, 0), 1.0);
    }

    const group = new THREE.Group();
    group.name = `Region_${key}`;
    const meshes: THREE.InstancedMesh[] = [];
    const ownedGeometries: THREE.BufferGeometry[] = [];

    const makeMesh = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      count: number,
      castShadow: boolean,
      receiveShadow: boolean
    ): THREE.InstancedMesh | null => {
      if (count <= 0) return null;
      const im = new THREE.InstancedMesh(geo, mat, count);
      im.count = count;
      im.castShadow = castShadow;
      im.receiveShadow = receiveShadow;
      im.frustumCulled = true;
      im.boundingSphere = boundingSphere.clone();
      meshes.push(im);
      group.add(im);
      return im;
    };

    // Shelf bodies need dedicated aInstanceMeta InstancedBufferAttribute
    const shelfMeta = totals.shelfBody > 0 ? new Float32Array(totals.shelfBody * 4) : null;
    const shelfGeo = shelfMeta ? createInstancedMetaGeometry(this.assets.unitBox, shelfMeta) : null;
    if (shelfGeo) ownedGeometries.push(shelfGeo);

    const desolMeta = totals.desolShelfBody > 0 ? new Float32Array(totals.desolShelfBody * 4) : null;
    const desolGeo = desolMeta ? createInstancedMetaGeometry(this.assets.unitBox, desolMeta) : null;
    if (desolGeo) ownedGeometries.push(desolGeo);

    // Shadow casting policy (balanced profile):
    // Full shadows on shelves, floor/ceiling slabs, and bridge decks;
    // omit shadows on thin iron bridge supports/rails to save tens of thousands of shadow-pass tris.
    const shelfBodyInst = shelfGeo
      ? makeMesh(shelfGeo, this.assets.shelfMat, totals.shelfBody, true, true)
      : null;
    const shelfTopCapInst = makeMesh(this.assets.unitBox, this.assets.topWoodMat, totals.shelfTopCap, false, true);
    const shelfCorniceInst = makeMesh(this.assets.unitBox, this.assets.corniceMat, totals.shelfCornice, false, false);
    const shelfPilasterInst = makeMesh(this.assets.unitBox, this.assets.corniceMat, totals.shelfPilaster, false, false);

    const desolShelfBodyInst = desolGeo
      ? makeMesh(desolGeo, this.assets.desolShelfMat, totals.desolShelfBody, true, true)
      : null;
    const desolTopCapInst = makeMesh(this.assets.unitBox, this.assets.concreteTopMat, totals.desolTopCap, false, true);
    const desolCorniceInst = makeMesh(this.assets.unitBox, this.assets.concreteTrimMat, totals.desolCornice, false, false);
    const desolPilasterInst = makeMesh(this.assets.unitBox, this.assets.concreteTrimMat, totals.desolPilaster, false, false);

    const woodSlabInst = makeMesh(this.assets.unitBox, this.assets.topWoodMat, totals.woodSlab, true, true);
    const concreteSlabInst = makeMesh(this.assets.unitBox, this.assets.concreteTopMat, totals.concreteSlab, true, true);
    const bridgePartsInst = makeMesh(this.assets.unitBox, this.assets.topWoodMat, totals.bridgeParts, true, true);
    const bridgeSupportsInst = makeMesh(this.assets.unitBox, this.assets.ironMat, totals.bridgeSupports, false, true);

    const rootTendrilInst = makeMesh(this.assets.tendrilGeo, this.assets.tendrilMat, totals.rootTendril, false, false);
    const sandDriftInst = makeMesh(this.assets.driftGeo, this.assets.sandDriftMat, totals.sandDrift, false, false);
    const sandStreamInst = makeMesh(this.assets.streamGeo, this.assets.sandStreamMat, totals.sandStream, false, false);

    const lampBaseInst = makeMesh(this.assets.lampBaseGeo, this.assets.brassMat, totals.lampBase, false, false);
    const lampShadeInst = makeMesh(this.assets.lampShadeGeo, this.assets.emeraldShadeMat, totals.lampBase, false, false);
    const lampBulbInst = makeMesh(this.assets.lampBulbGeo, this.assets.bulbMat, totals.lampBase, false, false);

    const folioInst = makeMesh(this.assets.folioGeo, this.assets.folioMat, totals.folio, false, false);
    const pageInst = makeMesh(this.assets.pageGeo, this.assets.pageMat, totals.page, false, false);

    const plaqueMeshes: Array<THREE.InstancedMesh | null> = this.assets.plaqueMats.map((mat, v) =>
      makeMesh(this.assets.noteGeo, mat, plateCounts[v], false, false)
    );

    // v1.2 / v1.3 Gigastructure landmark & animated water InstancedMeshes (all frustum-culled per 2×2 region)
    const lmMeshes: Record<LandmarkPartKind, THREE.InstancedMesh | null> = {
      concrete: makeMesh(this.assets.unitBox, this.assets.concreteTopMat, landmarkCounts.concrete, true, true),
      atrium_concrete: makeMesh(this.assets.unitBox, this.assets.atriumConcreteMat, landmarkCounts.atrium_concrete, true, true),
      atrium_ceiling: makeMesh(this.assets.unitBox, this.assets.atriumCeilingMat, landmarkCounts.atrium_ceiling, false, false),
      sluice_concrete: makeMesh(this.assets.unitBox, this.assets.sluiceConcreteMat, landmarkCounts.sluice_concrete, true, true),
      stairwell_floor: makeMesh(this.assets.unitBox, this.assets.stairwellFloorMat, landmarkCounts.stairwell_floor, true, true),
      pool_tile: makeMesh(this.assets.unitBox, this.assets.poolTileMat, landmarkCounts.pool_tile, false, true),
      stairwell_wall: makeMesh(this.assets.unitBox, this.assets.stairwellWallMat, landmarkCounts.stairwell_wall, true, true),
      stairwell_fresh_wall: makeMesh(this.assets.unitBox, this.assets.stairwellFreshWallMat, landmarkCounts.stairwell_fresh_wall, true, true),
      stairwell_fresh_floor: makeMesh(this.assets.unitBox, this.assets.stairwellFreshFloorMat, landmarkCounts.stairwell_fresh_floor, true, true),
      stairwell_raw_concrete: makeMesh(this.assets.unitBox, this.assets.stairwellRawConcreteMat, landmarkCounts.stairwell_raw_concrete, true, true),
      stairwell_burned_wall: makeMesh(this.assets.unitBox, this.assets.stairwellBurnedWallMat, landmarkCounts.stairwell_burned_wall, true, true),
      vine_foliage: makeMesh(this.assets.unitBox, this.assets.vineFoliageMat, landmarkCounts.vine_foliage, false, true),
      root_bark: makeMesh(this.assets.rootCylinderGeo, this.assets.rootBarkMat, landmarkCounts.root_bark, true, true),
      door_37: makeMesh(this.assets.unitBox, this.assets.door37Mat, landmarkCounts.door_37, false, true),
      glass_cyan: makeMesh(this.assets.unitBox, this.assets.glassCyanMat, landmarkCounts.glass_cyan, false, false),
      emissive_warm: makeMesh(this.assets.unitBox, this.assets.emissiveWarmMat, landmarkCounts.emissive_warm, false, false),
      emissive_blue: makeMesh(this.assets.unitBox, this.assets.emissiveBlueMat, landmarkCounts.emissive_blue, false, false),
      emissive_red: makeMesh(this.assets.unitBox, this.assets.emissiveRedMat, landmarkCounts.emissive_red, false, false),
      monolith_sphere: makeMesh(this.assets.sphereGeo, this.assets.monolithSphereMat, landmarkCounts.monolith_sphere, true, true),
      prop_accent: makeMesh(this.assets.unitBox, this.assets.propAccentMat, landmarkCounts.prop_accent, false, true),
      chalk_0: makeMesh(this.assets.unitBox, this.assets.chalkMats[0], landmarkCounts.chalk_0, false, false),
      chalk_1: makeMesh(this.assets.unitBox, this.assets.chalkMats[1] ?? this.assets.chalkMats[0], landmarkCounts.chalk_1, false, false),
      parkour_hint_atrium: makeMesh(this.assets.unitBox, this.assets.parkourHintAtriumMat, landmarkCounts.parkour_hint_atrium, false, false),
      parkour_hint_sluice: makeMesh(this.assets.unitBox, this.assets.parkourHintSluiceMat, landmarkCounts.parkour_hint_sluice, false, false),
      parkour_hint_stairwell: makeMesh(this.assets.unitBox, this.assets.parkourHintStairwellMat, landmarkCounts.parkour_hint_stairwell, false, false),
      parkour_hint_archive: makeMesh(this.assets.unitBox, this.assets.parkourHintArchiveMat, landmarkCounts.parkour_hint_archive, false, false),
      parkour_hint_library: makeMesh(this.assets.unitBox, this.assets.parkourHintArchiveMat, landmarkCounts.parkour_hint_library, false, false),
      library_concrete: makeMesh(this.assets.unitBox, this.assets.concreteTopMat, landmarkCounts.library_concrete, true, true),
      library_wood: makeMesh(this.assets.unitBox, this.assets.topWoodMat, landmarkCounts.library_wood, true, true),
      library_books: makeMesh(this.assets.unitBox, this.assets.folioMat, landmarkCounts.library_books, true, true),
      library_glass: makeMesh(this.assets.unitBox, this.assets.glassCyanMat, landmarkCounts.library_glass, false, false),
      library_teleport: makeMesh(this.assets.unitBox, this.assets.propAccentMat, landmarkCounts.library_teleport, false, false),
      lib_concrete_brutalist: makeMesh(this.assets.unitBox, this.assets.libConcreteBrutalistMat, landmarkCounts.lib_concrete_brutalist, true, true),
      lib_concrete_cracked: makeMesh(this.assets.unitBox, this.assets.libConcreteCrackedMat, landmarkCounts.lib_concrete_cracked, true, true),
      lib_concrete_floor: makeMesh(this.assets.unitBox, this.assets.libConcreteFloorMat, landmarkCounts.lib_concrete_floor, true, true),
      lib_concrete_pillar: makeMesh(this.assets.unitBox, this.assets.libConcretePillarMat, landmarkCounts.lib_concrete_pillar, true, true),
      lib_concrete_stair_tread: makeMesh(this.assets.unitBox, this.assets.libConcreteStairTreadMat, landmarkCounts.lib_concrete_stair_tread, true, true),
      lib_concrete_ceiling_panel: makeMesh(this.assets.unitBox, this.assets.libConcreteCeilingPanelMat, landmarkCounts.lib_concrete_ceiling_panel, true, true),
      lib_concrete_abyss_dark: makeMesh(this.assets.unitBox, this.assets.libConcreteAbyssDarkMat, landmarkCounts.lib_concrete_abyss_dark, true, true),
      lib_bookshelf_wood: makeMesh(this.assets.unitBox, this.assets.libBookshelfWoodMat, landmarkCounts.lib_bookshelf_wood, true, true),
      lib_book_spines_closeup: makeMesh(this.assets.unitBox, this.assets.libBookSpinesCloseupMat, landmarkCounts.lib_book_spines_closeup, true, true),
      lib_library_book_pages: makeMesh(this.assets.unitBox, this.assets.libLibraryBookPagesMat, landmarkCounts.lib_library_book_pages, false, true),
      lib_library_reading_table: makeMesh(this.assets.unitBox, this.assets.libLibraryReadingTableMat, landmarkCounts.lib_library_reading_table, true, true),
      lib_wooden_crate: makeMesh(this.assets.unitBox, this.assets.libWoodenCrateMat, landmarkCounts.lib_wooden_crate, true, true),
      lib_wooden_desk: makeMesh(this.assets.unitBox, this.assets.libWoodenDeskMat, landmarkCounts.lib_wooden_desk, true, true),
      lib_wooden_floor_planks: makeMesh(this.assets.unitBox, this.assets.libWoodenFloorPlanksMat, landmarkCounts.lib_wooden_floor_planks, true, true),
      lib_metal_handrail: makeMesh(this.assets.unitBox, this.assets.libMetalHandrailMat, landmarkCounts.lib_metal_handrail, false, true),
      lib_metal_shelving_frame: makeMesh(this.assets.unitBox, this.assets.libMetalShelvingFrameMat, landmarkCounts.lib_metal_shelving_frame, false, true),
      lib_metal_stair_railing: makeMesh(this.assets.unitBox, this.assets.libMetalStairRailingMat, landmarkCounts.lib_metal_stair_railing, false, true),
      lib_industrial_pipe_conduit: makeMesh(this.assets.unitBox, this.assets.libIndustrialPipeConduitMat, landmarkCounts.lib_industrial_pipe_conduit, false, true),
      lib_glass_skylight: makeMesh(this.assets.unitBox, this.assets.libGlassSkylightMat, landmarkCounts.lib_glass_skylight, false, false),
      lib_fog_mist: makeMesh(this.assets.unitBox, this.assets.libFogMistMat, landmarkCounts.lib_fog_mist, false, false),
      lib_library_carpet: makeMesh(this.assets.unitBox, this.assets.libLibraryCarpetMat, landmarkCounts.lib_library_carpet, true, true),
      lib_library_carpet_pattern: makeMesh(this.assets.unitBox, this.assets.libLibraryCarpetPatternMat, landmarkCounts.lib_library_carpet_pattern, true, true),
    };
    const waterSurfaceInst = makeMesh(this.assets.waterPlaneGeo, this.assets.waterSurfaceMat, waterSurfaceCount, false, false);
    const waterfallInst = makeMesh(this.assets.streamGeo, this.assets.waterfallMat, waterfallCount, false, false);

    // Pass 2: populate exact instance matrices & colors
    const dummy = this.dummy;
    const scratchCol = new THREE.Color();
    let shelfIdx = 0;
    let capIdx = 0;
    let corniceIdx = 0;
    let pilasterIdx = 0;
    let dShelfIdx = 0;
    let dCapIdx = 0;
    let dCorniceIdx = 0;
    let dPilasterIdx = 0;
    let woodSlabIdx = 0;
    let concreteSlabIdx = 0;
    let bridgeIdx = 0;
    let supportIdx = 0;
    let tendrilIdx = 0;
    let driftIdx = 0;
    let streamIdx = 0;
    let lampIdx = 0;
    let folioIdx = 0;
    let pageIdx = 0;
    const plaqueIdx = new Array<number>(plaqueMeshes.length).fill(0);
    const lmIdx: Record<LandmarkPartKind, number> = {
      concrete: 0,
      atrium_concrete: 0,
      atrium_ceiling: 0,
      sluice_concrete: 0,
      stairwell_floor: 0,
      pool_tile: 0,
      stairwell_wall: 0,
      stairwell_fresh_wall: 0,
      stairwell_fresh_floor: 0,
      stairwell_raw_concrete: 0,
      stairwell_burned_wall: 0,
      vine_foliage: 0,
      root_bark: 0,
      door_37: 0,
      glass_cyan: 0,
      emissive_warm: 0,
      emissive_blue: 0,
      emissive_red: 0,
      monolith_sphere: 0,
      prop_accent: 0,
      chalk_0: 0,
      chalk_1: 0,
      parkour_hint_atrium: 0,
      parkour_hint_sluice: 0,
      parkour_hint_stairwell: 0,
      parkour_hint_archive: 0,
      parkour_hint_library: 0,
      library_concrete: 0,
      library_wood: 0,
      library_books: 0,
      library_glass: 0,
      library_teleport: 0,
      lib_concrete_brutalist: 0,
      lib_concrete_cracked: 0,
      lib_concrete_floor: 0,
      lib_concrete_pillar: 0,
      lib_concrete_stair_tread: 0,
      lib_concrete_ceiling_panel: 0,
      lib_concrete_abyss_dark: 0,
      lib_bookshelf_wood: 0,
      lib_book_spines_closeup: 0,
      lib_library_book_pages: 0,
      lib_library_reading_table: 0,
      lib_wooden_crate: 0,
      lib_wooden_desk: 0,
      lib_wooden_floor_planks: 0,
      lib_metal_handrail: 0,
      lib_metal_shelving_frame: 0,
      lib_metal_stair_railing: 0,
      lib_industrial_pipe_conduit: 0,
      lib_glass_skylight: 0,
      lib_fog_mist: 0,
      lib_library_carpet: 0,
      lib_library_carpet_pattern: 0,
    };
    let waterSurfIdx = 0;
    let waterfallIdx = 0;

    for (let ci = 0; ci < regionChunks.length; ci++) {
      const ch = regionChunks[ci];

      if (bridgeSupportsInst) {
        for (let i = 0; i < ch.bridgeSupports.length; i++) {
          const part = ch.bridgeSupports[i];
          dummy.position.set(part.x, part.y, part.z);
          dummy.rotation.set(part.rotX ?? 0, 0, part.rotZ ?? 0);
          dummy.scale.set(part.sx, part.sy, part.sz);
          dummy.updateMatrix();
          bridgeSupportsInst.setMatrixAt(supportIdx++, dummy.matrix);
        }
      }

      if (bridgePartsInst) {
        for (let i = 0; i < ch.bridgeParts.length; i++) {
          const part = ch.bridgeParts[i];
          dummy.position.set(part.x, part.y, part.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(part.sx, part.sy, part.sz);
          dummy.updateMatrix();
          bridgePartsInst.setMatrixAt(bridgeIdx++, dummy.matrix);
        }
      }

      for (let i = 0; i < ch.shelfBoxes.length; i++) {
        const sb = ch.shelfBoxes[i];
        if (sb.cellKey && filters.isShelfHidden(sb.cellKey)) continue;

        if (sb.slab) {
          dummy.position.set(sb.x, sb.y, sb.z);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx, sb.sy, sb.sz);
          dummy.updateMatrix();
          if (sb.isConcrete) {
            concreteSlabInst!.setMatrixAt(concreteSlabIdx++, dummy.matrix);
          } else {
            woodSlabInst!.setMatrixAt(woodSlabIdx++, dummy.matrix);
          }
          continue;
        }

        const bodyHalfDrop = sb.sy * 0.5 + 0.04;
        const bodyPivotX = sb.x + Math.sin(sb.tiltZ) * bodyHalfDrop;
        const bodyPivotZ = sb.z - Math.sin(sb.tiltX) * bodyHalfDrop;

        if (sb.isConcrete) {
          dummy.position.set(bodyPivotX, sb.topY - bodyHalfDrop, bodyPivotZ);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx - 0.04, sb.sy, sb.sz - 0.04);
          dummy.updateMatrix();
          desolShelfBodyInst!.setMatrixAt(dShelfIdx, dummy.matrix);
          desolMeta![dShelfIdx * 4 + 0] = sb.topY;
          desolMeta![dShelfIdx * 4 + 1] = sb.seedU;
          desolMeta![dShelfIdx * 4 + 2] = sb.tint;
          desolMeta![dShelfIdx * 4 + 3] = 1;
          dShelfIdx++;

          dummy.position.set(sb.x, sb.topY - 0.045, sb.z);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx + 0.04, 0.09, sb.sz + 0.04);
          dummy.updateMatrix();
          desolTopCapInst!.setMatrixAt(dCapIdx++, dummy.matrix);

          if (sb.hasCornice && desolCorniceInst) {
            dummy.position.set(sb.x, sb.topY - 0.14, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.13, 0.16, sb.sz + 0.13);
            dummy.updateMatrix();
            desolCorniceInst.setMatrixAt(dCorniceIdx++, dummy.matrix);
          }

          if (desolPilasterInst && sb.sx >= 1.05 && sb.sz >= 1.05) {
            const pilH = Math.min(sb.sy - 0.2, 28.0);
            const pilHalfDrop = pilH * 0.5 + 0.15;
            const pilPivotX = sb.x + Math.sin(sb.tiltZ) * pilHalfDrop;
            const pilPivotZ = sb.z - Math.sin(sb.tiltX) * pilHalfDrop;

            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.position.set(pilPivotX - sb.sx * 0.5 + 0.10, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.10);
            dummy.scale.set(0.20, pilH, 0.20);
            dummy.updateMatrix();
            desolPilasterInst.setMatrixAt(dPilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX + sb.sx * 0.5 - 0.10, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.10);
            dummy.scale.set(0.20, pilH, 0.20);
            dummy.updateMatrix();
            desolPilasterInst.setMatrixAt(dPilasterIdx++, dummy.matrix);
          }
        } else {
          dummy.position.set(bodyPivotX, sb.topY - bodyHalfDrop, bodyPivotZ);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx - 0.05, sb.sy, sb.sz - 0.05);
          dummy.updateMatrix();
          shelfBodyInst!.setMatrixAt(shelfIdx, dummy.matrix);
          shelfMeta![shelfIdx * 4 + 0] = sb.topY;
          shelfMeta![shelfIdx * 4 + 1] = sb.seedU;
          shelfMeta![shelfIdx * 4 + 2] = sb.tint;
          shelfMeta![shelfIdx * 4 + 3] = 0;
          shelfIdx++;

          dummy.position.set(sb.x, sb.topY - 0.035, sb.z);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx + 0.02, 0.07, sb.sz + 0.02);
          dummy.updateMatrix();
          shelfTopCapInst!.setMatrixAt(capIdx++, dummy.matrix);

          if (sb.hasCornice && shelfCorniceInst) {
            dummy.position.set(sb.x, sb.topY - 0.12, sb.z);
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.scale.set(sb.sx + 0.11, 0.14, sb.sz + 0.11);
            dummy.updateMatrix();
            shelfCorniceInst.setMatrixAt(corniceIdx++, dummy.matrix);
          }

          if (shelfPilasterInst && sb.sx >= 1.05 && sb.sz >= 1.05) {
            const pilH = Math.min(sb.sy - 0.2, 28.0);
            const pilHalfDrop = pilH * 0.5 + 0.15;
            const pilPivotX = sb.x + Math.sin(sb.tiltZ) * pilHalfDrop;
            const pilPivotZ = sb.z - Math.sin(sb.tiltX) * pilHalfDrop;

            // Inset slightly from outer cell boundary (+0.11m vs 0.18m width) so adjacent shelves never Z-fight (Screen 6 fix!)
            dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
            dummy.position.set(pilPivotX - sb.sx * 0.5 + 0.11, sb.topY - pilHalfDrop, pilPivotZ - sb.sz * 0.5 + 0.11);
            dummy.scale.set(0.16, pilH, 0.16);
            dummy.updateMatrix();
            shelfPilasterInst.setMatrixAt(pilasterIdx++, dummy.matrix);

            dummy.position.set(pilPivotX + sb.sx * 0.5 - 0.11, sb.topY - pilHalfDrop, pilPivotZ + sb.sz * 0.5 - 0.11);
            dummy.scale.set(0.16, pilH, 0.16);
            dummy.updateMatrix();
            shelfPilasterInst.setMatrixAt(pilasterIdx++, dummy.matrix);
          }
        }
      }

      if (rootTendrilInst) {
        for (let i = 0; i < ch.rootTendrils.length; i++) {
          const td = ch.rootTendrils[i];
          dummy.position.set(td.x, td.y, td.z);
          dummy.rotation.set(td.rotX, td.rotY, td.rotZ);
          dummy.scale.set(td.len, td.thick, td.thick);
          dummy.updateMatrix();
          rootTendrilInst.setMatrixAt(tendrilIdx++, dummy.matrix);
        }
      }

      if (sandDriftInst) {
        for (let i = 0; i < ch.sandDrifts.length; i++) {
          const sd = ch.sandDrifts[i];
          dummy.position.set(sd.x, sd.y, sd.z);
          dummy.rotation.set(0, sd.rotY, 0);
          dummy.scale.set(sd.sx, sd.sy, sd.sz);
          dummy.updateMatrix();
          sandDriftInst.setMatrixAt(driftIdx++, dummy.matrix);
        }
      }

      if (sandStreamInst) {
        for (let i = 0; i < ch.sandStreams.length; i++) {
          const ss = ch.sandStreams[i];
          dummy.position.set(ss.x, ss.y, ss.z);
          dummy.rotation.set(0, ss.rotY, 0);
          dummy.scale.set(ss.width, ss.height, 1);
          dummy.updateMatrix();
          sandStreamInst.setMatrixAt(streamIdx++, dummy.matrix);
        }
      }

      if (lampBaseInst && lampShadeInst && lampBulbInst) {
        for (let i = 0; i < ch.lamps.length; i++) {
          const lp = ch.lamps[i];
          // Strictly skip desk-lamp 3D mesh for mounted/ambient lights (zero floating lamps!)
          if ((lp.fixture ?? 'desk') !== 'desk') continue;
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);

          dummy.position.set(lp.x, lp.y + 0.12, lp.z);
          dummy.updateMatrix();
          lampBaseInst.setMatrixAt(lampIdx, dummy.matrix);

          dummy.position.set(lp.x, lp.y + 0.25, lp.z);
          dummy.updateMatrix();
          lampShadeInst.setMatrixAt(lampIdx, dummy.matrix);
          lampShadeInst.setColorAt(
            lampIdx,
            lp.coldConcrete ? CONCRETE_SHADE_COLOR : EMERALD_SHADE_COLOR
          );

          dummy.position.set(lp.x, lp.y + 0.21, lp.z);
          dummy.updateMatrix();
          lampBulbInst.setMatrixAt(lampIdx, dummy.matrix);

          lampIdx++;
        }
      }

      if (folioInst) {
        for (let i = 0; i < ch.bookStacks.length; i++) {
          const fl = ch.bookStacks[i];
          dummy.position.set(fl.x, fl.y, fl.z);
          dummy.rotation.set(0, fl.rotY, fl.rotZ);
          dummy.scale.set(fl.scale, 1.0, fl.scale);
          dummy.updateMatrix();
          folioInst.setMatrixAt(folioIdx, dummy.matrix);
          folioInst.setColorAt(folioIdx, FOLIO_PALETTE[fl.colorIdx % FOLIO_PALETTE.length]);
          folioIdx++;
        }
      }

      if (pageInst) {
        for (let i = 0; i < ch.pages.length; i++) {
          const pg = ch.pages[i];
          dummy.position.set(pg.x, pg.y, pg.z);
          dummy.rotation.set(0, pg.rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pageInst.setMatrixAt(pageIdx++, dummy.matrix);
        }
      }

      for (let i = 0; i < ch.plaques.length; i++) {
        const pq = ch.plaques[i];
        if (filters.isNoteCollected(pq.noteId)) continue;
        const v = pq.variant % plaqueMeshes.length;
        const pm = plaqueMeshes[v];
        if (pm) {
          dummy.position.set(pq.x, pq.y + 0.015, pq.z);
          dummy.rotation.set(0, pq.rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pm.setMatrixAt(plaqueIdx[v]++, dummy.matrix);
        }
      }

      if (ch.landmarkParts) {
        for (let i = 0; i < ch.landmarkParts.length; i++) {
          const lp = ch.landmarkParts[i];
          const im = lmMeshes[lp.kind];
          if (!im) continue;
          const idx = lmIdx[lp.kind]++;
          dummy.position.set(lp.x, lp.y, lp.z);
          dummy.rotation.set(lp.rotX ?? 0, lp.rotY ?? 0, lp.rotZ ?? 0);
          // SphereGeometry has radius=1 (diameter=2), so scale by 0.5 to match exact AABB collider diameter!
          const sph = lp.kind === 'monolith_sphere' ? 0.5 : 1.0;
          dummy.scale.set(lp.sx * sph, lp.sy * sph, lp.sz * sph);
          dummy.updateMatrix();
          im.setMatrixAt(idx, dummy.matrix);
          if (
            lp.kind === 'prop_accent' ||
            lp.kind === 'emissive_warm' ||
            lp.kind === 'emissive_blue' ||
            lp.kind === 'emissive_red' ||
            lp.kind === 'glass_cyan' ||
            lp.kind === 'vine_foliage' ||
            lp.kind === 'root_bark'
          ) {
            scratchCol.setHex(lp.color ?? 0xffffff);
            im.setColorAt(idx, scratchCol);
          }
        }
      }

      if (ch.waterVolumes) {
        for (let i = 0; i < ch.waterVolumes.length; i++) {
          const wv = ch.waterVolumes[i];
          if (wv.kind === 'waterfall') {
            if (waterfallInst) {
              const cx = (wv.minX + wv.maxX) * 0.5;
              const cz = (wv.minZ + wv.maxZ) * 0.5;
              const h = Math.max(0.5, wv.surfaceY - wv.bottomY);
              const w = Math.max(0.4, wv.maxX - wv.minX);
              dummy.position.set(cx, wv.bottomY + h * 0.5, cz);
              dummy.rotation.set(0, wv.rotY ?? 0, 0);
              dummy.scale.set(w, h, 1);
              dummy.updateMatrix();
              waterfallInst.setMatrixAt(waterfallIdx++, dummy.matrix);
            }
          } else if (waterSurfaceInst) {
            const cx = (wv.minX + wv.maxX) * 0.5;
            const cz = (wv.minZ + wv.maxZ) * 0.5;
            const w = Math.max(0.4, wv.maxX - wv.minX);
            const d = Math.max(0.4, wv.maxZ - wv.minZ);
            dummy.position.set(cx, wv.surfaceY, cz);
            dummy.rotation.set(-Math.PI * 0.5, 0, 0);
            dummy.scale.set(w, d, 1);
            dummy.updateMatrix();
            waterSurfaceInst.setMatrixAt(waterSurfIdx++, dummy.matrix);
          }
        }
      }
    }

    for (let i = 0; i < meshes.length; i++) {
      meshes[i].instanceMatrix.needsUpdate = true;
      if (meshes[i].instanceColor) meshes[i].instanceColor!.needsUpdate = true;
    }

    return {
      key,
      rx,
      rz,
      tier,
      group,
      meshes,
      ownedGeometries,
      boundingSphere,
      totals,
      lamps,
      plaques,
      anomalyChambers,
      landmarkAnchors,
      waterVolumes,
      portalDoors,
      elevators,
      biomeTransitions,
    };
  }
}
