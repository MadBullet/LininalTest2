import * as THREE from 'three';
import type { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { AABBCollider } from './ChunkBuilder';
import {
  PENCIL_WINDOW_SECRET_COUNT,
  PENCIL_WINDOW_SECRETS,
  renderPencilWindowSecretCanvas,
  type PencilWindowSecretSpec,
} from '../graphics/PencilWindowSecrets';
import {
  WAKEUP_DOOR_H,
  WAKEUP_DOOR_HALF_W,
  WAKEUP_DOOR_PLANE_Z,
} from './biome/biomeShared';

export type WakeupRoomPromptKind = 'door' | 'window' | null;

export interface WakeupRoomInteractHint {
  kind: WakeupRoomPromptKind;
  text: string;
}

export interface WakeupCameraPose {
  active: boolean;
  eyePos: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  eyelidOpen: number;
  justFinishedStandup: boolean;
  standFeetPos: THREE.Vector3;
  standYaw: number;
  standPitch: number;
}

export interface WakeupRoomAudioMix {
  /** 1.0 inside closed room -> fades out as player walks out into the dream world */
  roomGain: number;
  /** Strictly 0.0 while inside with door closed! Smoothly bleeds in as door swings open! */
  worldGain: number;
  playerInside: boolean;
}

export interface WakeupRoomUpdateResult {
  pose: WakeupCameraPose;
  /** True on the exact frame the door finishes opening for the first time */
  justOpenedDoor: boolean;
  /** True on the exact frame the player walks out past the door threshold into the world */
  justSteppedOutIntoWorld: boolean;
  /** True on the exact frame the door quietly closes behind the player after walking away */
  justAutoClosedDoor: boolean;
  /** Legacy flag kept for test compatibility (true once door is open) */
  exitTransitionReady: boolean;
  audioMix: WakeupRoomAudioMix;
}

const ROOM_HALF_X = 2.7; // 5.4m wide
const ROOM_HALF_Z = 2.3; // 4.6m deep
const ROOM_HEIGHT = 2.88;
/** World Z of room center so its North doorway wall aligns flush at z = WAKEUP_DOOR_PLANE_Z (5.20m) */
export const WAKEUP_ROOM_CENTER_Z = WAKEUP_DOOR_PLANE_Z + ROOM_HALF_Z; // 7.50m
const WAKEUP_DURATION = 2.05;
const AUTO_CLOSE_DISTANCE = 10.5;

/**
 * Physically Attached Soviet Wakeup Bedroom ("Комната пробуждения", v1.3):
 * - Positioned directly behind the active biome's rear doorway wall at z ∈ [5.20, 9.80]!
 * - The real dream world is already generated and visibly standing right outside the door.
 * - While the door is closed, the outside world's audio is 100% muted (`worldGain === 0`).
 * - Pressing [E] physically swings the wooden door inward on its hinges, letting outside sound
 *   rush in and allowing the player to walk directly out through the threshold into the world!
 * - Variant A behavior: door stays open behind the player so they can look back or step back in,
 *   and quietly latches shut once they walk >10.5m away (or manually close it with [E]).
 * - Pencil-drawn window on the east wall supports 28 distinct unsettling/eerie hand-drawn
 *   variations & inscriptions that redraw dynamically on [E]!
 */
export class SovietWakeupRoom {
  public readonly group = new THREE.Group();
  /** Static walls/floor/ceiling/furniture colliders (world-space) */
  public readonly colliders: AABBCollider[] = [];
  /** Dynamic collider blocking the doorway strictly while the door leaf is closed */
  private readonly doorLeafCollider: AABBCollider;

  private readonly ceilingLight: THREE.PointLight;
  private readonly lampBulbMat: THREE.MeshBasicMaterial;
  private readonly pencilWindowMat: THREE.MeshStandardMaterial;
  private readonly normalWindowTex: THREE.Texture;
  private readonly fallbackSecretWindowTex: THREE.Texture;
  private dynamicSecretCanvas: HTMLCanvasElement | null = null;
  private dynamicSecretTex: THREE.CanvasTexture | null = null;
  private readonly exitDoorPivot = new THREE.Group();

  private active = false;
  private wakeupTimer = 0;
  private wakeupPlaying = false;
  private panicWakeup = false;
  private windowSecretRevealed = false;
  private windowSecretCooldown = 0;
  private lastSecretVariant = -1;
  private seenSecretVariants = new Set<number>();
  private lightFlickerTimer = 0;

  // Physical hinge door state
  private doorTargetOpen = false;
  private doorOpenProgress = 0;
  private hasAnnouncedWorldEntry = false;
  private hasSteppedOutside = false;

  // Key interactive points in WORLD coordinates (room centered at (0, 0, WAKEUP_ROOM_CENTER_Z))
  public readonly doorPos = new THREE.Vector3(0.0, 1.18, WAKEUP_DOOR_PLANE_Z + 0.10);
  public readonly windowPos = new THREE.Vector3(ROOM_HALF_X - 0.12, 1.48, WAKEUP_ROOM_CENTER_Z - 0.15);
  public readonly standFeetPos = new THREE.Vector3(-0.65, 0.01, WAKEUP_ROOM_CENTER_Z + 0.55);

  private readonly scratchPose: WakeupCameraPose = {
    active: false,
    eyePos: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    eyelidOpen: 1,
    justFinishedStandup: false,
    standFeetPos: new THREE.Vector3(-0.65, 0.01, WAKEUP_ROOM_CENTER_Z + 0.55),
    standYaw: -1.18,
    standPitch: -0.04,
  };
  // Scratch audio mix — переиспользуется вместо new {roomGain, worldGain, playerInside} каждый вызов computeAudioMix (GC паузы!)
  private readonly scratchAudioMix: WakeupRoomAudioMix = { roomGain: 0, worldGain: 0, playerInside: false };
  // Scratch update result — переиспользуется вместо new {pose, justOpenedDoor, …} каждый кадр в update() (GC паузы!)
  private readonly scratchUpdateResult: WakeupRoomUpdateResult = {
    pose: this.scratchPose,
    justOpenedDoor: false,
    justSteppedOutIntoWorld: false,
    justAutoClosedDoor: false,
    exitTransitionReady: false,
    audioMix: this.scratchAudioMix,
  };

  constructor(scene: THREE.Scene, textures: LibraryTextureSet) {
    this.group.name = 'SovietWakeupRoom';
    this.group.visible = false;

    const cz = WAKEUP_ROOM_CENTER_Z;
    const wpTex = textures.sovietWallpaperMap ?? textures.concreteMap;
    const rugTex = textures.sovietRugMap ?? textures.woodMap;
    const floorTex = textures.sovietFloorMap ?? textures.woodMap;
    const doorTex = textures.wakeupDoorMap ?? textures.woodMap;
    this.normalWindowTex = textures.pencilWindowMap ?? textures.pageMap;
    this.fallbackSecretWindowTex = textures.pencilWindowSecretMap ?? textures.pageMap;

    const wallpaperMat = new THREE.MeshStandardMaterial({
      map: wpTex,
      roughness: 0.94,
      metalness: 0.0,
      color: new THREE.Color('#cfc6b2'),
    });
    wpTex?.repeat?.set(3, 1.5);

    // Dark opaque exterior casing so bright bedroom wallpaper never leaks visually into Stairwell #37 or other biomes
    const exteriorShellMat = new THREE.MeshStandardMaterial({
      map: textures.concreteMap,
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#2c302e'),
    });

    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.74,
      metalness: 0.04,
      color: new THREE.Color('#b68c74'),
    });
    floorTex?.repeat?.set(3, 3);

    const ceilingMat = new THREE.MeshStandardMaterial({
      map: textures.concreteMap,
      roughness: 0.96,
      metalness: 0.0,
      color: new THREE.Color('#8e8b80'),
    });

    const woodDarkMat = new THREE.MeshStandardMaterial({
      map: textures.woodMap,
      roughness: 0.70,
      metalness: 0.04,
      color: new THREE.Color('#5a3924'),
    });

    const woodPolishMat = new THREE.MeshStandardMaterial({
      map: textures.woodMap,
      roughness: 0.42,
      metalness: 0.08,
      color: new THREE.Color('#6b3b20'),
    });

    const ironMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#393c3e'),
      roughness: 0.58,
      metalness: 0.55,
    });

    const blanketMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#592d27'),
      roughness: 0.94,
      metalness: 0.0,
    });

    const pillowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c9c2b2'),
      roughness: 0.92,
      metalness: 0.0,
    });

    const rugMat = new THREE.MeshStandardMaterial({
      map: rugTex,
      roughness: 0.96,
      metalness: 0.0,
    });

    const doorMat = new THREE.MeshStandardMaterial({
      map: doorTex,
      roughness: 0.72,
      metalness: 0.02,
      color: new THREE.Color('#dfd5c4'),
    });

    const doorTrimMat = new THREE.MeshStandardMaterial({
      map: textures.woodMap,
      roughness: 0.76,
      metalness: 0.02,
      color: new THREE.Color('#8a7457'),
    });

    const brassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#b69249'),
      roughness: 0.36,
      metalness: 0.78,
    });

    this.pencilWindowMat = new THREE.MeshStandardMaterial({
      map: this.normalWindowTex,
      roughness: 0.93,
      metalness: 0.0,
    });

    const addBox = (
      mat: THREE.Material,
      x: number,
      y: number,
      localZ: number,
      sx: number,
      sy: number,
      sz: number,
      solid = true,
      surface: 'wood' | 'stone' | 'concrete' = 'wood'
    ): THREE.Mesh => {
      const wz = cz + localZ;
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, wz);
      m.receiveShadow = true;
      m.castShadow = solid && sy < ROOM_HEIGHT;
      this.group.add(m);
      if (solid) {
        this.colliders.push({
          minX: x - sx * 0.5,
          maxX: x + sx * 0.5,
          minZ: wz - sz * 0.5,
          maxZ: wz + sz * 0.5,
          minY: y - sy * 0.5,
          topY: y + sy * 0.5,
          surface,
        });
      }
      return m;
    };

    // 1. Floor, Ceiling & Enclosed Walls (North wall at localZ = -ROOM_HALF_Z = worldZ 5.20 has REAL open doorway!)
    const wallT = 0.24;
    // Floor spans cleanly into the doorway threshold so player walks out with zero step seam
    addBox(floorMat, 0, -0.15, -0.10, ROOM_HALF_X * 2 + 0.5, 0.30, ROOM_HALF_Z * 2 + 0.7, true, 'wood');
    addBox(ceilingMat, 0, ROOM_HEIGHT + 0.15, 0, ROOM_HALF_X * 2 + 0.5, 0.30, ROOM_HALF_Z * 2 + 0.5, true, 'concrete');

    // North wall split around the REAL pass-through doorway x ∈ [-WAKEUP_DOOR_HALF_W, +WAKEUP_DOOR_HALF_W], y ∈ [0, WAKEUP_DOOR_H]
    const sideW = ROOM_HALF_X + 0.2 - WAKEUP_DOOR_HALF_W;
    const sideCX = WAKEUP_DOOR_HALF_W + sideW * 0.5;
    addBox(wallpaperMat, -sideCX, ROOM_HEIGHT * 0.5, -ROOM_HALF_Z + wallT * 0.5, sideW, ROOM_HEIGHT, wallT, true, 'concrete');
    addBox(wallpaperMat, sideCX, ROOM_HEIGHT * 0.5, -ROOM_HALF_Z + wallT * 0.5, sideW, ROOM_HEIGHT, wallT, true, 'concrete');
    const lintelH = Math.max(0.24, ROOM_HEIGHT - WAKEUP_DOOR_H);
    addBox(wallpaperMat, 0, WAKEUP_DOOR_H + lintelH * 0.5, -ROOM_HALF_Z + wallT * 0.5, WAKEUP_DOOR_HALF_W * 2 + 0.04, lintelH, wallT, true, 'concrete');

    // South, West & East solid walls
    addBox(wallpaperMat, 0, ROOM_HEIGHT * 0.5, ROOM_HALF_Z + wallT * 0.5, ROOM_HALF_X * 2 + 0.4, ROOM_HEIGHT, wallT, true, 'concrete');
    addBox(wallpaperMat, -ROOM_HALF_X - wallT * 0.5, ROOM_HEIGHT * 0.5, 0, wallT, ROOM_HEIGHT, ROOM_HALF_Z * 2 + 0.4, true, 'concrete');
    addBox(wallpaperMat, ROOM_HALF_X + wallT * 0.5, ROOM_HEIGHT * 0.5, 0, wallT, ROOM_HEIGHT, ROOM_HALF_Z * 2 + 0.4, true, 'concrete');

    // Exterior opaque shell sheathing outside the bedroom walls/roof so wallpaper never pokes out into the world
    addBox(exteriorShellMat, 0, ROOM_HEIGHT * 0.5, ROOM_HALF_Z + wallT + 0.05, ROOM_HALF_X * 2 + 0.62, ROOM_HEIGHT + 0.34, 0.08, false);
    addBox(exteriorShellMat, -ROOM_HALF_X - wallT - 0.05, ROOM_HEIGHT * 0.5, 0.06, 0.08, ROOM_HEIGHT + 0.34, ROOM_HALF_Z * 2 + 0.52, false);
    addBox(exteriorShellMat, ROOM_HALF_X + wallT + 0.05, ROOM_HEIGHT * 0.5, 0.06, 0.08, ROOM_HEIGHT + 0.34, ROOM_HALF_Z * 2 + 0.52, false);
    addBox(exteriorShellMat, 0, ROOM_HEIGHT + 0.32, 0.06, ROOM_HALF_X * 2 + 0.62, 0.08, ROOM_HALF_Z * 2 + 0.62, false);

    // Painted wooden baseboards around room perimeter (split cleanly at doorway)
    addBox(woodDarkMat, -sideCX, 0.06, -ROOM_HALF_Z + wallT + 0.02, sideW, 0.12, 0.05, false);
    addBox(woodDarkMat, sideCX, 0.06, -ROOM_HALF_Z + wallT + 0.02, sideW, 0.12, 0.05, false);
    addBox(woodDarkMat, 0, 0.06, ROOM_HALF_Z - 0.025, ROOM_HALF_X * 2, 0.12, 0.05, false);
    addBox(woodDarkMat, -ROOM_HALF_X + 0.025, 0.06, 0, 0.05, 0.12, ROOM_HALF_Z * 2, false);
    addBox(woodDarkMat, ROOM_HALF_X - 0.025, 0.06, 0, 0.05, 0.12, ROOM_HALF_Z * 2, false);

    // 2. Iconic Soviet Wall Carpet above the bed (West wall)
    const wallRug = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 1.52), rugMat);
    wallRug.position.set(-ROOM_HALF_X + 0.025, 1.48, cz + 0.82);
    wallRug.rotation.y = Math.PI * 0.5;
    this.group.add(wallRug);

    // 3. Soviet Bed along West wall (player wakes up lying here)
    addBox(woodDarkMat, -1.92, 0.26, 0.85, 1.38, 0.22, 2.18, true, 'wood');
    addBox(blanketMat, -1.92, 0.46, 0.72, 1.30, 0.22, 1.66, false);
    addBox(pillowMat, -1.92, 0.54, 1.72, 0.82, 0.18, 0.46, false);
    addBox(ironMat, -1.92, 0.66, 1.98, 1.38, 0.96, 0.08, true, 'stone');
    addBox(ironMat, -1.92, 0.52, -0.26, 1.38, 0.68, 0.08, true, 'stone');

    const floorMatMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.65), rugMat);
    floorMatMesh.rotation.x = -Math.PI * 0.5;
    floorMatMesh.position.set(-0.62, 0.008, cz + 0.82);
    this.group.add(floorMatMesh);

    // 4. Nightstand + vintage alarm clock beside bed
    addBox(woodPolishMat, -2.25, 0.34, -0.78, 0.56, 0.68, 0.52, true, 'wood');
    addBox(ironMat, -2.20, 0.77, -0.78, 0.16, 0.18, 0.08, false);
    addBox(pillowMat, -2.11, 0.77, -0.78, 0.02, 0.13, 0.13, false);

    // 5. Tall lacquered Soviet Wardrobe in South-East corner
    addBox(woodPolishMat, 2.02, 1.05, 1.78, 1.18, 2.10, 0.66, true, 'wood');
    addBox(woodDarkMat, 2.02, 2.14, 1.78, 1.24, 0.08, 0.70, false);

    // 6. Cast-iron radiator under the pencil-drawn window (East wall)
    addBox(ironMat, ROOM_HALF_X - 0.12, 0.38, -0.15, 0.14, 0.54, 1.12, true, 'stone');
    addBox(ironMat, ROOM_HALF_X - 0.08, 1.44, -0.92, 0.06, ROOM_HEIGHT, 0.06, false);

    // 7. THE PENCIL-DRAWN WINDOW ON THE EAST WALL (28 creepy interactive variants on [E]!)
    const pencilWindowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 1.66), this.pencilWindowMat);
    pencilWindowMesh.position.set(ROOM_HALF_X - 0.018, 1.54, cz - 0.15);
    pencilWindowMesh.rotation.y = -Math.PI * 0.5;
    this.group.add(pencilWindowMesh);

    // 8. BRAND-NEW SOVIET APARTMENT BEDROOM EXIT DOOR AT WORLD Z = 5.20 (NOT Door #37!)
    // Molded wooden door casing / nalichniki framing the doorway cleanly
    addBox(doorTrimMat, -WAKEUP_DOOR_HALF_W - 0.05, WAKEUP_DOOR_H * 0.5, -ROOM_HALF_Z + 0.14, 0.12, WAKEUP_DOOR_H + 0.06, 0.32, false);
    addBox(doorTrimMat, WAKEUP_DOOR_HALF_W + 0.05, WAKEUP_DOOR_H * 0.5, -ROOM_HALF_Z + 0.14, 0.12, WAKEUP_DOOR_H + 0.06, 0.32, false);
    addBox(doorTrimMat, 0.0, WAKEUP_DOOR_H + 0.05, -ROOM_HALF_Z + 0.14, WAKEUP_DOOR_HALF_W * 2 + 0.24, 0.12, 0.32, false);
    // Low wooden door threshold sill on the floor
    addBox(woodDarkMat, 0.0, 0.015, -ROOM_HALF_Z + 0.14, WAKEUP_DOOR_HALF_W * 2, 0.03, 0.26, false);

    // Hinged paneled apartment door leaf swinging INWARD (+Z inside room)
    const leafW = WAKEUP_DOOR_HALF_W * 2 - 0.04;
    const leafH = WAKEUP_DOOR_H - 0.04;
    this.exitDoorPivot.position.set(-leafW * 0.5, 0.0, WAKEUP_DOOR_PLANE_Z + 0.18);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 0.065), doorMat);
    doorLeaf.position.set(leafW * 0.5, leafH * 0.5, 0.0);
    this.exitDoorPivot.add(doorLeaf);

    // 3D raised wooden panel molding rails on BOTH faces of the bedroom door (distinct silhouette!)
    const addPanelMolding = (cy: number, ph: number) => {
      const pw = leafW - 0.26;
      const t = 0.022;
      const d = 0.088;
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(pw, t, d), doorTrimMat);
      topBar.position.set(leafW * 0.5, cy + ph * 0.5, 0);
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(pw, t, d), doorTrimMat);
      botBar.position.set(leafW * 0.5, cy - ph * 0.5, 0);
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(t, ph, d), doorTrimMat);
      leftBar.position.set(leafW * 0.5 - pw * 0.5, cy, 0);
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(t, ph, d), doorTrimMat);
      rightBar.position.set(leafW * 0.5 + pw * 0.5, cy, 0);
      this.exitDoorPivot.add(topBar, botBar, leftBar, rightBar);
    };
    addPanelMolding(1.56, 0.78);
    addPanelMolding(0.58, 0.72);

    // Aged brass escutcheon backplates, curved lever handles & top security slide-latch
    for (const side of [-1, 1]) {
      const zOff = side * 0.036;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.19, 0.012), brassMat);
      plate.position.set(leafW - 0.12, 1.03, zOff);
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 0.055), brassMat);
      stem.position.set(leafW - 0.12, 1.06, side * 0.058);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.024, 0.022), brassMat);
      lever.position.set(leafW - 0.175, 1.06, side * 0.082);
      this.exitDoorPivot.add(plate, stem, lever);
    }
    // Interior vintage door chain/deadbolt bar mounted on bedroom side
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.032, 0.026), ironMat);
    latch.position.set(leafW - 0.11, 1.42, 0.044);
    this.exitDoorPivot.add(latch);
    this.group.add(this.exitDoorPivot);

    // Dynamic collider blocking doorway only while closed
    this.doorLeafCollider = {
      minX: -WAKEUP_DOOR_HALF_W,
      maxX: WAKEUP_DOOR_HALF_W,
      minZ: WAKEUP_DOOR_PLANE_Z + 0.08,
      maxZ: WAKEUP_DOOR_PLANE_Z + 0.28,
      minY: 0,
      topY: WAKEUP_DOOR_H,
      surface: 'wood',
    };

    // 9. Soviet Ceiling Fixture (mounted flush to bedroom ceiling!)
    addBox(ironMat, 0, ROOM_HEIGHT - 0.08, 0, 0.12, 0.16, 0.12, false);
    this.lampBulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#f4d8a0') });
    const plafond = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), this.lampBulbMat);
    plafond.scale.set(1.2, 0.65, 1.2);
    plafond.position.set(0, ROOM_HEIGHT - 0.19, cz);
    this.group.add(plafond);

    this.ceilingLight = new THREE.PointLight('#f0c888', 6.8, 12.5, 1.55);
    this.ceilingLight.position.set(0, ROOM_HEIGHT - 0.36, cz);
    this.ceilingLight.castShadow = false;
    this.group.add(this.ceilingLight);

    scene.add(this.group);
  }

  /**
   * Returns all currently solid colliders for the bedroom (omits door leaf collider once swung open!).
   */
  public getActiveColliders(): AABBCollider[] {
    if (!this.active) return [];
    if (this.doorOpenProgress >= 0.55) {
      return this.colliders;
    }
    return [...this.colliders, this.doorLeafCollider];
  }

  /** Enters the physically attached Soviet Wakeup Room (while the target dream world already sits behind the door!). */
  public enter(playBedAnimation = true, startDoorOpen = false, panicAfterDeath = false): void {
    this.active = true;
    this.group.visible = true;
    this.windowSecretRevealed = false;
    this.windowSecretCooldown = 0;
    this.pencilWindowMat.map = this.normalWindowTex;
    this.pencilWindowMat.needsUpdate = true;
    this.lightFlickerTimer = 0;
    this.doorTargetOpen = startDoorOpen;
    this.doorOpenProgress = startDoorOpen ? 1.0 : 0.0;
    this.exitDoorPivot.rotation.y = startDoorOpen ? -1.78 : 0.0;
    this.hasAnnouncedWorldEntry = false;
    this.hasSteppedOutside = false;

    this.wakeupPlaying = playBedAnimation;
    this.panicWakeup = playBedAnimation && panicAfterDeath;
    this.wakeupTimer = playBedAnimation ? 0 : WAKEUP_DURATION;
  }

  public isPanicWakeup(): boolean {
    return this.active && this.wakeupPlaying && this.panicWakeup;
  }

  /** Completely hides & detaches the bedroom (e.g., in co-op shared spawn or test resets). */
  public exit(): void {
    this.active = false;
    this.wakeupPlaying = false;
    this.doorTargetOpen = false;
    this.doorOpenProgress = 0;
    this.group.visible = false;
  }

  public isActive(): boolean {
    return this.active;
  }

  public isWakeupAnimationPlaying(): boolean {
    return this.active && this.wakeupPlaying;
  }

  public isWindowSecretRevealed(): boolean {
    return this.windowSecretRevealed;
  }

  public isDoorOpen(): boolean {
    return this.active && this.doorOpenProgress > 0.55;
  }

  public isDoorOpening(): boolean {
    return this.active && this.doorTargetOpen && this.doorOpenProgress < 1.0;
  }

  public closeDoorImmediate(): void {
    this.doorTargetOpen = false;
    this.doorOpenProgress = 0;
    this.exitDoorPivot.rotation.y = 0;
  }

  public getLastSecretVariantIndex(): number {
    return this.lastSecretVariant;
  }

  public isPlayerInsideRoom(pos: THREE.Vector3): boolean {
    if (!this.active) return false;
    return (
      pos.z >= WAKEUP_DOOR_PLANE_Z + 0.05 &&
      pos.z <= WAKEUP_ROOM_CENTER_Z + ROOM_HALF_Z + 0.35 &&
      Math.abs(pos.x) <= ROOM_HALF_X + 0.35 &&
      pos.y >= -0.6 &&
      pos.y <= ROOM_HEIGHT + 0.5
    );
  }

  /**
   * Computes exact acoustic isolation:
   * - Inside room with closed door => worldGain = 0.0 (zero outside sound!)
   * - Door swings open => outside sound bleeds smoothly into the bedroom!
   * - Player steps out => full world ambient, room audio fades smoothly with distance!
   */
  public computeAudioMixInto(playerPos: THREE.Vector3, out: WakeupRoomAudioMix): void {
    if (!this.active) {
      out.roomGain = 0;
      out.worldGain = 1;
      out.playerInside = false;
      return;
    }
    const inside = this.isPlayerInsideRoom(playerPos);
    if (inside) {
      if (this.doorOpenProgress <= 0.02) {
        out.roomGain = 1.0;
        out.worldGain = 0.0;
        out.playerInside = true;
        return;
      }
      // Door open while still inside: outside world leaks cleanly through the open doorway
      const bleed = Math.min(0.72, this.doorOpenProgress * 0.72);
      out.roomGain = Math.max(0.35, 1.0 - bleed * 0.45);
      out.worldGain = bleed;
      out.playerInside = true;
      return;
    }
    // Player is outside in the dream world
    const distFromDoor = Math.hypot(playerPos.x - this.doorPos.x, playerPos.z - this.doorPos.z);
    const openLeak = this.doorOpenProgress * Math.max(0, 1 - distFromDoor / 8.5) * 0.45;
    out.roomGain = openLeak;
    out.worldGain = 1.0;
    out.playerInside = false;
  }

  /**
   * Triggers ONE of 28 creepy pencil-drawn window variations per spawn / life!
   * Once revealed during this stay, the drawing stays fixed until the next spawn or after death (`enter()`).
   */
  public triggerWindowSecret(explicitVariant?: number): {
    triggered: boolean;
    spec: PencilWindowSecretSpec | null;
  } {
    if (!this.active || this.windowSecretRevealed || this.windowSecretCooldown > 0) {
      return { triggered: false, spec: null };
    }

    let nextIdx: number;
    if (typeof explicitVariant === 'number') {
      nextIdx = ((Math.floor(explicitVariant) % PENCIL_WINDOW_SECRET_COUNT) + PENCIL_WINDOW_SECRET_COUNT) % PENCIL_WINDOW_SECRET_COUNT;
    } else {
      // Pick an unseen variant first so player experiences maximum variety before repeats
      const unseen: number[] = [];
      for (let i = 0; i < PENCIL_WINDOW_SECRET_COUNT; i++) {
        if (!this.seenSecretVariants.has(i) && i !== this.lastSecretVariant) unseen.push(i);
      }
      const pool = unseen.length > 0
        ? unseen
        : Array.from({ length: PENCIL_WINDOW_SECRET_COUNT }, (_, i) => i).filter((i) => i !== this.lastSecretVariant);
      nextIdx = pool[Math.floor(Math.random() * pool.length)] ?? 0;
    }

    this.lastSecretVariant = nextIdx;
    this.seenSecretVariants.add(nextIdx);
    this.windowSecretRevealed = true;
    this.windowSecretCooldown = 0.85;
    this.lightFlickerTimer = 0.72;

    let renderedSpec: PencilWindowSecretSpec = PENCIL_WINDOW_SECRETS[nextIdx]!;
    if (typeof document !== 'undefined') {
      if (!this.dynamicSecretCanvas) {
        this.dynamicSecretCanvas = document.createElement('canvas');
        this.dynamicSecretCanvas.width = 512;
        this.dynamicSecretCanvas.height = 512;
      }
      const ctx = this.dynamicSecretCanvas.getContext('2d');
      if (ctx) {
        renderedSpec = renderPencilWindowSecretCanvas(ctx, 512, 512, nextIdx);
        if (!this.dynamicSecretTex) {
          this.dynamicSecretTex = new THREE.CanvasTexture(this.dynamicSecretCanvas);
          this.dynamicSecretTex.colorSpace = THREE.SRGBColorSpace;
        }
        this.dynamicSecretTex.needsUpdate = true;
        this.pencilWindowMat.map = this.dynamicSecretTex;
        this.pencilWindowMat.needsUpdate = true;
      }
    }
    if (!renderedSpec) {
      this.pencilWindowMat.map = this.fallbackSecretWindowTex;
      this.pencilWindowMat.needsUpdate = true;
    }

    return { triggered: true, spec: renderedSpec };
  }

  /** Toggles the physical bedroom door open/closed (players walk out themselves!). */
  public toggleExitDoor(): { changed: boolean; opening: boolean } {
    if (!this.active || this.wakeupPlaying) return { changed: false, opening: false };
    this.doorTargetOpen = !this.doorTargetOpen;
    return { changed: true, opening: this.doorTargetOpen };
  }

  /** Legacy helper that opens the door (kept for existing callers & tests). */
  public beginOpenExitDoor(): boolean {
    if (!this.active || this.wakeupPlaying || this.doorTargetOpen) return false;
    this.doorTargetOpen = true;
    return true;
  }

  /** Checks what interactive prompt ([E] Door or [E] Pencil Window) the player is near & looking at. */
  public queryInteractionHint(playerPos: THREE.Vector3, camera: THREE.PerspectiveCamera): WakeupRoomInteractHint {
    if (!this.active || this.wakeupPlaying) {
      return { kind: null, text: '' };
    }
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const eyePos = camera.position;

    // 1. Check exit door (works from inside AND from outside right behind threshold!)
    const toDoor = this.doorPos.clone().sub(eyePos);
    const doorDist = Math.hypot(playerPos.x - this.doorPos.x, playerPos.z - this.doorPos.z);
    if (doorDist < 2.25 && Math.abs(playerPos.y) < 1.8 && toDoor.normalize().dot(lookDir) > 0.36) {
      return {
        kind: 'door',
        text: this.doorTargetOpen ? '[E] Закрыть дверь' : '[E] Открыть дверь',
      };
    }

    // 2. Check pencil-drawn window on the east wall (only ONCE per spawn/life while inside bedroom!)
    if (this.isPlayerInsideRoom(playerPos) && !this.windowSecretRevealed) {
      const toWin = this.windowPos.clone().sub(eyePos);
      const winDist = Math.hypot(playerPos.x - this.windowPos.x, playerPos.z - this.windowPos.z);
      if (winDist < 2.45 && toWin.normalize().dot(lookDir) > 0.36) {
        return {
          kind: 'window',
          text: '[E] Осмотреть нарисованное окно',
        };
      }
    }

    return { kind: null, text: '' };
  }

  /**
   * Advances bed wake-up animation, ceiling bulb flicker, physical door swing,
   * auto-close when player walks far out (Variant A), and real-time audio isolation mix.
   */
  public update(dt: number, time: number, playerPos?: THREE.Vector3): WakeupRoomUpdateResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    const pose = this.scratchPose;
    pose.justFinishedStandup = false;
    pose.active = false;
    pose.eyelidOpen = 1;

    const pPos = playerPos ?? this.standFeetPos;
    this.computeAudioMixInto(pPos, this.scratchAudioMix);

    if (!this.active) {
      const r = this.scratchUpdateResult;
      r.pose = pose;
      r.justOpenedDoor = false;
      r.justSteppedOutIntoWorld = false;
      r.justAutoClosedDoor = false;
      r.exitTransitionReady = false;
      r.audioMix = this.scratchAudioMix;
      return r;
    }

    if (this.windowSecretCooldown > 0) {
      this.windowSecretCooldown = Math.max(0, this.windowSecretCooldown - clampedDt);
    }

    // Distance-based performance culling when closed & player is deep in the world
    const distFromDoor = Math.hypot(pPos.x - this.doorPos.x, pPos.z - this.doorPos.z);
    this.group.visible = distFromDoor < 32.0 || this.doorOpenProgress > 0.02 || this.wakeupPlaying;

    // Variant A: Quietly latch the door shut behind the player once they walk well out into the world
    let justAutoClosedDoor = false;
    const inside = this.isPlayerInsideRoom(pPos);
    if (!inside && this.doorOpenProgress > 0.65 && pPos.z < WAKEUP_DOOR_PLANE_Z - 0.45) {
      this.hasSteppedOutside = true;
    }
    if (this.hasSteppedOutside && !inside && this.doorTargetOpen && distFromDoor > AUTO_CLOSE_DISTANCE) {
      this.doorTargetOpen = false;
      justAutoClosedDoor = true;
    }

    // Smooth physical door swing on hinges (inward into room: rotation.y -> -1.78 rad, clear of doorway!)
    const prevProgress = this.doorOpenProgress;
    const speed = this.doorTargetOpen ? 1.55 : 2.1;
    if (this.doorTargetOpen) {
      this.doorOpenProgress = Math.min(1.0, this.doorOpenProgress + clampedDt * speed);
    } else {
      this.doorOpenProgress = Math.max(0.0, this.doorOpenProgress - clampedDt * speed);
    }
    const ease = this.doorOpenProgress * this.doorOpenProgress * (3 - 2 * this.doorOpenProgress);
    // Swing inward toward +Z into bedroom so it opens cleanly without clipping outer architecture
    this.exitDoorPivot.rotation.y = -ease * 1.78;

    const justOpenedDoor = prevProgress < 0.99 && this.doorOpenProgress >= 0.99 && this.doorTargetOpen;

    let justSteppedOutIntoWorld = false;
    if (!this.hasAnnouncedWorldEntry && !inside && pPos.z < WAKEUP_DOOR_PLANE_Z - 0.65 && this.doorOpenProgress > 0.5) {
      this.hasAnnouncedWorldEntry = true;
      justSteppedOutIntoWorld = true;
    }

    // Ceiling light warm hum + brief unsettling flicker when pencil window changes
    if (this.lightFlickerTimer > 0) {
      this.lightFlickerTimer = Math.max(0, this.lightFlickerTimer - clampedDt);
      const flick = Math.sin(this.lightFlickerTimer * 68.0) > -0.15 ? 1.0 : 0.14;
      this.ceilingLight.intensity = 6.8 * flick;
      this.lampBulbMat.color.setRGB(0.95 * flick, 0.84 * flick, 0.62 * flick);
    } else {
      const hum = 0.96 + 0.04 * Math.sin(time * 7.5);
      this.ceilingLight.intensity = this.group.visible ? 6.8 * hum : 0;
      this.lampBulbMat.color.set('#f4d8a0');
    }

    // Dramatic bed wake-up animation in WORLD coordinates (offset by WAKEUP_ROOM_CENTER_Z)
    // Panic mode (`panicAfterDeath = true`) jolts upright sharply with frightened trembling & frantic head glance!
    const cz = WAKEUP_ROOM_CENTER_Z;
    if (this.wakeupPlaying) {
      this.wakeupTimer += clampedDt;
      pose.active = true;

      if (this.panicWakeup) {
        const PANIC_DUR = 1.68;
        if (this.wakeupTimer < 0.14) {
          // Instant terrified eyes snap open!
          const u = this.wakeupTimer / 0.14;
          pose.eyelidOpen = Math.min(1, Math.pow(u, 0.45));
          pose.eyePos.set(-1.92, 0.78 + u * 0.05, cz + 1.62);
          pose.yaw = -0.35;
          pose.pitch = 1.18 - u * 0.20;
          pose.roll = -0.24 + Math.sin(this.wakeupTimer * 58) * 0.025;
        } else if (this.wakeupTimer < 0.50) {
          // Explosive jolt upright off the pillow with steep cubic-quintic acceleration & fear shake!
          const u = (this.wakeupTimer - 0.14) / 0.36;
          const snap = 1 - Math.pow(1 - u, 4.8);
          const jitter = (1 - u * 0.5) * 0.018;
          pose.eyelidOpen = 1;
          pose.eyePos.set(
            THREE.MathUtils.lerp(-1.92, -1.46, snap) + Math.sin(this.wakeupTimer * 54) * jitter,
            THREE.MathUtils.lerp(0.83, 1.32, snap) + Math.sin(u * Math.PI) * 0.07,
            THREE.MathUtils.lerp(cz + 1.62, cz + 1.00, snap)
          );
          pose.yaw = THREE.MathUtils.lerp(-0.35, -1.52, snap);
          pose.pitch = THREE.MathUtils.lerp(0.98, -0.14, snap) + Math.sin(u * Math.PI) * 0.10;
          pose.roll = THREE.MathUtils.lerp(-0.22, 0.14, Math.sin(u * Math.PI)) + Math.sin(this.wakeupTimer * 46) * 0.022;
        } else if (this.wakeupTimer < 1.06) {
          // Frantic frightened glance left-right across the Soviet room + sharp heaving breath bob!
          const u = (this.wakeupTimer - 0.50) / 0.56;
          const breathBob = Math.sin(u * Math.PI * 2.0) * 0.038;
          const glance = Math.sin(u * Math.PI * 1.85) * 0.36;
          pose.eyelidOpen = 1;
          pose.eyePos.set(
            THREE.MathUtils.lerp(-1.46, -1.16, u),
            1.32 + u * 0.14 + breathBob,
            THREE.MathUtils.lerp(cz + 1.00, cz + 0.65, u)
          );
          pose.yaw = -1.32 + glance;
          pose.pitch = -0.09 + breathBob * 1.4;
          pose.roll = -glance * 0.18;
        } else if (this.wakeupTimer < PANIC_DUR) {
          // Rapid scramble up onto feet beside bed with trailing heavy exhale
          const u = (this.wakeupTimer - 1.06) / (PANIC_DUR - 1.06);
          const s = 1 - Math.pow(1 - u, 2.8);
          const settleBob = Math.sin(u * Math.PI) * 0.028;
          pose.eyelidOpen = 1;
          pose.eyePos.set(
            THREE.MathUtils.lerp(-1.16, this.standFeetPos.x, s),
            THREE.MathUtils.lerp(1.46, 1.62, s) + settleBob,
            THREE.MathUtils.lerp(cz + 0.65, this.standFeetPos.z, s)
          );
          pose.yaw = THREE.MathUtils.lerp(-1.15, pose.standYaw, s);
          pose.pitch = THREE.MathUtils.lerp(-0.08, pose.standPitch, s);
          pose.roll = THREE.MathUtils.lerp(0.05, 0.0, s);
        } else {
          this.wakeupPlaying = false;
          this.panicWakeup = false;
          pose.active = false;
          pose.justFinishedStandup = true;
        }
      } else if (this.wakeupTimer < 0.48) {
        const u = this.wakeupTimer / 0.48;
        pose.eyelidOpen = Math.min(1, u * 1.25);
        pose.eyePos.set(-1.92, 0.78, cz + 1.62);
        pose.yaw = -0.35;
        pose.pitch = 1.18 - u * 0.12;
        pose.roll = -0.22 * (1 - u * 0.4);
      } else if (this.wakeupTimer < 1.20) {
        const u = (this.wakeupTimer - 0.48) / 0.72;
        const snap = 1 - Math.pow(1 - u, 3.2);
        pose.eyelidOpen = 1;
        pose.eyePos.set(
          THREE.MathUtils.lerp(-1.92, -1.48, snap),
          THREE.MathUtils.lerp(0.78, 1.22, snap),
          THREE.MathUtils.lerp(cz + 1.62, cz + 1.05, snap)
        );
        pose.yaw = THREE.MathUtils.lerp(-0.35, -1.35, snap);
        pose.pitch = THREE.MathUtils.lerp(1.06, -0.06, snap);
        pose.roll = THREE.MathUtils.lerp(-0.13, 0.08 * Math.sin(u * Math.PI), snap);
      } else if (this.wakeupTimer < WAKEUP_DURATION) {
        const u = (this.wakeupTimer - 1.20) / (WAKEUP_DURATION - 1.20);
        const s = u * u * (3 - 2 * u);
        pose.eyelidOpen = 1;
        pose.eyePos.set(
          THREE.MathUtils.lerp(-1.48, this.standFeetPos.x, s),
          THREE.MathUtils.lerp(1.22, 1.62, s),
          THREE.MathUtils.lerp(cz + 1.05, this.standFeetPos.z, s)
        );
        pose.yaw = THREE.MathUtils.lerp(-1.35, pose.standYaw, s);
        pose.pitch = THREE.MathUtils.lerp(-0.06, pose.standPitch, s);
        pose.roll = THREE.MathUtils.lerp(0.05, 0.0, s);
      } else {
        this.wakeupPlaying = false;
        pose.active = false;
        pose.justFinishedStandup = true;
      }
    }

    const r = this.scratchUpdateResult;
    r.pose = pose;
    r.justOpenedDoor = justOpenedDoor;
    r.justSteppedOutIntoWorld = justSteppedOutIntoWorld;
    r.justAutoClosedDoor = justAutoClosedDoor;
    r.exitTransitionReady = this.doorOpenProgress >= 0.99 && this.doorTargetOpen;
    this.computeAudioMixInto(pPos, this.scratchAudioMix);
    r.audioMix = this.scratchAudioMix;
    return r;
  }

  public dispose(): void {
    this.dynamicSecretTex?.dispose();
    this.dynamicSecretTex = null;
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    this.group.parent?.remove(this.group);
  }
}
