import * as THREE from 'three';
import { AABBCollider, WorldGenerator } from './WorldGenerator';
import { AudioEngine, SpatialCueHandle } from '../audio/AudioEngine';
import { SpatialAnomalyScreenInfo } from '../graphics/AtmosphereAndPost';

export class PresenceSystem {
  private scene: THREE.Scene;
  private world: WorldGenerator;
  private audio: AudioEngine;

  // 1. Indistinct Peripheral Corner-Peeking Wisp (paired with convective heat-haze distortion!)
  private peekerRoot = new THREE.Group();
  private peekerWispMats: THREE.MeshBasicMaterial[] = [];
  private peekerState: 'inactive' | 'peeking' | 'retreating' = 'inactive';
  private peekerLean = 0;
  private peekerHoldTimer = 0;
  private peekerOutDir = new THREE.Vector3(1, 0, 0);
  private peekerAnchor = new THREE.Vector3();

  // 2. Distant Aisle-Crossing Faint Mirage Wisp
  private gliderRoot = new THREE.Group();
  private gliderWispMats: THREE.MeshBasicMaterial[] = [];
  private gliderActive = false;
  private gliderProgress = 0;
  private gliderDuration = 0.65;
  private gliderStart = new THREE.Vector3();
  private gliderEnd = new THREE.Vector3();

  // 3. Spatial audio & dread state
  private activeCue: SpatialCueHandle | null = null;
  private activeCuePos = new THREE.Vector3();
  private activeCueTimer = 0;

  private stalkerStepsRemaining = 0;
  private stalkerStepTimer = 0;
  private stalkerOffset = new THREE.Vector3();

  private nextEventTimer = 15.5;
  private lastEventKind = -1;
  private dreadLevel = 0;
  private flashlightDip = 0;
  private prevYaw = 0;
  private anomalyScreenInfo: SpatialAnomalyScreenInfo = {
    active: false,
    uvX: -2,
    uvY: -2,
    radius: 0.08,
    strength: 0,
  };

  private collidersBuf: AABBCollider[] = [];
  private tmpForward = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();
  private tmpToTarget = new THREE.Vector3();
  private tmpProj = new THREE.Vector3();

  constructor(scene: THREE.Scene, world: WorldGenerator, audio: AudioEngine) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;

