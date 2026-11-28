import * as THREE from 'three';
import {
  AABBCollider,
  CEILING_Y,
  UPPER_TIER_BOTTOM_Y,
  WorldGenerator,
} from '../world/WorldGenerator';
import { AudioEngine, SurfaceMaterial } from '../audio/AudioEngine';

export type DreamPhase =
  | 'normal'
  | 'wallrun_horiz'
  | 'wallrun_vert'
  | 'mantling'
  | 'falling_chasm'
  | 'dead_blackout';

const STAND_EYE_HEIGHT = 1.70;
const CROUCH_EYE_HEIGHT = 1.04;
const SLIDE_EYE_HEIGHT = 0.76;

const STAND_PLAYER_HEIGHT = 1.80;
const CROUCH_PLAYER_HEIGHT = 1.14;
const PLAYER_RADIUS = 0.27;

const WALK_SPEED = 4.15;
const CROUCH_SPEED = 2.25;
const SPRINT_SPEED = 6.85;
const GRAVITY = 20.5;
const JUMP_VELOCITY = 7.35;

// Automatic landing shock-absorption squat thresholds (NO roll on narrow shelves!)
const MIN_SQUAT_DROP = 1.75; // meters — drops below this only have tiny normal foot settle
const MAX_SQUAT_DROP = 7.80; // meters — drops at or above this clamp to max squat!
const MIN_SQUAT_DIP = 0.26;  // minimum knee-bend camera compression (m)
const MAX_SQUAT_DIP = 0.72;  // maximum knee-bend camera compression (m)

interface WallCandidate {
  collider: AABBCollider;
  nx: number; // outward normal from wall toward player
  nz: number;
  closestX: number;
  closestZ: number;
  dist: number;
}

export class PlayerController {
  public position = new THREE.Vector3(0, 0.0, 2.35); // Feet position on Entrance Stone Balcony
  public velocity = new THREE.Vector3(0, 0, 0);
  public yaw = 0; // 0 looks straight toward -Z (into the grand library!)
  public pitch = -0.05;

  public phase: DreamPhase = 'normal';
  public isPlaying = false;
  public sensitivity = 0.0020;
  public flashlightOn = false;
  public maxDistanceMeters = 0;
  public cycleCount = 1;

  private camera: THREE.PerspectiveCamera;
  private world: WorldGenerator;
  private audio: AudioEngine;

  // Input state (tracked via event.code so Russian ЦФЫВ/С works identically to WASD/C!)
  private keys = new Set<string>();
  private jumpBufferTimer = 0;
  private coyoteTimer = 0;
  private grounded = true;
  private hasJumpedInAir = false;
  private currentSurface: SurfaceMaterial = 'stone';

  // Crouch & Sprint Power-Slide state (bound to the SAME crouch key: CtrlLeft / CtrlRight / KeyC)
  private isCrouching = false;
  private isSliding = false;
  private slideTimer = 0;
  private slideDirX = 0;
  private slideDirZ = -1;
  private slideSpeed = 0;
  private currentEyeHeight = STAND_EYE_HEIGHT;

  // Height-scaled landing squat state (min & max clamped, no forward roll)
  private fallPeakY = 0;
  private landingDip = 0;
  private squatTimer = 0;
  private squatDuration = 0;
  private squatAmplitude = 0;

  // Mirror's Edge 1 Horizontal & Vertical Wallrun state
  private wallNormalX = 0;
  private wallNormalZ = 0;
  private wallTangentX = 0;
  private wallTangentZ = 0;
  private wallSpeed = 0;
  private wallSpeedRatio = 0.5;
  private wallOnRight = true;
  private wallTimer = 0;
  private wallMaxDuration = 1.15;
  private wallStepTimer = 0;
  private wallClimbCollider: AABBCollider | null = null;
  private hasVertWallranInAir = false;
  private lastWallNormalX = 0;
  private lastWallNormalZ = 0;
  private sameWallLockTimer = 0;
  private vertSwayPhase = 0;

  // Headbob & procedural camera motion
  private bobPhase = 0;
  private bobAmount = 0;
  private cameraRoll = 0;
  private targetCameraRoll = 0;
  private lateralEyeOffset = 0;
  private baseFov = 73;

  // Mantle interpolation state
  private mantleTimer = 0;
  private mantleDuration = 0.36;
  private mantleStart = new THREE.Vector3();
  private mantleEnd = new THREE.Vector3();

  // Continuous visible Lower-Hall Abyss Fall state
  private targetImpactY = -52.0;
  private passedUpperVault = false;
  public blackoutProgress = 0; // 0..1
  public impactFlash = 0;      // 0..1
  public veilMistPulse = 0;    // 0..1
  private deathTimer = 0;

  // Centered, high-brightness tactical flashlight
  private flashlightGroup = new THREE.Group();
  private spotMain!: THREE.SpotLight;
  private spotSpill!: THREE.SpotLight;
  private spotTarget = new THREE.Object3D();
  private flashQuat = new THREE.Quaternion();

  private nearbyColliders: AABBCollider[] = [];

