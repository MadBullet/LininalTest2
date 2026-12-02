import * as THREE from 'three';
import {
  AABBCollider,
  getTierIndexAtY,
  WorldGenerator,
} from '../world/WorldGenerator';
import { AudioEngine, RemotePlayerSoundKind, SurfaceMaterial } from '../audio/AudioEngine';
import { HazardEffects } from '../world/AnomalyHazards';
import { SpringboardView, SPRINGBOARD_ANIMATION_DURATION } from './SpringboardView';

export type DreamPhase =
  | 'normal'
  | 'wallrun_horiz'
  | 'wallrun_vert'
  | 'mantling'
  | 'springboard_plant'
  | 'falling_chasm'
  | 'dead_blackout';

export type PlayerAnimState =
  | 'idle'
  | 'walk'
  | 'sprint'
  | 'crouch'
  | 'slide'
  | 'roll'
  | 'jump'
  | 'springboard'
  | 'springboard_forward'
  | 'fall'
  | 'wallrun_horiz'
  | 'wallrun_vert'
  | 'mantle'
  | 'swim';

const STAND_EYE_HEIGHT = 1.70;
const CROUCH_EYE_HEIGHT = 1.04;
const SLIDE_EYE_HEIGHT = 0.76;

const STAND_PLAYER_HEIGHT = 1.80;
const CROUCH_PLAYER_HEIGHT = 1.14;
const PLAYER_RADIUS = 0.27;

const WALK_SPEED = 3.8;   // пешком (удерживайте Alt)
const CROUCH_SPEED = 2.25;
const RUN_SPEED = 7.6;    // бег — автонабор скорости, предельная чуть выше
const GRAVITY = 20.5;
const JUMP_VELOCITY = 7.35;
// Springboard rebounds off low raised surfaces (book stacks, steps, tables,
// railings) relative to the takeoff height of this jump, never off flat ground.
const SPRINGBOARD_MAX_HEIGHT = 1.05;
const SPRINGBOARD_MIN_HEIGHT = 0.08;
const SPRINGBOARD_MIN_SPEED = 1.15;
const SPRINGBOARD_LIFETIME = 1.65;
const SPRINGBOARD_HOLD_THRESHOLD = 0.085; // Must be held, never triggered by a quick tap
const SPRINGBOARD_PLANT_UP_DURATION = 0.22; // Deliberate Catalyst foot-plant beat before vertical boost
const SPRINGBOARD_PLANT_FWD_DURATION = 0.175; // Deliberate vault plant beat before horizontal surge
const SPRINGBOARD_POST_MANTLE_UP_DURATION = 0.11; // Brief compression beat after ledge pull-up before vertical boost
const SPRINGBOARD_POST_MANTLE_FWD_DURATION = 0.085; // Brief beat after ledge pull-up before forward surge
const SPRINGBOARD_UP_VELOCITY = 11.85;
const SPRINGBOARD_UP_MAX_CARRY = 3.15; // Vertical-focused Catalyst rebound (less forward overshooting)
const SPRINGBOARD_FWD_UP_VELOCITY = 7.45;
const SPRINGBOARD_FWD_SPEED = 12.6;
const SPRINGBOARD_FWD_BOOST_TIME = 0.85;
const SPRINGBOARD_GRACE_TIME = 0.14;

// Mirror's Edge Neck-Tethered Wallrun Camera Limits & Quickturn (Q)
const WALLRUN_HORIZ_AWAY_MAX_YAW = (68 * Math.PI) / 180; // ~68 deg away from wall (~150-160 deg total visible arc with FOV)
const WALLRUN_HORIZ_WALL_MAX_YAW = (10 * Math.PI) / 180; // ~10 deg glance toward wall beside shoulder
const WALLRUN_VERT_MAX_YAW = 1.32; // ~76 deg symmetric left/right neck limit on vertical climb
const QUICKTURN_DURATION = 0.32; // Smoother vertical wallrun 180 deg quickturn
const QUICKTURN_HORIZ_DURATION = 0.22; // Horizontal wallrun smooth turn away from wall
const QUICKTURN_HORIZ_ANGLE_RAD = (62 * Math.PI) / 180; // Turn opposite the wall within the 68 deg limit
const QUICKTURN_TARGET_PITCH = 0.055; // Close to horizon (+3.15 deg), slightly above exact center
const WALLRUN_QUICKTURN_HANG = 0.42; // Crisp apex pause to jump cleanly off at the exact chosen height

// Landing Skill Roll (Ctrl / C before touchdown)
const ROLL_MIN_DROP = 2.4;
const ROLL_DURATION = 0.56;
const ROLL_BUFFER_WINDOW = 0.30;
export const ROLL_SURVIVAL_MAX_HEIGHT = 20.5; // Skill roll saves falls from 13.8m up to 20.5m

