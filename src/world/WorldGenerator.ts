import * as THREE from 'three';
import { fbm2D, hash2i, hash3i } from '../utils/noise';
import { LibraryTextureSet } from '../graphics/ProceduralTextures';
import { SurfaceMaterial } from '../audio/AudioEngine';
import { PLAQUE_LORE_ENTRIES } from './PlaqueLore';

export const GRID_PITCH = 2.10;       // 1.10m shelf width + 1.00m chasm = 2.10m
export const SHELF_WIDTH = 1.10;      // Walkable width of bookshelf roof
export const GAP_WIDTH = 1.00;        // Exact 1.00m chasm between shelves
export const CEILING_Y = 11.2;        // Looming coffered book-ceiling height
export const UPPER_TIER_BOTTOM_Y = -28.0; // Bottom of upper shelves = ceiling of lower hall!
export const LOWER_HALL_ROOF_BASE = -52.0; // Visible lower library hall directly underneath!
export const ABYSS_DEPTH = 38.0;

const CHUNK_CELLS = 8;                // 16.8m x 16.8m per chunk
const ACTIVE_RADIUS = 5;              // 11x11 chunks active around player

export type SectorKind =
  | 'threshold'
  | 'dense_stacks'
  | 'abyssal_well'
  | 'sunken_ruin'
  | 'ceiling_gallery';

export const SECTOR_NAMES_RU: Record<SectorKind, string> = {
  threshold: 'ВХОДНОЙ КАСКАД',
  dense_stacks: 'УЗКИЕ КАТАЛОГИ',
  abyssal_well: 'КОЛОДЕЦ БЕЗДНЫ',
  sunken_ruin: 'ПРОСЕВШИЙ АРХИВ',
  ceiling_gallery: 'ПОДПОТОЛОЧНЫЙ ЯРУС',
};

export interface AABBCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  topY: number;
  surface: SurfaceMaterial;
}

export interface LampInstance {
  x: number;
  y: number;
  z: number;
  intensity: number;
  unstable: boolean;
  phase: number;
}

export interface PlaqueInstance {
  x: number;
  y: number;
  z: number;
  rotY: number;
  variant: number;
  codeText: string;
  subText: string;
}

interface CellInfo {
  exists: boolean;
  topY: number;
  axis: 'Z' | 'X';
  sector: SectorKind;
  tiltX: number;
  tiltZ: number;
  connectPosZ: boolean;
  connectPosX: boolean;
  reachesCeiling: boolean;
  hasLamp: boolean;
  lampUnstable: boolean;
  hasAbyssLamp: boolean;
  abyssLampY: number;
  hasBookStack: boolean;
  scatteredPages: number;
  plaqueVariant: number;
}

interface ChunkData {
  cx: number;
  cz: number;
  key: string;
  colliders: AABBCollider[];
  shelfBoxes: Array<{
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
  }>;
  lamps: LampInstance[];
  bookStacks: Array<{ x: number; y: number; z: number; rotY: number; rotZ: number; scale: number; colorIdx: number }>;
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

  private chunks = new Map<string, ChunkData>();
  private lastCenterChunkX = 999999;
  private lastCenterChunkZ = 999999;

  private entranceGroup = new THREE.Group();
  private entranceColliders: AABBCollider[] = [];

  private ceilingMesh!: THREE.Mesh;
  private ceilingBeamsInst!: THREE.InstancedMesh;
  private lastBeamSnapX = 999999;
  private lastBeamSnapZ = 999999;
  private ceilingHoleUniform = { value: new THREE.Vector4(0, 0, 3.5, 0) };
  private ceilingShaftGroup = new THREE.Group();

  // Detailed multi-part GPU InstancedMeshes
  private shelfBodyInst!: THREE.InstancedMesh;
  private shelfTopCapInst!: THREE.InstancedMesh;
  private shelfCorniceInst!: THREE.InstancedMesh;
  private shelfPilasterInst!: THREE.InstancedMesh;
  private shelfInstanceMetaAttr!: THREE.InstancedBufferAttribute;

  private lampBaseInst!: THREE.InstancedMesh;
  private lampShadeInst!: THREE.InstancedMesh;
  private lampBulbInst!: THREE.InstancedMesh;
  private lampHaloInst!: THREE.InstancedMesh;

  private folioInst!: THREE.InstancedMesh;
  private pageInst!: THREE.InstancedMesh;
  private plaqueStandInst!: THREE.InstancedMesh;
  private plaquePlateMeshes: THREE.InstancedMesh[] = [];

  // Visible Lower Library Hall directly beneath the chasm (Y = -46m .. -60m)!
  private lowerShelfInst!: THREE.InstancedMesh;
  private lowerCapInst!: THREE.InstancedMesh;
  private lowerLampBulbInst!: THREE.InstancedMesh;
  private lowerMetaAttr!: THREE.InstancedBufferAttribute;
  private lowerHallAnchor = new THREE.Vector2(99999, 99999);

  private horizonInst!: THREE.InstancedMesh;
  private horizonBeacons!: THREE.Points;
  private horizonAnchor = new THREE.Vector2(99999, 99999);

  private lampLights: THREE.PointLight[] = [];
  private activeLamps: LampInstance[] = [];
  private activePlaques: PlaqueInstance[] = [];

  // Balanced, moody, desaturated dusty taupe-umber fog (clearly shows scale without orange glare!)
  public fogUniforms = {
    uFogNearColor: { value: new THREE.Color('#4a3e33') },
    uFogHorizonColor: { value: new THREE.Color('#6b5a49') },
    uFogAbyssColor: { value: new THREE.Color('#0c0907') },
    uFogDensity: { value: 0.0115 },
    uCameraPos: { value: new THREE.Vector3() },
  };

  constructor(scene: THREE.Scene, textures: LibraryTextureSet, seed = 1337) {
    this.scene = scene;
    this.textures = textures;
    this.worldSeed = seed;

    this.buildCeiling();
    this.buildEntranceBalcony();
    this.buildInstancedPools();
    this.buildLowerLibraryHall();
    this.buildHorizonSkyline();
    this.buildLampLightPool(8);

    this.updateAroundPlayer(0, 2.35, true);
  }

  public getSeed(): number {
    return this.worldSeed;
  }

  public getSectorAtWorldPos(wx: number, wz: number): SectorKind {
    const gx = Math.round(wx / GRID_PITCH);
    const gz = Math.round(wz / GRID_PITCH);
    return this.classifySector(gx + this.sectorOffsetX, gz + this.sectorOffsetZ, gx, gz);
  }

  private classifySector(sgx: number, sgz: number, rawGX: number, rawGZ: number): SectorKind {
    if (!this.isAlternateAbyssRealm && Math.abs(rawGX) <= 7 && rawGZ >= -15 && rawGZ <= 4) {
      return 'threshold';
    }

    // Smooth low-frequency biome fields (~38m - 65m per distinct district!)
    const n1 = fbm2D(sgx * 0.032 + 11.3, sgz * 0.032 - 7.1, this.worldSeed + 401, 3);
    const n2 = fbm2D(sgx * 0.028 - 23.7, sgz * 0.028 + 19.4, this.worldSeed + 809, 3);

    // Check periodic Abyssal Well centers (every 22 cells ~ 46m grid, in ~32% of cells)
    const wellCellX = Math.round(sgx / 22) * 22;
    const wellCellZ = Math.round(sgz / 22) * 22;
    const wellHash = hash2i(wellCellX, wellCellZ, this.worldSeed + 1901);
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

      this.ceilingHoleUniform.value.set(playerX, playerZ, 3.5, 1.0);
      this.ceilingShaftGroup.position.set(playerX, CEILING_Y, playerZ);
      this.ceilingShaftGroup.visible = true;
    } else {
      this.sectorOffsetX = 0;
      this.sectorOffsetZ = 0;
      this.entranceGroup.visible = true;
      this.ceilingHoleUniform.value.set(0, 0, 3.5, 0.0);
      this.ceilingShaftGroup.visible = false;
    }