  public onDeathOverlayUpdate?: (visible: boolean, distMeters: number, cycle: number) => void;
  public onFlashlightChanged?: (on: boolean) => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    world: WorldGenerator,
    audio: AudioEngine
  ) {
    this.camera = camera;
    this.world = world;
    this.audio = audio;

    this.setupFlashlight(scene);
    this.bindInputs();
    this.syncCamera(0);
  }

  private setupFlashlight(scene: THREE.Scene): void {
    // Centered, significantly brighter beam with crisp hotspot + wide soft spill!
    this.spotMain = new THREE.SpotLight('#f3e6cf', 0, 82, 0.43, 0.54, 1.16);
    this.spotSpill = new THREE.SpotLight('#d8c4a6', 0, 30, 0.96, 0.92, 1.42);

    this.flashlightGroup.add(this.spotMain);
    this.flashlightGroup.add(this.spotSpill);
    this.flashlightGroup.add(this.spotTarget);
    // Aim dead-center along the camera reticle!
    this.spotTarget.position.set(0, 0, -32);

    this.spotMain.target = this.spotTarget;
    this.spotSpill.target = this.spotTarget;

    scene.add(this.flashlightGroup);
  }

  public toggleFlashlight(forceState?: boolean): void {
    this.flashlightOn = forceState !== undefined ? forceState : !this.flashlightOn;
    this.spotMain.intensity = this.flashlightOn ? 44.0 : 0;
    this.spotSpill.intensity = this.flashlightOn ? 10.5 : 0;
    this.audio.playFlashlightToggle(this.flashlightOn);
    this.onFlashlightChanged?.(this.flashlightOn);
  }

  private isCrouchKeyHeld(): boolean {
    return (
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyC')
    );
  }

  private bindInputs(): void {
    let draggingFallback = false;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);

      if (!this.isPlaying) return;

      if (e.code === 'Space') {
        e.preventDefault();
        this.jumpBufferTimer = 0.15;
      }
      if (e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyC') {
        if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
          e.preventDefault();
        }
        this.handleCrouchOrSlidePress();
      }
      if (e.code === 'KeyF') {
        this.toggleFlashlight();
      }
      if (e.code === 'KeyR') {
        this.respawnOnBalcony(false);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.isPlaying) return;
      if (e.button === 0 && !document.pointerLockElement) {
        draggingFallback = true;
      }
      if (e.button === 2) {
        this.toggleFlashlight();
      }
    });

    window.addEventListener('mouseup', () => {
      draggingFallback = false;
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.isPlaying) return;
      if (!document.pointerLockElement && !draggingFallback) return;
      if (this.phase === 'dead_blackout') return;

      this.yaw -= e.movementX * this.sensitivity;
      this.pitch -= e.movementY * this.sensitivity;
      const maxPitch = Math.PI * 0.485;
      this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      draggingFallback = false;
    });
  }

  /**
   * Same Crouch button triggers Power-Slide if sprinting on ground, otherwise Crouch!
   */
  private handleCrouchOrSlidePress(): void {
    if (this.phase !== 'normal') return;

    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    if (this.grounded && !this.isSliding && sprinting && horizSpeed >= 4.9) {
      // Initiate Mirror's Edge Sprint Power-Slide!
      this.isSliding = true;
      this.isCrouching = true;
      this.slideTimer = 0;
      this.slideDirX = this.velocity.x / horizSpeed;
      this.slideDirZ = this.velocity.z / horizSpeed;
      this.slideSpeed = Math.min(8.35, Math.max(horizSpeed * 1.15, 7.45));
      this.velocity.x = this.slideDirX * this.slideSpeed;
      this.velocity.z = this.slideDirZ * this.slideSpeed;
      this.audio.playSlide(this.currentSurface);
    } else {
      this.isCrouching = true;
    }
  }

  private canStandUp(): boolean {
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);
    if (this.position.y + STAND_PLAYER_HEIGHT > CEILING_Y - 0.08) {
      return false;
    }
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      if (
        this.position.x + PLAYER_RADIUS * 0.85 > c.minX &&
        this.position.x - PLAYER_RADIUS * 0.85 < c.maxX &&
        this.position.z + PLAYER_RADIUS * 0.85 > c.minZ &&
        this.position.z - PLAYER_RADIUS * 0.85 < c.maxZ
      ) {
        if (c.minY > this.position.y + 0.5 && c.minY < this.position.y + STAND_PLAYER_HEIGHT) {
          return false;
        }
      }
    }
    return true;
  }

  public respawnOnBalcony(incrementCycle: boolean): void {
    if (incrementCycle) {
      this.cycleCount++;
    }
    const nextSeed = 1337 + (this.cycleCount - 1) * 7919;
    this.world.switchRealm(false, nextSeed, 0, 2.35);

    this.position.set(0, 0.0, 2.35);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.05;
    this.grounded = true;
    this.hasJumpedInAir = false;
    this.hasVertWallranInAir = false;
    this.isCrouching = false;
    this.isSliding = false;
    this.currentEyeHeight = STAND_EYE_HEIGHT;
    this.fallPeakY = 0;
    this.landingDip = 0;
    this.squatTimer = 0;
    this.squatDuration = 0;
    this.squatAmplitude = 0;
    this.cameraRoll = 0;
    this.targetCameraRoll = 0;
    this.lateralEyeOffset = 0;
    this.lastWallNormalX = 0;
    this.lastWallNormalZ = 0;
    this.sameWallLockTimer = 0;
    this.passedUpperVault = false;
    this.currentSurface = 'stone';
    this.phase = 'normal';
    this.blackoutProgress = 0;
    this.impactFlash = 0;
    this.veilMistPulse = 0;
    this.maxDistanceMeters = 0;
    this.onDeathOverlayUpdate?.(false, 0, this.cycleCount);
    this.syncCamera(0.016);
  }

  public canMantleAhead(): boolean {
    if (
      (this.phase !== 'normal' &&
        this.phase !== 'wallrun_horiz' &&
        this.phase !== 'wallrun_vert') ||
      this.grounded
    ) {
      return false;
    }
    return this.findMantleTarget() !== null;
  }

  private isShelfTopClear(targetX: number, targetZ: number, shelfTopY: number, ignore: AABBCollider): boolean {
    if (shelfTopY > CEILING_Y - STAND_PLAYER_HEIGHT - 0.15) return false;
    for (let j = 0; j < this.nearbyColliders.length; j++) {
      const other = this.nearbyColliders[j];
      if (other === ignore) continue;
      if (
        targetX + 0.18 > other.minX &&
        targetX - 0.18 < other.maxX &&
        targetZ + 0.18 > other.minZ &&
        targetZ - 0.18 < other.maxZ &&
        other.topY > shelfTopY + 0.35
      ) {
        return false;
      }
    }
    return true;
  }

  private findMantleTarget(): THREE.Vector3 | null {
    if (this.velocity.y < -15.0) return null;

    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const feetY = this.position.y;

    let bestTarget: THREE.Vector3 | null = null;
    let bestDist = 999;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      const deltaTop = c.topY - feetY;

      // Shelf roof must be above feet (+0.32m .. +2.10m) and clear overhead
      if (deltaTop < 0.32 || deltaTop > 2.10) continue;

      const clampedX = Math.max(c.minX + 0.22, Math.min(c.maxX - 0.22, this.position.x));
      const clampedZ = Math.max(c.minZ + 0.22, Math.min(c.maxZ - 0.22, this.position.z));

      const dx = clampedX - this.position.x;
      const dz = clampedZ - this.position.z;
      const horizDist = Math.hypot(dx, dz);

      if (horizDist > PLAYER_RADIUS + 0.44 || horizDist < 0.02) continue;

      const dot = (dx * forwardX + dz * forwardZ) / horizDist;
      if (dot < 0.22) continue;

      if (!this.isShelfTopClear(clampedX, clampedZ, c.topY, c)) continue;

      if (horizDist < bestDist) {
        bestDist = horizDist;
        bestTarget = new THREE.Vector3(clampedX, c.topY, clampedZ);
      }
    }

    return bestTarget;
  }

  private startMantle(target: THREE.Vector3): void {
    this.phase = 'mantling';
    this.mantleTimer = 0;
    this.mantleStart.copy(this.position);
    this.mantleEnd.copy(target);
    this.isSliding = false;
    this.isCrouching = false;
    this.targetCameraRoll = 0;
    this.lateralEyeOffset = 0;
    this.audio.playMantle();
  }

  /**
   * Finds the nearest vertical bookcase face beside/in front of the airborne player for wallrun.
   */
  private findWallCandidate(maxMargin = 0.32): WallCandidate | null {
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);

    let best: WallCandidate | null = null;
    let bestDist = PLAYER_RADIUS + maxMargin;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      // Must be a substantial vertical wall extending well above our waist/chest
      if (c.topY < this.position.y + 1.15) continue;
      if (c.minY > this.position.y + 0.65) continue;

      const closestX = Math.max(c.minX, Math.min(c.maxX, this.position.x));
      const closestZ = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
      const dx = this.position.x - closestX;
      const dz = this.position.z - closestZ;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.001 || dist > bestDist) continue;

      // Snap normal cleanly to dominant cardinal shelf face so running across connected shelf segments is buttery-smooth!
      let nx = dx / dist;
      let nz = dz / dist;
      if (Math.abs(nx) >= Math.abs(nz)) {
        nx = Math.sign(nx);
        nz = 0;
      } else {
        nx = 0;
        nz = Math.sign(nz);
      }

      bestDist = dist;
      best = { collider: c, nx, nz, closestX, closestZ, dist };
    }

    return best;
  }

  /**
   * Checks if ANY continuous bookcase face with the active wall normal is still right beside us.
   */
  private isWallStillPresent(): AABBCollider | null {
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);
    const probeX = this.position.x - this.wallNormalX * (PLAYER_RADIUS + 0.26);
    const probeZ = this.position.z - this.wallNormalZ * (PLAYER_RADIUS + 0.26);

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      if (c.topY < this.position.y + 0.85 || c.minY > this.position.y + 0.85) continue;
      if (
        probeX >= c.minX - 0.06 &&
        probeX <= c.maxX + 0.06 &&
        probeZ >= c.minZ - 0.06 &&
        probeZ <= c.maxZ + 0.06
      ) {
        return c;
      }
    }
    return null;
  }

  /**
   * Attempts Mirror's Edge 1 Vertical Wallrun or Curved Horizontal Wallrun when airborne.
   */
  private tryEnterWallrun(): boolean {
    if (this.grounded || this.phase !== 'normal' || this.position.y < -17.0) return false;
    if (this.velocity.y < -8.0) return false;

    const holdingForward = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    if (!holdingForward) return false;

    const cand = this.findWallCandidate(0.30);
    if (!cand) return false;

    const lookFX = -Math.sin(this.yaw);
    const lookFZ = -Math.cos(this.yaw);
    // +1 = looking straight perpendicular INTO wall, 0 = looking parallel ALONG wall
    const intoWallDot = -(lookFX * cand.nx + lookFZ * cand.nz);

    // -----------------------------------------------------------------------
    // 1. VERTICAL WALLRUN (head-on into tall shelf -> climb + wood pushes -> ledge grab!)
    // -----------------------------------------------------------------------
    const deltaTop = cand.collider.topY - this.position.y;
    if (
      !this.hasVertWallranInAir &&
      intoWallDot >= 0.73 &&
      this.velocity.y > -2.4 &&
      deltaTop > 1.75
    ) {
      this.phase = 'wallrun_vert';
      this.hasVertWallranInAir = true;
      this.wallNormalX = cand.nx;
      this.wallNormalZ = cand.nz;
      this.wallClimbCollider = cand.collider;
      this.wallTimer = 0;
      this.wallStepTimer = 0.19;
      this.vertSwayPhase = 0;
      this.isSliding = false;
      this.isCrouching = false;

      // Snap cleanly just outside the wooden bookcase face & drive upward climb!
      this.position.x = cand.closestX + cand.nx * (PLAYER_RADIUS + 0.03);
      this.position.z = cand.closestZ + cand.nz * (PLAYER_RADIUS + 0.03);
      this.velocity.set(0, Math.max(this.velocity.y * 0.45 + 4.35, 5.55), 0);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);

      this.audio.playWallStep(true);
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. HORIZONTAL WALLRUN (curved parabolic arc scaled by player speed + side camera tilt!)
    // -----------------------------------------------------------------------
    const sameAsLastWall =
      this.sameWallLockTimer > 0 &&
      cand.nx * this.lastWallNormalX + cand.nz * this.lastWallNormalZ > 0.85;

    if (!sameAsLastWall && intoWallDot >= 0.12 && intoWallDot <= 0.73) {
      // Compute wall tangent aligned with player's forward look/movement
      let tx = -cand.nz;
      let tz = cand.nx;
      if (tx * lookFX + tz * lookFZ < 0) {
        tx = -tx;
        tz = -tz;
      }

      const velAlongTangent = this.velocity.x * tx + this.velocity.z * tz;
      const totalHorizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (velAlongTangent >= 3.15 && totalHorizSpeed >= 3.45) {
        this.phase = 'wallrun_horiz';
        this.wallNormalX = cand.nx;
        this.wallNormalZ = cand.nz;
        this.wallTangentX = tx;
        this.wallTangentZ = tz;

        // Entry speed governs arc height, curvature, and duration!
        this.wallSpeed = THREE.MathUtils.clamp(totalHorizSpeed * 0.98, 3.65, 7.35);
        this.wallSpeedRatio = THREE.MathUtils.clamp(
          (this.wallSpeed - 3.45) / (SPRINT_SPEED - 3.45),
          0.15,
          1.15
        );
        this.wallMaxDuration = 0.85 + 0.48 * this.wallSpeedRatio;
        this.wallTimer = 0;
        this.wallStepTimer = 0.18;
        this.isSliding = false;
        this.isCrouching = false;

        // Determine which side of the player the wall is on!
        // Player right vector = (cos(yaw), -sin(yaw)); vector toward wall = (-nx, -nz)
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.wallOnRight = (-cand.nx * rightX + -cand.nz * rightZ) >= 0;

        // Upward parabolic entry kick proportional to player's speed -> smooth curved arc!
        const upwardArcKick = 2.35 + 1.85 * this.wallSpeedRatio;
        this.velocity.y = Math.max(0, this.velocity.y * 0.35) + upwardArcKick;
        this.velocity.x = tx * this.wallSpeed;
        this.velocity.z = tz * this.wallSpeed;

        // Hug wall neatly
        this.position.x = cand.closestX + cand.nx * (PLAYER_RADIUS + 0.03);
        this.position.z = cand.closestZ + cand.nz * (PLAYER_RADIUS + 0.03);

        this.lastWallNormalX = cand.nx;
        this.lastWallNormalZ = cand.nz;
        this.sameWallLockTimer = 0.65;

        this.audio.playWallStep(false);
        return true;
      }
    }

    return false;
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);

    if (this.impactFlash > 0) {
      this.impactFlash = Math.max(0, this.impactFlash - clampedDt * 3.8);
    }
    if (this.veilMistPulse > 0) {
      this.veilMistPulse = Math.max(0, this.veilMistPulse - clampedDt * 1.6);
    }
    if (this.sameWallLockTimer > 0 && !this.grounded) {
      this.sameWallLockTimer = Math.max(0, this.sameWallLockTimer - clampedDt);
    }

    // Update landing dip & height-scaled landing squat spring
    if (this.landingDip > 0.001) {
      this.landingDip *= Math.exp(-12 * clampedDt);
    } else {
      this.landingDip = 0;
    }

    let activeSquatOffset = 0;
    if (this.squatTimer < this.squatDuration && this.squatDuration > 0) {
      this.squatTimer += clampedDt;
      const u = Math.min(1, this.squatTimer / this.squatDuration);
      // Fast knee flexion on impact (first 26%), smooth controlled rise (remaining 74%)
      const curve =
        u < 0.26
          ? Math.sin((u / 0.26) * (Math.PI * 0.5))
          : Math.pow(1 - (u - 0.26) / 0.74, 1.65);
      activeSquatOffset = this.squatAmplitude * curve;
    }

    // -------------------------------------------------------------------------
    // STATE: DEAD BLACKOUT -> REBIRTH ON ENTRANCE STONE BALCONY
    // -------------------------------------------------------------------------
    if (this.phase === 'dead_blackout') {
      this.deathTimer += clampedDt;
      this.blackoutProgress = Math.min(1, this.blackoutProgress + clampedDt * 5.5);
      if (this.deathTimer >= 3.35) {
        this.respawnOnBalcony(true);
      }
      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: LEDGE MANTLING (Smooth pull-up onto carved bookcase cornice)
    // -------------------------------------------------------------------------
    if (this.phase === 'mantling') {
      this.mantleTimer += clampedDt;
      const t = Math.min(1, this.mantleTimer / this.mantleDuration);
      const ease = 1 - Math.pow(1 - t, 3);

      const yEase = Math.min(1, t * 1.35);
      const xzEase = Math.max(0, (t - 0.22) / 0.78);

      this.position.x = THREE.MathUtils.lerp(this.mantleStart.x, this.mantleEnd.x, xzEase);
      this.position.z = THREE.MathUtils.lerp(this.mantleStart.z, this.mantleEnd.z, xzEase);
      this.position.y = THREE.MathUtils.lerp(
        this.mantleStart.y,
        this.mantleEnd.y,
        1 - Math.pow(1 - yEase, 2)
      );

      this.targetCameraRoll = Math.sin(t * Math.PI) * 0.05;
      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 16);
      this.landingDip = Math.sin(t * Math.PI) * 0.09;

      if (ease >= 0.999) {
        this.position.copy(this.mantleEnd);
        this.velocity.set(0, 0, 0);
        this.grounded = true;
        this.hasJumpedInAir = false;
        this.hasVertWallranInAir = false;
        this.fallPeakY = this.position.y;
        this.currentSurface = 'wood';
        this.phase = 'normal';
        this.targetCameraRoll = 0;
      }

      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: MIRROR'S EDGE 1 VERTICAL WALLRUN -> AUTO LEDGE GRAB!
    // -------------------------------------------------------------------------
    if (this.phase === 'wallrun_vert') {
      this.wallTimer += clampedDt;
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);

      // Upward climb decelerating naturally under gravity
      this.velocity.y -= 6.35 * clampedDt;
      this.position.y += this.velocity.y * clampedDt;
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);

      // Ceiling bonk safety
      if (this.position.y + STAND_PLAYER_HEIGHT > CEILING_Y - 0.12) {
        this.position.y = CEILING_Y - STAND_PLAYER_HEIGHT - 0.12;
        this.velocity.y = Math.min(0, this.velocity.y);
      }

      // Rhythmic shoe-on-wood push-off sounds + VERY subtle left-right camera sway ("совсем чуть-чуть влево-вправо")!
      this.wallStepTimer += clampedDt;
      if (this.wallStepTimer >= 0.21 && this.velocity.y > 0.6) {
        this.wallStepTimer = 0;
        this.audio.playWallStep(true);
      }
      this.vertSwayPhase += clampedDt * 21.0;
      this.targetCameraRoll = Math.sin(this.vertSwayPhase) * 0.025; // ~1.4 degrees subtle sway!
      this.lateralEyeOffset = Math.sin(this.vertSwayPhase) * 0.020; // ±2cm subtle head shift!

      // 1) Automatic Ledge Grab as soon as hands reach the top cornice of the shelf!
      const c = this.wallClimbCollider;
      if (c) {
        const deltaTop = c.topY - this.position.y;
        if (deltaTop >= 0.22 && deltaTop <= 1.72) {
          const targetX = Math.max(c.minX + 0.22, Math.min(c.maxX - 0.22, this.position.x - this.wallNormalX * 0.32));
          const targetZ = Math.max(c.minZ + 0.22, Math.min(c.maxZ - 0.22, this.position.z - this.wallNormalZ * 0.32));
          if (this.isShelfTopClear(targetX, targetZ, c.topY, c)) {
            this.startMantle(new THREE.Vector3(targetX, c.topY, targetZ));
            this.syncCamera(clampedDt, activeSquatOffset);
            return;
          }
        }
      }
      // Also check general mantle target just in case of adjacent stepped shelf
      const fallbackMantle = this.findMantleTarget();
      if (fallbackMantle) {
        this.startMantle(fallbackMantle);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 2) Optional Wall Kick-Back Jump if player presses Space mid-vertical-climb
      if (this.wallTimer > 0.18 && this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = 0;
        const lookFX = -Math.sin(this.yaw);
        const lookFZ = -Math.cos(this.yaw);
        this.velocity.x = this.wallNormalX * 4.5 + lookFX * 1.8;
        this.velocity.z = this.wallNormalZ * 4.5 + lookFZ * 1.8;
        this.velocity.y = 6.35;
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.lateralEyeOffset = 0;
        this.audio.playJump('wood');
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 3) End vertical climb smoothly at apex if wall reaches all the way to the ceiling
      const stillOnWall = this.isWallStillPresent();
      if (!stillOnWall || this.velocity.y <= 0.15 || this.wallTimer >= 0.92) {
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.lateralEyeOffset = 0;
        this.velocity.x = this.wallNormalX * 0.9;
        this.velocity.z = this.wallNormalZ * 0.9;
      }

      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 15);
      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: MIRROR'S EDGE 1 CURVED HORIZONTAL WALLRUN!
    // -------------------------------------------------------------------------
    if (this.phase === 'wallrun_horiz') {
      this.wallTimer += clampedDt;
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);

      // Curved parabolic arc: upward entry velocity smoothly pulled over crest by speed-scaled gravity!
      const arcGravity = 9.35 - 1.55 * this.wallSpeedRatio;
      this.velocity.y -= arcGravity * clampedDt;

      // Slight natural speed taper along the end of the arc
      this.wallSpeed = Math.max(3.2, this.wallSpeed - 0.85 * clampedDt);
      this.velocity.x = this.wallTangentX * this.wallSpeed - this.wallNormalX * 0.65;
      this.velocity.z = this.wallTangentZ * this.wallSpeed - this.wallNormalZ * 0.65;

      this.moveAndCollide(clampedDt);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);

      // Camera tilt away from the wall (+roll when wall is on RIGHT, -roll when wall is on LEFT!)
      this.targetCameraRoll = this.wallOnRight ? 0.23 : -0.23;
      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 13);

      // Rhythmic wallrun footstep pushes along the wooden bookcase
      this.wallStepTimer += clampedDt * (this.wallSpeed / 5.4);
      if (this.wallStepTimer >= 0.20) {
        this.wallStepTimer = 0;
        this.audio.playWallStep(false);
      }

      // Subtle wallrun stride bob
      this.bobPhase += clampedDt * 13.0;
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0.038, clampedDt * 10);

      // 1) Directional Wall-Jump Kickoff on Space!
      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = 0;
        const lookFX = -Math.sin(this.yaw);
        const lookFZ = -Math.cos(this.yaw);
        this.velocity.x = this.wallTangentX * (this.wallSpeed * 0.72) + this.wallNormalX * 4.55 + lookFX * 1.65;
        this.velocity.z = this.wallTangentZ * (this.wallSpeed * 0.72) + this.wallNormalZ * 4.55 + lookFZ * 1.65;
        this.velocity.y = 6.90;
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.sameWallLockTimer = 0.55;
        this.audio.playJump('wood');
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 2) Seamless Ledge Grab if the wallrun carries us up to a reachable shelf lip!
      const mantleTarget = this.findMantleTarget();
      if (mantleTarget && this.wallTimer > 0.12) {
        this.startMantle(mantleTarget);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 3) Exit wallrun if landed on a shelf, ran past end of wall, released W, or finished arc
      const holdingForward = this.keys.has('KeyW') || this.keys.has('ArrowUp');
      const wallStillHere = this.isWallStillPresent();
      if (
        this.grounded ||
        !holdingForward ||
        !wallStillHere ||
        this.wallTimer >= this.wallMaxDuration ||
        this.velocity.y < -5.2
      ) {
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.sameWallLockTimer = 0.45;
      }

      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: CONTINUOUS ABYSS FALL INTO VISIBLE LOWER LIBRARY HALL!
    // -------------------------------------------------------------------------
    if (this.phase === 'falling_chasm') {
      // Smooth terminal fall straight out the bottom of the upper shelves (-28m)
      // into the vast visible Lower Library Hall (-52m) directly below!
      this.velocity.y = Math.max(-25.5, this.velocity.y - GRAVITY * 0.78 * clampedDt);

      // Gentle air steering while plummeting so player can look around the lower vault
      if (this.position.y > UPPER_TIER_BOTTOM_Y) {
        this.moveAndCollide(clampedDt);
      } else {
        if (!this.passedUpperVault) {
          this.passedUpperVault = true;
          this.targetImpactY = this.world.getLowerHallImpactY(this.position.x, this.position.z);
          this.audio.playCeilingTransitionWhoosh();
        }
        this.position.x += this.velocity.x * 0.25 * clampedDt;
        this.position.z += this.velocity.z * 0.25 * clampedDt;
        this.position.y += this.velocity.y * clampedDt;
        this.targetImpactY = this.world.getLowerHallImpactY(this.position.x, this.position.z);
      }

      // Fatal impact right onto the visible lower-hall shelf roof!
      if (this.position.y <= this.targetImpactY + 0.22) {
        this.position.y = this.targetImpactY + 0.22;
        this.phase = 'dead_blackout';
        this.deathTimer = 0;
        this.impactFlash = 1.0;
        this.blackoutProgress = 0.85;
        this.audio.playFatalImpact();
        this.onDeathOverlayUpdate?.(true, Math.round(this.maxDistanceMeters), this.cycleCount);
      }

      this.targetCameraRoll = 0;
      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, 0, clampedDt * 8);
      this.syncCamera(clampedDt, 0);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: NORMAL EXPLORATION / CROUCH / SPRINT SLIDE / PARKOUR
    // -------------------------------------------------------------------------
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);
    if (this.grounded) {
      this.coyoteTimer = 0.13;
      this.hasVertWallranInAir = false;
      this.lastWallNormalX = 0;
      this.lastWallNormalZ = 0;
      this.sameWallLockTimer = 0;
      this.fallPeakY = this.position.y;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - clampedDt);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);
    }

    // Manage crouch release & sprint-slide lifecycle
    const crouchHeld = this.isCrouchKeyHeld();
    if (!crouchHeld && !this.isSliding && this.isCrouching) {
      if (this.canStandUp()) {
        this.isCrouching = false;
      }
    }

    const forward =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafe =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const sprinting =
      !this.isCrouching && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);

    let wishX = -sinY * forward + cosY * strafe;
    let wishZ = -cosY * forward - sinY * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.001) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    if (this.isSliding) {
      this.slideTimer += clampedDt;
      // Smooth friction decay during power-slide
      this.slideSpeed = Math.max(CROUCH_SPEED, this.slideSpeed - 6.8 * clampedDt);
      this.velocity.x = this.slideDirX * this.slideSpeed;
      this.velocity.z = this.slideDirZ * this.slideSpeed;
      this.targetCameraRoll = 0.085;

      if (!this.grounded || this.slideTimer >= 0.72 || this.slideSpeed <= CROUCH_SPEED + 0.25) {
        this.isSliding = false;
        this.targetCameraRoll = 0;
        if (!crouchHeld && this.canStandUp()) {
          this.isCrouching = false;
        }
      }
    } else {
      this.targetCameraRoll = 0;
      const squatSlowdown = activeSquatOffset > 0.05 ? 0.72 : 1.0;
      const baseSpeed = this.isCrouching
        ? CROUCH_SPEED
        : sprinting && forward > 0
        ? SPRINT_SPEED
        : WALK_SPEED;
      const targetSpeed = baseSpeed * squatSlowdown * (wishLen > 0 ? 1 : 0);
      const accel = this.grounded ? 26.0 : 8.5;

      this.velocity.x = THREE.MathUtils.lerp(
        this.velocity.x,
        wishX * targetSpeed,
        1 - Math.exp(-accel * clampedDt)
      );
      this.velocity.z = THREE.MathUtils.lerp(
        this.velocity.z,
        wishZ * targetSpeed,
        1 - Math.exp(-accel * clampedDt)
      );
    }

    // Jump execution (supports Slide-Jump boost, coyote time & input buffering!)
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.velocity.y = JUMP_VELOCITY;
      if (this.isSliding) {
        // Slide-jump preserves forward momentum cleanly!
        this.isSliding = false;
        this.isCrouching = false;
        this.targetCameraRoll = 0;
      } else if (sprinting && wishLen > 0) {
        this.velocity.x += wishX * 0.75;
        this.velocity.z += wishZ * 0.75;
      } else if (this.isCrouching && this.canStandUp()) {
        this.isCrouching = false;
      }
      this.grounded = false;
      this.hasJumpedInAir = true;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.fallPeakY = this.position.y;
      this.audio.playJump(this.currentSurface);
    }

    // Gravity
    this.velocity.y = Math.max(-26.5, this.velocity.y - GRAVITY * clampedDt);

    // 1. Check Ledge Grab / Mantle while airborne
    const wantsClimb =
      (this.hasJumpedInAir && (forward > 0 || this.keys.has('Space'))) ||
      this.keys.has('Space') ||
      this.jumpBufferTimer > 0;
    if (!this.grounded && this.phase === 'normal' && wantsClimb && this.position.y > -18.0) {
      const mantleTarget = this.findMantleTarget();
      if (mantleTarget) {
        this.startMantle(mantleTarget);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }
    }

    // 2. Check Mirror's Edge 1 Vertical or Curved Horizontal Wallrun!
    if (!this.grounded && this.phase === 'normal' && this.tryEnterWallrun()) {
      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // 3. Collide & slide against nearby bookshelves & stone balcony
    this.moveAndCollide(clampedDt);

    // Track furthest exploration distance from the entrance
    if (this.phase === 'normal') {
      const dist = Math.hypot(this.position.x, this.position.z - 2.35);
      if (dist > this.maxDistanceMeters) {
        this.maxDistanceMeters = dist;
      }
    }

    // Detect entry into deep abyssal fall (`falling_chasm` — Lower Hall is immediately visible!)
    if (this.phase === 'normal' && !this.grounded && this.position.y < -15.8 && this.velocity.y < -7.5) {
      this.phase = 'falling_chasm';
      this.passedUpperVault = false;
      this.targetImpactY = this.world.getLowerHallImpactY(this.position.x, this.position.z);
    }

    // Footstep cadence & headbob on ground
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && !this.isSliding && horizSpeed > 0.45) {
      const stepFreq = sprinting ? 11.2 : this.isCrouching ? 6.0 : 8.2;
      const refSpeed = sprinting ? SPRINT_SPEED : this.isCrouching ? CROUCH_SPEED : WALK_SPEED;
      const prevSin = Math.sin(this.bobPhase);
      this.bobPhase += clampedDt * stepFreq * (horizSpeed / refSpeed);
      const nextSin = Math.sin(this.bobPhase);
      if (prevSin > -0.7 && nextSin <= -0.7) {
        this.audio.playFootstep(this.currentSurface, sprinting && !this.isCrouching);
      }
      const targetBob = sprinting ? 0.066 : this.isCrouching ? 0.022 : 0.042;
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, targetBob, clampedDt * 10);
    } else {
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0, clampedDt * 8);
    }

    // Smooth camera roll & eye height transitions
    this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 12);
    this.lateralEyeOffset = THREE.MathUtils.lerp(this.lateralEyeOffset, 0, clampedDt * 14);

    const desiredEye = this.isSliding
      ? SLIDE_EYE_HEIGHT
      : this.isCrouching
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, desiredEye, clampedDt * 13.5);

    // Dynamic FOV (sprint, power-slide, wallrun & freefall rush!)
    let targetFov = this.baseFov;
    if (this.phase === 'falling_chasm') {
      const fallT = Math.min(1, Math.max(0, (-this.velocity.y - 8) / 18));
      targetFov = this.baseFov + fallT * 14.0;
    } else if (this.isSliding) {
      targetFov = this.baseFov + 5.5;
    } else if (sprinting && horizSpeed > 4.5) {
      targetFov = this.baseFov + 4.5;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, clampedDt * 7.5);
      this.camera.updateProjectionMatrix();
    }

    this.syncCamera(clampedDt, activeSquatOffset);
  }

  private moveAndCollide(dt: number): void {
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);

    const STEP_HEIGHT = 0.39;
    const activeHeight = this.isCrouching || this.isSliding ? CROUCH_PLAYER_HEIGHT : STAND_PLAYER_HEIGHT;

    // 1. Horizontal XZ movement + circle-vs-AABB pushout
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      const stepTolerance = this.grounded ? STEP_HEIGHT : 0.12;
      if (c.topY <= this.position.y + stepTolerance) continue;
      if (c.minY >= this.position.y + activeHeight) continue;

      const closestX = Math.max(c.minX, Math.min(c.maxX, this.position.x));
      const closestZ = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
      const dx = this.position.x - closestX;
      const dz = this.position.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const overlap = PLAYER_RADIUS - dist;
          const nx = dx / dist;
          const nz = dz / dist;
          this.position.x += nx * overlap;
          this.position.z += nz * overlap;

          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
        } else {
          const penLeft = Math.abs(this.position.x - c.minX);
          const penRight = Math.abs(c.maxX - this.position.x);
          const penFront = Math.abs(this.position.z - c.minZ);
          const penBack = Math.abs(c.maxZ - this.position.z);
          const m = Math.min(penLeft, penRight, penFront, penBack);
          if (m === penLeft) this.position.x = c.minX - PLAYER_RADIUS;
          else if (m === penRight) this.position.x = c.maxX + PLAYER_RADIUS;
          else if (m === penFront) this.position.z = c.minZ - PLAYER_RADIUS;
          else this.position.z = c.maxZ + PLAYER_RADIUS;
        }
      }
    }

    // 2. Vertical Y movement & landing detection
    const prevY = this.position.y;
    const wasGrounded = this.grounded;
    const preLandFallSpeed = -this.velocity.y;

    this.position.y += this.velocity.y * dt;

    // Ceiling bonk check
    if (this.position.y + activeHeight > CEILING_Y - 0.1 && this.position.y < CEILING_Y + 0.5) {
      this.position.y = CEILING_Y - activeHeight - 0.1;
      if (this.velocity.y > 0) this.velocity.y = 0;
    }

    let landedCollider: AABBCollider | null = null;
    let highestSupportY = -Infinity;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      const cx = Math.max(c.minX, Math.min(c.maxX, this.position.x));
      const cz = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
      const d2 = (this.position.x - cx) ** 2 + (this.position.z - cz) ** 2;
      if (d2 > 0.14 * 0.14) continue;

      const maxStep = wasGrounded ? STEP_HEIGHT : 0.02;
      if (
        this.velocity.y <= 0.05 &&
        prevY >= c.topY - maxStep &&
        this.position.y <= c.topY + (wasGrounded ? 0.10 : 0.03)
      ) {
        if (c.topY > highestSupportY) {
          highestSupportY = c.topY;
          landedCollider = c;
        }
      }
    }

    if (landedCollider !== null) {
      this.position.y = THREE.MathUtils.lerp(
        this.position.y,
        highestSupportY,
        highestSupportY > prevY + 0.05 ? 0.55 : 1.0
      );
      if (Math.abs(this.position.y - highestSupportY) < 0.04) {
        this.position.y = highestSupportY;
      }

      if (!wasGrounded) {
        const dropHeight = Math.max(0, this.fallPeakY - highestSupportY);

        if (dropHeight >= MIN_SQUAT_DROP) {
          // Height-scaled shock-absorption knee squat with strict MIN & MAX thresholds (NO forward roll!)
          const squatT = THREE.MathUtils.clamp(
            (dropHeight - MIN_SQUAT_DROP) / (MAX_SQUAT_DROP - MIN_SQUAT_DROP),
            0.0,
            1.0
          );
          this.squatAmplitude = THREE.MathUtils.lerp(MIN_SQUAT_DIP, MAX_SQUAT_DIP, squatT);
          this.squatDuration = THREE.MathUtils.lerp(0.32, 0.64, squatT);
          this.squatTimer = 0;

          // Damp horizontal momentum slightly while knees absorb the vertical shock
          const damp = THREE.MathUtils.lerp(0.84, 0.56, squatT);
          this.velocity.x *= damp;
          this.velocity.z *= damp;

          this.audio.playLand(landedCollider.surface, preLandFallSpeed, dropHeight);
        } else if (preLandFallSpeed > 2.6) {
          this.landingDip = Math.min(0.10, preLandFallSpeed * 0.012);
          this.audio.playLand(landedCollider.surface, preLandFallSpeed, dropHeight);
        }

        this.fallPeakY = highestSupportY;
      }

      this.velocity.y = 0;
      this.grounded = true;
      this.hasJumpedInAir = false;
      this.hasVertWallranInAir = false;
      this.currentSurface = landedCollider.surface;
    } else {
      this.grounded = false;
    }
  }

  private syncCamera(dt: number, squatOffset = 0): void {
    const bobY = Math.sin(this.bobPhase) * this.bobAmount;
    const bobX = Math.cos(this.bobPhase * 0.5) * this.bobAmount * 0.55 + this.lateralEyeOffset;

    // Subtle aerodynamic buffet shake during high-speed abyssal fall!
    let shakeX = 0;
    let shakeY = 0;
    if (this.phase === 'falling_chasm') {
      const fallAmt = Math.min(1, Math.max(0, (-this.velocity.y - 8) / 18)) * 0.038;
      const t = performance.now() * 0.025;
      shakeX = Math.sin(t * 1.7) * fallAmt;
      shakeY = Math.cos(t * 2.3) * fallAmt;
    }

    const eyeY = Math.max(
      0.42,
      this.currentEyeHeight + bobY - this.landingDip - squatOffset + shakeY
    );

    this.camera.position.set(
      this.position.x + Math.cos(this.yaw) * bobX + shakeX,
      this.position.y + eyeY,
      this.position.z - Math.sin(this.yaw) * bobX
    );

    const euler = new THREE.Euler(this.pitch, this.yaw, this.cameraRoll, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);

    // Snappy optical-axis alignment so the flashlight beam stays centered on screen!
    if (dt <= 0) {
      this.flashQuat.copy(this.camera.quaternion);
    } else {
      this.flashQuat.slerp(this.camera.quaternion, 1 - Math.exp(-32 * dt));
    }

    this.flashlightGroup.position.copy(this.camera.position);
    // Virtually zero lateral offset -> beam hotspot hits dead-center on the reticle at all distances!
    const centerOffset = new THREE.Vector3(0.0, -0.015, 0.0).applyQuaternion(this.camera.quaternion);
    this.flashlightGroup.position.add(centerOffset);
    this.flashlightGroup.quaternion.copy(this.flashQuat);
  }
}