// Automatic landing shock-absorption squat thresholds & Fatal Fall Height!
const MIN_SQUAT_DROP = 1.75; // meters — drops below this only have tiny normal foot settle
const MAX_SQUAT_DROP = 11.5; // meters — drops approaching fatal height compress knees deeply!
const MIN_SQUAT_DIP = 0.26;  // minimum knee-bend camera compression (m)
const MAX_SQUAT_DIP = 0.78;  // maximum knee-bend camera compression (m)
export const FATAL_FALL_HEIGHT = 13.8; // meters — falls from >= 13.8m are fatal without a landing roll!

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

  public readonly camera: THREE.PerspectiveCamera;
  private world: WorldGenerator;
  private audio: AudioEngine;
  private readonly springboardView: SpringboardView;

  // Input state (tracked via event.code so Russian ЦФЫВ/С works identically to WASD/C!)
  private keys = new Set<string>();
  private jumpBufferTimer = 0;
  private coyoteTimer = 0;
  private grounded = true;
  public isGrounded(): boolean {
    return this.grounded;
  }
  private hasJumpedInAir = false;
  private springboardReady = false;
  private springboardUsed = false;
  private springboardStartY = 0;
  private springboardTime = 0;
  private jumpFromGround = false;
  private springboardVisualTime = 0;
  private springboardVisualMode: 'up' | 'forward' = 'up';
  private forwardSpringBoostTimer = 0;
  private springboardGraceTimer = 0;
  private springboardGraceCollider: AABBCollider | null = null;
  private spaceHoldTime = 0;
  private eHoldTime = 0;
  private springboardPlantTimer = 0;
  private springboardPlantDuration = SPRINGBOARD_PLANT_UP_DURATION;
  private springboardPlantMode: 'up' | 'forward' = 'up';
  private springboardPlantCollider: AABBCollider | null = null;
  private springboardPlantStart = new THREE.Vector3();
  private springboardPlantEnd = new THREE.Vector3();
  private springboardPlantVelX = 0;
  private springboardPlantVelZ = 0;
  private springboardPlantCarrySpeed = 0;
  private currentSurface: SurfaceMaterial = 'stone';

  // v1.2 Water wading/swimming & Recursion anomaly scale state
  public isSwimming = false;
  public isUnderwater = false;
  public inShallowWater = false;
  public recursionScale = 1.0;
  private wasInWater = false;
  private swimStrokeTimer = 0;

  // Crouch, Sprint Power-Slide & Landing Skill Roll state (Ctrl / C)
  private isCrouching = false;
  private isSliding = false;
  private slideTimer = 0;
  private slideDirX = 0;
  private slideDirZ = -1;
  private slideSpeed = 0;
  private isRolling = false;
  private rollTimer = 0;
  private rollDirX = 0;
  private rollDirZ = -1;
  private rollSpeed = 0;
  private rollBufferTimer = 0;
  private rollPitchOffset = 0;
  private rollCamRollOffset = 0;
  private rollEyeDip = 0;
  private currentEyeHeight = STAND_EYE_HEIGHT;

  // Mirror's Edge Wallrun Neck Tether & Quickturn (Q) state
  private wallBaseYaw = 0;
  private neckStrainRoll = 0;
  private quickturnActive = false;
  private quickturnTimer = 0;
  private quickturnDuration = QUICKTURN_DURATION;
  private quickturnStartYaw = 0;
  private quickturnTargetYaw = 0;
  private quickturnStartPitch = 0;
  private quickturnTargetPitch = QUICKTURN_TARGET_PITCH;
  private quickturnDir = 1;
  private quickturnRollOffset = 0;
  private wallQuickturned = false;
  private wallApexHangTimer = 0;

  private readonly localXAxis = new THREE.Vector3(1, 0, 0);
  private readonly camBaseEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly camBaseQuat = new THREE.Quaternion();
  private readonly rollScratchQuat = new THREE.Quaternion();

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

  // Physical wallrun feel: subtle camera buffet shake + upward nod when jumping off
  private wallrunShakeX = 0;
  private wallrunShakeZ = 0;
  private wallrunShakeTimer = 0;
  private wallrunNodPitch = 0;

  // Smooth sprint acceleration: 0 = walk speed, 1 = full sprint speed (ramps over ~1.5-2s)
  private sprintLerp = 0;

  // Jump head nod: small downward camera nod on takeoff, recovers smoothly
  private jumpNodPitch = 0;

  // Mantle interpolation state
  private mantleTimer = 0;
  private mantleDuration = 0.36;
  private mantleStart = new THREE.Vector3();
  private mantleEnd = new THREE.Vector3();
  private mantleCollider: AABBCollider | null = null;
  private lastMantleCollider: AABBCollider | null = null;
  private mantleSameCooldown = 0;
  private mantleRise = 0;
  private mantleEntrySpeed = 0;

  // High-fall / fatal impact state
  private lastWhooshTier = 0;
  public blackoutProgress = 0; // 0..1
  public impactFlash = 0;      // 0..1
  public veilMistPulse = 0;    // 0..1
  private deathTimer = 0;
  private presenceLightMult = 1.0;

  // Centered, high-brightness tactical flashlight
  private flashlightGroup = new THREE.Group();
  private spotMain!: THREE.SpotLight;
  private spotSpill!: THREE.SpotLight;
  private spotTarget = new THREE.Object3D();
  private flashQuat = new THREE.Quaternion();

  private nearbyColliders: AABBCollider[] = [];

  public onDeathOverlayUpdate?: (
    visible: boolean,
    distMeters: number,
    cycle: number,
    fallMeters?: number
  ) => void;
  public onFlashlightChanged?: (on: boolean) => void;
  public onLocalActionSfx?: (kind: RemotePlayerSoundKind, surface: SurfaceMaterial) => void;
  public onWorldResetByLocal?: (seed: number, cycle: number, isAbyss: boolean) => void;
  public onSharedShelfTouch?: (collider: AABBCollider) => void;
  public onPlayerDeath?: () => void;
  /** Return true only when a special realm handled its own respawn. */
  public onRespawnOverride?: (incrementCycle?: boolean) => boolean;
  /** Optional encounter owns the lock; pointer movement is used to struggle. */
  public gazeLock: { isCameraLocked(): boolean; resist(dx: number, dy: number): unknown } | null = null;
  public gazeTarget: THREE.Vector3 | null = null;

  // Co-op shared world flags
  public coopSharedWorldMode = false;
  public coopSpawnSlot = 0;
  private hazardEffects: HazardEffects = { windX: 0, windZ: 0, speedScale: 1, gravityScale: 1, mist: 0 };

  public setHazardEffects(effects: HazardEffects): void { this.hazardEffects = effects; }

  constructor(
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    world: WorldGenerator,
    audio: AudioEngine
  ) {
    this.camera = camera;
    this.world = world;
    this.audio = audio;
    this.springboardView = new SpringboardView(camera, scene);

    this.setupFlashlight(scene);
    this.bindInputs();
    this.syncCamera(0);
  }

  private setupFlashlight(scene: THREE.Scene): void {
    // IMPORTANT: Three.js SpotLight defaults to position (0, +1, 0)!
    // Wide, comfortable beam cone (~90 deg full width, widened further in v1.3 per Screen 5 feedback)
    // with subtle handheld offset from optical axis to eliminate flat center-screen specular hotspot glare.
    this.spotMain = new THREE.SpotLight('#f5ead6', 0, 108, 0.80, 0.76, 1.0);
    this.spotMain.position.set(0.14, -0.14, 0.04);
    this.spotMain.castShadow = true;
    this.spotMain.shadow.autoUpdate = false;
    this.spotMain.shadow.mapSize.set(1024, 1024);
    this.spotMain.shadow.camera.near = 0.15;
    this.spotMain.shadow.camera.far = 64;
    this.spotMain.shadow.bias = -0.00015;
    this.spotMain.shadow.normalBias = 0.025;

    this.spotSpill = new THREE.SpotLight('#dfd0b6', 0, 46, 1.28, 0.96, 1.15);
    this.spotSpill.position.set(0.14, -0.14, 0.04);

    this.spotTarget.position.set(0, 0, -25);

    this.flashlightGroup.add(this.spotMain);
    this.flashlightGroup.add(this.spotSpill);
    this.flashlightGroup.add(this.spotTarget);

    this.spotMain.target = this.spotTarget;
    this.spotSpill.target = this.spotTarget;

    scene.add(this.flashlightGroup);
  }

  public toggleFlashlight(forceState?: boolean): void {
    this.flashlightOn = forceState !== undefined ? forceState : !this.flashlightOn;
    this.applyFlashlightIntensities();
    this.audio.playFlashlightToggle(this.flashlightOn);
    this.onFlashlightChanged?.(this.flashlightOn);
    this.onLocalActionSfx?.('flashlight', this.currentSurface);
  }

  public getAnimState(): PlayerAnimState {
    if (this.isSwimming) return 'swim';
    if (this.phase === 'mantling') return 'mantle';
    if (this.phase === 'springboard_plant') {
      return this.springboardPlantMode === 'forward' ? 'springboard_forward' : 'springboard';
    }
    if (this.phase === 'wallrun_horiz') return 'wallrun_horiz';
    if (this.phase === 'wallrun_vert') return 'wallrun_vert';
    if (this.isRolling) return 'roll';
    if (this.isSliding) return 'slide';
    if (this.springboardVisualTime > 0 && !this.grounded) {
      return this.springboardVisualMode === 'forward' ? 'springboard_forward' : 'springboard';
    }
    if (!this.grounded) {
      return this.velocity.y > 0.65 ? 'jump' : 'fall';
    }
    if (this.isCrouching) return 'crouch';
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (horizSpeed > 5.05) return 'sprint';
    if (horizSpeed > 0.42) return 'walk';
    return 'idle';
  }

  private resetTransientParkourState(): void {
    this.springboardReady = false;
    this.springboardUsed = false;
    this.forwardSpringBoostTimer = 0;
    this.springboardGraceTimer = 0;
    this.springboardGraceCollider = null;
    this.springboardPlantTimer = 0;
    this.springboardPlantCollider = null;
    this.springboardPlantCarrySpeed = 0;
    this.jumpFromGround = false;
    this.mantleCollider = null;
    this.lastMantleCollider = null;
    this.mantleSameCooldown = 0;
    this.mantleRise = 0;
    this.mantleEntrySpeed = 0;
    this.isRolling = false;
    this.rollTimer = 0;
    this.rollBufferTimer = 0;
    this.rollPitchOffset = 0;
    this.rollCamRollOffset = 0;
    this.rollEyeDip = 0;
    this.neckStrainRoll = 0;
    this.quickturnActive = false;
    this.quickturnTimer = 0;
    this.quickturnDuration = QUICKTURN_DURATION;
    this.quickturnRollOffset = 0;
    this.wallQuickturned = false;
    this.wallApexHangTimer = 0;
  }

  public getWallOnRight(): boolean {
    return this.wallOnRight;
  }

  public getCurrentSurface(): SurfaceMaterial {
    return this.currentSurface;
  }

  public setBaseFov(fov: number): void {
    this.baseFov = THREE.MathUtils.clamp(fov, 60, 115);
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
  }

  public applySharedWorldState(
    seed: number,
    cycle: number,
    isAbyss: boolean,
    slotIndex: number,
    resetPosition = true
  ): void {
    this.coopSpawnSlot = Math.max(0, Math.min(3, slotIndex));
    this.cycleCount = Math.max(1, cycle);
    const spawnOffsets = [-1.25, -0.42, 0.42, 1.25];
    const spawnX = spawnOffsets[this.coopSpawnSlot] ?? 0;

    // В коопе мир ВСЕГДА перегенерируется под хоста, даже если сид совпал по случайности.
    // Иначе игрок может остаться на своих старых чанках из соло-сессии — видимая десинхронизация генерации.
    if (this.world.getSeed() !== seed || this.world.getIsAlternateAbyssRealm() !== isAbyss || this.coopSharedWorldMode) {
      this.world.switchRealm(isAbyss, seed, spawnX, 2.35);
    }

    if (resetPosition) {
      this.cancelSpringboardVisual();
      this.position.set(spawnX, 0.0, 2.35);
      this.velocity.set(0, 0, 0);
      this.yaw = 0;
      this.pitch = -0.05;
      this.grounded = true;
      this.hasJumpedInAir = false;
      this.resetTransientParkourState();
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
      this.phase = 'normal';
      this.blackoutProgress = 0;
      this.impactFlash = 0;
      this.veilMistPulse = 0;
      this.onDeathOverlayUpdate?.(false, 0, this.cycleCount);
      this.syncCamera(0.016);
    }
  }

  public setPresenceLightMultiplier(mult: number): void {
    this.presenceLightMult = THREE.MathUtils.clamp(mult, 0.35, 1.0);
    if (this.flashlightOn) {
      this.applyFlashlightIntensities();
    }
  }

  private applyFlashlightIntensities(): void {
    this.spotMain.intensity = this.flashlightOn ? 92.0 * this.presenceLightMult : 0;
    // Keep castShadow=true permanently (zero shader recompilation on toggle) while
    // skipping the 1024x1024 shadow pass whenever the flashlight is off.
    this.spotMain.shadow.autoUpdate = this.flashlightOn;
    if (this.flashlightOn) this.spotMain.shadow.needsUpdate = true;
    // Broad peripheral fill so burned/dark emergency corridors carve clear depth under flashlight
    this.spotSpill.intensity = this.flashlightOn ? 14.0 * this.presenceLightMult : 0;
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
        this.spaceHoldTime = 0;
      }
      if (e.code === 'KeyE') {
        this.eHoldTime = 0;
      }
      if (e.code === 'KeyQ') {
        if ((this.phase === 'wallrun_vert' || this.phase === 'wallrun_horiz') && !this.quickturnActive) {
          this.startWallQuickturn();
        }
      }
      if (e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyC') {
        if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
          e.preventDefault();
        }
        if (!this.grounded) {
          this.rollBufferTimer = ROLL_BUFFER_WINDOW;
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
      if (e.code === 'Space') this.spaceHoldTime = 0;
      if (e.code === 'KeyE') this.eHoldTime = 0;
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
      if (this.phase === 'dead_blackout' || this.quickturnActive) return;
      if (this.gazeLock?.isCameraLocked()) {
        this.gazeLock.resist(e.movementX, e.movementY);
        return;
      }

      this.applyLookDelta(-e.movementX * this.sensitivity, -e.movementY * this.sensitivity);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.spaceHoldTime = 0;
      this.eHoldTime = 0;
      this.resetTransientParkourState();
      draggingFallback = false;
    });
  }

  private static wrapAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

  /** Returns [minRelYaw, maxRelYaw] neck-tethered yaw cone around `wallBaseYaw`
   * during horizontal or vertical wallruns (Mirror's Edge head-attached-to-body feel). */
  private getWallrunYawBounds(): [number, number] | null {
    if (this.phase === 'wallrun_horiz') {
      // +yaw = LEFT, -yaw = RIGHT. Hard 90 deg limit away from wall, tight ~16 deg limit into wall!
      return this.wallOnRight
        ? [-WALLRUN_HORIZ_WALL_MAX_YAW, WALLRUN_HORIZ_AWAY_MAX_YAW]
        : [-WALLRUN_HORIZ_AWAY_MAX_YAW, WALLRUN_HORIZ_WALL_MAX_YAW];
    }
    if (this.phase === 'wallrun_vert') {
      return [-WALLRUN_VERT_MAX_YAW, WALLRUN_VERT_MAX_YAW];
    }
    return null;
  }

  /** Applies mouse look delta with progressive Mirror's Edge neck-tether resistance
   * near the extreme wallrun look boundaries so turning gets heavier as you approach the limit. */
  public applyLookDelta(deltaYaw: number, deltaPitch: number): void {
    const bounds = this.getWallrunYawBounds();
    if (bounds) {
      const [minRel, maxRel] = bounds;
      const rel = PlayerController.wrapAngle(this.yaw - this.wallBaseYaw);
      let weight = 1.0;

      // Turning outward toward the neck limit progressively increases resistance (1.0 -> 0.14);
      // returning back toward torso center stays crisp and effortless!
      if (deltaYaw > 0 && rel >= 0 && maxRel > 0.01) {
        const edgeFrac = THREE.MathUtils.clamp(rel / maxRel, 0, 1);
        const tension = THREE.MathUtils.smoothstep(edgeFrac, 0.40, 1.0);
        weight = 1.0 - tension * 0.86;
      } else if (deltaYaw < 0 && rel <= 0 && minRel < -0.01) {
        const edgeFrac = THREE.MathUtils.clamp(rel / minRel, 0, 1);
        const tension = THREE.MathUtils.smoothstep(edgeFrac, 0.40, 1.0);
        weight = 1.0 - tension * 0.86;
      }

      const nextRel = THREE.MathUtils.clamp(rel + deltaYaw * weight, minRel, maxRel);
      this.yaw = this.wallBaseYaw + nextRel;

      // Subtle organic neck-strain head roll when pushing close to the extreme angle
      const sideRatio =
        nextRel >= 0 && maxRel > 0.01
          ? nextRel / maxRel
          : nextRel < 0 && minRel < -0.01
          ? -nextRel / Math.abs(minRel)
          : 0;
      const strain = THREE.MathUtils.smoothstep(Math.abs(sideRatio), 0.65, 1.0);
      this.neckStrainRoll = Math.sign(sideRatio) * strain * 0.032;

      const minPitch = this.phase === 'wallrun_vert' ? -0.62 : -0.98;
      const maxPitch = this.phase === 'wallrun_vert' ? 1.24 : 1.12;
      this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, minPitch, maxPitch);
      return;
    }

    this.yaw += deltaYaw;
    const maxPitch = Math.PI * 0.485;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, -maxPitch, maxPitch);
  }

  /**
   * Same Crouch button triggers Power-Slide if sprinting on ground, otherwise Crouch!
   */
  private handleCrouchOrSlidePress(): void {
    if (this.phase !== 'normal') return;

    const forward =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const walking = this.keys.has('AltLeft') || this.keys.has('AltRight');
    const running = forward > 0 && !this.isCrouching && !this.isRolling && !walking;
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    if (this.grounded && !this.isSliding && running && horizSpeed >= 4.9) {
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
      this.onLocalActionSfx?.('slide', this.currentSurface);
    } else {
      this.isCrouching = true;
    }
  }

  private canStandUp(): boolean {
    this.world.queryNearbyColliders(
      this.position.x,
      this.position.z,
      this.nearbyColliders,
      2.8,
      this.position.y + 0.4,
      this.position.y + STAND_PLAYER_HEIGHT + 0.1
    );
    const ceilLimit = this.world.getOverheadCeilingLimitY(
      this.position.x,
      this.position.y,
      this.position.z
    );
    if (this.position.y + STAND_PLAYER_HEIGHT > ceilLimit - 0.08) {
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
        if (c.topY > this.position.y + 0.5 && c.minY < this.position.y + STAND_PLAYER_HEIGHT) {
          return false;
        }
      }
    }
    return true;
  }

  /** Local realm transition, without resetting the shared dream or inventory. */
  public teleportTo(position: THREE.Vector3, yaw = 0, pitch = -0.05): void {
    this.cancelSpringboardVisual();
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw; this.pitch = pitch;
    this.grounded = true;
    this.hasJumpedInAir = false;
    this.spaceHoldTime = 0;
    this.eHoldTime = 0;
    this.resetTransientParkourState();
    this.hasVertWallranInAir = false;
    this.isCrouching = false; this.isSliding = false;
    this.currentEyeHeight = STAND_EYE_HEIGHT;
    this.fallPeakY = position.y; this.landingDip = 0;
    this.squatTimer = 0; this.squatDuration = 0; this.squatAmplitude = 0;
    this.cameraRoll = 0; this.targetCameraRoll = 0; this.lateralEyeOffset = 0;
    this.lastWallNormalX = 0; this.lastWallNormalZ = 0; this.sameWallLockTimer = 0;
    this.jumpBufferTimer = 0; this.coyoteTimer = 0;
    this.phase = 'normal'; this.blackoutProgress = 0; this.impactFlash = 0; this.veilMistPulse = 0;
    this.keys.clear();
    this.onDeathOverlayUpdate?.(false, Math.round(this.maxDistanceMeters), this.cycleCount);
    this.syncCamera(0);
  }

  public respawnOnBalcony(incrementCycle: boolean): void {
    this.cancelSpringboardVisual();
    if (this.onRespawnOverride?.(incrementCycle)) return;
    const spawnOffsets = [-1.25, -0.42, 0.42, 1.25];
    const spawnX = this.coopSharedWorldMode ? (spawnOffsets[this.coopSpawnSlot] ?? 0) : 0;

    if (!this.coopSharedWorldMode) {
      if (incrementCycle) {
        this.cycleCount++;
      }
      const nextSeed = 1337 + (this.cycleCount - 1) * 7919;
      this.world.switchRealm(false, nextSeed, spawnX, 2.35);
      this.onWorldResetByLocal?.(nextSeed, this.cycleCount, false);
    }

    this.position.set(spawnX, 0.0, 2.35);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.05;
    this.grounded = true;
    this.hasJumpedInAir = false;
    this.spaceHoldTime = 0;
    this.eHoldTime = 0;
    this.resetTransientParkourState();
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
    this.lastWhooshTier = 0;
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
    const ceilLimit = this.world.getOverheadCeilingLimitY(targetX, shelfTopY, targetZ);
    if (shelfTopY > ceilLimit - STAND_PLAYER_HEIGHT - 0.15) return false;
    for (let j = 0; j < this.nearbyColliders.length; j++) {
      const other = this.nearbyColliders[j];
      if (other === ignore) continue;
      if (
        targetX + 0.18 > other.minX &&
        targetX - 0.18 < other.maxX &&
        targetZ + 0.18 > other.minZ &&
        targetZ - 0.18 < other.maxZ &&
        other.topY > shelfTopY + 0.35 &&
        other.minY < shelfTopY + STAND_PLAYER_HEIGHT
      ) {
        return false;
      }
    }
    return true;
  }

  private isThinRailingCollider(c: AABBCollider): boolean {
    const sizeX = c.maxX - c.minX;
    const sizeZ = c.maxZ - c.minZ;
    const height = c.topY - c.minY;
    return Math.min(sizeX, sizeZ) <= 0.28 && height <= 1.35;
  }

  private findMantleTarget(ignoreCollider: AABBCollider | null = null): { target: THREE.Vector3; collider: AABBCollider } | null {
    if (this.velocity.y < -15.5) return null;

    this.world.queryNearbyColliders(
      this.position.x,
      this.position.z,
      this.nearbyColliders,
      2.8,
      this.position.y - 0.5,
      this.position.y + 4.5
    );

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const feetY = this.position.y;
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const holdingForward = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const holdingSpringKey = this.keys.has('Space') || this.keys.has('KeyE');
    const inWallrun = this.phase === 'wallrun_vert' || this.phase === 'wallrun_horiz';

    let bestTarget: THREE.Vector3 | null = null;
    let bestCollider: AABBCollider | null = null;
    let bestScore = 999;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      if (c === ignoreCollider) continue;
      if (c === this.lastMantleCollider && this.mantleSameCooldown > 0) continue;

      const deltaTop = c.topY - feetY;
      if (deltaTop < 0.24 || deltaTop > 2.15) continue;
      if (c.minY > feetY + STAND_PLAYER_HEIGHT) continue;
      if (this.fallPeakY - c.topY >= FATAL_FALL_HEIGHT) continue;

      const isThinRailing = this.isThinRailingCollider(c);
      const isLowProp =
        isThinRailing ||
        this.isSpringboardProp(c) ||
        (deltaTop <= 1.08 && c.topY - c.minY <= 1.25);
      const isIntentionalLowSpring =
        isLowProp && deltaTop <= SPRINGBOARD_MAX_HEIGHT + 0.05 && holdingSpringKey;

      // Prevent accidental auto-grabs on tiny curbs/props when not intentionally springboarding:
      // - Normal jump easily clears or lands on low lips without snapping into a mantle.
      // - Descending toward a real non-railing platform edge still allows saving a short jump.
      if (!isIntentionalLowSpring) {
        const minNonSpringHeight = !isThinRailing && this.velocity.y < -0.45 ? 0.30 : 0.58;
        if (deltaTop < minNonSpringHeight) continue;
        if (isLowProp) {
          // Require active forward intent and avoid hijacking a normal upward jump over low books/railings
          if (!holdingForward) continue;
          if (this.velocity.y > 2.8 && deltaTop < 0.88) continue;
        }
      }

      // Don't snag low railings/book stacks when staring straight at the ceiling or floor
      if (isLowProp && (this.pitch > 1.05 || this.pitch < -1.12)) continue;

      // Safe edge inset: tight front-lip inset when approaching low springboard props
      const maxInset = isIntentionalLowSpring ? 0.015 : 0.20;
      const insetX = Math.min(maxInset, Math.max(0, (c.maxX - c.minX) * 0.35));
      const insetZ = Math.min(maxInset, Math.max(0, (c.maxZ - c.minZ) * 0.35));
      const clampedX = Math.max(c.minX + insetX, Math.min(c.maxX - insetX, this.position.x));
      const clampedZ = Math.max(c.minZ + insetZ, Math.min(c.maxZ - insetZ, this.position.z));

      const dx = clampedX - this.position.x;
      const dz = clampedZ - this.position.z;
      const horizDist = Math.hypot(dx, dz);

      // Tighter horizontal reach thresholds so railings/books beside a catwalk never magnetize the player.
      // When intentionally holding Space/E while looking & moving straight into a springboard prop,
      // preserve enough forward reach to catch the front edge before sprinting right over it.
      const maxReach = isThinRailing
        ? PLAYER_RADIUS + (isIntentionalLowSpring ? 0.36 : 0.22)
        : isLowProp
        ? PLAYER_RADIUS + (isIntentionalLowSpring ? 0.52 : 0.26)
        : PLAYER_RADIUS + 0.42;
      if (horizDist > maxReach || horizDist < 0.01) continue;

      const dirX = dx / horizDist;
      const dirZ = dz / horizDist;

      // Require looking much more directly toward the surface (especially thin railings & book stacks)
      const dot = dirX * forwardX + dirZ * forwardZ;
      const minGazeDot = isThinRailing
        ? 0.86 // ~30 deg half-cone: must look straight at the railing
        : isLowProp
        ? 0.80 // ~37 deg half-cone: must look clearly toward book stack / low obstacle
        : inWallrun
        ? 0.58 // ~54 deg during wallrun climb
        : 0.68; // ~47 deg half-cone for tall shelves & platforms
      if (dot < minGazeDot) continue;

      // Require horizontal travel velocity to actually move toward the ledge (prevents side-snagging
      // railings or props while running/jumping parallel along bridges and narrow catwalks!)
      if (!inWallrun) {
        if (horizSpeed > 0.75) {
          const velDot = (this.velocity.x * dirX + this.velocity.z * dirZ) / horizSpeed;
          const minVelDot = isThinRailing ? 0.50 : isLowProp ? 0.42 : horizSpeed > 1.1 ? 0.24 : 0.0;
          if (velDot < minVelDot) continue;
        } else if (isThinRailing && !holdingForward) {
          continue;
        }
      }

      if (!this.isShelfTopClear(clampedX, clampedZ, c.topY, c)) continue;

      // Prefer surfaces centered directly in front of the crosshair over slightly closer side railings
      const score = horizDist - dot * 0.38 + (isThinRailing ? 0.16 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestTarget = new THREE.Vector3(clampedX, c.topY, clampedZ);
        bestCollider = c;
      }
    }

    return bestTarget && bestCollider ? { target: bestTarget, collider: bestCollider } : null;
  }

  private startMantle(target: THREE.Vector3, collider: AABBCollider | null = null): void {
    const baseY = this.jumpFromGround ? this.springboardStartY : this.position.y;
    const rise = target.y - baseY;
    const isLowObstacle =
      (rise >= SPRINGBOARD_MIN_HEIGHT && rise <= SPRINGBOARD_MAX_HEIGHT + 0.05) ||
      (collider !== null && this.isSpringboardProp(collider));

    this.phase = 'mantling';
    this.mantleTimer = 0;
    // Low springboardable obstacles (book stacks, railings, tables) use a clear Catalyst pull-up beat!
    this.mantleDuration = isLowObstacle ? 0.21 : 0.36;
    this.mantleStart.copy(this.position);
    this.mantleEnd.copy(target);
    this.mantleCollider = collider;
    this.mantleRise = rise;
    this.mantleEntrySpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.isSliding = false;
    this.isCrouching = false;
    this.isRolling = false;
    this.targetCameraRoll = 0;
    this.lateralEyeOffset = 0;
    this.audio.playMantle();
    this.onLocalActionSfx?.('mantle', this.currentSurface);
  }

  /** Mirror's Edge Quickturn (Q) on wallruns:
   * - Vertical wallrun: fast smooth 180 deg turn away from wall with apex hang + pitch slightly above horizon.
   * - Horizontal wallrun: smooth ~76 deg turn opposite the wall (within the 90 deg neck arc) + pitch slightly above horizon. */
  private startWallQuickturn(): void {
    this.quickturnActive = true;
    this.quickturnTimer = 0;
    this.quickturnStartYaw = this.yaw;
    this.quickturnStartPitch = this.pitch;
    this.quickturnTargetPitch = QUICKTURN_TARGET_PITCH;
    this.wallQuickturned = true;

    if (this.phase === 'wallrun_horiz') {
      const awaySign = this.wallOnRight ? 1 : -1;
      const curAwayRel = PlayerController.wrapAngle(this.yaw - this.wallBaseYaw) * awaySign;
      // Turn ~62 deg away from wall (if player already manually turned > 48 deg away, push to ~66 deg, within the 68 deg limit)
      const targetAngle = curAwayRel > THREE.MathUtils.degToRad(48)
        ? THREE.MathUtils.degToRad(66)
        : QUICKTURN_HORIZ_ANGLE_RAD;
      const desiredYaw = this.wallBaseYaw + awaySign * targetAngle;
      const delta = PlayerController.wrapAngle(desiredYaw - this.yaw);
      this.quickturnDir = delta >= 0 ? 1 : -1;
      this.quickturnTargetYaw = this.yaw + delta;
      this.quickturnDuration = QUICKTURN_HORIZ_DURATION;
    } else {
      this.quickturnDir = 1;
      this.quickturnTargetYaw = this.yaw + Math.PI;
      this.quickturnDuration = QUICKTURN_DURATION;
      // Re-center vertical wallrun neck tether on the outward-facing direction after 180 turn
      this.wallBaseYaw = PlayerController.wrapAngle(this.wallBaseYaw + Math.PI);
      // Immediately halt upward climb so the player holds exact height while preparing to jump off!
      this.wallApexHangTimer = WALLRUN_QUICKTURN_HANG;
      this.velocity.y = 0;
    }
    this.audio.playQuickturn();
  }

  /**
   * Finds the nearest vertical bookcase face beside/in front of the airborne player for wallrun.
   */
  private findWallCandidate(maxMargin = 0.32): WallCandidate | null {
    this.world.queryNearbyColliders(
      this.position.x,
      this.position.z,
      this.nearbyColliders,
      2.8,
      this.position.y - 0.5,
      this.position.y + 2.5
    );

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
    this.world.queryNearbyColliders(
      this.position.x,
      this.position.z,
      this.nearbyColliders,
      2.8,
      this.position.y + 0.8,
      this.position.y + 0.9
    );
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
    if (this.grounded || this.phase !== 'normal') return false;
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
      this.wallQuickturned = false;
      this.wallApexHangTimer = 0;
      this.wallBaseYaw = Math.atan2(cand.nx, cand.nz); // facing straight into wall = (-nx, -nz)
      this.yaw = this.wallBaseYaw + THREE.MathUtils.clamp(
        PlayerController.wrapAngle(this.yaw - this.wallBaseYaw),
        -WALLRUN_VERT_MAX_YAW,
        WALLRUN_VERT_MAX_YAW
      );
      this.neckStrainRoll = 0;
      this.isSliding = false;
      this.isCrouching = false;

      // Snap cleanly just outside the wooden bookcase face & drive upward climb!
      this.position.x = cand.closestX + cand.nx * (PLAYER_RADIUS + 0.03);
      this.position.z = cand.closestZ + cand.nz * (PLAYER_RADIUS + 0.03);
      this.velocity.set(0, Math.max(this.velocity.y * 0.45 + 4.35, 5.55), 0);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);

      this.audio.playWallStep(true);
      this.onLocalActionSfx?.('wallrun', 'wood');
      return true;
    }

    // -----------------------------------------------------------------------
    // 2. HORIZONTAL WALLRUN (curved parabolic arc scaled by player speed + side camera tilt!)
    // -----------------------------------------------------------------------
    const sameAsLastWall =
      this.sameWallLockTimer > 0 &&
      cand.nx * this.lastWallNormalX + cand.nz * this.lastWallNormalZ > 0.85;

    if (
      !sameAsLastWall &&
      this.fallPeakY - this.position.y < FATAL_FALL_HEIGHT &&
      this.velocity.y > -15.5 &&
      intoWallDot >= 0.12 &&
      intoWallDot <= 0.73
    ) {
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
          (this.wallSpeed - 3.45) / (RUN_SPEED - 3.45),
          0.15,
          1.15
        );
        this.wallMaxDuration = 0.85 + 0.48 * this.wallSpeedRatio;
        this.wallTimer = 0;
        this.wallStepTimer = 0.18;
        this.wallQuickturned = false;
        this.wallApexHangTimer = 0;
        this.isSliding = false;
        this.isCrouching = false;

        // Determine which side of the player the wall is on!
        // Player right vector = (cos(yaw), -sin(yaw)); vector toward wall = (-nx, -nz)
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.wallOnRight = (-cand.nx * rightX + -cand.nz * rightZ) >= 0;

        // Anchor neck-tethered look cone to wall tangent direction (hard 90 deg max away from wall!)
        this.wallBaseYaw = Math.atan2(-tx, -tz);
        const [minRel, maxRel] = this.wallOnRight
          ? [-WALLRUN_HORIZ_WALL_MAX_YAW, WALLRUN_HORIZ_AWAY_MAX_YAW]
          : [-WALLRUN_HORIZ_AWAY_MAX_YAW, WALLRUN_HORIZ_WALL_MAX_YAW];
        this.yaw = this.wallBaseYaw + THREE.MathUtils.clamp(
          PlayerController.wrapAngle(this.yaw - this.wallBaseYaw),
          minRel,
          maxRel
        );
        this.neckStrainRoll = 0;

        // Gentle, controlled initial upward lift on horizontal wallrun entry (rises only slightly, never skyrocketing!)
        // +0.08 lift raises the arc apex by ~5 cm at the centre of the run — small but perceptible!
        const upwardArcKick = 1.03 + 0.55 * this.wallSpeedRatio;
        this.velocity.y = Math.min(0.65, Math.max(0, this.velocity.y * 0.22)) + upwardArcKick;
        this.velocity.x = tx * this.wallSpeed;
        this.velocity.z = tz * this.wallSpeed;

        // Hug wall neatly
        this.position.x = cand.closestX + cand.nx * (PLAYER_RADIUS + 0.03);
        this.position.z = cand.closestZ + cand.nz * (PLAYER_RADIUS + 0.03);

        this.lastWallNormalX = cand.nx;
        this.lastWallNormalZ = cand.nz;
        this.sameWallLockTimer = 0.65;
        this.fallPeakY = this.position.y;

        this.audio.playWallStep(false);
        this.onLocalActionSfx?.('wallrun', 'wood');
        return true;
      }
    }

    return false;
  }

  public cancelSpringboardVisual(): void {
    this.springboardVisualTime = 0;
    this.springboardView.cancel();
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);
    this.springboardVisualTime = Math.max(0, this.springboardVisualTime - clampedDt);

    // Track continuous hold durations for Space (upward springboard) and E (forward springboard)
    // so quick taps stay normal jumps while real holds trigger Catalyst springboards!
    if (this.keys.has('Space')) {
      this.spaceHoldTime += clampedDt;
    } else {
      this.spaceHoldTime = 0;
    }
    if (this.keys.has('KeyE')) {
      this.eHoldTime += clampedDt;
    } else {
      this.eHoldTime = 0;
    }
    if (this.rollBufferTimer > 0) {
      this.rollBufferTimer = Math.max(0, this.rollBufferTimer - clampedDt);
    }
    if (this.mantleSameCooldown > 0) {
      this.mantleSameCooldown = Math.max(0, this.mantleSameCooldown - clampedDt);
      if (this.mantleSameCooldown <= 0) {
        this.lastMantleCollider = null;
      }
    }

    // Mirror's Edge Quickturn camera interpolation (smooth cosine S-curve, zero snap!)
    if (this.quickturnActive) {
      this.quickturnTimer += clampedDt;
      const t = Math.min(1, this.quickturnTimer / Math.max(0.05, this.quickturnDuration));
      const ease = 0.5 - 0.5 * Math.cos(t * Math.PI);
      this.yaw = THREE.MathUtils.lerp(this.quickturnStartYaw, this.quickturnTargetYaw, ease);
      this.pitch = THREE.MathUtils.lerp(this.quickturnStartPitch, this.quickturnTargetPitch, ease);
      this.quickturnRollOffset = Math.sin(t * Math.PI) * 0.085 * this.quickturnDir;
      if (t >= 1) {
        this.quickturnActive = false;
        this.yaw = this.quickturnTargetYaw;
        this.pitch = this.quickturnTargetPitch;
        this.quickturnRollOffset = 0;
      }
    } else {
      this.quickturnRollOffset = THREE.MathUtils.lerp(this.quickturnRollOffset, 0, clampedDt * 18);
    }

    if (this.phase !== 'wallrun_horiz' && this.phase !== 'wallrun_vert') {
      this.neckStrainRoll = THREE.MathUtils.lerp(this.neckStrainRoll, 0, clampedDt * 14);
      this.wallrunShakeX = THREE.MathUtils.lerp(this.wallrunShakeX, 0, clampedDt * 14);
      this.wallrunShakeZ = THREE.MathUtils.lerp(this.wallrunShakeZ, 0, clampedDt * 14);
    }

    // Smoothly decay the small upward head nod after jumping off the wall
    this.wallrunNodPitch = THREE.MathUtils.lerp(this.wallrunNodPitch, 0, clampedDt * 9);
    // Smoothly decay the downward head nod after taking off from a jump
    this.jumpNodPitch = THREE.MathUtils.lerp(this.jumpNodPitch, 0, clampedDt * 6);

    if (this.forwardSpringBoostTimer > 0) {
      this.forwardSpringBoostTimer = Math.max(0, this.forwardSpringBoostTimer - clampedDt);
      if (this.grounded || this.phase !== 'normal') this.forwardSpringBoostTimer = 0;
    }
    if (this.springboardGraceTimer > 0) {
      this.springboardGraceTimer = Math.max(0, this.springboardGraceTimer - clampedDt);
      if (this.springboardGraceTimer <= 0 || !this.grounded || this.phase !== 'normal') {
        this.springboardGraceTimer = 0;
        this.springboardGraceCollider = null;
      }
    }
    if (this.phase !== 'normal' && this.phase !== 'springboard_plant') this.cancelSpringboardVisual();
    else this.springboardView.update(clampedDt);
    if (this.jumpFromGround && this.phase === 'normal') {
      this.springboardTime += clampedDt;
      if (this.springboardTime > SPRINGBOARD_LIFETIME) {
        this.springboardReady = false;
        this.jumpFromGround = false;
      }
    }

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
    // STATE: LEDGE MANTLING (Standard pull-up -> Catalyst Springboard if Space/E held on low prop!)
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
        const mCol = this.mantleCollider;
        const mRise = this.mantleRise;
        const mSpeed = this.mantleEntrySpeed;
        this.position.copy(this.mantleEnd);
        this.velocity.set(0, 0, 0);
        this.grounded = true;
        this.hasJumpedInAir = false;
        this.hasVertWallranInAir = false;
        this.fallPeakY = this.position.y;
        this.currentSurface = mCol?.surface ?? 'wood';
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.lastMantleCollider = mCol;
        this.mantleSameCooldown = 0.24;
        this.mantleCollider = null;

        // Catalyst springboard AFTER standard ledge pull-up on a suitable low surface!
        const hasMoveIntent =
          mSpeed >= SPRINGBOARD_MIN_SPEED ||
          this.keys.has('KeyW') || this.keys.has('ArrowUp') ||
          this.keys.has('KeyA') || this.keys.has('KeyD') || this.keys.has('KeyS');
        const eligibleLow =
          mCol !== null &&
          ((mRise >= SPRINGBOARD_MIN_HEIGHT && mRise <= SPRINGBOARD_MAX_HEIGHT + 0.05) ||
            this.isSpringboardProp(mCol));
        const heldMode = this.getHeldSpringboardMode();
        if (
          eligibleLow &&
          heldMode &&
          !this.springboardUsed &&
          hasMoveIntent &&
          this.hasSpringboardHeadroom(mCol, this.position.x, this.position.z)
        ) {
          // Brief Catalyst weight-load beat right after ledge pull-up before springing!
          const postMantleDelay =
            heldMode === 'forward'
              ? SPRINGBOARD_POST_MANTLE_FWD_DURATION
              : SPRINGBOARD_POST_MANTLE_UP_DURATION;
          this.startSpringboardPlant(mCol, heldMode, postMantleDelay, mSpeed);
        } else {
          this.springboardReady = false;
          this.springboardUsed = false;
          this.jumpFromGround = false;
        }
      }

      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: CATALYST SPRINGBOARD PLANT (Deliberate tactile beat on obstacle before launch!)
    // -------------------------------------------------------------------------
    if (this.phase === 'springboard_plant') {
      this.springboardPlantTimer += clampedDt;
      const t = Math.min(1, this.springboardPlantTimer / this.springboardPlantDuration);
      const ease = 1 - Math.pow(1 - t, 2);

      this.position.x = THREE.MathUtils.lerp(this.springboardPlantStart.x, this.springboardPlantEnd.x, ease);
      this.position.z = THREE.MathUtils.lerp(this.springboardPlantStart.z, this.springboardPlantEnd.z, ease);
      this.position.y = THREE.MathUtils.lerp(this.springboardPlantStart.y, this.springboardPlantEnd.y, ease);

      // Subtle downward weight compression before explosive takeoff (camera-only, no body!)
      this.landingDip = Math.sin(t * Math.PI) * 0.13;
      this.cameraRoll = THREE.MathUtils.lerp(
        this.cameraRoll,
        this.springboardPlantMode === 'forward' ? 0.032 : -0.022,
        clampedDt * 18
      );

      // Allow seamlessly switching from Space to E during the brief plant beat
      if (this.keys.has('KeyE')) {
        this.springboardPlantMode = 'forward';
      }

      if (t >= 1) {
        const plantCol = this.springboardPlantCollider;
        const finalMode: 'up' | 'forward' | null = this.keys.has('KeyE')
          ? 'forward'
          : this.keys.has('Space')
          ? 'up'
          : null;
        const carrySpd = Math.max(
          Math.hypot(this.springboardPlantVelX, this.springboardPlantVelZ),
          this.springboardPlantCarrySpeed
        );
        this.position.copy(this.springboardPlantEnd);
        this.phase = 'normal';
        this.springboardPlantCollider = null;
        this.springboardPlantCarrySpeed = 0;

        if (plantCol && finalMode && this.hasSpringboardHeadroom(plantCol, this.position.x, this.position.z)) {
          this.velocity.set(this.springboardPlantVelX, 0, this.springboardPlantVelZ);
          this.launchSpringboard(plantCol, finalMode, carrySpd);
        } else {
          // Player released Space/E during the plant beat -> settle cleanly on top!
          this.velocity.set(this.springboardPlantVelX * 0.45, 0, this.springboardPlantVelZ * 0.45);
          this.grounded = true;
          this.hasJumpedInAir = false;
          this.springboardReady = false;
          this.springboardUsed = false;
          this.jumpFromGround = false;
          this.fallPeakY = this.position.y;
        }
      }

      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: MIRROR'S EDGE 1 VERTICAL WALLRUN -> AUTO LEDGE GRAB OR Q QUICKTURN!
    // -------------------------------------------------------------------------
    if (this.phase === 'wallrun_vert') {
      this.wallTimer += clampedDt;
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);
      if (this.wallApexHangTimer > 0) {
        this.wallApexHangTimer = Math.max(0, this.wallApexHangTimer - clampedDt);
      }

      // Upward climb decelerating naturally under gravity; after Q quickturn, hold exact height cleanly
      if (this.wallApexHangTimer > 0) {
        this.velocity.y = 0;
      } else {
        this.velocity.y -= 6.35 * clampedDt;
        this.position.y += this.velocity.y * clampedDt;
        this.fallPeakY = Math.max(this.fallPeakY, this.position.y);
      }

      // Ceiling bonk safety (respects open ceiling breaches into upper tiers!)
      const ceilLimit = this.world.getOverheadCeilingLimitY(
        this.position.x,
        this.position.y,
        this.position.z
      );
      if (this.position.y + STAND_PLAYER_HEIGHT > ceilLimit - 0.12) {
        this.position.y = ceilLimit - STAND_PLAYER_HEIGHT - 0.12;
        this.velocity.y = Math.min(0, this.velocity.y);
      }

      // Rhythmic shoe-on-wood push-off sounds + VERY subtle left-right camera sway!
      this.wallStepTimer += clampedDt;
      if (this.wallStepTimer >= 0.21 && this.velocity.y > 0.6 && !this.wallQuickturned) {
        this.wallStepTimer = 0;
        this.audio.playWallStep(true);
      }
      this.vertSwayPhase += clampedDt * 21.0;
      this.targetCameraRoll = this.wallQuickturned ? 0 : Math.sin(this.vertSwayPhase) * 0.025;
      this.lateralEyeOffset = this.wallQuickturned ? 0 : Math.sin(this.vertSwayPhase) * 0.020;

      // 1) Automatic Ledge Grab (skip grabbing the wall behind us after pressing Q quickturn!)
      if (!this.wallQuickturned) {
        const c = this.wallClimbCollider;
        if (c) {
          const deltaTop = c.topY - this.position.y;
          if (deltaTop >= 0.22 && deltaTop <= 1.72) {
            const insetX = Math.min(0.22, Math.max(0, (c.maxX - c.minX) * 0.35));
            const insetZ = Math.min(0.22, Math.max(0, (c.maxZ - c.minZ) * 0.35));
            const targetX = Math.max(c.minX + insetX, Math.min(c.maxX - insetX, this.position.x - this.wallNormalX * 0.32));
            const targetZ = Math.max(c.minZ + insetZ, Math.min(c.maxZ - insetZ, this.position.z - this.wallNormalZ * 0.32));
            if (this.isShelfTopClear(targetX, targetZ, c.topY, c)) {
              this.startMantle(new THREE.Vector3(targetX, c.topY, targetZ), c);
              this.syncCamera(clampedDt, activeSquatOffset);
              return;
            }
          }
        }
        const fallbackMantle = this.findMantleTarget();
        if (fallbackMantle) {
          this.startMantle(fallbackMantle.target, fallbackMantle.collider);
          this.syncCamera(clampedDt, activeSquatOffset);
          return;
        }
      }

      // 2) Wall Kick-Back Jump (especially powerful right after Q 180-deg quickturn!)
      const minKickTime = this.wallQuickturned ? 0.06 : 0.18;
      if (this.wallTimer > minKickTime && this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = 0;
        const lookFX = -Math.sin(this.yaw);
        const lookFZ = -Math.cos(this.yaw);
        const kickOut = this.wallQuickturned ? 5.85 : 4.5;
        const kickLook = this.wallQuickturned ? 2.45 : 1.8;
        this.velocity.x = this.wallNormalX * kickOut + lookFX * kickLook;
        this.velocity.z = this.wallNormalZ * kickOut + lookFZ * kickLook;
        this.velocity.y = this.wallQuickturned ? 7.65 : 6.35;
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.lateralEyeOffset = 0;
        this.sameWallLockTimer = 0.55;
        this.wallQuickturned = false;
        // Small smooth upward nod of the head when pushing off the wall (realistic physical feel!)
        this.wallrunNodPitch = 0.09;
        this.wallApexHangTimer = 0;
        this.audio.playJump('wood');
        this.onLocalActionSfx?.('jump', 'wood');
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 3) End vertical climb smoothly at apex if wall reaches all the way to the ceiling
      const stillOnWall = this.isWallStillPresent();
      const maxVertTime = this.wallQuickturned ? 1.18 : 0.92;
      if (!stillOnWall || (this.velocity.y <= 0.15 && this.wallApexHangTimer <= 0) || this.wallTimer >= maxVertTime) {
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.lateralEyeOffset = 0;
        this.wallQuickturned = false;
        this.wallApexHangTimer = 0;
        this.velocity.x = this.wallNormalX * 0.9;
        this.velocity.z = this.wallNormalZ * 0.9;
      }

      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 15);
      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: MIRROR'S EDGE 1 CURVED HORIZONTAL WALLRUN (supports Q 180° Quickturn!)
    // -------------------------------------------------------------------------
    if (this.phase === 'wallrun_horiz') {
      this.wallTimer += clampedDt;
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);

      // Gentle shallow parabolic arc matching the low, controlled entry lift
      const arcGravity = this.quickturnActive ? 3.8 : 5.35 - 0.85 * this.wallSpeedRatio;
      this.velocity.y -= arcGravity * clampedDt;

      // Slight natural speed taper along the end of the arc
      this.wallSpeed = Math.max(3.2, this.wallSpeed - 0.85 * clampedDt);
      this.velocity.x = this.wallTangentX * this.wallSpeed - this.wallNormalX * 0.65;
      this.velocity.z = this.wallTangentZ * this.wallSpeed - this.wallNormalZ * 0.65;

      this.moveAndCollide(clampedDt);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);

      // Camera tilt away from the wall (+roll when wall is on RIGHT, -roll when wall is on LEFT!)
      // Плавный накат наклона за первые 0.25с вместо мгновенного «прилипания» к стене!
      const wallRollEntryT = Math.min(1, this.wallTimer / 0.25);
      const targetRoll = this.wallQuickturned ? 0 : (this.wallOnRight ? 0.23 : -0.23);
      this.targetCameraRoll = targetRoll * wallRollEntryT;
      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 13);

      // Subtle physical camera buffet shake during wallrun — realistic tactile feel of running along the surface!
      this.wallrunShakeTimer += clampedDt;
      const shakeAmt = 0.0055 * this.wallSpeedRatio;
      const t = this.wallrunShakeTimer * 30.0;
      this.wallrunShakeX = Math.sin(t * 2.3) * shakeAmt;
      this.wallrunShakeZ = Math.cos(t * 1.9) * shakeAmt * 0.7;

      // Rhythmic wallrun footstep pushes along the wooden bookcase
      this.wallStepTimer += clampedDt * (this.wallSpeed / 5.4);
      if (this.wallStepTimer >= 0.20) {
        this.wallStepTimer = 0;
        this.audio.playWallStep(false);
      }

      // Subtle wallrun stride bob
      this.bobPhase += clampedDt * 13.0;
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0.038, clampedDt * 10);

      // 1) Directional Wall-Jump Kickoff on Space (after Q quickturn kicks strongly toward new facing!)
      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = 0;
        const lookFX = -Math.sin(this.yaw);
        const lookFZ = -Math.cos(this.yaw);
        if (this.wallQuickturned) {
          this.velocity.x = this.wallNormalX * 5.25 + lookFX * 3.85;
          this.velocity.z = this.wallNormalZ * 5.25 + lookFZ * 3.85;
          this.velocity.y = 7.35;
        } else {
          this.velocity.x = this.wallTangentX * (this.wallSpeed * 0.72) + this.wallNormalX * 4.55 + lookFX * 1.65;
          this.velocity.z = this.wallTangentZ * (this.wallSpeed * 0.72) + this.wallNormalZ * 4.55 + lookFZ * 1.65;
          this.velocity.y = 6.90;
        }
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.sameWallLockTimer = 0.55;
        this.wallQuickturned = false;
        // Small smooth upward nod of the head when pushing off the wall (realistic physical feel!)
        this.wallrunNodPitch = 0.09;
        this.audio.playJump('wood');
        this.onLocalActionSfx?.('jump', 'wood');
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 2) Seamless Ledge Grab if the wallrun carries us up to a reachable shelf lip!
      const mantleHit = this.findMantleTarget();
      if (mantleHit && this.wallTimer > 0.12 && !this.wallQuickturned) {
        this.startMantle(mantleHit.target, mantleHit.collider);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }

      // 3) Exit wallrun if landed on a shelf, ran past end of wall, released W (unless quickturning), or finished arc
      const holdingForward = this.keys.has('KeyW') || this.keys.has('ArrowUp');
      const wallStillHere = this.isWallStillPresent();
      if (
        this.grounded ||
        (!holdingForward && !this.quickturnActive && !this.wallQuickturned) ||
        !wallStillHere ||
        this.wallTimer >= this.wallMaxDuration ||
        this.velocity.y < -5.2
      ) {
        this.phase = 'normal';
        this.targetCameraRoll = 0;
        this.sameWallLockTimer = 0.45;
        this.wallQuickturned = false;
      }

      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: NORMAL EXPLORATION / MULTI-TIER CLIMB & DESCENT / PARKOUR
    // -------------------------------------------------------------------------
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);
    // -------------------------------------------------------------------------
    // v1.2 WATER WADING & SWIMMING (O(1) current-chunk query, zero overhead on dry land)
    // -------------------------------------------------------------------------
    const waterQuery =
      typeof this.world.queryWaterAt === 'function'
        ? this.world.queryWaterAt(
            this.position.x,
            this.position.y,
            this.position.z,
            Math.max(0.28, this.currentEyeHeight * this.recursionScale)
          )
        : null;

    if (waterQuery && waterQuery.inWater) {
      if (!this.wasInWater) {
        this.wasInWater = true;
        this.fallPeakY = this.position.y;
        const plungeIntensity = Math.min(1.4, 0.55 + Math.abs(this.velocity.y) * 0.08);
        this.audio.playWaterSplash?.(plungeIntensity, waterQuery.kind === 'shallow');
      }
      this.isUnderwater = waterQuery.eyeSubmerged;
      this.inShallowWater = waterQuery.kind === 'shallow' || waterQuery.submergedDepth <= 0.62;

      if (waterQuery.kind === 'pool' && waterQuery.submergedDepth > 0.62) {
        this.isSwimming = true;
        this.grounded = false;
        this.isSliding = false;
        this.isRolling = false;
        this.hasJumpedInAir = false;
        this.fallPeakY = this.position.y;

        const swimF =
          (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
          (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
        const swimS =
          (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
          (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
        const fastSwim = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
        const swimSpeed = (fastSwim ? 4.45 : 3.35) * Math.max(0.4, this.recursionScale);

        const sY = Math.sin(this.yaw);
        const cY = Math.cos(this.yaw);
        const cP = Math.cos(this.pitch);
        const sP = Math.sin(this.pitch);

        let wx = -sY * cP * swimF + cY * swimS;
        let wy = sP * swimF;
        let wz = -cY * cP * swimF - sY * swimS;
        if (this.keys.has('Space')) wy += 0.95;
        if (this.isCrouchKeyHeld()) wy -= 0.95;
        const wLen = Math.hypot(wx, wy, wz);
        if (wLen > 0.001) {
          wx = (wx / wLen) * swimSpeed;
          wy = (wy / wLen) * swimSpeed;
          wz = (wz / wLen) * swimSpeed;
          this.swimStrokeTimer += clampedDt;
          if (this.swimStrokeTimer >= (fastSwim ? 0.52 : 0.74)) {
            this.swimStrokeTimer = 0;
            this.audio.playSwimStroke?.();
          }
        } else {
          // Gentle buoyancy drift toward water surface when idling
          wy = waterQuery.submergedDepth > 1.2 ? 0.42 : 0.08;
        }

        // Pressing Space near the top of the pool launches smoothly onto the poolside rim!
        if (this.jumpBufferTimer > 0 && waterQuery.submergedDepth < 1.15) {
          this.jumpBufferTimer = 0;
          this.velocity.y = 6.35;
          this.isSwimming = false;
          this.audio.playWaterSplash?.(0.85, false);
        } else {
          const drag = 1 - Math.exp(-5.4 * clampedDt);
          this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wx, drag);
          this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, wy, drag);
          this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wz, drag);
        }

        // Prevent bobbing high above water surface while passively swimming
        if (this.position.y + 0.55 > waterQuery.surfaceY && this.velocity.y > 0 && !this.keys.has('Space')) {
          this.velocity.y *= 0.35;
        }

        this.targetCameraRoll = -swimS * 0.04;
        this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 6);
        this.bobPhase += clampedDt * (wLen > 0.001 ? 5.2 : 1.8);
        this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, wLen > 0.001 ? 0.042 : 0.018, clampedDt * 5);

        this.moveAndCollide(clampedDt, true);
        // Allow easy ledge grab out of pool onto the rim when swimming forward near surface
        if (swimF > 0 && waterQuery.submergedDepth < 1.3) {
          const poolRim = this.findMantleTarget();
          if (poolRim) {
            this.isSwimming = false;
            this.startMantle(poolRim.target, poolRim.collider);
          }
        }
        this.syncCamera(clampedDt, 0);
        return;
      } else {
        this.isSwimming = false;
      }
    } else {
      if (this.wasInWater) {
        this.wasInWater = false;
        this.audio.playWaterSplash?.(0.40, true);
      }
      this.isSwimming = false;
      this.isUnderwater = false;
      this.inShallowWater = false;
    }

    if (this.grounded) {
      this.coyoteTimer = 0.13;
      this.hasVertWallranInAir = false;
      this.lastWallNormalX = 0;
      this.lastWallNormalZ = 0;
      this.sameWallLockTimer = 0;
      this.fallPeakY = this.position.y;
      if (this.inShallowWater) {
        this.currentSurface = 'water';
      }
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - clampedDt);
      this.fallPeakY = Math.max(this.fallPeakY, this.position.y);
    }

    // Manage crouch release, landing roll & sprint-slide lifecycle
    const crouchHeld = this.isCrouchKeyHeld();
    if (!crouchHeld && !this.isSliding && !this.isRolling && this.isCrouching) {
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
    const walking = this.keys.has('AltLeft') || this.keys.has('AltRight');
    const running = forward > 0 && !walking && !this.isCrouching && !this.isRolling;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);

    let wishX = -sinY * forward + cosY * strafe;
    let wishZ = -cosY * forward - sinY * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.001) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    if (this.isRolling) {
      this.rollTimer += clampedDt;
      const u = Math.min(1, this.rollTimer / ROLL_DURATION);
      const smoothU = u * u * (3 - 2 * u);
      this.rollPitchOffset = -Math.PI * 2 * smoothU;
      this.rollCamRollOffset = Math.sin(u * Math.PI) * 0.24;
      this.rollEyeDip = Math.sin(u * Math.PI) * 0.94;

      const curRollSpd = THREE.MathUtils.lerp(this.rollSpeed, Math.max(4.35, this.rollSpeed * 0.78), u);
      this.velocity.x = this.rollDirX * curRollSpd;
      this.velocity.z = this.rollDirZ * curRollSpd;
      this.targetCameraRoll = 0;

      if (u >= 1) {
        this.isRolling = false;
        this.rollTimer = 0;
        this.rollPitchOffset = 0;
        this.rollCamRollOffset = 0;
        this.rollEyeDip = 0;
        if (!crouchHeld && this.canStandUp()) {
          this.isCrouching = false;
        }
      }
    } else if (this.isSliding) {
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
      const waterDrag = this.inShallowWater ? 0.84 : 1.0;
      const scaleMoveFactor = Math.max(0.32, this.recursionScale);

      // Automatic speed ramp: walking (Alt) = fixed slow speed, running = auto accel up to RUN_SPEED
      // Only ramp on the ground — in the air we keep the takeoff speed so jump arcs stay predictable!
      if (this.grounded) {
        const runTarget = running ? 1 : 0;
        const runRampSpeed = 1.3; // ~0.8s for full ramp-up — snappier auto-accel
        if (runTarget > this.sprintLerp) {
          this.sprintLerp = Math.min(1, this.sprintLerp + clampedDt * runRampSpeed);
        } else if (runTarget < this.sprintLerp) {
          // При отпускании W (wishLen = 0) сбрасываем sprintLerp мгновенно,
          // чтобы скорость терялась сразу, а не медленно за 0.8с!
          const instantDrop = wishLen === 0 ? 8.0 : runRampSpeed;
          this.sprintLerp = Math.max(0, this.sprintLerp - clampedDt * instantDrop);
        }
      }

      // Blend walk <-> run based on sprintLerp.
      // sprintLerp only updates on the ground, so in the air it keeps the
      // takeoff speed — jump doesn't slow you down, wall run length is preserved!
      const runSpeed = RUN_SPEED;
      const baseSpeed = this.isCrouching
        ? CROUCH_SPEED
        : walking
        ? WALK_SPEED
        : WALK_SPEED + (runSpeed - WALK_SPEED) * this.sprintLerp;

      const targetSpeed = baseSpeed * squatSlowdown * waterDrag * scaleMoveFactor * (wishLen > 0 ? 1 : 0);
      const curHorizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      const reversingBoost = wishLen > 0 && curHorizSpeed > 0.1 &&
        ((this.velocity.x * wishX + this.velocity.z * wishZ) / curHorizSpeed) < -0.25;
      // Сохраняем импульс бега в прыжке: в воздухе, если текущая скорость выше целевой
      // и игрок hält движение, почти не тормозим — скорость отталкивания сохраняется.
      const preserveForwardSpeed = !this.grounded && curHorizSpeed > targetSpeed && wishLen > 0;
      const accel = this.grounded ? 26.0 : (preserveForwardSpeed ? 1.35 : 8.5);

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

    // Dying Light 2 / Catalyst grace window right after landing on a raised surface:
    // holding E or Space enters the brief plant beat and fires the springboard!
    if (
      this.grounded &&
      this.springboardGraceTimer > 0 &&
      this.springboardGraceCollider &&
      !this.isCrouching &&
      !this.isSliding &&
      !this.isRolling &&
      (Math.hypot(this.velocity.x, this.velocity.z) >= SPRINGBOARD_MIN_SPEED || wishLen > 0)
    ) {
      const graceMode = this.keys.has('KeyE')
        ? 'forward'
        : this.keys.has('Space') && this.spaceHoldTime >= SPRINGBOARD_HOLD_THRESHOLD
        ? 'up'
        : null;
      if (graceMode) {
        const graceCol = this.springboardGraceCollider;
        this.springboardGraceTimer = 0;
        this.springboardGraceCollider = null;
        if (this.hasSpringboardHeadroom(graceCol, this.position.x, this.position.z)) {
          this.startSpringboardPlant(graceCol, graceMode);
          this.syncCamera(clampedDt, activeSquatOffset);
          return;
        }
      }
    }

    // Hold-based surface-under-feet probe: while holding Space (up) or E (forward),
    // gently check if a real springboard surface (book stack, railing, table, low ledge)
    // is beneath our feet and trigger a Catalyst plant + push-off!
    if (
      this.grounded &&
      !this.isCrouching &&
      !this.isSliding &&
      !this.isRolling &&
      !this.springboardUsed &&
      (wishLen > 0 || Math.hypot(this.velocity.x, this.velocity.z) >= SPRINGBOARD_MIN_SPEED)
    ) {
      const heldUnderMode = this.getHeldSpringboardMode();
      if (heldUnderMode) {
        const underCol = this.findSpringboardUnderFeet();
        if (underCol && this.hasSpringboardHeadroom(underCol, this.position.x, this.position.z)) {
          this.startSpringboardPlant(underCol, heldUnderMode);
          this.syncCamera(clampedDt, activeSquatOffset);
          return;
        }
      }
    }

    // Jump execution (supports Slide-Jump & Roll-exit jump, coyote time & input buffering!)
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.isRolling) {
      this.jumpFromGround = true;
      this.springboardReady = true;
      this.springboardUsed = false;
      this.springboardStartY = this.position.y;
      this.springboardTime = 0;
      this.springboardGraceTimer = 0;
      this.springboardGraceCollider = null;
      this.velocity.y = JUMP_VELOCITY;
      // Head nod downward on takeoff for physical jump feel
      this.jumpNodPitch = 0.05;
      // Небольшой физический импульс вперёд при прыжке из бега — отталкивание ногами
      // добавляет горизонтальную скорость, пропорциональную степени бега (sprintLerp).
      // Физически верно: прыжок из бега должен давать небольшой толчок, а не замедлять.
      if (this.sprintLerp > 0.2 && wishLen > 0) {
        const jumpBoost = 0.35 * this.sprintLerp; // до +0.35 при полном беге
        this.velocity.x += wishX * jumpBoost;
        this.velocity.z += wishZ * jumpBoost;
      }
      if (this.isSliding) {
        // Slide-jump preserves forward momentum cleanly!
        this.isSliding = false;
        this.isCrouching = false;
        this.targetCameraRoll = 0;
      } else if (this.isCrouching && this.canStandUp()) {
        this.isCrouching = false;
      }
      this.grounded = false;
      this.hasJumpedInAir = true;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.fallPeakY = this.position.y;
      this.audio.playJump(this.currentSurface);
      this.onLocalActionSfx?.('jump', this.currentSurface);
    }

    // Gravity (preserve reverse-gravity float cap separately from upward springboard speed!)
    const gravity = this.hazardEffects.gravityScale < 0
      ? this.hazardEffects.gravityScale
      : this.world.getGravityMultiplierAt(this.position.x, this.position.y, this.position.z) * this.hazardEffects.gravityScale;
    const maxUpVelocity = gravity < 0 ? 11.0 : 16.0;
    this.velocity.y = Math.max(-26.5, Math.min(maxUpVelocity, this.velocity.y - GRAVITY * gravity * clampedDt));

    // 1. Auto Ledge Grab / Mantle while airborne (works across ALL infinite tiers!)
    // Require intentional forward climb/movement and never snag on pure sideways strafes.
    const lookFX = -sinY;
    const lookFZ = -cosY;
    const movingForwardSpeed = this.velocity.x * lookFX + this.velocity.z * lookFZ;
    const pureStrafe = forward <= 0 && strafe !== 0;
    const wantsAutoClimb =
      forward >= 0 &&
      !pureStrafe &&
      (forward > 0 ||
        this.keys.has('Space') ||
        this.keys.has('KeyE') ||
        this.jumpBufferTimer > 0 ||
        movingForwardSpeed > 1.45);

    if (!this.grounded && this.phase === 'normal' && wantsAutoClimb) {
      const mantleHit = this.findMantleTarget();
      if (mantleHit) {
        this.startMantle(mantleHit.target, mantleHit.collider);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }
    }

    // 2. Check Mirror's Edge 1 Vertical or Curved Horizontal Wallrun!
    if (!this.grounded && this.phase === 'normal' && this.tryEnterWallrun()) {
      this.syncCamera(clampedDt, activeSquatOffset);
      return;
    }

    // 3. Collide & slide against nearby bookshelves & stone balcony across all tiers
    this.moveAndCollide(clampedDt);
    if ((this.phase as DreamPhase) === 'dead_blackout' || (this.phase as DreamPhase) === 'springboard_plant') {
      this.syncCamera(clampedDt, 0);
      return;
    }

    // Re-check Auto Ledge Grab right after horizontal collision brings hands onto a shelf cornice!
    if (!this.grounded && this.phase === 'normal' && wantsAutoClimb) {
      const postMoveMantle = this.findMantleTarget();
      if (postMoveMantle) {
        this.startMantle(postMoveMantle.target, postMoveMantle.collider);
        this.syncCamera(clampedDt, activeSquatOffset);
        return;
      }
    }

    // Track furthest exploration distance from the entrance
    if (this.phase === 'normal' && !this.world.isEyeTrialActive?.()) {
      const dist = Math.hypot(this.position.x, this.position.z - 2.35);
      if (dist > this.maxDistanceMeters) {
        this.maxDistanceMeters = dist;
      }
    }

    // Subtle wind whoosh when crossing into another tier during freefall — NEVER kill in mid-air!
    // The player continues falling across unlimited vertical tiers until an actual surface collision occurs.
    if (!this.grounded) {
      const activeDrop = this.fallPeakY - this.position.y;
      const curTier = getTierIndexAtY(this.position.y);
      if (activeDrop > 11.0 && curTier !== this.lastWhooshTier) {
        this.lastWhooshTier = curTier;
        this.audio.playCeilingTransitionWhoosh();
      }
    } else {
      this.lastWhooshTier = getTierIndexAtY(this.position.y);
    }

    // Footstep cadence & headbob on ground
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && !this.isSliding && !this.isRolling && horizSpeed > 0.45) {
      const stepFreq = running ? 11.2 : this.isCrouching ? 6.0 : 8.2;
      const refSpeed = running ? RUN_SPEED : this.isCrouching ? CROUCH_SPEED : WALK_SPEED;
      const previousHalfCycle = Math.floor(this.bobPhase / Math.PI);
      this.bobPhase += clampedDt * stepFreq * (horizSpeed / refSpeed);
      if (Math.floor(this.bobPhase / Math.PI) > previousHalfCycle) {
        const isRun = running && !this.isCrouching;
        this.audio.playFootstep(this.currentSurface, isRun);
        this.onLocalActionSfx?.(isRun ? 'step_sprint' : 'step_walk', this.currentSurface);
      }
      const targetBob = running ? 0.066 : this.isCrouching ? 0.022 : 0.042;
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, targetBob, clampedDt * 10);
    } else {
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0, clampedDt * 8);
    }

    // Smooth camera roll & eye height transitions
    this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, this.targetCameraRoll, clampedDt * 12);
    this.lateralEyeOffset = THREE.MathUtils.lerp(this.lateralEyeOffset, 0, clampedDt * 14);

    const desiredEye = this.isRolling
      ? CROUCH_EYE_HEIGHT
      : this.isSliding
      ? SLIDE_EYE_HEIGHT
      : this.isCrouching
      ? CROUCH_EYE_HEIGHT
      : STAND_EYE_HEIGHT;
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, desiredEye, clampedDt * 13.5);

    // Dynamic FOV (sprint, power-slide, landing roll, forward springboard & high freefall rush!)
    const activeDrop = !this.grounded ? Math.max(0, this.fallPeakY - this.position.y) : 0;
    let targetFov = this.baseFov;
    if (activeDrop > 9.0 && this.velocity.y < -9.0) {
      const fallT = Math.min(1, Math.max(0, (-this.velocity.y - 9) / 17));
      targetFov = this.baseFov + fallT * 13.0;
    } else if (this.forwardSpringBoostTimer > 0 && !this.grounded) {
      const boostT = Math.min(1, this.forwardSpringBoostTimer / SPRINGBOARD_FWD_BOOST_TIME);
      targetFov = this.baseFov + 3.5 + boostT * 6.5;
    } else if (this.springboardVisualTime > 0 && !this.grounded) {
      targetFov = this.baseFov + 3.2;
    } else if (this.isRolling) {
      targetFov = this.baseFov + 4.5;
    } else if (this.isSliding) {
      targetFov = this.baseFov + 5.5;
    } else if (running && horizSpeed > 4.5) {
      targetFov = this.baseFov + 4.5;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, clampedDt * 7.5);
      this.camera.updateProjectionMatrix();
    }

    this.syncCamera(clampedDt, activeSquatOffset);
  }

  /** True if collider represents a distinct low parkour springboard object
   * (book stack, railing, table, bench, low crate) rather than a broad flat floor slab. */
  private isSpringboardProp(c: AABBCollider): boolean {
    const height = c.topY - c.minY;
    const widthX = c.maxX - c.minX;
    const widthZ = c.maxZ - c.minZ;
    if (height < 0.24 || height > 1.18) return false;
    // Narrow railings (<= 0.48m in one axis) or compact stacks/tables (< 1.95m in at least one axis)
    return Math.min(widthX, widthZ) <= 1.85 && Math.max(widthX, widthZ) <= 4.5;
  }

  /** Returns active springboard mode ONLY when Space or E has been genuinely held (never a quick tap). */
  private getHeldSpringboardMode(): 'up' | 'forward' | null {
    if (this.keys.has('KeyE') && this.eHoldTime >= SPRINGBOARD_HOLD_THRESHOLD) return 'forward';
    if (this.keys.has('Space') && this.spaceHoldTime >= SPRINGBOARD_HOLD_THRESHOLD) return 'up';
    return null;
  }

  /** Checks the surface directly beneath the player's feet when holding Space / E
   * to see if there is a book stack, railing, table, or raised step edge to springboard off. */
  private findSpringboardUnderFeet(): AABBCollider | null {
    this.world.queryNearbyColliders(
      this.position.x,
      this.position.z,
      this.nearbyColliders,
      2.8,
      this.position.y - 1.5,
      this.position.y + 0.5
    );
    let support: AABBCollider | null = null;
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      if (Math.abs(c.topY - this.position.y) > 0.14) continue;
      const cx = Math.max(c.minX, Math.min(c.maxX, this.position.x));
      const cz = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
      if ((this.position.x - cx) ** 2 + (this.position.z - cz) ** 2 > 0.26 * 0.26) continue;
      if (this.isSpringboardProp(c)) {
        support = c;
        break;
      }
      // Also allow pushing off a raised step/podium that sits 0.12..1.05m above a neighbouring floor
      const hasLowerFloorNeighbor = this.nearbyColliders.some(
        (other) =>
          other !== c &&
          c.topY - other.topY >= SPRINGBOARD_MIN_HEIGHT &&
          c.topY - other.topY <= SPRINGBOARD_MAX_HEIGHT + 0.05 &&
          Math.max(other.minX, Math.min(other.maxX, this.position.x)) - this.position.x < 1.35 &&
          Math.hypot(
            Math.max(other.minX, Math.min(other.maxX, this.position.x)) - this.position.x,
            Math.max(other.minZ, Math.min(other.maxZ, this.position.z)) - this.position.z
          ) <= 1.25
      );
      if (hasLowerFloorNeighbor) {
        support = c;
      }
    }
    return support;
  }

  private hasSpringboardHeadroom(c: AABBCollider, x: number, z: number): boolean {
    const fx = Math.max(c.minX, Math.min(c.maxX, x));
    const fz = Math.max(c.minZ, Math.min(c.maxZ, z));
    if (Math.hypot(x - fx, z - fz) > PLAYER_RADIUS + 0.03) return false;
    if (this.world.getOverheadCeilingLimitY(fx, c.topY, fz) < c.topY + STAND_PLAYER_HEIGHT + 0.35) return false;
    return this.isShelfTopClear(fx, fz, c.topY, c);
  }

  /** Returns 'forward' (holding E) or 'up' (holding Space) when landing/stepping onto
   * a real low raised support (book stack, step, table, railing). */
  private getSpringboardMode(c: AABBCollider, x: number, z: number): 'up' | 'forward' | null {
    const rise = c.topY - this.springboardStartY;
    if (!this.springboardReady || this.springboardUsed || this.phase !== 'normal' ||
        !this.hasJumpedInAir || this.isCrouching || this.isSliding || this.isRolling ||
        this.springboardTime > SPRINGBOARD_LIFETIME ||
        rise < SPRINGBOARD_MIN_HEIGHT || rise > SPRINGBOARD_MAX_HEIGHT + 1e-6) return null;
    const mode: 'up' | 'forward' | null = this.keys.has('KeyE')
      ? 'forward'
      : this.keys.has('Space')
      ? 'up'
      : null;
    if (!mode) return null;
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (horizSpeed < SPRINGBOARD_MIN_SPEED) return null;
    if (!this.hasSpringboardHeadroom(c, x, z)) return null;
    return mode;
  }

  /** Catalyst-style deliberate foot plant / compression beat before springboard takeoff! */
  private startSpringboardPlant(
    c: AABBCollider,
    mode: 'up' | 'forward',
    durationOverride?: number,
    carrySpeedOverride?: number
  ): void {
    this.phase = 'springboard_plant';
    this.springboardPlantTimer = 0;
    this.springboardPlantDuration =
      durationOverride ??
      (mode === 'forward' ? SPRINGBOARD_PLANT_FWD_DURATION : SPRINGBOARD_PLANT_UP_DURATION);
    this.springboardPlantMode = mode;
    this.springboardPlantCollider = c;
    this.springboardPlantStart.copy(this.position);
    let fx = Math.max(c.minX + 0.001, Math.min(c.maxX - 0.001, this.position.x));
    let fz = Math.max(c.minZ + 0.001, Math.min(c.maxZ - 0.001, this.position.z));
    const carrySpd = carrySpeedOverride ?? Math.hypot(this.velocity.x, this.velocity.z);
    if (mode === 'forward') {
      // Natural forward weight-transfer step across the prop during the forward springboard beat
      const rawSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      const dirX = rawSpeed > 0.25 ? this.velocity.x / rawSpeed : -Math.sin(this.yaw);
      const dirZ = rawSpeed > 0.25 ? this.velocity.z / rawSpeed : -Math.cos(this.yaw);
      const stepDist = Math.min(0.45, Math.max(carrySpd, 3.2) * this.springboardPlantDuration * 0.72);
      const gx = Math.max(c.minX + 0.04, Math.min(c.maxX - 0.04, fx + dirX * stepDist));
      const gz = Math.max(c.minZ + 0.04, Math.min(c.maxZ - 0.04, fz + dirZ * stepDist));
      if (this.isShelfTopClear(gx, gz, c.topY, c)) {
        fx = gx;
        fz = gz;
      }
    }
    this.springboardPlantEnd.set(fx, c.topY, fz);
    this.springboardPlantVelX = this.velocity.x;
    this.springboardPlantVelZ = this.velocity.z;
    this.springboardPlantCarrySpeed = carrySpd;
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.currentSurface = c.surface;
    this.audio.playFootstep(c.surface, true);
  }

  private launchSpringboard(c: AABBCollider, mode: 'up' | 'forward', entryHorizSpeed?: number): void {
    this.springboardReady = false;
    this.springboardUsed = true; // no repeated bouncing while Space/E stays down
    this.jumpFromGround = false;
    this.springboardGraceTimer = 0;
    this.springboardGraceCollider = null;
    this.position.y = c.topY;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const forwardIn =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafeIn =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    let dirX = -sinY * forwardIn + cosY * strafeIn;
    let dirZ = -cosY * forwardIn - sinY * strafeIn;
    const dirLen = Math.hypot(dirX, dirZ);
    if (dirLen > 0.01) {
      dirX /= dirLen;
      dirZ /= dirLen;
    } else {
      const curSpd = Math.hypot(this.velocity.x, this.velocity.z);
      if (curSpd > 0.25) {
        dirX = this.velocity.x / curSpd;
        dirZ = this.velocity.z / curSpd;
      } else {
        dirX = -sinY;
        dirZ = -cosY;
      }
    }

    const horizSpeed = Math.max(Math.hypot(this.velocity.x, this.velocity.z), entryHorizSpeed ?? 0);
    if (mode === 'forward') {
      // Dying Light 2 far-jump vault: explosive forward carry + clean vault arc.
      const launchSpeed = Math.min(12.6, Math.max(SPRINGBOARD_FWD_SPEED, horizSpeed * 1.48));
      this.velocity.x = dirX * launchSpeed;
      this.velocity.z = dirZ * launchSpeed;
      this.velocity.y = SPRINGBOARD_FWD_UP_VELOCITY;
      this.forwardSpringBoostTimer = SPRINGBOARD_FWD_BOOST_TIME;
    } else {
      // Catalyst vertical springboard: strong upward focus, capping horizontal carry so you rise cleanly onto upper tiers!
      const carrySpeed = Math.min(SPRINGBOARD_UP_MAX_CARRY, Math.max(1.75, horizSpeed * 0.46));
      this.velocity.x = dirX * carrySpeed;
      this.velocity.z = dirZ * carrySpeed;
      this.velocity.y = SPRINGBOARD_UP_VELOCITY;
      this.forwardSpringBoostTimer = 0;
    }

    this.grounded = false;
    this.hasJumpedInAir = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.fallPeakY = c.topY;
    this.currentSurface = c.surface;
    if (this.coopSharedWorldMode) this.onSharedShelfTouch?.(c);
    else this.world.tryTriggerShelfTip(c);
    this.springboardVisualMode = mode;
    this.springboardVisualTime = SPRINGBOARD_ANIMATION_DURATION;
    this.springboardView.play(mode);
    if (mode === 'forward') {
      this.audio.playSpringboardForward(c.surface);
      this.onLocalActionSfx?.('springboard_forward', c.surface);
    } else {
      this.audio.playSpringboard(c.surface);
      this.onLocalActionSfx?.('springboard', c.surface);
    }
  }

  /** Executes a Mirror's Edge landing skill roll (Ctrl / C), absorbing heavy drop impact
   * up to ROLL_SURVIVAL_MAX_HEIGHT without landing squat or speed loss. */
  private startLandingRoll(surface: SurfaceMaterial, dropHeight: number): void {
    this.isRolling = true;
    this.isCrouching = true;
    this.isSliding = false;
    this.rollTimer = 0;
    this.rollBufferTimer = 0;
    this.rollPitchOffset = 0;
    this.rollCamRollOffset = 0;
    this.rollEyeDip = 0;
    this.squatTimer = 0;
    this.squatDuration = 0;
    this.squatAmplitude = 0;
    this.landingDip = 0;

    const curSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (curSpeed > 0.65) {
      this.rollDirX = this.velocity.x / curSpeed;
      this.rollDirZ = this.velocity.z / curSpeed;
    } else {
      this.rollDirX = -Math.sin(this.yaw);
      this.rollDirZ = -Math.cos(this.yaw);
    }
    this.rollSpeed = Math.min(7.6, Math.max(curSpeed, 5.55));
    this.velocity.x = this.rollDirX * this.rollSpeed;
    this.velocity.z = this.rollDirZ * this.rollSpeed;

    if (dropHeight >= FATAL_FALL_HEIGHT) {
      this.veilMistPulse = Math.max(this.veilMistPulse, 0.28);
    }
    this.audio.playRoll(surface);
    this.onLocalActionSfx?.('roll', surface);
  }

  private moveAndCollide(dt: number, suppressNormalLandSfx = false): void {
    // Apply environmental drift to the actual collision sweep, including jumps
    // and wallruns, without accumulating an artificial permanent velocity.
    const oldX = this.velocity.x, oldZ = this.velocity.z;
    const vxAdjustment = oldX * (this.hazardEffects.speedScale - 1) + this.hazardEffects.windX;
    const vzAdjustment = oldZ * (this.hazardEffects.speedScale - 1) + this.hazardEffects.windZ;
    this.velocity.x += vxAdjustment;
    this.velocity.z += vzAdjustment;
    const effectiveX = this.velocity.x, effectiveZ = this.velocity.z;
    const totalDisp = Math.hypot(this.velocity.x, this.velocity.y, this.velocity.z) * dt;
    const subSteps = Math.min(4, Math.max(1, Math.ceil(totalDisp / 0.65)));
    const subDt = dt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      // Ensure chunks for the current vertical tier are always streamed in ahead of fast freefall
      this.world.updateAroundPlayer(this.position.x, this.position.y, this.position.z);
      this.moveAndCollideStep(subDt, suppressNormalLandSfx);
      if (this.phase === 'dead_blackout' || this.phase === 'springboard_plant') return;
    }
    const restoreComponent = (old: number, effective: number, after: number, adjustment: number): number => {
      if (adjustment === 0) return after;
      if (Math.abs(after - effective) < 1e-6) return old;
      // A wall may cancel the drift. Never turn a cancelled force into an
      // artificial kick in the opposite direction when removing the offset.
      if (effective * after <= 0 || Math.abs(effective) < 1e-6) return 0;
      return old * Math.min(1, Math.abs(after / effective));
    };
    this.velocity.x = restoreComponent(oldX, effectiveX, this.velocity.x, vxAdjustment);
    this.velocity.z = restoreComponent(oldZ, effectiveZ, this.velocity.z, vzAdjustment);
  }

  private moveAndCollideStep(dt: number, suppressNormalLandSfx = false): void {
    const stepDeltaY = this.velocity.y * dt;
    const moveMinY = this.position.y + Math.min(0, stepDeltaY) - 1.5;
    const moveMaxY = this.position.y + Math.max(0, stepDeltaY) + STAND_PLAYER_HEIGHT + 1.5;
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders, 2.8, moveMinY, moveMaxY);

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
        // On approach (ascending OR early descent), plant foot onto a low
        // obstacle top for Catalyst springboard instead of bouncing off its vertical face.
        if (!this.grounded && this.velocity.y > -6.5 && this.position.y <= c.topY + 0.08 &&
            c.topY - this.position.y <= SPRINGBOARD_MAX_HEIGHT && distSq > 1e-6) {
          const dist = Math.sqrt(distSq), nx = dx / dist, nz = dz / dist;
          const inward = -(this.velocity.x * nx + this.velocity.z * nz);
          const footX = Math.max(c.minX + 0.001, Math.min(c.maxX - 0.001, this.position.x));
          const footZ = Math.max(c.minZ + 0.001, Math.min(c.maxZ - 0.001, this.position.z));
          const springMode = inward > 0.65 ? this.getSpringboardMode(c, footX, footZ) : null;
          if (springMode) {
            this.position.x = footX; this.position.z = footZ;
            this.startSpringboardPlant(c, springMode);
            return;
          }
        }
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

    // Ceiling bonk check (automatically open inside ceiling breach shafts so you can climb to upper tiers!)
    const ceilLimit = this.world.getOverheadCeilingLimitY(
      this.position.x,
      prevY,
      this.position.z
    );
    if (
      Number.isFinite(ceilLimit) &&
      this.position.y + activeHeight > ceilLimit - 0.1 &&
      prevY + activeHeight <= ceilLimit + 0.45
    ) {
      this.position.y = ceilLimit - activeHeight - 0.1;
      if (this.velocity.y > 0) this.velocity.y = 0;
    }

    // Underside head-bonk against upper-tier shelves when jumping upward inside an open breach
    if (this.velocity.y > 0) {
      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const c = this.nearbyColliders[i];
        const cx = Math.max(c.minX, Math.min(c.maxX, this.position.x));
        const cz = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
        if ((this.position.x - cx) ** 2 + (this.position.z - cz) ** 2 > 0.24 * 0.24) continue;
        if (
          prevY + activeHeight <= c.minY + 0.08 &&
          this.position.y + activeHeight > c.minY
        ) {
          this.position.y = c.minY - activeHeight;
          this.velocity.y = 0;
        }
      }
    }

    let landedCollider: AABBCollider | null = null;
    let highestSupportY = -Infinity;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      const cx = Math.max(c.minX, Math.min(c.maxX, this.position.x));
      const cz = Math.max(c.minZ, Math.min(c.maxZ, this.position.z));
      const d2 = (this.position.x - cx) ** 2 + (this.position.z - cz) ** 2;
      if (d2 > 0.25 * 0.25) continue;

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
      if (!wasGrounded && !suppressNormalLandSfx) {
        const springMode = this.getSpringboardMode(landedCollider, this.position.x, this.position.z);
        if (springMode) {
          this.startSpringboardPlant(landedCollider, springMode);
          return;
        }
        // If we just landed from a jump onto a valid low raised obstacle, open a
        // brief grace window so holding E/Space right on touchdown still enters
        // the Catalyst plant and springboards cleanly.
        const rise = landedCollider.topY - this.springboardStartY;
        if (this.springboardReady && !this.springboardUsed && this.hasJumpedInAir &&
            rise >= SPRINGBOARD_MIN_HEIGHT && rise <= SPRINGBOARD_MAX_HEIGHT + 1e-6) {
          this.springboardGraceTimer = SPRINGBOARD_GRACE_TIME;
          this.springboardGraceCollider = landedCollider;
        } else {
          this.springboardGraceTimer = 0;
          this.springboardGraceCollider = null;
        }
      }
      this.springboardReady = false;
      this.springboardUsed = false;
      this.jumpFromGround = false;
      this.forwardSpringBoostTimer = 0;
      if (!wasGrounded) this.cancelSpringboardVisual();
      this.position.y = THREE.MathUtils.lerp(
        this.position.y,
        highestSupportY,
        highestSupportY > prevY + 0.05 ? 0.55 : 1.0
      );
      if (Math.abs(this.position.y - highestSupportY) < 0.04) {
        this.position.y = highestSupportY;
      }

      if (!wasGrounded && !suppressNormalLandSfx) {
        const dropHeight = Math.max(0, this.fallPeakY - highestSupportY);
        const wantsSkillRoll =
          (this.isCrouchKeyHeld() || this.rollBufferTimer > 0) && !this.isRolling;

        // Fatal impact: >= 13.8m without roll, or >= 20.5m even WITH a landing roll (abyss remains deadly!)
        if (dropHeight >= FATAL_FALL_HEIGHT) {
          if (wantsSkillRoll && dropHeight < ROLL_SURVIVAL_MAX_HEIGHT) {
            this.position.y = highestSupportY;
            this.startLandingRoll(landedCollider.surface, dropHeight);
          } else {
            this.position.y = highestSupportY;
            this.velocity.set(0, 0, 0);
            this.triggerFatalFallDeath(dropHeight);
            return;
          }
        } else if (dropHeight >= ROLL_MIN_DROP && wantsSkillRoll) {
          // Skill roll absorbs landing shock completely (zero squat, zero slowdown!)
          this.startLandingRoll(landedCollider.surface, dropHeight);
        } else if (dropHeight >= MIN_SQUAT_DROP) {
          // Height-scaled shock-absorption knee squat when player didn't roll
          const squatT = THREE.MathUtils.clamp(
            (dropHeight - MIN_SQUAT_DROP) / (MAX_SQUAT_DROP - MIN_SQUAT_DROP),
            0.0,
            1.0
          );
          this.squatAmplitude = THREE.MathUtils.lerp(MIN_SQUAT_DIP, MAX_SQUAT_DIP, squatT);
          this.squatDuration = THREE.MathUtils.lerp(0.32, 0.66, squatT);
          this.squatTimer = 0;

          if (dropHeight >= 8.5) {
            this.veilMistPulse = Math.min(0.45, (dropHeight - 8.0) * 0.08);
          }

          // Damp horizontal momentum slightly while knees absorb the vertical shock
          const damp = THREE.MathUtils.lerp(0.84, 0.52, squatT);
          this.velocity.x *= damp;
          this.velocity.z *= damp;

          this.audio.playLand(landedCollider.surface, preLandFallSpeed, dropHeight);
          this.onLocalActionSfx?.('land', landedCollider.surface);
        } else if (preLandFallSpeed > 2.6) {
          this.landingDip = Math.min(0.10, preLandFallSpeed * 0.012);
          this.audio.playLand(landedCollider.surface, preLandFallSpeed, dropHeight);
          this.onLocalActionSfx?.('land', landedCollider.surface);
        }

        this.fallPeakY = highestSupportY;
      }

      this.velocity.y = 0;
      this.grounded = true;
      this.hasJumpedInAir = false;
      this.hasVertWallranInAir = false;
      this.currentSurface = this.inShallowWater ? 'water' : landedCollider.surface;
      if (this.coopSharedWorldMode) this.onSharedShelfTouch?.(landedCollider);
      else this.world.tryTriggerShelfTip(landedCollider);
      this.velocity.x += (landedCollider.slidePushX ?? 0) * dt * 4;
      this.velocity.z += (landedCollider.slidePushZ ?? 0) * dt * 4;
    } else {
      this.grounded = false;
    }
  }

  public killByCollapse(): void {
    if (this.phase === 'dead_blackout') return;
    this.velocity.set(0, 0, 0);
    this.triggerFatalFallDeath(0);
  }

  private triggerFatalFallDeath(dropMeters: number): void {
    if (this.phase === 'dead_blackout') return;
    this.phase = 'dead_blackout';
    this.cancelSpringboardVisual();
    this.onPlayerDeath?.();
    this.deathTimer = 0;
    this.impactFlash = 1.0;
    this.blackoutProgress = 0.85;
    this.targetCameraRoll = 0;
    this.audio.playFatalImpact();
    this.onDeathOverlayUpdate?.(
      true,
      Math.round(this.maxDistanceMeters),
      this.cycleCount,
      Math.round(dropMeters)
    );
  }

  private syncCamera(_dt: number, squatOffset = 0): void {
    const bobY = Math.sin(this.bobPhase) * this.bobAmount;
    const bobX = Math.cos(this.bobPhase * 0.5) * this.bobAmount * 0.55 + this.lateralEyeOffset;

    // Subtle aerodynamic buffet shake during high-speed freefall!
    let shakeX = 0;
    let shakeY = 0;
    const activeDrop = !this.grounded ? Math.max(0, this.fallPeakY - this.position.y) : 0;
    if (activeDrop > 10.0 && this.velocity.y < -10.0) {
      const fallAmt = Math.min(1, Math.max(0, (-this.velocity.y - 10) / 16)) * 0.036;
      const t = performance.now() * 0.025;
      shakeX = Math.sin(t * 1.7) * fallAmt;
      shakeY = Math.cos(t * 2.3) * fallAmt;
    }

    const scaleF = Math.max(0.18, Math.min(1.0, this.recursionScale));
    const eyeY = Math.max(
      0.16,
      (this.currentEyeHeight +
        bobY -
        this.landingDip -
        squatOffset -
        this.rollEyeDip -
        this.springboardView.dipOffset +
        shakeY) *
        scaleF
    );

    this.camera.position.set(
      this.position.x + Math.cos(this.yaw) * bobX + shakeX + this.wallrunShakeX,
      this.position.y + eyeY + this.wallrunShakeZ,
      this.position.z - Math.sin(this.yaw) * bobX
    );

    if (this.gazeTarget && this.gazeLock?.isCameraLocked()) {
      const dx = this.gazeTarget.x - this.camera.position.x;
      const dy = this.gazeTarget.y - this.camera.position.y;
      const dz = this.gazeTarget.z - this.camera.position.z;
      if (Math.hypot(dx, dy, dz) > 1e-6) {
        this.yaw = Math.atan2(-dx, -dz);
        this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      }
    }

    const totalPitch = THREE.MathUtils.clamp(
      this.pitch + this.springboardView.pitchOffset + this.wallrunNodPitch + this.jumpNodPitch,
      -Math.PI * 0.49,
      Math.PI * 0.49
    );
    const totalRoll =
      this.cameraRoll +
      this.springboardView.rollOffset +
      this.quickturnRollOffset +
      this.neckStrainRoll +
      this.rollCamRollOffset;
    this.camBaseEuler.set(totalPitch, this.yaw, totalRoll, 'YXZ');
    this.camBaseQuat.setFromEuler(this.camBaseEuler);
    if (Math.abs(this.rollPitchOffset) > 1e-4) {
      this.rollScratchQuat.setFromAxisAngle(this.localXAxis, this.rollPitchOffset);
      this.camBaseQuat.multiply(this.rollScratchQuat);
    }
    this.camera.quaternion.copy(this.camBaseQuat);

    // Exact optical-axis lock: flashlight circle center matches the screen center reticle 1:1!
    this.flashQuat.copy(this.camera.quaternion);
    this.flashlightGroup.position.copy(this.camera.position);
    this.flashlightGroup.quaternion.copy(this.flashQuat);
    this.flashlightGroup.updateMatrixWorld(true);
  }
}
