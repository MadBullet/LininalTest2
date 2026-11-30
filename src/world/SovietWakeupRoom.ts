import * as THREE from 'three';
import type { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { AABBCollider } from './ChunkBuilder';

export type WakeupRoomPromptKind = 'door' | 'window' | null;

export interface WakeupRoomInteractHint {
  kind: WakeupRoomPromptKind;
  text: string;
}

export interface WakeupCameraPose {
  active: boolean;
  /** World eye position during bed wake-up animation */
  eyePos: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  /** 0 = eyes shut (black), 1 = fully open */
  eyelidOpen: number;
  /** True on the exact frame the stand-up animation finishes and hands control to PlayerController */
  justFinishedStandup: boolean;
  /** Final player feet spawn position & yaw when handing control over */
  standFeetPos: THREE.Vector3;
  standYaw: number;
  standPitch: number;
}

const ROOM_HALF_X = 2.7; // 5.4m wide
const ROOM_HALF_Z = 2.3; // 4.6m deep
const ROOM_HEIGHT = 2.88;
const WAKEUP_DURATION = 2.05;

/**
 * Self-contained Soviet Bedroom ("Комната пробуждения"):
 * - Triggers on first launch AND after every death.
 * - Bed wake-up animation: open eyes staring at Soviet ceiling fixture -> sharp sit-up jolt -> stand onto floorboards.
 * - Detailed procedural assets: vintage Soviet wallpaper, wall carpet over bed, painted red-brown floorboards,
 *   iron-frame bed with blanket & pillow, nightstand + alarm clock, wardrobe, cast-iron radiator,
 *   a hand-drawn pencil window on the wall (with creepy interactive secret on [E]), and a single exit door ([E]).
 * - 100% accurate AABB colliders for floor, ceiling, walls & all furniture.
 */
export class SovietWakeupRoom {
  public readonly group = new THREE.Group();
  public readonly colliders: AABBCollider[] = [];

  private readonly ceilingLight: THREE.PointLight;
  private readonly lampBulbMat: THREE.MeshBasicMaterial;
  private readonly pencilWindowMat: THREE.MeshStandardMaterial;
  private readonly normalWindowTex: THREE.Texture;
  private readonly secretWindowTex: THREE.Texture;
  private readonly exitDoorPivot = new THREE.Group();

  private active = false;
  private wakeupTimer = 0;
  private wakeupPlaying = false;
  private windowSecretRevealed = false;
  private lightFlickerTimer = 0;
  private doorOpening = false;
  private doorOpenProgress = 0;

  // Key interactive points inside the bedroom (room centered at world origin (0, 0, 0))
  public readonly doorPos = new THREE.Vector3(0.0, 1.15, -ROOM_HALF_Z + 0.14);
  public readonly windowPos = new THREE.Vector3(ROOM_HALF_X - 0.12, 1.48, -0.15);
  public readonly standFeetPos = new THREE.Vector3(-0.65, 0.01, 0.55);

  private readonly scratchPose: WakeupCameraPose = {
    active: false,
    eyePos: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    eyelidOpen: 1,
    justFinishedStandup: false,
    standFeetPos: new THREE.Vector3(-0.65, 0.01, 0.55),
    standYaw: -1.18,
    standPitch: -0.04,
  };

  constructor(scene: THREE.Scene, textures: LibraryTextureSet) {
    this.group.name = 'SovietWakeupRoom';
    this.group.visible = false;

    const wpTex = textures.sovietWallpaperMap ?? textures.concreteMap;
    const rugTex = textures.sovietRugMap ?? textures.woodMap;
    const floorTex = textures.sovietFloorMap ?? textures.woodMap;
    const doorTex = textures.door37Map ?? textures.woodMap;
    this.normalWindowTex = textures.pencilWindowMap ?? textures.pageMap;
    this.secretWindowTex = textures.pencilWindowSecretMap ?? textures.pageMap;

    // Clone repeat-tuned materials so we don't mutate shared world textures
    const wallpaperMat = new THREE.MeshStandardMaterial({
      map: wpTex,
      roughness: 0.94,
      metalness: 0.0,
      color: new THREE.Color('#cfc6b2'),
    });
    wpTex?.repeat?.set(3, 1.5);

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
      roughness: 0.80,
      metalness: 0.04,
      color: new THREE.Color('#aa957c'),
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
      z: number,
      sx: number,
      sy: number,
      sz: number,
      solid = true,
      surface: 'wood' | 'stone' | 'concrete' = 'wood'
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      m.castShadow = solid && sy < ROOM_HEIGHT;
      this.group.add(m);
      if (solid) {
        this.colliders.push({
          minX: x - sx * 0.5,
          maxX: x + sx * 0.5,
          minZ: z - sz * 0.5,
          maxZ: z + sz * 0.5,
          minY: y - sy * 0.5,
          topY: y + sy * 0.5,
          surface,
        });
      }
      return m;
    };

    // 1. Floor, Ceiling & 4 Enclosed Bedroom Walls (100% solid AABB colliders)
    const wallT = 0.24;
    addBox(floorMat, 0, -0.15, 0, ROOM_HALF_X * 2 + 0.5, 0.30, ROOM_HALF_Z * 2 + 0.5, true, 'wood');
    addBox(ceilingMat, 0, ROOM_HEIGHT + 0.15, 0, ROOM_HALF_X * 2 + 0.5, 0.30, ROOM_HALF_Z * 2 + 0.5, true, 'concrete');
    // North wall (exit door wall at z = -ROOM_HALF_Z)
    addBox(wallpaperMat, 0, ROOM_HEIGHT * 0.5, -ROOM_HALF_Z - wallT * 0.5, ROOM_HALF_X * 2 + 0.4, ROOM_HEIGHT, wallT, true, 'concrete');
    // South wall (z = +ROOM_HALF_Z)
    addBox(wallpaperMat, 0, ROOM_HEIGHT * 0.5, ROOM_HALF_Z + wallT * 0.5, ROOM_HALF_X * 2 + 0.4, ROOM_HEIGHT, wallT, true, 'concrete');
    // West wall (behind bed + wall carpet at x = -ROOM_HALF_X)
    addBox(wallpaperMat, -ROOM_HALF_X - wallT * 0.5, ROOM_HEIGHT * 0.5, 0, wallT, ROOM_HEIGHT, ROOM_HALF_Z * 2 + 0.4, true, 'concrete');
    // East wall (pencil-drawn window wall at x = +ROOM_HALF_X)
    addBox(wallpaperMat, ROOM_HALF_X + wallT * 0.5, ROOM_HEIGHT * 0.5, 0, wallT, ROOM_HEIGHT, ROOM_HALF_Z * 2 + 0.4, true, 'concrete');

    // Painted wooden baseboards around all 4 walls (decorative)
    addBox(woodDarkMat, 0, 0.06, -ROOM_HALF_Z + 0.025, ROOM_HALF_X * 2, 0.12, 0.05, false);
    addBox(woodDarkMat, 0, 0.06, ROOM_HALF_Z - 0.025, ROOM_HALF_X * 2, 0.12, 0.05, false);
    addBox(woodDarkMat, -ROOM_HALF_X + 0.025, 0.06, 0, 0.05, 0.12, ROOM_HALF_Z * 2, false);
    addBox(woodDarkMat, ROOM_HALF_X - 0.025, 0.06, 0, 0.05, 0.12, ROOM_HALF_Z * 2, false);

    // 2. Iconic Soviet Wall Carpet hanging above the bed (West wall x = -ROOM_HALF_X + 0.03)
    const wallRug = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 1.52), rugMat);
    wallRug.position.set(-ROOM_HALF_X + 0.025, 1.48, 0.82);
    wallRug.rotation.y = Math.PI * 0.5;
    this.group.add(wallRug);

    // 3. Soviet Bed along West wall (player wakes up lying here!)
    // Bed box collider & visual frame, mattress, blanket, pillow, headboard & footboard
    addBox(woodDarkMat, -1.92, 0.26, 0.85, 1.38, 0.22, 2.18, true, 'wood'); // Frame + legs block
    addBox(blanketMat, -1.92, 0.46, 0.72, 1.30, 0.22, 1.66, false); // Folded wool blanket
    addBox(pillowMat, -1.92, 0.54, 1.72, 0.82, 0.18, 0.46, false); // Pillow at south headboard
    addBox(ironMat, -1.92, 0.66, 1.98, 1.38, 0.96, 0.08, true, 'stone'); // Headboard
    addBox(ironMat, -1.92, 0.52, -0.26, 1.38, 0.68, 0.08, true, 'stone'); // Footboard

    // Small bedside woven mat on floorboards
    const floorMatMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.65), rugMat);
    floorMatMesh.rotation.x = -Math.PI * 0.5;
    floorMatMesh.position.set(-0.62, 0.008, 0.82);
    this.group.add(floorMatMesh);

    // 4. Soviet Nightstand + vintage round alarm clock beside bed
    addBox(woodPolishMat, -2.25, 0.34, -0.78, 0.56, 0.68, 0.52, true, 'wood');
    addBox(ironMat, -2.20, 0.77, -0.78, 0.16, 0.18, 0.08, false); // Alarm clock body
    addBox(pillowMat, -2.11, 0.77, -0.78, 0.02, 0.13, 0.13, false); // Clock face

    // 5. Tall lacquered Soviet Wardrobe ("Шифоньер") in South-East corner
    addBox(woodPolishMat, 2.02, 1.05, 1.78, 1.18, 2.10, 0.66, true, 'wood');
    addBox(woodDarkMat, 2.02, 2.14, 1.78, 1.24, 0.08, 0.70, false);

    // 6. Cast-iron Soviet ribbed radiator under the pencil-drawn window (East wall)
    addBox(ironMat, ROOM_HALF_X - 0.12, 0.38, -0.15, 0.14, 0.54, 1.12, true, 'stone');
    addBox(ironMat, ROOM_HALF_X - 0.08, 1.44, -0.92, 0.06, ROOM_HEIGHT, 0.06, false); // Vertical heating pipe

    // 7. THE PENCIL-DRAWN WINDOW ON THE WALL (East wall x = +ROOM_HALF_X - 0.02)
    // Looks hand-sketched directly onto the Soviet wallpaper! Press [E] to trigger creepy secret!
    const pencilWindowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 1.66), this.pencilWindowMat);
    pencilWindowMesh.position.set(ROOM_HALF_X - 0.018, 1.54, -0.15);
    pencilWindowMesh.rotation.y = -Math.PI * 0.5;
    this.group.add(pencilWindowMesh);

    // 8. SINGLE EXIT DOOR (North wall z = -ROOM_HALF_Z) — pressing [E] opens it into a random dream realm!
    // Door frame jambs
    addBox(woodDarkMat, -0.62, 1.10, -ROOM_HALF_Z + 0.06, 0.12, 2.22, 0.14, false);
    addBox(woodDarkMat, 0.62, 1.10, -ROOM_HALF_Z + 0.06, 0.12, 2.22, 0.14, false);
    addBox(woodDarkMat, 0.0, 2.24, -ROOM_HALF_Z + 0.06, 1.36, 0.12, 0.14, false);
    // Dark void backing behind door when it swings open
    const darkBacking = new THREE.Mesh(
      new THREE.PlaneGeometry(1.16, 2.18),
      new THREE.MeshBasicMaterial({ color: 0x030508 })
    );
    darkBacking.position.set(0, 1.09, -ROOM_HALF_Z + 0.012);
    this.group.add(darkBacking);

    // Pivoting door leaf hinged on left edge
    this.exitDoorPivot.position.set(-0.56, 0.0, -ROOM_HALF_Z + 0.07);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.16, 0.07), doorMat);
    doorLeaf.position.set(0.56, 1.08, 0.0);
    this.exitDoorPivot.add(doorLeaf);
    // Tarnished metal door handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.08), ironMat);
    handle.position.set(0.98, 1.02, 0.05);
    this.exitDoorPivot.add(handle);
    this.group.add(this.exitDoorPivot);

    // 9. Soviet Ceiling Fixture (Frosted glass plafond + warm tungsten PointLight)
    addBox(ironMat, 0, ROOM_HEIGHT - 0.08, 0, 0.12, 0.16, 0.12, false);
    this.lampBulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#f4d8a0') });
    const plafond = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), this.lampBulbMat);
    plafond.scale.set(1.2, 0.65, 1.2);
    plafond.position.set(0, ROOM_HEIGHT - 0.19, 0);
    this.group.add(plafond);

    this.ceilingLight = new THREE.PointLight('#f0c888', 6.8, 12.0, 1.55);
    this.ceilingLight.position.set(0, ROOM_HEIGHT - 0.36, 0);
    this.ceilingLight.castShadow = false;
    this.group.add(this.ceilingLight);

    scene.add(this.group);
  }

  /** Enters the Soviet Wakeup Room and starts the dramatic wake-up-in-bed animation. */
  public enter(playBedAnimation = true): void {
    this.active = true;
    this.group.visible = true;
    this.windowSecretRevealed = false;
    this.pencilWindowMat.map = this.normalWindowTex;
    this.pencilWindowMat.needsUpdate = true;
    this.lightFlickerTimer = 0;
    this.doorOpening = false;
    this.doorOpenProgress = 0;
    this.exitDoorPivot.rotation.y = 0;

    this.wakeupPlaying = playBedAnimation;
    this.wakeupTimer = playBedAnimation ? 0 : WAKEUP_DURATION;
  }

  /** Leaves the Soviet Wakeup Room (returns player cleanly to the main megastructure). */
  public exit(): void {
    this.active = false;
    this.wakeupPlaying = false;
    this.doorOpening = false;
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

  public isDoorOpening(): boolean {
    return this.active && this.doorOpening;
  }

  /** Triggers the creepy pencil-drawn window secret (swaps drawing + brief ceiling lamp flicker). */
  public triggerWindowSecret(): boolean {
    if (!this.active || this.windowSecretRevealed) return false;
    this.windowSecretRevealed = true;
    this.pencilWindowMat.map = this.secretWindowTex;
    this.pencilWindowMat.needsUpdate = true;
    this.lightFlickerTimer = 0.72;
    return true;
  }

  /** Begins swinging open the single bedroom door to transition out into a random world seed. */
  public beginOpenExitDoor(): boolean {
    if (!this.active || this.wakeupPlaying || this.doorOpening) return false;
    this.doorOpening = true;
    this.doorOpenProgress = 0;
    return true;
  }

  /** Checks what interactive prompt ([E] Door or [E] Pencil Window) the player is near & looking at. */
  public queryInteractionHint(playerPos: THREE.Vector3, camera: THREE.PerspectiveCamera): WakeupRoomInteractHint {
    if (!this.active || this.wakeupPlaying || this.doorOpening) {
      return { kind: null, text: '' };
    }
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const eyePos = camera.position;

    // 1. Check exit door
    const toDoor = this.doorPos.clone().sub(eyePos);
    const doorDist = Math.hypot(playerPos.x - this.doorPos.x, playerPos.z - this.doorPos.z);
    if (doorDist < 2.15 && toDoor.normalize().dot(lookDir) > 0.42) {
      return { kind: 'door', text: '[E] Открыть дверь' };
    }

    // 2. Check pencil-drawn window on the east wall
    const toWin = this.windowPos.clone().sub(eyePos);
    const winDist = Math.hypot(playerPos.x - this.windowPos.x, playerPos.z - this.windowPos.z);
    if (winDist < 2.35 && toWin.normalize().dot(lookDir) > 0.38) {
      return {
        kind: 'window',
        text: this.windowSecretRevealed
          ? 'Карандашный рисунок изменился...'
          : '[E] Осмотреть нарисованное окно',
      };
    }

    return { kind: null, text: '' };
  }

  /**
   * Advances bed wake-up animation, ceiling bulb flicker, and exit door swing.
   * Returns `{ pose, exitTransitionReady }`.
   */
  public update(dt: number, time: number): { pose: WakeupCameraPose; exitTransitionReady: boolean } {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    const pose = this.scratchPose;
    pose.justFinishedStandup = false;
    pose.active = false;
    pose.eyelidOpen = 1;

    if (!this.active) {
      return { pose, exitTransitionReady: false };
    }

    // Ceiling fixture subtle warm hum + dramatic brief flicker when pencil window secret activates
    if (this.lightFlickerTimer > 0) {
      this.lightFlickerTimer = Math.max(0, this.lightFlickerTimer - clampedDt);
      const flick = Math.sin(this.lightFlickerTimer * 68.0) > -0.15 ? 1.0 : 0.14;
      this.ceilingLight.intensity = 6.8 * flick;
      this.lampBulbMat.color.setRGB(0.95 * flick, 0.84 * flick, 0.62 * flick);
    } else {
      const hum = 0.96 + 0.04 * Math.sin(time * 7.5);
      this.ceilingLight.intensity = 6.8 * hum;
      this.lampBulbMat.color.set('#f4d8a0');
    }

    // Exit door swing transition into a random dream realm
    let exitTransitionReady = false;
    if (this.doorOpening) {
      this.doorOpenProgress = Math.min(1.0, this.doorOpenProgress + clampedDt / 0.62);
      const easeOut = 1 - Math.pow(1 - this.doorOpenProgress, 3);
      // Swing slightly inward so player sees darkness behind the door
      this.exitDoorPivot.rotation.y = easeOut * 1.12;
      if (this.doorOpenProgress >= 1.0) {
        exitTransitionReady = true;
      }
    }

    // Dramatic 3-phase bed wake-up animation:
    // Phase 1 (0.00..0.48s): lying flat on pillow staring up at Soviet ceiling plafond, eyes opening
    // Phase 2 (0.48..1.20s): sharp jolted sit-up off pillow looking across room toward the drawn window
    // Phase 3 (1.20..2.05s): swinging legs out & standing onto the red-brown wooden floorboards
    if (this.wakeupPlaying) {
      this.wakeupTimer += clampedDt;
      pose.active = true;

      if (this.wakeupTimer < 0.48) {
        const u = this.wakeupTimer / 0.48;
        pose.eyelidOpen = Math.min(1, u * 1.25);
        pose.eyePos.set(-1.92, 0.78, 1.62);
        pose.yaw = -0.35;
        pose.pitch = 1.18 - u * 0.12;
        pose.roll = -0.22 * (1 - u * 0.4);
      } else if (this.wakeupTimer < 1.20) {
        // Sharp sit-up jolt!
        const u = (this.wakeupTimer - 0.48) / 0.72;
        const snap = 1 - Math.pow(1 - u, 3.2);
        pose.eyelidOpen = 1;
        pose.eyePos.set(
          THREE.MathUtils.lerp(-1.92, -1.48, snap),
          THREE.MathUtils.lerp(0.78, 1.22, snap),
          THREE.MathUtils.lerp(1.62, 1.05, snap)
        );
        pose.yaw = THREE.MathUtils.lerp(-0.35, -1.35, snap);
        pose.pitch = THREE.MathUtils.lerp(1.06, -0.06, snap);
        pose.roll = THREE.MathUtils.lerp(-0.13, 0.08 * Math.sin(u * Math.PI), snap);
      } else if (this.wakeupTimer < WAKEUP_DURATION) {
        // Stand up onto floorboards beside bed
        const u = (this.wakeupTimer - 1.20) / (WAKEUP_DURATION - 1.20);
        const s = u * u * (3 - 2 * u);
        pose.eyelidOpen = 1;
        pose.eyePos.set(
          THREE.MathUtils.lerp(-1.48, this.standFeetPos.x, s),
          THREE.MathUtils.lerp(1.22, 1.62, s),
          THREE.MathUtils.lerp(1.05, this.standFeetPos.z, s)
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

    return { pose, exitTransitionReady };
  }

  public dispose(): void {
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
