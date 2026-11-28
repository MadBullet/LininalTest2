import * as THREE from 'three';
import {
  AABBCollider,
  CEILING_Y,
  WorldGenerator,
} from '../world/WorldGenerator';
import { AudioEngine, SurfaceMaterial } from '../audio/AudioEngine';

export type DreamPhase =
  | 'normal'
  | 'mantling'
  | 'falling_chasm'
  | 'falling_new_hall'
  | 'dead_blackout';

const EYE_HEIGHT = 1.70;
const PLAYER_HEIGHT = 1.80;
const PLAYER_RADIUS = 0.27;

const WALK_SPEED = 4.15;
const SPRINT_SPEED = 6.75;
const GRAVITY = 20.5;
const JUMP_VELOCITY = 7.35; // Comfortably clears 1.00m..2.8m gaps with sprint + mantle!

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

  // Input state (tracked via event.code so Russian ЦФЫВ works identically to WASD!)
  private keys = new Set<string>();
  private jumpBufferTimer = 0;
  private coyoteTimer = 0;
  private grounded = true;
  private hasJumpedInAir = false;
  private currentSurface: SurfaceMaterial = 'stone';

  // Headbob & procedural camera motion
  private bobPhase = 0;
  private bobAmount = 0;
  private landingDip = 0;
  private cameraRoll = 0;
  private baseFov = 73;

  // Mantle interpolation state
  private mantleTimer = 0;
  private mantleDuration = 0.38;
  private mantleStart = new THREE.Vector3();
  private mantleEnd = new THREE.Vector3();

  // Recursive fall state
  private targetImpactY = -9.72;
  public blackoutProgress = 0; // 0..1
  public impactFlash = 0;      // 0..1
  public veilMistPulse = 0;    // 0..1 brief swirling mist right at abyss-to-ceiling seam
  private deathTimer = 0;

  // Dual-cone handheld flashlight with natural wrist inertia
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
    this.spotMain = new THREE.SpotLight('#e8d9be', 0, 48, 0.40, 0.62, 1.55);
    this.spotSpill = new THREE.SpotLight('#bfa98a', 0, 16, 0.92, 0.94, 1.85);

    this.flashlightGroup.add(this.spotMain);
    this.flashlightGroup.add(this.spotSpill);
    this.flashlightGroup.add(this.spotTarget);
    this.spotTarget.position.set(0, 0, -10);

    this.spotMain.target = this.spotTarget;
    this.spotSpill.target = this.spotTarget;

    scene.add(this.flashlightGroup);
  }

  public toggleFlashlight(forceState?: boolean): void {
    this.flashlightOn = forceState !== undefined ? forceState : !this.flashlightOn;
    this.spotMain.intensity = this.flashlightOn ? 12.0 : 0;
    this.spotSpill.intensity = this.flashlightOn ? 2.5 : 0;
    this.audio.playFlashlightToggle(this.flashlightOn);
    this.onFlashlightChanged?.(this.flashlightOn);
  }

  private bindInputs(): void {
    let draggingFallback = false;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);

      if (!this.isPlaying) return;

      if (e.code === 'Space') {
        e.preventDefault();
        this.jumpBufferTimer = 0.145;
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
    if (this.phase !== 'normal' || this.grounded) return false;
    return this.findMantleTarget() !== null;
  }

  private findMantleTarget(): THREE.Vector3 | null {
    if (this.velocity.y < -14.5) return null;

    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const feetY = this.position.y;

    let bestTarget: THREE.Vector3 | null = null;
    let bestDist = 999;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      const deltaTop = c.topY - feetY;

      // Shelf roof must be above feet (+0.32m .. +2.15m) and leave headroom beneath book-ceiling!
      if (deltaTop < 0.32 || deltaTop > 2.15) continue;
      if (c.topY > CEILING_Y - PLAYER_HEIGHT - 0.15) continue;

      // Closest point on shelf AABB in XZ
      const clampedX = Math.max(c.minX + 0.22, Math.min(c.maxX - 0.22, this.position.x));
      const clampedZ = Math.max(c.minZ + 0.22, Math.min(c.maxZ - 0.22, this.position.z));

      const dx = clampedX - this.position.x;
      const dz = clampedZ - this.position.z;
      const horizDist = Math.hypot(dx, dz);

      if (horizDist > PLAYER_RADIUS + 0.42 || horizDist < 0.02) continue;

      // Must generally be facing the ledge (within ~75 degrees)
      const dot = (dx * forwardX + dz * forwardZ) / horizDist;
      if (dot < 0.25) continue;

      // Ensure destination on top of shelf is not blocked by another taller column
      let blocked = false;
      for (let j = 0; j < this.nearbyColliders.length; j++) {
        const other = this.nearbyColliders[j];
        if (other === c) continue;
        if (
          clampedX + 0.18 > other.minX &&
          clampedX - 0.18 < other.maxX &&
          clampedZ + 0.18 > other.minZ &&
          clampedZ - 0.18 < other.maxZ &&
          other.topY > c.topY + 0.35
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      if (horizDist < bestDist) {
        bestDist = horizDist;
        bestTarget = new THREE.Vector3(clampedX, c.topY, clampedZ);
      }
    }

    return bestTarget;
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);

    if (this.impactFlash > 0) {
      this.impactFlash = Math.max(0, this.impactFlash - clampedDt * 3.8);
    }
    if (this.veilMistPulse > 0) {
      this.veilMistPulse = Math.max(0, this.veilMistPulse - clampedDt * 1.6);
    }
    if (this.landingDip > 0.001) {
      this.landingDip *= Math.exp(-12 * clampedDt);
    } else {
      this.landingDip = 0;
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
      this.syncCamera(clampedDt);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: LEDGE MANTLING (Smooth pull-up onto carved bookcase cornice)
    // -------------------------------------------------------------------------
    if (this.phase === 'mantling') {
      this.mantleTimer += clampedDt;
      const t = Math.min(1, this.mantleTimer / this.mantleDuration);
      const ease = 1 - Math.pow(1 - t, 3);

      // Pull vertically up first, then push horizontally over the cornice lip
      const yEase = Math.min(1, t * 1.35);
      const xzEase = Math.max(0, (t - 0.22) / 0.78);

      this.position.x = THREE.MathUtils.lerp(this.mantleStart.x, this.mantleEnd.x, xzEase);
      this.position.z = THREE.MathUtils.lerp(this.mantleStart.z, this.mantleEnd.z, xzEase);
      this.position.y = THREE.MathUtils.lerp(
        this.mantleStart.y,
        this.mantleEnd.y,
        1 - Math.pow(1 - yEase, 2)
      );

      this.cameraRoll = Math.sin(t * Math.PI) * 0.055;
      this.landingDip = Math.sin(t * Math.PI) * 0.10;

      if (ease >= 0.999) {
        this.position.copy(this.mantleEnd);
        this.velocity.set(0, 0, 0);
        this.grounded = true;
        this.hasJumpedInAir = false;
        this.currentSurface = 'wood';
        this.phase = 'normal';
        this.cameraRoll = 0;
      }

      this.syncCamera(clampedDt);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: RECURSIVE FALL INSIDE NEW HALL (Emerged from Ceiling -> Fatal Impact!)
    // -------------------------------------------------------------------------
    if (this.phase === 'falling_new_hall') {
      // Moderate acceleration so player gets ~2 full breathtaking seconds to see the new library!
      this.velocity.y = Math.max(-21.0, this.velocity.y - GRAVITY * 0.52 * clampedDt);
      this.position.y += this.velocity.y * clampedDt;

      // Subtle air drift
      this.position.x += this.velocity.x * 0.15 * clampedDt;
      this.position.z += this.velocity.z * 0.15 * clampedDt;

      // Fatal impact upon slamming into the shelf tops below!
      if (this.position.y <= this.targetImpactY + 0.15) {
        this.position.y = this.targetImpactY + 0.15;
        this.phase = 'dead_blackout';
        this.deathTimer = 0;
        this.impactFlash = 1.0;
        this.blackoutProgress = 0.85;
        this.audio.playFatalImpact();
        this.onDeathOverlayUpdate?.(true, Math.round(this.maxDistanceMeters), this.cycleCount);
      }

      this.syncCamera(clampedDt);
      return;
    }

    // -------------------------------------------------------------------------
    // STATE: NORMAL EXPLORATION / PARKOUR / CHASM SLIP
    // -------------------------------------------------------------------------
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - clampedDt);
    if (this.grounded) {
      this.coyoteTimer = 0.13;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - clampedDt);
    }

    // Compute desired horizontal velocity from WASD / Arrow keys
    const forward = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
                    (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                   (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);

    let wishX = -sinY * forward + cosY * strafe;
    let wishZ = -cosY * forward - sinY * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.001) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const targetSpeed = (sprinting && forward > 0 ? SPRINT_SPEED : WALK_SPEED) * (wishLen > 0 ? 1 : 0);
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

    // Jump execution (with coyote time + input buffering!)
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.velocity.y = JUMP_VELOCITY;
      if (sprinting && wishLen > 0) {
        this.velocity.x += wishX * 0.72;
        this.velocity.z += wishZ * 0.72;
      }
      this.grounded = false;
      this.hasJumpedInAir = true;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.audio.playJump(this.currentSurface);
    }

    // Gravity (capped at terminal speed -28.5 m/s in chasm)
    this.velocity.y = Math.max(-28.5, this.velocity.y - GRAVITY * clampedDt);

    // Check Ledge Grab / Mantle while airborne (when jumping toward a shelf OR pressing Space to grab!)
    const wantsClimb =
      (this.hasJumpedInAir && (forward > 0 || this.keys.has('Space'))) ||
      this.keys.has('Space') ||
      this.jumpBufferTimer > 0;
    if (!this.grounded && this.phase === 'normal' && wantsClimb && this.position.y > -18.0) {
      const mantleTarget = this.findMantleTarget();
      if (mantleTarget) {
        this.phase = 'mantling';
        this.mantleTimer = 0;
        this.mantleStart.copy(this.position);
        this.mantleEnd.copy(mantleTarget);
        this.audio.playMantle();
        this.syncCamera(clampedDt);
        return;
      }
    }

    // Collide & slide against nearby bookshelves & stone balcony
    this.moveAndCollide(clampedDt);

    // Track furthest exploration distance from the entrance in normal realm
    if (this.phase === 'normal') {
      const dist = Math.hypot(this.position.x, this.position.z - 2.35);
      if (dist > this.maxDistanceMeters) {
        this.maxDistanceMeters = dist;
      }
    }

    // Detect entry into deep abyssal fall (`falling_chasm`)
    if (this.phase === 'normal' && !this.grounded && this.position.y < -19.5 && this.velocity.y < -9.0) {
      this.phase = 'falling_chasm';
    }

    // Detect piercing the bottom of the abyss -> Erupt through book-ceiling of ANOTHER hall!
    if (this.phase === 'falling_chasm' && this.position.y <= -58.0) {
      this.veilMistPulse = 1.0;
      const altSeed = this.world.getSeed() + 31337;
      this.world.switchRealm(true, altSeed, this.position.x, this.position.z);
      this.targetImpactY = this.world.getNearestShelfTopBelow(this.position.x, this.position.z);

      // Wrap player right into the vertical ceiling breach shaft at Y = +19.5m!
      this.position.y = CEILING_Y + 5.8;
      this.velocity.y = -11.2;
      this.velocity.x *= 0.15;
      this.velocity.z *= 0.15;
      this.phase = 'falling_new_hall';
      this.audio.playCeilingTransitionWhoosh();
    }

    // Footstep cadence & headbob on ground
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && horizSpeed > 0.45) {
      const stepFreq = sprinting ? 11.2 : 8.2;
      const prevSin = Math.sin(this.bobPhase);
      this.bobPhase += clampedDt * stepFreq * (horizSpeed / (sprinting ? SPRINT_SPEED : WALK_SPEED));
      const nextSin = Math.sin(this.bobPhase);
      if (prevSin > -0.7 && nextSin <= -0.7) {
        this.audio.playFootstep(this.currentSurface, sprinting);
      }
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, sprinting ? 0.068 : 0.042, clampedDt * 10);
    } else {
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0, clampedDt * 8);
    }

    // Dynamic FOV (sprint & freefall rush!)
    let targetFov = this.baseFov;
    if (this.phase === 'falling_chasm' || this.phase === 'falling_new_hall') {
      const fallT = Math.min(1, Math.max(0, (-this.velocity.y - 8) / 20));
      targetFov = this.baseFov + fallT * 15.0;
    } else if (sprinting && horizSpeed > 4.5) {
      targetFov = this.baseFov + 4.5;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, clampedDt * 7.0);
      this.camera.updateProjectionMatrix();
    }

    this.syncCamera(clampedDt);
  }

  private moveAndCollide(dt: number): void {
    this.world.queryNearbyColliders(this.position.x, this.position.z, this.nearbyColliders);

    const STEP_HEIGHT = 0.39; // Smoothly step up single 0.36m shelf steps when walking

    // 1. Horizontal XZ movement + circle-vs-AABB pushout
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      // Ignore boxes wholly below our step-up threshold or wholly above our head
      const stepTolerance = this.grounded ? STEP_HEIGHT : 0.12;
      if (c.topY <= this.position.y + stepTolerance) continue;
      if (c.minY >= this.position.y + PLAYER_HEIGHT) continue;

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
          // Inside AABB center fallback pushout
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
    if (this.position.y + PLAYER_HEIGHT > CEILING_Y - 0.1 && this.position.y < CEILING_Y + 0.5) {
      this.position.y = CEILING_Y - PLAYER_HEIGHT - 0.1;
      if (this.velocity.y > 0) this.velocity.y = 0;
    }

    let landedCollider: AABBCollider | null = null;
    let highestSupportY = -Infinity;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const c = this.nearbyColliders[i];
      // Foot sole overlap check (0.14m radius so stepping off a 1.10m shelf into a 1.00m chasm feels crisp & real!)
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

      if (!wasGrounded && preLandFallSpeed > 2.8) {
        this.landingDip = Math.min(0.18, preLandFallSpeed * 0.015);
        this.audio.playLand(landedCollider.surface, preLandFallSpeed);
      }

      this.velocity.y = 0;
      this.grounded = true;
      this.hasJumpedInAir = false;
      this.currentSurface = landedCollider.surface;
    } else {
      this.grounded = false;
    }
  }

  private syncCamera(dt: number): void {
    const bobY = Math.sin(this.bobPhase) * this.bobAmount;
    const bobX = Math.cos(this.bobPhase * 0.5) * this.bobAmount * 0.55;

    // Subtle aerodynamic buffet shake during high-speed abyssal fall!
    let shakeX = 0;
    let shakeY = 0;
    if (this.phase === 'falling_chasm' || this.phase === 'falling_new_hall') {
      const fallAmt = Math.min(1, Math.max(0, (-this.velocity.y - 8) / 18)) * 0.045;
      const t = performance.now() * 0.025;
      shakeX = Math.sin(t * 1.7) * fallAmt;
      shakeY = Math.cos(t * 2.3) * fallAmt;
    }

    this.camera.position.set(
      this.position.x + Math.cos(this.yaw) * bobX + shakeX,
      this.position.y + EYE_HEIGHT + bobY - this.landingDip + shakeY,
      this.position.z - Math.sin(this.yaw) * bobX
    );

    const euler = new THREE.Euler(this.pitch, this.yaw, this.cameraRoll, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);

    // Smooth handheld wrist inertia for the flashlight
    if (dt <= 0) {
      this.flashQuat.copy(this.camera.quaternion);
    } else {
      this.flashQuat.slerp(this.camera.quaternion, 1 - Math.exp(-18 * dt));
    }

    this.flashlightGroup.position.copy(this.camera.position);
    // Offset slightly right & down like holding a real flashlight in right hand
    const rightVec = new THREE.Vector3(0.18, -0.16, -0.10).applyQuaternion(this.camera.quaternion);
    this.flashlightGroup.position.add(rightVec);
    this.flashlightGroup.quaternion.copy(this.flashQuat);
  }
}