    const softWispTex = this.createSoftSmokeWispTexture();
    this.buildCornerPeekerMesh(softWispTex);
    this.buildDistantGliderMesh(softWispTex);
  }

  /**
   * Generates a soft radial smoke/mirage falloff texture so the entity has ZERO sharp geometric edges!
   */
  private createSoftSmokeWispTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0.0, 'rgba(10, 9, 8, 0.85)');
    g.addColorStop(0.32, 'rgba(14, 12, 10, 0.45)');
    g.addColorStop(0.68, 'rgba(18, 16, 14, 0.12)');
    g.addColorStop(1.0, 'rgba(18, 16, 14, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private buildCornerPeekerMesh(wispTex: THREE.CanvasTexture): void {
    // Faint, feathered, indistinct dark air-condensation planes (never a crisp solid mannequin!)
    const offsets: Array<[number, number, number, number, number, number]> = [
      [0.0, -0.32, 0.0, 0.56, 1.18, 0.24],
      [0.05, 0.06, 0.02, 0.44, 0.58, 0.20],
      [-0.04, -0.14, -0.03, 0.68, 1.02, 0.14],
    ];

    for (const [ox, oy, oz, sx, sy, baseOp] of offsets) {
      const mat = new THREE.MeshBasicMaterial({
        map: wispTex,
        color: new THREE.Color('#090807'),
        transparent: true,
        opacity: baseOp,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mat.userData.baseOp = baseOp;
      this.peekerWispMats.push(mat);

      const plane = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), mat);
      plane.position.set(ox, oy, oz);
      if (oy > 0) plane.rotation.z = -0.24;
      this.peekerRoot.add(plane);
    }

    this.peekerRoot.visible = false;
    this.scene.add(this.peekerRoot);
  }

  private buildDistantGliderMesh(wispTex: THREE.CanvasTexture): void {
    const layers: Array<[number, number, number, number]> = [
      [0.72, 1.85, 0.95, 0.22],
      [0.52, 0.65, 1.72, 0.18],
    ];
    for (const [sx, sy, py, baseOp] of layers) {
      const mat = new THREE.MeshBasicMaterial({
        map: wispTex,
        color: new THREE.Color('#0b0a08'),
        transparent: true,
        opacity: baseOp,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mat.userData.baseOp = baseOp;
      this.gliderWispMats.push(mat);

      const p = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), mat);
      p.position.set(0, py, 0);
      this.gliderRoot.add(p);
    }

    this.gliderRoot.visible = false;
    this.scene.add(this.gliderRoot);
  }

  public reset(): void {
    this.peekerState = 'inactive';
    this.peekerRoot.visible = false;
    this.gliderActive = false;
    this.gliderRoot.visible = false;
    this.activeCue?.stopFast();
    this.activeCue = null;
    this.stalkerStepsRemaining = 0;
    this.dreadLevel = 0;
    this.flashlightDip = 0;
    this.anomalyScreenInfo.active = false;
    this.anomalyScreenInfo.strength = 0;
    this.nextEventTimer = 15.0;
  }

  public getDreadLevel(): number {
    return this.dreadLevel;
  }

  public getFlashlightMultiplier(): number {
    return 1.0 - this.flashlightDip;
  }

  public getSpatialAnomalyScreenInfo(): SpatialAnomalyScreenInfo {
    return this.anomalyScreenInfo;
  }

  private hasClearSightline(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ignoreCollider?: AABBCollider
  ): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    const steps = Math.max(4, Math.ceil(dist / 0.75));

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = ax + dx * t;
      const py = ay + dy * t;
      const pz = az + dz * t;

      for (let i = 0; i < this.collidersBuf.length; i++) {
        const c = this.collidersBuf[i];
        if (c === ignoreCollider) continue;
        if (
          px > c.minX + 0.04 &&
          px < c.maxX - 0.04 &&
          pz > c.minZ + 0.04 &&
          pz < c.maxZ - 0.04 &&
          py > c.minY &&
          py < c.topY - 0.04
        ) {
          return false;
        }
      }
    }
    return true;
  }

  private trySpawnCornerPeeker(cam: THREE.Camera): boolean {
    const camPos = cam.position;
    cam.getWorldDirection(this.tmpForward);
    const flatFwdX = this.tmpForward.x;
    const flatFwdZ = this.tmpForward.z;
    const flatLen = Math.hypot(flatFwdX, flatFwdZ) || 1;
    const fx = flatFwdX / flatLen;
    const fz = flatFwdZ / flatLen;

    this.world.queryNearbyColliders(camPos.x, camPos.z, this.collidersBuf, 22.0);

    let bestAnchor: THREE.Vector3 | null = null;
    let bestOutDir: THREE.Vector3 | null = null;
    let bestScore = -1;

    for (let i = 0; i < this.collidersBuf.length; i++) {
      const c = this.collidersBuf[i];
      if (c.topY < camPos.y + 0.45 || c.minY > camPos.y - 1.35) continue;
      if (c.maxX - c.minX < 0.8 || c.maxZ - c.minZ < 0.8) continue;

      const cx = (c.minX + c.maxX) * 0.5;
      const cz = (c.minZ + c.maxZ) * 0.5;
      const distCenter = Math.hypot(cx - camPos.x, cz - camPos.z);
      if (distCenter < 8.5 || distCenter > 20.5) continue;

      const corners: Array<[number, number, number, number]> = [
        [c.minX, c.minZ, -1, 0],
        [c.maxX, c.minZ, +1, 0],
        [c.minX, c.maxZ, 0, +1],
        [c.maxX, c.maxZ, +1, 0],
      ];

      for (const [ex, ez, ox, oz] of corners) {
        const peekX = ex + ox * 0.26;
        const peekZ = ez + oz * 0.26;
        const peekY = Math.min(c.topY - 0.32, camPos.y + 0.14);

        const toX = peekX - camPos.x;
        const toY = peekY - camPos.y;
        const toZ = peekZ - camPos.z;
        const d = Math.hypot(toX, toY, toZ);
        if (d < 8.5 || d > 20.5) continue;

        const hLen = Math.hypot(toX, toZ) || 1;
        const dotH = (toX * fx + toZ * fz) / hLen;
        if (dotH < 0.45 || dotH > 0.82) continue;

        const dot3D = (toX * this.tmpForward.x + toY * this.tmpForward.y + toZ * this.tmpForward.z) / d;
        if (dot3D < 0.42 || dot3D > 0.83) continue;

        if (!this.hasClearSightline(camPos.x, camPos.y, camPos.z, peekX, peekY, peekZ, c)) {
          continue;
        }

        const score = 1.0 - Math.abs(dotH - 0.64) + Math.random() * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestAnchor = new THREE.Vector3(
            THREE.MathUtils.lerp(cx, ex, 0.82),
            peekY,
            THREE.MathUtils.lerp(cz, ez, 0.82)
          );
          bestOutDir = new THREE.Vector3(peekX - bestAnchor.x, 0, peekZ - bestAnchor.z);
        }
      }
    }

    if (!bestAnchor || !bestOutDir) return false;

    this.peekerAnchor.copy(bestAnchor);
    this.peekerOutDir.copy(bestOutDir);
    this.peekerRoot.position.copy(bestAnchor);
    this.peekerRoot.lookAt(camPos.x, bestAnchor.y, camPos.z);
    this.peekerLean = 0.0;
    this.peekerHoldTimer = 4.0 + Math.random() * 3.4;
    this.peekerState = 'peeking';
    this.peekerRoot.visible = true;
    return true;
  }

  private trySpawnDistantCrossingShadow(cam: THREE.Camera): boolean {
    const camPos = cam.position;
    cam.getWorldDirection(this.tmpForward);
    this.world.queryNearbyColliders(camPos.x, camPos.z, this.collidersBuf, 32.0);

    for (let attempt = 0; attempt < 18; attempt++) {
      const dist = 17.5 + Math.random() * 12.5;
      const sideSign = Math.random() < 0.5 ? -1 : 1;
      const angleOff = sideSign * (0.24 + Math.random() * 0.48);
      const baseYaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z) + angleOff;

      const gx = camPos.x - Math.sin(baseYaw) * dist;
      const gz = camPos.z - Math.cos(baseYaw) * dist;
      const gy = camPos.y - 1.65;

      let insideShelf = false;
      for (let i = 0; i < this.collidersBuf.length; i++) {
        const c = this.collidersBuf[i];
        if (gx > c.minX && gx < c.maxX && gz > c.minZ && gz < c.maxZ && gy + 1.0 > c.minY && gy < c.topY) {
          insideShelf = true;
          break;
        }
      }
      if (insideShelf) continue;
      if (!this.hasClearSightline(camPos.x, camPos.y, camPos.z, gx, gy + 1.35, gz)) continue;

      const perpX = Math.cos(baseYaw) * sideSign;
      const perpZ = -Math.sin(baseYaw) * sideSign;
      this.gliderStart.set(gx - perpX * 1.05, gy, gz - perpZ * 1.05);
      this.gliderEnd.set(gx + perpX * 1.05, gy, gz + perpZ * 1.05);
      this.gliderProgress = 0;
      this.gliderDuration = 0.62 + Math.random() * 0.22;
      this.gliderActive = true;
      this.gliderRoot.position.copy(this.gliderStart);
      this.gliderRoot.lookAt(camPos.x, gy + 1.0, camPos.z);
      this.gliderRoot.visible = true;
      return true;
    }
    return false;
  }

  private triggerCornerWhisperOrRustle(cam: THREE.Camera): boolean {
    const camPos = cam.position;
    cam.getWorldDirection(this.tmpForward);
    const baseYaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    const side = Math.random() < 0.5 ? -1 : 1;
    const angle = baseYaw + side * (0.95 + Math.random() * 1.15);
    const dist = 4.8 + Math.random() * 4.4;

    const wx = camPos.x - Math.sin(angle) * dist;
    const wy = camPos.y - 0.1;
    const wz = camPos.z - Math.cos(angle) * dist;

    this.world.queryNearbyColliders(camPos.x, camPos.z, this.collidersBuf, dist + 2.0);
    const occluded = !this.hasClearSightline(camPos.x, camPos.y, camPos.z, wx, wy, wz);

    const kind = Math.random() < 0.58 ? 'corner_whisper' : 'corner_rustle';
    this.activeCue?.stopFast();
    this.activeCue = this.audio.playSpatialPresenceCue(kind, wx, wy, wz, occluded);
    if (this.activeCue) {
      this.activeCuePos.set(wx, wy, wz);
      this.activeCueTimer = 2.8;
      return true;
    }
    return false;
  }

  private triggerBehindShoulderBreath(cam: THREE.Camera): boolean {
    const camPos = cam.position;
    cam.getWorldDirection(this.tmpForward);
    const baseYaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    const side = Math.random() < 0.5 ? -1 : 1;
    const behindAngle = baseYaw + Math.PI - side * (0.38 + Math.random() * 0.35);
    const dist = 3.1 + Math.random() * 1.1;

    const wx = camPos.x - Math.sin(behindAngle) * dist;
    const wy = camPos.y + 0.05;
    const wz = camPos.z - Math.cos(behindAngle) * dist;

    this.activeCue?.stopFast();
    this.activeCue = this.audio.playSpatialPresenceCue('behind_breath', wx, wy, wz, false);
    if (this.activeCue) {
      this.activeCuePos.set(wx, wy, wz);
      this.activeCueTimer = 2.1;
      this.dreadLevel = Math.max(this.dreadLevel, 0.48);
      return true;
    }
    return false;
  }

  private triggerParallelStalkerSteps(cam: THREE.Camera): void {
    cam.getWorldDirection(this.tmpForward);
    const baseYaw = Math.atan2(-this.tmpForward.x, -this.tmpForward.z);
    const side = Math.random() < 0.5 ? -1 : 1;
    const perpX = Math.cos(baseYaw) * side;
    const perpZ = -Math.sin(baseYaw) * side;
    const rowDist = 6.3 + Math.random() * 3.8;

    this.stalkerOffset.set(
      perpX * rowDist - this.tmpForward.x * 2.2,
      Math.random() < 0.25 ? 4.2 : 0.0,
      perpZ * rowDist - this.tmpForward.z * 2.2
    );
    this.stalkerStepsRemaining = 3 + Math.floor(Math.random() * 3);
    this.stalkerStepTimer = 0.12;
  }

  private projectWorldPointToAnomaly(
    camera: THREE.Camera,
    wx: number,
    wy: number,
    wz: number,
    strength: number,
    worldSize = 1.25
  ): void {
    this.tmpProj.set(wx, wy, wz);
    const dist = this.tmpProj.distanceTo(camera.position);
    this.tmpProj.project(camera);

    if (this.tmpProj.z > 1.0 || this.tmpProj.z < -1.0 || dist < 1.5) {
      this.anomalyScreenInfo.active = false;
      this.anomalyScreenInfo.strength = 0;
      return;
    }

    const uvX = this.tmpProj.x * 0.5 + 0.5;
    const uvY = this.tmpProj.y * 0.5 + 0.5;
    if (uvX < -0.15 || uvX > 1.15 || uvY < -0.15 || uvY > 1.15) {
      this.anomalyScreenInfo.active = false;
      this.anomalyScreenInfo.strength = 0;
      return;
    }

    this.anomalyScreenInfo.active = true;
    this.anomalyScreenInfo.uvX = uvX;
    this.anomalyScreenInfo.uvY = uvY;
    this.anomalyScreenInfo.radius = THREE.MathUtils.clamp(worldSize / Math.max(4.0, dist), 0.048, 0.135);
    this.anomalyScreenInfo.strength = strength;
  }

  public update(
    dt: number,
    camera: THREE.Camera,
    playerSpeed: number,
    flashlightOn: boolean,
    isPlaying: boolean,
    yaw: number
  ): void {
    const camPos = camera.position;
    camera.getWorldDirection(this.tmpForward);
    this.tmpUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

    // Sync 3D HRTF Web Audio listener with camera head orientation every frame!
    this.audio.updateListener(
      camPos.x,
      camPos.y,
      camPos.z,
      this.tmpForward.x,
      this.tmpForward.y,
      this.tmpForward.z,
      this.tmpUp.x,
      this.tmpUp.y,
      this.tmpUp.z
    );

    let yawDelta = yaw - this.prevYaw;
    while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
    while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
    this.prevYaw = yaw;
    const angularSpeed = dt > 0.0001 ? Math.abs(yawDelta) / dt : 0;

    this.flashlightDip = Math.max(0, this.flashlightDip - dt * 2.8);
    this.anomalyScreenInfo.active = false;
    this.anomalyScreenInfo.strength = 0;

    if (!isPlaying) {
      this.audio.setPresenceTension(0);
      return;
    }

    // -------------------------------------------------------------------------
    // 1. Update Active Corner-Peeking Heat-Haze Wisp (STRICTLY PERIPHERAL!)
    // -------------------------------------------------------------------------
    if (this.peekerState !== 'inactive') {
      this.peekerRoot.lookAt(camPos.x, this.peekerAnchor.y, camPos.z);

      this.tmpToTarget
        .copy(this.peekerAnchor)
        .addScaledVector(this.peekerOutDir, this.peekerLean)
        .sub(camPos);
      const dist = this.tmpToTarget.length();
      const dotCenter = dist > 0.01 ? this.tmpToTarget.dot(this.tmpForward) / dist : 1.0;

      const noticedByGaze = dotCenter > 0.902;
      const noticedByBeam = flashlightOn && dotCenter > 0.875 && dist < 16.0;

      if (this.peekerState === 'peeking') {
        this.peekerLean = Math.min(1.0, this.peekerLean + dt * 2.4);
        this.peekerHoldTimer -= dt;
        this.dreadLevel = Math.min(0.72, this.dreadLevel + dt * 0.38);

        if (noticedByGaze || noticedByBeam || dist < 6.2 || this.peekerHoldTimer <= 0) {
          this.peekerState = 'retreating';
          if (noticedByGaze || noticedByBeam) {
            this.audio.playSpatialPresenceCue(
              'corner_retreat',
              this.peekerAnchor.x,
              this.peekerAnchor.y - 0.8,
              this.peekerAnchor.z,
              true
            );
            this.flashlightDip = Math.max(this.flashlightDip, 0.22);
          }
        }
      } else if (this.peekerState === 'retreating') {
        this.peekerLean = Math.max(0.0, this.peekerLean - dt * 5.2);
        if (this.peekerLean <= 0.001) {
          this.peekerState = 'inactive';
          this.peekerRoot.visible = false;
        }
      }

      const ease = this.peekerLean * this.peekerLean * (3 - 2 * this.peekerLean);
      this.peekerRoot.position.copy(this.peekerAnchor).addScaledVector(this.peekerOutDir, ease);

      for (const m of this.peekerWispMats) {
        m.opacity = (m.userData.baseOp as number) * ease;
      }

      // Project spatial heat-haze distortion around the peeking corner!
      if (ease > 0.02) {
        this.projectWorldPointToAnomaly(
          camera,
          this.peekerRoot.position.x,
          this.peekerRoot.position.y - 0.1,
          this.peekerRoot.position.z,
          ease * 0.95,
          1.35
        );
      }
    } else {
      this.dreadLevel = Math.max(0, this.dreadLevel - dt * 0.32);
    }

    // -------------------------------------------------------------------------
    // 2. Update Distant Crossing Mirage Wisp + Heat Shimmer
    // -------------------------------------------------------------------------
    if (this.gliderActive) {
      this.gliderProgress += dt / this.gliderDuration;
      if (this.gliderProgress >= 1.0) {
        this.gliderActive = false;
        this.gliderRoot.visible = false;
      } else {
        this.gliderRoot.position.lerpVectors(this.gliderStart, this.gliderEnd, this.gliderProgress);
        this.gliderRoot.position.y += Math.sin(this.gliderProgress * Math.PI * 3.0) * 0.03;
        this.gliderRoot.lookAt(camPos.x, this.gliderRoot.position.y + 1.0, camPos.z);

        const env = Math.sin(this.gliderProgress * Math.PI);
        for (const m of this.gliderWispMats) {
          m.opacity = (m.userData.baseOp as number) * env;
        }
        this.projectWorldPointToAnomaly(
          camera,
          this.gliderRoot.position.x,
          this.gliderRoot.position.y + 1.1,
          this.gliderRoot.position.z,
          env * 0.85,
          1.65
        );
      }
    }

    // -------------------------------------------------------------------------
    // 3. Reactive Cutoff & Dynamic Obstacle Occlusion for Active 3D Whispers/Breaths
    // -------------------------------------------------------------------------
    if (this.activeCue && this.activeCueTimer > 0) {
      this.activeCueTimer -= dt;
      this.tmpToTarget.copy(this.activeCuePos).sub(camPos);
      const distCue = this.tmpToTarget.length();
      const dotCue = distCue > 0.01 ? this.tmpToTarget.dot(this.tmpForward) / distCue : 0;

      if ((angularSpeed > 3.1 && dotCue > 0.55) || distCue < 2.6) {
        this.activeCue.stopFast();
        this.activeCue = null;
        this.activeCueTimer = 0;
      } else if (this.activeCueTimer <= 0) {
        this.activeCue = null;
      } else {
        this.world.queryNearbyColliders(camPos.x, camPos.z, this.collidersBuf, Math.min(20, distCue + 1.5));
        const occluded = !this.hasClearSightline(
          camPos.x,
          camPos.y,
          camPos.z,
          this.activeCuePos.x,
          this.activeCuePos.y,
          this.activeCuePos.z
        );
        this.activeCue.setOccluded(occluded);
      }
    }

    // -------------------------------------------------------------------------
    // 4. Parallel Stalker Footsteps (3D world-anchored!)
    // -------------------------------------------------------------------------
    if (this.stalkerStepsRemaining > 0) {
      this.stalkerStepTimer -= dt;
      if (this.stalkerStepTimer <= 0) {
        this.stalkerStepsRemaining--;
        this.stalkerStepTimer = playerSpeed > 1.2 ? 0.48 + Math.random() * 0.1 : 0.36;
        this.audio.playSpatialPresenceCue(
          'stalker_step',
          camPos.x + this.stalkerOffset.x,
          camPos.y + this.stalkerOffset.y,
          camPos.z + this.stalkerOffset.z,
          true
        );
        this.stalkerOffset.addScaledVector(this.tmpForward, 1.35);
      }
    }

    // -------------------------------------------------------------------------
    // 5. Organic Dread Director
    // -------------------------------------------------------------------------
    this.nextEventTimer -= dt;
    if (this.nextEventTimer <= 0 && this.peekerState === 'inactive' && !this.gliderActive) {
      const candidates = [0, 1, 2, 3, 4].filter((k) => k !== this.lastEventKind);
      const pick = candidates[Math.floor(Math.random() * candidates.length)];

      let triggered = false;
      if (pick === 0) {
        triggered = this.trySpawnCornerPeeker(camera);
      } else if (pick === 1) {
        triggered = this.trySpawnDistantCrossingShadow(camera);
        if (triggered) {
          this.dreadLevel = Math.max(this.dreadLevel, 0.35);
        }
      } else if (pick === 2) {
        triggered = this.triggerCornerWhisperOrRustle(camera);
      } else if (pick === 3) {
        if (playerSpeed < 3.6) {
          triggered = this.triggerBehindShoulderBreath(camera);
        } else {
          this.triggerParallelStalkerSteps(camera);
          triggered = true;
        }
      } else if (pick === 4) {
        if (playerSpeed > 1.5 && Math.random() < 0.65) {
          this.triggerParallelStalkerSteps(camera);
          triggered = true;
        } else {
          triggered = this.world.triggerNearbyLampDisturbance(camPos.x, camPos.y, camPos.z);
          if (triggered) {
            this.flashlightDip = 0.28;
            this.dreadLevel = Math.max(this.dreadLevel, 0.32);
          }
        }
      }

      if (triggered) {
        this.lastEventKind = pick;
        this.nextEventTimer = 17.0 + Math.random() * 19.0;
      } else {
        this.nextEventTimer = 3.5;
      }
    }

    this.audio.setPresenceTension(this.dreadLevel);
  }
}