    this.chunks.clear();
    this.lastCenterChunkX = 999999;
    this.lastCenterChunkZ = 999999;
    this.lastBeamSnapX = 999999;
    this.lastBeamSnapZ = 999999;
    this.horizonAnchor.set(99999, 99999);
    this.updateAroundPlayer(playerX, playerZ, true);
  }

  /**
   * Returns the exact topY of the visible Lower Library Hall shelf directly below (x, z)
   * so the player visibly plummets straight onto an actual shelf in the lower hall!
   */
  public getLowerHallImpactY(x: number, z: number): number {
    const lgx = Math.round(x / (GRID_PITCH * 1.5));
    const lgz = Math.round(z / (GRID_PITCH * 1.5));
    const wave = fbm2D(lgx * 0.08 + 31.7, lgz * 0.08 - 19.3, this.worldSeed + 4409, 2);
    return Math.round((LOWER_HALL_ROOF_BASE + (wave - 0.5) * 9.0) / 0.72) * 0.72;
  }

  public getNearestShelfTopBelow(x: number, z: number): number {
    return this.getLowerHallImpactY(x, z);
  }

  private buildCeiling(): void {
    const ceilingMat = new THREE.MeshStandardMaterial({
      map: this.textures.ceilingMap,
      normalMap: this.textures.ceilingNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.FrontSide,
    });

    ceilingMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCeilingHole = this.ceilingHoleUniform;
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vWorldPosCeil;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 wpCeil = modelMatrix * vec4(transformed, 1.0);
           vWorldPosCeil = wpCeil.xyz;
           vec2 ceilWorldUV = wpCeil.xz * 0.185185;
           #ifdef USE_MAP
             vMapUv = ceilWorldUV;
           #endif
           #ifdef USE_NORMALMAP
             vNormalMapUv = ceilWorldUV;
           #endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec4 uCeilingHole;
           uniform vec3 uFogNearColor;
           uniform vec3 uFogHorizonColor;
           uniform float uFogDensity;
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosCeil;`
        )
        .replace(
          '#include <map_fragment>',
          `if (uCeilingHole.w > 0.5) {
             if (abs(vWorldPosCeil.x - uCeilingHole.x) < uCeilingHole.z &&
                 abs(vWorldPosCeil.z - uCeilingHole.y) < uCeilingHole.z) {
               discard;
             }
           }
           #include <map_fragment>`
        )
        .replace(
          '#include <fog_fragment>',
          `float distC = length(vWorldPosCeil - uCameraPos);
           float fogF = 1.0 - exp(-pow(distC * uFogDensity * 0.94, 1.38));
           vec3 fogCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(14.0, 120.0, distC));
           gl_FragColor.rgb = mix(gl_FragColor.rgb, fogCol, clamp(fogF, 0.0, 0.98));`
        );
    };

    // Subdivided plane so vertex worldPos interpolates with high precision
    const geo = new THREE.PlaneGeometry(480, 480, 48, 48);
    geo.rotateX(Math.PI / 2);
    this.ceilingMesh = new THREE.Mesh(geo, ceilingMat);
    this.ceilingMesh.position.set(0, CEILING_Y, 0);
    this.scene.add(this.ceilingMesh);

    // Real 3D protruding dark-oak coffer beams hanging under the ceiling!
    const beamMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.76,
      color: new THREE.Color('#785d43'),
    });
    this.applyAtmosphericFogShader(beamMat);
    const beamGeo = new THREE.BoxGeometry(1, 1, 1);
    this.ceilingBeamsInst = new THREE.InstancedMesh(beamGeo, beamMat, 180);
    this.ceilingBeamsInst.frustumCulled = false;
    this.scene.add(this.ceilingBeamsInst);

    // 4 vertical book-lined walls of the ceiling breach shaft (for recursive fall)
    const shaftWallMat = new THREE.MeshStandardMaterial({
      map: this.textures.shelfMap,
      roughness: 0.9,
      color: new THREE.Color('#38281b'),
    });
    const shaftH = 26;
    const halfHole = 3.5;
    const wallThick = 1.2;
    const configs: Array<[number, number, number, number]> = [
      [0, -halfHole - wallThick / 2, halfHole * 2 + wallThick * 2, wallThick],
      [0, +halfHole + wallThick / 2, halfHole * 2 + wallThick * 2, wallThick],
      [-halfHole - wallThick / 2, 0, wallThick, halfHole * 2],
      [+halfHole + wallThick / 2, 0, wallThick, halfHole * 2],
    ];
    configs.forEach(([ox, oz, sx, sz]) => {
      const wg = new THREE.BoxGeometry(sx, shaftH, sz);
      const wm = new THREE.Mesh(wg, shaftWallMat);
      wm.position.set(ox, shaftH / 2, oz);
      this.ceilingShaftGroup.add(wm);
    });
    this.ceilingShaftGroup.visible = false;
    this.scene.add(this.ceilingShaftGroup);
  }

  private refreshCeilingBeams(playerX: number, playerZ: number): void {
    const spacing = 5.4; // Matches ceilingMap 0.185185 repeat!
    const snapX = Math.round(playerX / spacing) * spacing;
    const snapZ = Math.round(playerZ / spacing) * spacing;
    if (snapX === this.lastBeamSnapX && snapZ === this.lastBeamSnapZ) return;
    this.lastBeamSnapX = snapX;
    this.lastBeamSnapZ = snapZ;

    const dummy = new THREE.Object3D();
    let idx = 0;
    const span = 92;
    const holeActive = this.ceilingHoleUniform.value.w > 0.5;
    const holeX = this.ceilingHoleUniform.value.x;
    const holeZ = this.ceilingHoleUniform.value.y;

    for (let i = -8; i <= 8; i++) {
      const x = snapX + i * spacing;
      if (!holeActive || Math.abs(x - holeX) > 4.2) {
        dummy.position.set(x, CEILING_Y - 0.14, snapZ);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.28, 0.28, span);
        dummy.updateMatrix();
        this.ceilingBeamsInst.setMatrixAt(idx++, dummy.matrix);
      }

      const z = snapZ + i * spacing;
      if (!holeActive || Math.abs(z - holeZ) > 4.2) {
        dummy.position.set(snapX, CEILING_Y - 0.14, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(span, 0.28, 0.28);
        dummy.updateMatrix();
        this.ceilingBeamsInst.setMatrixAt(idx++, dummy.matrix);
      }
    }

    this.ceilingBeamsInst.count = idx;
    this.ceilingBeamsInst.instanceMatrix.needsUpdate = true;
  }

  /**
   * Builds the weathered dark slate/travertine entrance balcony with chiseled stone curb,
   * corner plinths, scattered pages, and sealed dark archive portal behind the player.
   */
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
    const balcH = ABYSS_DEPTH;
    const balcZCenter = (-1.55 + 5.60) * 0.5;

    const balcMesh = new THREE.Mesh(new THREE.BoxGeometry(balcW, balcH, balcD), marbleMat);
    balcMesh.position.set(0, -balcH * 0.5, balcZCenter);
    this.entranceGroup.add(balcMesh);

    // Chiseled weathered stone precipice curb & under-cornice along Z = -1.55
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

    // Flanking low weathered stone bollards/plinths on far left & right corners of balcony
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
      minY: -ABYSS_DEPTH,
      topY: 0.0,
      surface: 'stone',
    });

    // Sealed dark oak archive doorway behind player (Z = +5.50)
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

    // Balanced warm wall sconce behind player softly illuminating the entrance stone ledge
    const entranceSconce = new THREE.PointLight('#ddb27d', 2.1, 18.0, 1.75);
    entranceSconce.position.set(0, 4.2, 4.2);
    this.entranceGroup.add(entranceSconce);

    this.entranceColliders.push({
      minX: -8.0,
      maxX: 8.0,
      minZ: 5.35,
      maxZ: 7.5,
      minY: -10,
      topY: CEILING_Y,
      surface: 'wood',
    });

    this.scene.add(this.entranceGroup);
  }

  private buildInstancedPools(): void {
    const MAX_SHELVES = 6800;
    const MAX_PILASTERS = 14000;
    const MAX_LAMPS = 450;
    const MAX_FOLIOS = 1100;
    const MAX_PAGES = 900;
    const MAX_PLAQUES = 260;

    // 1. World-space Normal-Mapped Bookshelf Body
    const shelfMat = new THREE.MeshStandardMaterial({
      map: this.textures.shelfMap,
      normalMap: this.textures.shelfNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: this.textures.shelfRoughness,
      roughness: 0.88,
      metalness: 0.03,
    });

    shelfMat.onBeforeCompile = (shader) => {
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
           varying vec4 vInstanceMeta;`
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

           // Exact world-scale UV anchored to each shelf's topY (2.88m per 8-shelf repeat = 0.36m/shelf!)
           float horizC = abs(normal.x) > 0.5 ? wpShelf.z : wpShelf.x;
           vec2 sUV = vec2(
             horizC * 0.303 + aInstanceMeta.y,
             (aInstanceMeta.x - wpShelf.y) * 0.3472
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
           uniform vec3 uCameraPos;
           varying vec3 vWorldPosShelf;
           varying vec4 vInstanceMeta;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           diffuseColor.rgb *= vInstanceMeta.z;
           // Analytical chasm & depth ambient occlusion!
           float nearTopAO = smoothstep(0.0, 0.35, vInstanceMeta.x - vWorldPosShelf.y) * 0.18 + 0.82;
           float chasmDepthAO = clamp(1.0 - max(0.0, -vWorldPosShelf.y - 2.0) * 0.024, 0.08, 1.0);
           diffuseColor.rgb *= nearTopAO * chasmDepthAO;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distS = length(vWorldPosShelf - uCameraPos);
           float distFog = 1.0 - exp(-pow(distS * uFogDensity, 1.35));
           float abyssT = smoothstep(-3.0, -40.0, vWorldPosShelf.y);
           vec3 upperFog = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 110.0, distS));
           vec3 targetFog = mix(upperFog, uFogAbyssColor, abyssT * 0.94);
           float totalFog = clamp(max(distFog, abyssT * 0.86), 0.0, 0.99);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, targetFog, totalFog);`
        );
    };

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    this.shelfInstanceMetaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SHELVES * 4),
      4
    );
    unitBox.setAttribute('aInstanceMeta', this.shelfInstanceMetaAttr);

    this.shelfBodyInst = new THREE.InstancedMesh(unitBox, shelfMat, MAX_SHELVES);
    this.shelfBodyInst.frustumCulled = false;
    this.shelfBodyInst.count = 0;
    this.scene.add(this.shelfBodyInst);

    // 2. Walkable Weathered Dark Oak Roof Cap, 3D Crown Cornice & 3D Vertical Pilasters!
    const oakMat = new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.textures.woodRoughness,
      roughness: 0.68,
      metalness: 0.04,
      color: new THREE.Color('#96775a'),
    });
    this.applyWorldWoodShader(oakMat);

    this.shelfTopCapInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), oakMat, MAX_SHELVES);
    this.shelfTopCapInst.frustumCulled = false;
    this.scene.add(this.shelfTopCapInst);

    const corniceMat = oakMat.clone();
    corniceMat.color = new THREE.Color('#806348');
    this.applyWorldWoodShader(corniceMat);

    this.shelfCorniceInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), corniceMat, MAX_SHELVES);
    this.shelfCorniceInst.frustumCulled = false;
    this.scene.add(this.shelfCorniceInst);

    this.shelfPilasterInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), corniceMat, MAX_PILASTERS);
    this.shelfPilasterInst.frustumCulled = false;
    this.scene.add(this.shelfPilasterInst);

    // 3. Detailed 3D Antique Banker/Archive Lamps (restrained, moody, realistic!)
    const darkBronzeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#382b19'),
      roughness: 0.45,
      metalness: 0.72,
    });
    this.applyAtmosphericFogShader(darkBronzeMat);

    // Base + stem merged via cylinder
    const baseGeo = new THREE.CylinderGeometry(0.035, 0.13, 0.24, 10);
    this.lampBaseInst = new THREE.InstancedMesh(baseGeo, darkBronzeMat, MAX_LAMPS);
    this.lampBaseInst.frustumCulled = false;
    this.scene.add(this.lampBaseInst);

    // Amber-opal hooded shade
    const shadeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#d9ab6c'),
      emissive: new THREE.Color('#b87b35'),
      emissiveIntensity: 0.95,
      roughness: 0.35,
    });
    const shadeGeo = new THREE.SphereGeometry(0.115, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    this.lampShadeInst = new THREE.InstancedMesh(shadeGeo, shadeMat, MAX_LAMPS);
    this.lampShadeInst.frustumCulled = false;
    this.scene.add(this.lampShadeInst);

    // Tiny warm tungsten bulb core inside shade
    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffe2ad'),
    });
    const bulbGeo = new THREE.SphereGeometry(0.048, 8, 8);
    this.lampBulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, MAX_LAMPS);
    this.lampBulbInst.frustumCulled = false;
    this.scene.add(this.lampBulbInst);

    // Delicate, subtle atmospheric dust halo (0.52m, low opacity — NO giant orbs!)
    const haloMat = new THREE.MeshBasicMaterial({
      map: this.textures.glowMap,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.22,
    });
    const haloGeo = new THREE.PlaneGeometry(0.58, 0.58);
    this.lampHaloInst = new THREE.InstancedMesh(haloGeo, haloMat, MAX_LAMPS);
    this.lampHaloInst.frustumCulled = false;
    this.scene.add(this.lampHaloInst);

    // 4. Forgotten Stacks of Leather Folios + Scattered Fallen Pages!
    const folioMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      normalMap: this.textures.woodNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.82,
      metalness: 0.03,
    });
    this.applyAtmosphericFogShader(folioMat);
    const folioGeo = new THREE.BoxGeometry(0.40, 0.075, 0.28);
    this.folioInst = new THREE.InstancedMesh(folioGeo, folioMat, MAX_FOLIOS);
    this.folioInst.frustumCulled = false;
    this.scene.add(this.folioInst);

    const pageMat = new THREE.MeshStandardMaterial({
      map: this.textures.pageMap,
      roughness: 0.92,
      side: THREE.DoubleSide,
    });
    this.applyAtmosphericFogShader(pageMat);
    const pageGeo = new THREE.PlaneGeometry(0.24, 0.31);
    pageGeo.rotateX(-Math.PI / 2);
    this.pageInst = new THREE.InstancedMesh(pageGeo, pageMat, MAX_PAGES);
    this.pageInst.frustumCulled = false;
    this.scene.add(this.pageInst);

    // 5. Corroded Section Plaques
    const standGeo = new THREE.CylinderGeometry(0.016, 0.048, 0.42, 8);
    this.plaqueStandInst = new THREE.InstancedMesh(standGeo, darkBronzeMat, MAX_PLAQUES);
    this.plaqueStandInst.frustumCulled = false;
    this.scene.add(this.plaqueStandInst);

    const plateGeo = new THREE.BoxGeometry(0.36, 0.19, 0.022);
    this.plaquePlateMeshes = this.textures.plaqueMaps.map((pTex) => {
      const pm = new THREE.MeshStandardMaterial({
        map: pTex,
        roughness: 0.52,
        metalness: 0.58,
      });
      this.applyAtmosphericFogShader(pm);
      const im = new THREE.InstancedMesh(plateGeo, pm, MAX_PLAQUES);
      im.frustumCulled = false;
      im.count = 0;
      this.scene.add(im);
      return im;
    });
  }

  private applyWorldWoodShader(mat: THREE.MeshStandardMaterial): void {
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
           vec2 wUV = abs(normal.y) > 0.5 ? wpW.xz * 0.55 : vec2((wpW.x + wpW.z) * 0.55, wpW.y * 0.55);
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
          '#include <map_fragment>',
          `#include <map_fragment>
           float wDepthAO = clamp(1.0 - max(0.0, -vWPWood.y - 2.0) * 0.024, 0.08, 1.0);
           diffuseColor.rgb *= wDepthAO;`
        )
        .replace(
          '#include <fog_fragment>',
          `float distW = length(vWPWood - uCameraPos);
           float fW = 1.0 - exp(-pow(distW * uFogDensity, 1.35));
           float abW = smoothstep(-3.0, -40.0, vWPWood.y);
           vec3 uFogW = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 110.0, distW));
           vec3 tFogW = mix(uFogW, uFogAbyssColor, abW * 0.94);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, tFogW, clamp(max(fW, abW * 0.86), 0.0, 0.99));`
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
           float distFogP = 1.0 - exp(-pow(distP * uFogDensity, 1.35));
           float abyssTP = smoothstep(-3.0, -40.0, vWorldPosCustom.y);
           vec3 upperFogP = mix(uFogNearColor, uFogHorizonColor, smoothstep(12.0, 110.0, distP));
           vec3 targetFogP = mix(upperFogP, uFogAbyssColor, abyssTP * 0.94);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, targetFogP, clamp(max(distFogP, abyssTP * 0.86), 0.0, 0.99));`
        );
    };
  }

  /**
   * Builds the visible Lower Library Hall directly beneath the upper-tier chasms
   * (spanning Y = -47.5m .. -84m) so peering down or falling into any abyss
   * IMMEDIATELY reveals the next vast illuminated library hall below!
   */
  private buildLowerLibraryHall(): void {
    const COUNT = 1156; // 34 x 34 grid covering ~108m x 108m directly beneath the player
    const lowerBookGeo = new THREE.BoxGeometry(1, 1, 1);
    this.lowerMetaAttr = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4);
    lowerBookGeo.setAttribute('aInstanceMeta', this.lowerMetaAttr);

    // Reuse the normal-mapped book-shelf material + warm oak roof cap material!
    this.lowerShelfInst = new THREE.InstancedMesh(
      lowerBookGeo,
      this.shelfBodyInst.material,
      COUNT
    );
    this.lowerShelfInst.frustumCulled = false;
    this.scene.add(this.lowerShelfInst);

    this.lowerCapInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.shelfTopCapInst.material,
      COUNT
    );
    this.lowerCapInst.frustumCulled = false;
    this.scene.add(this.lowerCapInst);

    const lowerBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffdca0'),
    });
    this.lowerLampBulbInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.14, 8, 8),
      lowerBulbMat,
      320
    );
    this.lowerLampBulbInst.frustumCulled = false;
    this.scene.add(this.lowerLampBulbInst);
  }

  private refreshLowerLibraryHall(centerX: number, centerZ: number): void {
    this.lowerHallAnchor.set(centerX, centerZ);
    const step = GRID_PITCH * 1.5; // 3.15m grid in the lower vault
    const baseGX = Math.round(centerX / step);
    const baseGZ = Math.round(centerZ / step);

    const dummy = new THREE.Object3D();
    const meta = this.lowerMetaAttr.array as Float32Array;
    let idx = 0;
    let lampIdx = 0;
    const maxCount = this.lowerShelfInst.instanceMatrix.count;
    const maxLamps = this.lowerLampBulbInst.instanceMatrix.count;

    for (let dx = -16; dx <= 17; dx++) {
      for (let dz = -16; dz <= 17; dz++) {
        if (idx >= maxCount) break;
        const lgx = baseGX + dx;
        const lgz = baseGZ + dz;
        const h = hash2i(lgx + this.sectorOffsetX, lgz + this.sectorOffsetZ, this.worldSeed + 6203);
        // Leave narrow intersecting aisles in the lower hall too so it reads unmistakably as a library!
        if (h < 0.14 && (dx * dx + dz * dz) > 4) continue;

        const wx = lgx * step;
        const wz = lgz * step;
        const topY = this.getLowerHallImpactY(wx, wz);
        const sy = 30.0;
        const alongZ = hash2i(Math.floor(lgx / 3), Math.floor(lgz / 3), this.worldSeed + 6211) > 0.5;
        const sx = alongZ ? 1.55 : 2.95;
        const sz = alongZ ? 2.95 : 1.55;

        dummy.position.set(wx, topY - sy * 0.5 - 0.05, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        this.lowerShelfInst.setMatrixAt(idx, dummy.matrix);

        meta[idx * 4 + 0] = topY;
        meta[idx * 4 + 1] = h * 4.0;
        meta[idx * 4 + 2] = 0.88 + (h * 0.24);
        meta[idx * 4 + 3] = 0;

        dummy.position.set(wx, topY - 0.05, wz);
        dummy.scale.set(sx + 0.08, 0.10, sz + 0.08);
        dummy.updateMatrix();
        this.lowerCapInst.setMatrixAt(idx, dummy.matrix);

        if (lampIdx < maxLamps && h > 0.78) {
          dummy.position.set(wx, topY + 0.26, wz);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          this.lowerLampBulbInst.setMatrixAt(lampIdx, dummy.matrix);
          lampIdx++;
        }

        idx++;
      }
    }

    this.lowerShelfInst.count = idx;
    this.lowerShelfInst.instanceMatrix.needsUpdate = true;
    this.lowerMetaAttr.needsUpdate = true;

    this.lowerCapInst.count = idx;
    this.lowerCapInst.instanceMatrix.needsUpdate = true;

    this.lowerLampBulbInst.count = lampIdx;
    this.lowerLampBulbInst.instanceMatrix.needsUpdate = true;
  }

  /**
   * Distant brooding megastructure silhouettes & subtle dim horizon glints
   * (strictly setDrawRange so ZERO uninitialized points ever sit at origin!).
   */
  private buildHorizonSkyline(): void {
    const COUNT = 480;
    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color('#140f0b'),
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFogNearColor = this.fogUniforms.uFogNearColor;
      shader.uniforms.uFogHorizonColor = this.fogUniforms.uFogHorizonColor;
      shader.uniforms.uFogAbyssColor = this.fogUniforms.uFogAbyssColor;
      shader.uniforms.uFogDensity = this.fogUniforms.uFogDensity;
      shader.uniforms.uCameraPos = this.fogUniforms.uCameraPos;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWPHoriz;`)
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 wpH = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           vWPHoriz = wpH.xyz;`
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
           varying vec3 vWPHoriz;`
        )
        .replace(
          '#include <fog_fragment>',
          `float dH = length(vWPHoriz - uCameraPos);
           float fH = 1.0 - exp(-pow(dH * uFogDensity, 1.30));
           float abH = smoothstep(-3.0, -40.0, vWPHoriz.y);
           vec3 uCol = mix(uFogNearColor, uFogHorizonColor, smoothstep(14.0, 120.0, dH));
           vec3 tCol = mix(uCol, uFogAbyssColor, abH * 0.94);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, tCol, clamp(fH, 0.0, 0.97));`
        );
    };

    this.horizonInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, COUNT);
    this.horizonInst.frustumCulled = false;
    this.scene.add(this.horizonInst);

    const MAX_BEACONS = 180;
    const beaconGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(MAX_BEACONS * 3);
    beaconGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    beaconGeo.setDrawRange(0, 0);

    const beaconMat = new THREE.PointsMaterial({
      map: this.textures.glowMap,
      size: 0.75,
      sizeAttenuation: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: new THREE.Color('#9c784c'),
      opacity: 0.28,
    });
    this.horizonBeacons = new THREE.Points(beaconGeo, beaconMat);
    this.horizonBeacons.frustumCulled = false;
    this.scene.add(this.horizonBeacons);
  }

  private refreshHorizonSkyline(centerX: number, centerZ: number): void {
    this.horizonAnchor.set(centerX, centerZ);
    const dummy = new THREE.Object3D();
    const snapX = Math.floor(centerX / 24) * 24;
    const snapZ = Math.floor(centerZ / 24) * 24;

    let idx = 0;
    const maxCount = this.horizonInst.instanceMatrix.count;
    const posAttr = this.horizonBeacons.geometry.getAttribute('position') as THREE.BufferAttribute;
    const beaconPos = posAttr.array as Float32Array;
    const maxBeacons = beaconPos.length / 3;
    let bIdx = 0;

    for (let ring = 0; ring < maxCount; ring++) {
      const h1 = hash2i(ring + Math.floor(snapX), this.worldSeed, 511);
      const h2 = hash2i(ring + Math.floor(snapZ), this.worldSeed, 977);
      const angle = (ring / maxCount) * Math.PI * 2 + (h1 - 0.5) * 0.08;
      const radius = 88 + h2 * 125;

      const wx = snapX + Math.cos(angle) * radius;
      const wz = snapZ + Math.sin(angle) * radius;

      const tall =
        h1 > 0.72
          ? CEILING_Y
          : -12 + Math.pow(hash2i(Math.floor(wx), Math.floor(wz), this.worldSeed), 1.35) * 21.5;
      const sy = tall + ABYSS_DEPTH;
      const alongZ = h1 > 0.5;
      const sx = alongZ ? 1.8 : 6.5 + h2 * 9.5;
      const sz = alongZ ? 6.5 + h2 * 9.5 : 1.8;

      dummy.position.set(wx, tall - sy * 0.5, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      this.horizonInst.setMatrixAt(idx++, dummy.matrix);

      if (bIdx < maxBeacons && ring % 3 === 0) {
        beaconPos[bIdx * 3 + 0] = wx;
        beaconPos[bIdx * 3 + 1] = ring % 9 === 0 ? -16 - h1 * 28 : Math.min(CEILING_Y - 1.4, tall + 0.25);
        beaconPos[bIdx * 3 + 2] = wz;
        bIdx++;
      }
    }

    this.horizonInst.count = idx;
    this.horizonInst.instanceMatrix.needsUpdate = true;

    this.horizonBeacons.geometry.setDrawRange(0, bIdx);
    posAttr.needsUpdate = true;
  }

  private buildLampLightPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const pl = new THREE.PointLight('#e8b878', 0, 15.5, 1.7);
      this.scene.add(pl);
      this.lampLights.push(pl);
    }
  }

  /**
   * Core procedural cell blueprint across all 5 Liminal Library Sectors!
   */
  private sampleCellRaw(gx: number, gz: number): CellInfo {
    const sgx = gx + this.sectorOffsetX;
    const sgz = gz + this.sectorOffsetZ;
    const sector = this.classifySector(sgx, sgz, gx, gz);

    const empty: CellInfo = {
      exists: false,
      topY: -999,
      axis: 'Z',
      sector,
      tiltX: 0,
      tiltZ: 0,
      connectPosZ: false,
      connectPosX: false,
      reachesCeiling: false,
      hasLamp: false,
      lampUnstable: false,
      hasAbyssLamp: false,
      abyssLampY: -24,
      hasBookStack: false,
      scatteredPages: 0,
      plaqueVariant: -1,
    };

    // -------------------------------------------------------------------------
    // SECTOR 1: ENTRANCE THRESHOLD CASCADE ("threshold")
    // -------------------------------------------------------------------------
    if (!this.isAlternateAbyssRealm) {
      if (Math.abs(gx) <= 2 && gz >= 0 && gz <= 2) {
        return empty; // Occupied by Stone Balcony
      }

      if (Math.abs(gx) <= 5 && gz === 3) {
        return { ...empty, exists: true, topY: CEILING_Y, axis: 'X', reachesCeiling: true };
      }

      if ((Math.abs(gx) === 3 || Math.abs(gx) === 4) && gz >= -1 && gz <= 2) {
        return { ...empty, exists: true, topY: CEILING_Y, axis: 'Z', reachesCeiling: true };
      }

      if (Math.abs(gx) <= 6 && gz <= -1 && gz >= -14) {
        const distForward = -gz;
        const absX = Math.abs(gx);

        if (gx === 0 && distForward >= 9 && distForward <= 11) return empty;
        if (absX === 2 && (distForward === 7 || distForward === 8)) return empty;

        const isForkRow = distForward === 5 || distForward === 10 || distForward === 14;
        const axis: 'Z' | 'X' = isForkRow && absX >= 1 ? 'X' : 'Z';

        let topY: number;
        if (absX <= 1) {
          topY = -0.22 - (distForward - 1) * 0.56 - (absX === 0 ? 0.14 : 0.0);
        } else {
          const flankBase = Math.min(CEILING_Y - 0.5, (absX - 1) * 2.25 + 3.4);
          topY = flankBase - distForward * 0.80;
        }
        topY = Math.round(topY / 0.36) * 0.36;

        const hasScenicLamp =
          (gx === -3 && gz === -3) ||
          (gx === 3 && gz === -5) ||
          (gx === -1 && gz === -6) ||
          (gx === 2 && gz === -9) ||
          (gx === -4 && gz === -11) ||
          (gx === 0 && gz === -13);

        const hProp = hash2i(gx, gz, this.worldSeed + 71);
        return {
          ...empty,
          exists: true,
          topY,
          axis,
          reachesCeiling: topY >= CEILING_Y - 0.25,
          hasLamp: hasScenicLamp,
          lampUnstable: gx === 2 && gz === -9,
          hasAbyssLamp: absX === 2 && distForward === 9,
          abyssLampY: -20,
          hasBookStack: !hasScenicLamp && absX <= 2 && (distForward === 3 || distForward === 8 || hProp > 0.85),
          scatteredPages: absX <= 2 && distForward <= 4 ? 2 : 0,
          plaqueVariant: gx === 1 && gz === -4 ? 0 : gx === -1 && gz === -10 ? 1 : gx === 2 && gz === -6 ? 2 : -1,
        };
      }
    }

    // Ceiling breach shaft clearance during recursive fall
    if (this.isAlternateAbyssRealm) {
      const wx = gx * GRID_PITCH;
      const wz = gz * GRID_PITCH;
      const dx = Math.abs(wx - this.ceilingHoleUniform.value.x);
      const dz = Math.abs(wz - this.ceilingHoleUniform.value.y);
      if (dx < 2.4 && dz < 2.4) {
        return {
          ...empty,
          exists: true,
          topY: -9.36,
          axis: 'Z',
          hasLamp: dx < 1.1 && dz > 1.0,
        };
      }
    }

    // -------------------------------------------------------------------------
    // MULTI-BIOME ENDLESS 90°-INTERSECTING ARCHIVE ("dense_stacks" | "abyssal_well" | "sunken_ruin" | "ceiling_gallery")
    // -------------------------------------------------------------------------
    const macroX = Math.floor(sgx / 6);
    const macroZ = Math.floor(sgz / 6);
    const macroHash = hash2i(macroX, macroZ, this.worldSeed + 101);
    const cellHash = hash2i(sgx, sgz, this.worldSeed + 303);

    const localX = ((sgx % 6) + 6) % 6;
    const localZ = ((sgz % 6) + 6) % 6;
    const isArteryBorder = localX === 0 || localZ === 0;

    // SECTOR 3: ABYSSAL WELL ("abyssal_well") — Vast sunken vertical shaft with concentric stepped rings!
    if (sector === 'abyssal_well') {
      const wellCellX = Math.round(sgx / 22) * 22;
      const wellCellZ = Math.round(sgz / 22) * 22;
      const dxW = sgx - wellCellX;
      const dzW = sgz - wellCellZ;
      const distW = Math.hypot(dxW, dzW);

      // Solitary ceiling-high monolith pillar right in the eye of the abyssal shaft!
      if (distW < 1.2) {
        return { ...empty, exists: true, topY: CEILING_Y, axis: 'Z', reachesCeiling: true };
      }
      // Open bottomless void ring around the central monolith!
      if (distW < 4.2) {
        return empty;
      }

      // Concentric stepped shelf-terraces descending toward the lip of the well
      const axis: 'Z' | 'X' = Math.abs(dxW) > Math.abs(dzW) ? 'Z' : 'X';
      const ringHeight = -10.8 + (distW - 4.2) * 1.95;
      const topY = Math.round(ringHeight / 0.72) * 0.72;
      return {
        ...empty,
        exists: true,
        topY: Math.max(-12.24, Math.min(4.32, topY)),
        axis,
        hasLamp: cellHash > 0.87,
        lampUnstable: cellHash > 0.95,
        hasAbyssLamp: distW < 5.3 && cellHash > 0.72,
        abyssLampY: -16 - hash2i(sgx, sgz, 881) * 26,
        hasBookStack: cellHash > 0.78 && cellHash <= 0.87,
        plaqueVariant: distW >= 5.0 && distW < 6.0 && cellHash > 0.92 ? 3 : -1,
      };
    }

    // Courtyard voids & 1-cell parkour gaps
    if (!isArteryBorder && sector !== 'dense_stacks' && macroHash > 0.72 && localX >= 2 && localX <= 4 && localZ >= 2 && localZ <= 4) {
      return empty;
    }
    const gapChance = sector === 'sunken_ruin' ? 0.17 : sector === 'dense_stacks' ? 0.08 : 0.12;
    if (!isArteryBorder && cellHash < gapChance) {
      return empty;
    }

    const axis: 'Z' | 'X' =
      localZ === 0 ? 'X' : localX === 0 ? 'Z' : macroHash < 0.5 ? 'Z' : 'X';

    // Continuous smooth base height + biome elevation bias so transitions between biomes stay jumpable!
    const basinWave = fbm2D(sgx * 0.042, sgz * 0.042, this.worldSeed + 505, 3);
    const detailStep = fbm2D(sgx * 0.12, sgz * 0.12, this.worldSeed + 707, 2);

    let biomeBias = 0;
    if (sector === 'ceiling_gallery') {
      biomeBias = 5.4; // High shelves right beneath the hanging ceiling books!
    } else if (sector === 'dense_stacks') {
      biomeBias = 2.6; // Tall claustrophobic canyons, with high non-arterial walls!
    } else if (sector === 'sunken_ruin') {
      biomeBias = -2.4; // Settled, sunken decaying archive rows
    }

    // Smoothly blend biome bias using continuous noise so edges don't cliff-jump
    const smoothBiasWeight = fbm2D(sgx * 0.032 + 11.3, sgz * 0.032 - 7.1, this.worldSeed + 401, 2);
    let rawY = -6.8 + basinWave * 9.2 + (detailStep - 0.5) * 3.8 + biomeBias * (0.55 + smoothBiasWeight * 0.65);

    let reachesCeiling = false;
    // In 'dense_stacks', interior blocks often soar straight up to the ceiling like towering walls!
    if (!isArteryBorder && sector === 'dense_stacks' && localX >= 2 && localX <= 4 && cellHash > 0.52) {
      rawY = CEILING_Y;
      reachesCeiling = true;
    } else if (!isArteryBorder && localX === 3 && localZ === 3 && macroHash < 0.16 && cellHash > 0.62) {
      rawY = CEILING_Y;
      reachesCeiling = true;
    } else {
      rawY = Math.round(rawY / 0.72) * 0.72;
      // Leave at least 2.25m headroom beneath the 11.2m ceiling on walkable shelves!
      rawY = Math.max(-13.68, Math.min(CEILING_Y - 2.32, rawY));
    }

    // Very subtle architectural settle angle in 'sunken_ruin' (strictly top-pivoted so books NEVER shift sideways!)
    let tiltX = 0;
    let tiltZ = 0;
    if (sector === 'sunken_ruin' && !reachesCeiling) {
      tiltX = (hash2i(sgx, sgz, 1451) - 0.5) * 0.014;
      tiltZ = (hash2i(sgx, sgz, 1783) - 0.5) * 0.014;
    }

    const hasLamp = !reachesCeiling && cellHash > 0.92;
    const lampUnstable = sector === 'sunken_ruin' || cellHash > 0.965;
    const hasAbyssLamp = !hasLamp && cellHash > 0.895 && cellHash <= 0.92;
    const hasBookStack =
      !reachesCeiling &&
      !hasLamp &&
      cellHash > (sector === 'sunken_ruin' ? 0.70 : 0.80) &&
      cellHash <= 0.895;
    const scatteredPages =
      !reachesCeiling && sector === 'sunken_ruin' && cellHash > 0.62
        ? 1 + Math.floor(hash2i(sgx, sgz, 2027) * 3)
        : !reachesCeiling && cellHash > 0.88
        ? 1
        : 0;
    const plaqueVariant =
      !reachesCeiling && !hasLamp && cellHash > 0.735 && cellHash <= 0.798
        ? Math.floor(hash2i(sgx, sgz, this.worldSeed + 999) * 4)
        : -1;

    return {
      exists: true,
      topY: rawY,
      axis,
      sector,
      tiltX,
      tiltZ,
      connectPosZ: false,
      connectPosX: false,
      reachesCeiling,
      hasLamp,
      lampUnstable,
      hasAbyssLamp,
      abyssLampY: -16 - hash2i(sgx, sgz, this.worldSeed + 419) * 26,
      hasBookStack,
      scatteredPages,
      plaqueVariant,
    };
  }

  private getCellWithConnections(gx: number, gz: number): CellInfo {
    const c = this.sampleCellRaw(gx, gz);
    if (!c.exists) return c;

    if (c.axis === 'Z') {
      const nz = this.sampleCellRaw(gx, gz + 1);
      const breakHash = hash2i(gx + this.sectorOffsetX, gz + this.sectorOffsetZ, this.worldSeed + 1231);
      if (nz.exists && nz.axis === 'Z' && Math.abs(c.topY - nz.topY) <= 1.85 && breakHash > 0.25) {
        c.connectPosZ = true;
      }
    }

    if (c.axis === 'X') {
      const nx = this.sampleCellRaw(gx + 1, gz);
      const breakHash = hash2i(gx + this.sectorOffsetX, gz + this.sectorOffsetZ, this.worldSeed + 1619);
      if (nx.exists && nx.axis === 'X' && Math.abs(c.topY - nx.topY) <= 1.85 && breakHash > 0.25) {
        c.connectPosX = true;
      }
    }

    return c;
  }

  private generateChunk(cx: number, cz: number): ChunkData {
    const key = `${cx},${cz}`;
    const chunk: ChunkData = {
      cx,
      cz,
      key,
      colliders: [],
      shelfBoxes: [],
      lamps: [],
      bookStacks: [],
      pages: [],
      plaques: [],
    };

    const startGX = cx * CHUNK_CELLS;
    const startGZ = cz * CHUNK_CELLS;

    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      for (let lz = 0; lz < CHUNK_CELLS; lz++) {
        const gx = startGX + lx;
        const gz = startGZ + lz;
        const cell = this.getCellWithConnections(gx, gz);
        if (!cell.exists) continue;

        const wx = gx * GRID_PITCH;
        const wz = gz * GRID_PITCH;
        const sy = Math.max(8.0, cell.topY - UPPER_TIER_BOTTOM_Y);

        const seedU = hash2i(gx, gz, this.worldSeed + 41) * 5.0;
        const tint = 0.78 + hash2i(gx, gz, this.worldSeed + 83) * 0.34;

        chunk.shelfBoxes.push({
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
        });

        chunk.colliders.push({
          minX: wx - SHELF_WIDTH * 0.5,
          maxX: wx + SHELF_WIDTH * 0.5,
          minZ: wz - SHELF_WIDTH * 0.5,
          maxZ: wz + SHELF_WIDTH * 0.5,
          minY: UPPER_TIER_BOTTOM_Y,
          topY: cell.topY,
          surface: 'wood',
        });

        if (cell.connectPosZ) {
          const nz = this.sampleCellRaw(gx, gz + 1);
          const spanTopY = Math.min(cell.topY, nz.topY);
          const spanSy = Math.max(8.0, spanTopY - UPPER_TIER_BOTTOM_Y);
          const spanZ = wz + GRID_PITCH * 0.5;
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
            hasCornice: spanTopY < CEILING_Y - 0.25,
          });

          chunk.colliders.push({
            minX: wx - SHELF_WIDTH * 0.5,
            maxX: wx + SHELF_WIDTH * 0.5,
            minZ: spanZ - GAP_WIDTH * 0.5,
            maxZ: spanZ + GAP_WIDTH * 0.5,
            minY: UPPER_TIER_BOTTOM_Y,
            topY: spanTopY,
            surface: 'wood',
          });
        }

        if (cell.connectPosX) {
          const nx = this.sampleCellRaw(gx + 1, gz);
          const spanTopY = Math.min(cell.topY, nx.topY);
          const spanSy = Math.max(8.0, spanTopY - UPPER_TIER_BOTTOM_Y);
          const spanX = wx + GRID_PITCH * 0.5;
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
            hasCornice: spanTopY < CEILING_Y - 0.25,
          });

          chunk.colliders.push({
            minX: spanX - GAP_WIDTH * 0.5,
            maxX: spanX + GAP_WIDTH * 0.5,
            minZ: wz - SHELF_WIDTH * 0.5,
            maxZ: wz + SHELF_WIDTH * 0.5,
            minY: UPPER_TIER_BOTTOM_Y,
            topY: spanTopY,
            surface: 'wood',
          });
        }

        if (cell.hasLamp) {
          const offX = (hash2i(gx, gz, 17) - 0.5) * 0.36;
          const offZ = (hash2i(gx, gz, 29) - 0.5) * 0.36;
          chunk.lamps.push({
            x: wx + offX,
            y: cell.topY,
            z: wz + offZ,
            intensity: 2.65,
            unstable: cell.lampUnstable,
            phase: hash2i(gx, gz, 91) * 20.0,
          });
        }

        if (cell.hasAbyssLamp) {
          chunk.lamps.push({
            x: wx + (cell.axis === 'Z' ? 0.60 : 0),
            y: cell.abyssLampY,
            z: wz + (cell.axis === 'X' ? 0.60 : 0),
            intensity: 1.15,
            unstable: true,
            phase: hash2i(gx, gz, 97) * 20.0,
          });
        }

        if (cell.hasBookStack) {
          const stackCount = 2 + Math.floor(hash2i(gx, gz, 61) * 4);
          const baseX = wx + (hash2i(gx, gz, 67) - 0.5) * 0.44;
          const baseZ = wz + (hash2i(gx, gz, 73) - 0.5) * 0.44;
          const toppled = cell.sector === 'sunken_ruin' && hash2i(gx, gz, 79) > 0.55;

          for (let s = 0; s < stackCount; s++) {
            chunk.bookStacks.push({
              x: baseX + (hash3i(gx, s, gz, 11) - 0.5) * (toppled ? 0.26 : 0.06),
              y: toppled ? cell.topY + 0.045 : cell.topY + 0.038 + s * 0.076,
              z: baseZ + (hash3i(gx, s, gz, 19) - 0.5) * (toppled ? 0.26 : 0.06),
              rotY: hash3i(gx, s, gz, 23) * Math.PI,
              rotZ: toppled && s === stackCount - 1 ? 0.28 : 0,
              scale: 0.85 + hash3i(gx, s, gz, 31) * 0.32,
              colorIdx: Math.floor(hash3i(gx, s, gz, 37) * 6),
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
          const sgxP = gx + this.sectorOffsetX;
          const sgzP = gz + this.sectorOffsetZ;
          // Wide prime spatial hash across all 168 unique lore plaques!
          const rawMix = Math.abs(
            Math.imul(sgxP, 73856093) ^
              Math.imul(sgzP, 19349663) ^
              Math.imul(this.worldSeed & 0xffff, 83492791)
          );
          const inscrIdx = rawMix % PLAQUE_INSCRIPTIONS.length;
          const [codeText, subText] = PLAQUE_INSCRIPTIONS[inscrIdx];
          chunk.plaques.push({
            x: wx + (cell.axis === 'Z' ? 0.35 : 0.0),
            y: cell.topY,
            z: wz + (cell.axis === 'X' ? 0.35 : 0.0),
            rotY: hash2i(gx, gz, 613) * Math.PI * 2,
            variant: inscrIdx % this.plaquePlateMeshes.length,
            codeText,
            subText,
          });
        }
      }
    }

    return chunk;
  }

  public updateAroundPlayer(playerX: number, playerZ: number, force = false): void {
    this.ceilingMesh.position.x = playerX;
    this.ceilingMesh.position.z = playerZ;
    this.refreshCeilingBeams(playerX, playerZ);

    if (this.horizonAnchor.distanceTo(new THREE.Vector2(playerX, playerZ)) > 32 || force) {
      this.refreshHorizonSkyline(playerX, playerZ);
    }
    if (this.lowerHallAnchor.distanceTo(new THREE.Vector2(playerX, playerZ)) > 18 || force) {
      this.refreshLowerLibraryHall(playerX, playerZ);
    }

    const cx = Math.floor(playerX / (CHUNK_CELLS * GRID_PITCH));
    const cz = Math.floor(playerZ / (CHUNK_CELLS * GRID_PITCH));

    if (!force && cx === this.lastCenterChunkX && cz === this.lastCenterChunkZ) {
      return;
    }
    this.lastCenterChunkX = cx;
    this.lastCenterChunkZ = cz;

    const neededKeys = new Set<string>();
    for (let dx = -ACTIVE_RADIUS; dx <= ACTIVE_RADIUS; dx++) {
      for (let dz = -ACTIVE_RADIUS; dz <= ACTIVE_RADIUS; dz++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        const key = `${ncx},${ncz}`;
        neededKeys.add(key);
        if (!this.chunks.has(key)) {
          this.chunks.set(key, this.generateChunk(ncx, ncz));
        }
      }
    }

    for (const k of this.chunks.keys()) {
      if (!neededKeys.has(k)) {
        this.chunks.delete(k);
      }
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
    ];

    let shelfIdx = 0;
    let capIdx = 0;
    let corniceIdx = 0;
    let pilasterIdx = 0;
    let lampIdx = 0;
    let folioIdx = 0;
    let pageIdx = 0;
    let standIdx = 0;
    const plateCounts = this.plaquePlateMeshes.map(() => 0);

    const maxShelves = this.shelfBodyInst.instanceMatrix.count;
    const maxPilasters = this.shelfPilasterInst.instanceMatrix.count;
    const maxLamps = this.lampBaseInst.instanceMatrix.count;
    const maxFolios = this.folioInst.instanceMatrix.count;
    const maxPages = this.pageInst.instanceMatrix.count;
    const maxPlaques = this.plaqueStandInst.instanceMatrix.count;
    const metaArray = this.shelfInstanceMetaAttr.array as Float32Array;

    this.activeLamps = [];
    this.activePlaques = [];

    for (const chunk of this.chunks.values()) {
      for (const sb of chunk.shelfBoxes) {
        if (shelfIdx >= maxShelves) break;

        // Top-pivoted transform so shelfBodyInst, shelfTopCapInst, shelfCorniceInst & pilasters NEVER drift sideways!
        const bodyHalfDrop = sb.sy * 0.5 + 0.04;
        const bodyPivotX = sb.x + Math.sin(sb.tiltZ) * bodyHalfDrop;
        const bodyPivotZ = sb.z - Math.sin(sb.tiltX) * bodyHalfDrop;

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

        // Solid weathered oak top plank cap
        if (capIdx < maxShelves) {
          dummy.position.set(sb.x, sb.topY - 0.035, sb.z);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx + 0.02, 0.07, sb.sz + 0.02);
          dummy.updateMatrix();
          this.shelfTopCapInst.setMatrixAt(capIdx++, dummy.matrix);
        }

        // Protruding 3D molded crown cornice
        if (sb.hasCornice && corniceIdx < maxShelves) {
          dummy.position.set(sb.x, sb.topY - 0.12, sb.z);
          dummy.rotation.set(sb.tiltX, 0, sb.tiltZ);
          dummy.scale.set(sb.sx + 0.11, 0.14, sb.sz + 0.11);
          dummy.updateMatrix();
          this.shelfCorniceInst.setMatrixAt(corniceIdx++, dummy.matrix);
        }

        // 3D Vertical Corner Pilaster Strips (top-pivoted cleanly with the shelf!)
        if (pilasterIdx + 2 <= maxPilasters && sb.sx >= 1.05 && sb.sz >= 1.05) {
          const pilH = Math.min(sb.sy - 0.2, 26.0);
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
        if (standIdx >= maxPlaques) break;
        this.activePlaques.push(pq);

        dummy.position.set(pq.x, pq.y + 0.21, pq.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.plaqueStandInst.setMatrixAt(standIdx++, dummy.matrix);

        const v = pq.variant;
        const pCount = plateCounts[v];
        if (pCount < maxPlaques) {
          dummy.position.set(pq.x, pq.y + 0.43, pq.z);
          dummy.rotation.set(-0.22, pq.rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          this.plaquePlateMeshes[v].setMatrixAt(pCount, dummy.matrix);
          plateCounts[v] = pCount + 1;
        }
      }
    }

    this.shelfBodyInst.count = shelfIdx;
    this.shelfBodyInst.instanceMatrix.needsUpdate = true;
    this.shelfInstanceMetaAttr.needsUpdate = true;

    this.shelfTopCapInst.count = capIdx;
    this.shelfTopCapInst.instanceMatrix.needsUpdate = true;

    this.shelfCorniceInst.count = corniceIdx;
    this.shelfCorniceInst.instanceMatrix.needsUpdate = true;

    this.shelfPilasterInst.count = pilasterIdx;
    this.shelfPilasterInst.instanceMatrix.needsUpdate = true;

    this.lampBaseInst.count = lampIdx;
    this.lampShadeInst.count = lampIdx;
    this.lampBulbInst.count = lampIdx;
    this.lampHaloInst.count = lampIdx;
    this.lampBaseInst.instanceMatrix.needsUpdate = true;
    this.lampShadeInst.instanceMatrix.needsUpdate = true;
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

  public updatePerFrame(camera: THREE.Camera, time: number): number {
    const camPos = camera.position;
    this.fogUniforms.uCameraPos.value.copy(camPos);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < this.activeLamps.length; i++) {
      const lp = this.activeLamps[i];
      dummy.position.set(lp.x, lp.y + 0.22, lp.z);
      dummy.quaternion.copy(camera.quaternion);

      let flicker = 0.95 + Math.sin(time * 3.2 + lp.phase) * 0.05;
      if (lp.unstable) {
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

    const scored = this.activeLamps.map((lp) => {
      const dx = lp.x - camPos.x;
      const dy = lp.y - camPos.y;
      const dz = lp.z - camPos.z;
      return { lp, d2: dx * dx + dy * dy + dz * dz };
    });
    scored.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.lampLights.length; i++) {
      const light = this.lampLights[i];
      if (i < scored.length && scored[i].d2 < 32 * 32) {
        const { lp, d2 } = scored[i];
        light.position.set(lp.x, lp.y + 0.34, lp.z);
        const fade = 1.0 - Math.min(1.0, Math.sqrt(d2) / 32.0);
        let flicker = 0.96 + 0.04 * Math.sin(time * 5.1 + lp.phase);
        if (lp.unstable) {
          const g = Math.sin(time * 23.0 + lp.phase * 3.1) * Math.sin(time * 7.3 + lp.phase);
          if (g > 0.72) flicker = 0.15;
        }
        light.intensity = lp.intensity * fade * flicker;
      } else {
        light.intensity = 0;
      }
    }

    return scored.length > 0 ? Math.sqrt(scored[0].d2) : 999;
  }

  public queryNearbyColliders(x: number, z: number, out: AABBCollider[]): void {
    out.length = 0;

    if (!this.isAlternateAbyssRealm) {
      for (let i = 0; i < this.entranceColliders.length; i++) {
        const c = this.entranceColliders[i];
        if (x + 3.5 >= c.minX && x - 3.5 <= c.maxX && z + 3.5 >= c.minZ && z - 3.5 <= c.maxZ) {
          out.push(c);
        }
      }
    }

    const cx = Math.floor(x / (CHUNK_CELLS * GRID_PITCH));
    const cz = Math.floor(z / (CHUNK_CELLS * GRID_PITCH));

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const chunk = this.chunks.get(`${cx + dx},${cz + dz}`);
        if (!chunk) continue;
        for (let i = 0; i < chunk.colliders.length; i++) {
          const c = chunk.colliders[i];
          if (x + 2.8 >= c.minX && x - 2.8 <= c.maxX && z + 2.8 >= c.minZ && z - 2.8 <= c.maxZ) {
            out.push(c);
          }
        }
      }
    }
  }

  public findFocusedPlaque(camPos: THREE.Vector3, camDir: THREE.Vector3): PlaqueInstance | null {
    let best: PlaqueInstance | null = null;
    let bestScore = 0.942;

    for (let i = 0; i < this.activePlaques.length; i++) {
      const pq = this.activePlaques[i];
      const dx = pq.x - camPos.x;
      const dy = pq.y + 0.43 - camPos.y;
      const dz = pq.z - camPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > 4.2 * 4.2 || distSq < 0.05) continue;

      const invD = 1.0 / Math.sqrt(distSq);
      const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) * invD;
      if (dot > bestScore) {
        bestScore = dot;
        best = pq;
      }
    }
    return best;
  }
}
