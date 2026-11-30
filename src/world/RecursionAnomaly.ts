import * as THREE from 'three';
import type { WorldGenerator } from './WorldGenerator';
import type { CrtCollapseScreenInfo } from '../graphics/AtmosphereAndPost';
import {
  RemoteCharacterAvatar,
  type CharacterArchetypeId,
} from '../coop/CharacterModel';
import type { PlayerAnimState } from '../player/PlayerController';

export interface RecursionAnomalyNode {
  id: string;
  position: THREE.Vector3;
  state: 'active' | 'collapsing' | 'consumed';
  collapseTimer: number;
}

export interface RecursionUpdateResult {
  /** Scale to apply to the local player (1.0 normal, smoothly down to 0.22 near the center) */
  playerScale: number;
  /** True while local player is actively inside the distance-driven recursion field */
  inRecursion: boolean;
  /** Normalized depth inside the anomaly (0 outside -> 1 right at point of no return) */
  recursionDepth: number;
  /** Active anomaly center (for co-op duplicate synchronization) */
  anomalyCenter: THREE.Vector3 | null;
  /** Optional world-space horizontal nudge when crossing the center point of no return */
  cycleReturnPos: THREE.Vector3 | null;
  /** True on the exact frame the anomaly begins its CRT collapse + vacuum pop */
  justCollapsed: boolean;
  /** Screen-space transparent CRT horizontal air-collapse info for AtmosphereAndPost */
  crtCollapse: CrtCollapseScreenInfo;
  /** Distance to nearest active unconsumed anomaly */
  nearestActiveDist: number;
}

export interface RecursionSelfAvatarSync {
  skinId: CharacterArchetypeId;
  animState: PlayerAnimState;
  flashlightOn: boolean;
  pitch: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

/** Outer radius where distance-driven shrinking begins seamlessly (no sudden snap) */
export const RECURSION_OUTER_RADIUS = 3.25;
/** Inner center point-of-no-return: crossing this snaps back to 1.0x and collapses the anomaly forever */
export const RECURSION_NO_RETURN_RADIUS = 0.48;
const MIN_SCALE = 0.22;
const COLLAPSE_DURATION = 0.54;
const PORTAL_ACTIVE_RANGE = 11.0;

/** Layer used exclusively for the local player's external self-silhouette inside portalCamera RTT */
const SELF_AVATAR_LAYER = 2;

/**
 * Spatial "Recursion" Anomaly (v1.3 Overhaul):
 * - Idle state: subtle, almost-invisible transparent air refraction shimmer blending with surroundings (zero grey ring/disc!).
 * - Distance-driven scale: shrinking depth is strictly controlled by distance to center (`3.25m -> 0.48m`).
 *   Players can step in, shrink, pause, back out, regrow smoothly back to `1.0x`, and walk back & forth freely!
 * - Volumetric recursive center: inside the shrinking core, a lightweight 256×256 30Hz RTT camera (`portalCamera`)
 *   observes an external enlarged-scale vantage of the player's own `layer 2` silhouette entering the anomaly,
 *   blending seamlessly without hard borders into the shrinking center.
 * - Point of no return (`dist <= 0.48m`): seamlessly restores `1.0x` scale on the exit side, triggers a transparent
 *   localized horizontal CRT-TV air collapse + vacuum pop SFX, and permanently removes this anomaly instance.
 */
export class RecursionAnomalyController {
  private readonly scene: THREE.Scene;
  private readonly nodes: RecursionAnomalyNode[] = [];
  private readonly consumedIds = new Set<string>();

  private activeNode: RecursionAnomalyNode | null = null;
  private engagedNode: RecursionAnomalyNode | null = null;
  private currentDepth = 0;
  private currentScale = 1.0;

  // Frameless, borderless volumetric refraction core (zero visible ring!)
  private readonly lensGroup = new THREE.Group();
  private readonly lensCore: THREE.Mesh;
  private readonly lensMat: THREE.ShaderMaterial;
  private readonly portalCamera = new THREE.PerspectiveCamera(64, 1, 0.15, 70);
  private portalRT: THREE.WebGLRenderTarget | null = null;
  private lastPortalRenderMs = -1000;
  private autoSpawnCooldown = 14.0;
  private spawnCounter = 0;

  // Local self-silhouette avatar placed strictly on Layer 2 (invisible to main camera, visible to portalCamera!)
  private selfAvatar: RemoteCharacterAvatar | null = null;
  private selfAvatarSkin: CharacterArchetypeId = 'archivist';
  private selfShadowBlob: THREE.Mesh | null = null;

  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchProj = new THREE.Vector3();
  private readonly scratchCamPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.lensGroup.name = 'RecursionAnomalyLens';
    this.lensGroup.visible = false;

    // Portal camera sees normal world (layer 0) AND the local player's external silhouette (layer 2)
    this.portalCamera.layers.enable(0);
    this.portalCamera.layers.enable(SELF_AVATAR_LAYER);

    // Subtle transparent air-shimmer shader at idle -> seamless volumetric external-perspective
    // portal dissolving directly inside the shrinking core as the player enters!
    this.lensMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        tPortal: { value: null },
        uHasPortal: { value: 0.0 },
        uTime: { value: 0.0 },
        uDepth: { value: 0.0 },
        uCollapse: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tPortal;
        uniform float uHasPortal;
        uniform float uTime;
        uniform float uDepth;
        uniform float uCollapse;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          // Ultra-soft Gaussian falloff grounded cleanly toward the floor (zero hard circle rim!)
          float floorGround = smoothstep(-0.98, -0.35, p.y);
          float softMask = exp(-r * r * mix(4.2, 2.05, uDepth)) * (1.0 - smoothstep(0.76, 1.0, r)) * (0.65 + 0.35 * floorGround);
          float ang = atan(p.y, p.x);

          // Subtle realistic air-heat refraction + delicate optical dispersion near core rim
          float wave1 = sin(r * 14.0 - uTime * 2.1 + sin(ang * 3.0 + uTime * 0.6));
          float wave2 = cos(r * 21.0 + uTime * 1.7 - ang * 2.0);
          float shimmer = 0.5 + 0.5 * (wave1 * 0.6 + wave2 * 0.4);
          vec2 radial = normalize(p + vec2(0.0001));
          vec2 distort = radial * (wave1 * 0.012 * (1.0 - r));

          // Grounded centered perspective zoom inside the shrinking point
          float zoom = mix(0.96, 0.78, uDepth);
          vec2 centeredUv = vec2((vUv.x - 0.5) * zoom + 0.5, (vUv.y - 0.44) * zoom + 0.44);
          vec2 pUv = clamp(centeredUv + distort, vec2(0.01), vec2(0.99));

          vec3 col = vec3(0.36, 0.41, 0.46) * (0.24 + 0.18 * shimmer);
          if (uHasPortal > 0.5) {
            // Subtle optical chromatic fringe near edges for realistic lens refraction
            vec2 caOff = radial * (0.0038 * r * (0.4 + 0.6 * uDepth));
            vec3 outerView = vec3(
              texture2D(tPortal, clamp(pUv + caOff, vec2(0.01), vec2(0.99))).r,
              texture2D(tPortal, pUv).g,
              texture2D(tPortal, clamp(pUv - caOff, vec2(0.01), vec2(0.99))).b
            );
            // Subtle deeper recursive echo anchored toward floor center
            vec2 echoUv = clamp((centeredUv - vec2(0.5, 0.42)) * 1.65 + vec2(0.5, 0.42) + distort * 1.2, vec2(0.01), vec2(0.99));
            vec3 echoView = texture2D(tPortal, echoUv).rgb;
            float echoMask = exp(-r * r * 9.0) * uDepth * 0.36;
            col = mix(outerView, echoView, echoMask);
            // Gentle atmospheric depth darkening around periphery so the portal blends realistically with the room
            col *= mix(0.86, 1.0, exp(-r * r * 1.35));
          }

          float idleAlpha = softMask * (0.035 + 0.085 * shimmer);
          float engagedAlpha = softMask * mix(0.18, 0.94, smoothstep(0.02, 0.58, uDepth));
          float alpha = mix(idleAlpha, engagedAlpha, smoothstep(0.0, 0.20, uDepth)) * (1.0 - uCollapse);
          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    // Single frameless circular quad (scaled down cleanly as the player approaches the shrinking core)
    this.lensCore = new THREE.Mesh(new THREE.CircleGeometry(1.18, 36), this.lensMat);
    this.lensGroup.add(this.lensCore);
    this.scene.add(this.lensGroup);
  }

  private ensureSelfAvatar(skinId: CharacterArchetypeId): RemoteCharacterAvatar | null {
    // Only instantiate avatar in browser / DOM-stub environments where Canvas exists
    if (typeof document === 'undefined') return null;
    if (!this.selfAvatar) {
      try {
        this.selfAvatar = new RemoteCharacterAvatar('', skinId);
        this.selfAvatarSkin = skinId;
        // Hide nametag & place every mesh strictly on Layer 2 (main camera never renders it!)
        this.selfAvatar.root.traverse((obj) => {
          obj.layers.set(SELF_AVATAR_LAYER);
          if (obj instanceof THREE.Sprite) obj.visible = false;
        });
        this.selfAvatar.root.visible = false;
        this.scene.add(this.selfAvatar.root);
      } catch {
        return null;
      }
    } else if (this.selfAvatarSkin !== skinId) {
      this.selfAvatarSkin = skinId;
      this.selfAvatar.updateProfile('', skinId);
      this.selfAvatar.root.traverse((obj) => {
        obj.layers.set(SELF_AVATAR_LAYER);
        if (obj instanceof THREE.Sprite) obj.visible = false;
      });
    }
    return this.selfAvatar;
  }

  private ensurePortalRT(): THREE.WebGLRenderTarget {
    if (!this.portalRT) {
      // High-clarity 512×512 30Hz RTT (only active within 11m — zero cost elsewhere!)
      this.portalRT = new THREE.WebGLRenderTarget(512, 512, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
      });
      this.lensMat.uniforms.tPortal.value = this.portalRT.texture;
      this.lensMat.uniforms.uHasPortal.value = 1.0;
    }
    if (!this.selfShadowBlob) {
      // Grounded soft radial contact shadow under the external self-silhouette (Layer 2 only!)
      const shadowMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            float r = length(vUv * 2.0 - 1.0);
            float a = exp(-r * r * 4.5) * 0.52 * (1.0 - smoothstep(0.7, 1.0, r));
            if (a < 0.01) discard;
            gl_FragColor = vec4(0.02, 0.025, 0.03, a);
          }
        `,
      });
      this.selfShadowBlob = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), shadowMat);
      this.selfShadowBlob.rotation.x = -Math.PI * 0.5;
      this.selfShadowBlob.layers.set(SELF_AVATAR_LAYER);
      this.selfShadowBlob.visible = false;
      this.scene.add(this.selfShadowBlob);
    }
    return this.portalRT;
  }

  public getNodes(): readonly RecursionAnomalyNode[] {
    return this.nodes;
  }

  public isLocationConsumed(id: string): boolean {
    return this.consumedIds.has(id);
  }

  public getCurrentScale(): number {
    return this.currentScale;
  }

  /** Resets world-local anomalies when switching realms/seeds. */
  public resetForNewRealm(): void {
    this.nodes.length = 0;
    this.activeNode = null;
    this.engagedNode = null;
    this.currentDepth = 0;
    this.currentScale = 1.0;
    this.lensGroup.visible = false;
    if (this.selfAvatar) this.selfAvatar.root.visible = false;
    this.autoSpawnCooldown = 10.0;
  }

  /**
   * Attempts to spawn a "Recursion" anomaly at an explicit open-space position (used by F4 debug menu).
   */
  public spawnNearPlayer(
    playerPos: THREE.Vector3,
    playerYaw: number,
    world: WorldGenerator
  ): { ok: boolean; position: THREE.Vector3 | null; messageRu: string } {
    const fwdX = -Math.sin(playerYaw);
    const fwdZ = -Math.cos(playerYaw);
    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    const candidates: Array<[number, number]> = [
      [5.5, 0],
      [4.2, 0],
      [7.0, 0],
      [5.5, 2.2],
      [5.5, -2.2],
      [3.6, 0],
    ];

    for (const [dist, side] of candidates) {
      const tx = playerPos.x + fwdX * dist + rightX * side;
      const tz = playerPos.z + fwdZ * dist + rightZ * side;
      const ty = playerPos.y;
      if (world.isOpenSpaceForAnomaly(tx, ty, tz)) {
        const pos = new THREE.Vector3(tx, ty + 1.32, tz);
        const id = `f4_rec_${++this.spawnCounter}_${Math.round(tx)}_${Math.round(tz)}`;
        const node: RecursionAnomalyNode = {
          id,
          position: pos,
          state: 'active',
          collapseTimer: 0,
        };
        this.nodes.push(node);
        this.activeNode = node;
        return { ok: true, position: pos, messageRu: 'Аномалия «Рекурсия» появилась впереди (едва заметная рябь).' };
      }
    }

    return {
      ok: false,
      position: null,
      messageRu: 'Слишком тесно! Выйдите на открытую площадку для «Рекурсии».',
    };
  }

  /** Direct spawn helper for deterministic tests and procedural open-space placement. */
  public spawnAtOpenPosition(
    id: string,
    position: THREE.Vector3,
    world: WorldGenerator
  ): boolean {
    if (this.consumedIds.has(id)) return false;
    if (!world.isOpenSpaceForAnomaly(position.x, position.y - 1.32, position.z)) {
      return false;
    }
    const existing = this.nodes.find((n) => n.id === id);
    if (existing) return existing.state === 'active';
    const node: RecursionAnomalyNode = {
      id,
      position: position.clone(),
      state: 'active',
      collapseTimer: 0,
    };
    this.nodes.push(node);
    return true;
  }

  /**
   * Updates distance-driven Recursion anomaly:
   * - Distance directly sets scale (`OUTER_RADIUS 3.25m -> NO_RETURN 0.48m`).
   * - Backing away restores player to `1.0x` cleanly without collapsing.
   * - Crossing the center point-of-no-return snaps to `1.0x`, triggers CRT air-collapse + pop, and deletes this instance forever.
   */
  public update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    camera: THREE.PerspectiveCamera,
    world: WorldGenerator,
    renderer?: THREE.WebGLRenderer,
    selfSync?: RecursionSelfAvatarSync
  ): RecursionUpdateResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));

    // Organic open-space discovery spawn while exploring (naturally more frequent in Stairwell #37!)
    const isStairwell = typeof world.getWorldTheme === 'function' && world.getWorldTheme() === 'stairwell';
    this.autoSpawnCooldown -= clampedDt;
    if (this.autoSpawnCooldown <= 0 && this.nodes.filter((n) => n.state === 'active').length < (isStairwell ? 3 : 2)) {
      this.autoSpawnCooldown = isStairwell ? 13.0 : 25.0;
      const distFromOrigin = Math.hypot(playerPos.x, playerPos.z);
      const minOriginDist = isStairwell ? 10.0 : 24.0;
      if (distFromOrigin > minOriginDist) {
        const fwdX = -Math.sin(playerYaw);
        const fwdZ = -Math.cos(playerYaw);
        const aheadDist = isStairwell ? 9.5 : 12.5;
        const tx = playerPos.x + fwdX * aheadDist;
        const tz = playerPos.z + fwdZ * aheadDist;
        const cellId = `world_rec_${Math.round(tx / 16)}_${Math.round(playerPos.y / 6)}_${Math.round(tz / 16)}`;
        if (!this.consumedIds.has(cellId) && world.isOpenSpaceForAnomaly(tx, playerPos.y, tz)) {
          this.nodes.push({
            id: cellId,
            position: new THREE.Vector3(tx, playerPos.y + 1.32, tz),
            state: 'active',
            collapseTimer: 0,
          });
        }
      }
    }

    let nearestActive: RecursionAnomalyNode | null = null;
    let nearestDist = Infinity;
    let collapsingNode: RecursionAnomalyNode | null = null;
    let justCollapsed = false;
    let cycleReturnPos: THREE.Vector3 | null = null;

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.state === 'consumed') continue;
      if (n.state === 'collapsing') {
        n.collapseTimer += clampedDt;
        if (n.collapseTimer >= COLLAPSE_DURATION) {
          n.state = 'consumed';
          this.consumedIds.add(n.id);
        } else {
          collapsingNode = n;
        }
        continue;
      }
      const dHoriz = Math.hypot(playerPos.x - n.position.x, playerPos.z - n.position.z);
      const dVert = Math.abs(playerPos.y + 1.1 - n.position.y);
      // Horizontal distance dominates walking in/out; vertical band keeps floors cleanly separated
      const dist = dVert > 2.2 ? Math.hypot(dHoriz, dVert) : dHoriz;
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestActive = n;
      }
    }

    this.activeNode = nearestActive;

    // 1. Pure distance-driven scale (player can freely walk in, shrink, pause, and back out to 1.0x!)
    if (nearestActive && nearestDist < RECURSION_OUTER_RADIUS) {
      this.engagedNode = nearestActive;
      const rawDepth = THREE.MathUtils.clamp(
        (RECURSION_OUTER_RADIUS - nearestDist) / (RECURSION_OUTER_RADIUS - RECURSION_NO_RETURN_RADIUS),
        0,
        1
      );
      // Smooth responsive damping so stepping forward shrinks and stepping backward regrows smoothly
      const blend = Math.min(1, clampedDt * 11.0);
      this.currentDepth = THREE.MathUtils.lerp(this.currentDepth, rawDepth, blend);
      const eased = this.currentDepth * this.currentDepth * (3 - 2 * this.currentDepth);
      this.currentScale = THREE.MathUtils.lerp(1.0, MIN_SCALE, eased);

      // Crossing the center point-of-no-return completes the recursion loop permanently!
      if (nearestDist <= RECURSION_NO_RETURN_RADIUS) {
        const fwdX = -Math.sin(playerYaw);
        const fwdZ = -Math.cos(playerYaw);
        const exitX = nearestActive.position.x + fwdX * 1.15;
        const exitZ = nearestActive.position.z + fwdZ * 1.15;
        if (world.isOpenSpaceForAnomaly(exitX, playerPos.y, exitZ)) {
          cycleReturnPos = new THREE.Vector3(exitX, playerPos.y, exitZ);
        }

        nearestActive.state = 'collapsing';
        nearestActive.collapseTimer = 0;
        collapsingNode = nearestActive;
        this.consumedIds.add(nearestActive.id);
        this.engagedNode = null;
        this.currentDepth = 0;
        this.currentScale = 1.0;
        justCollapsed = true;
      }
    } else {
      this.engagedNode = null;
      this.currentDepth = THREE.MathUtils.lerp(this.currentDepth, 0, Math.min(1, clampedDt * 9.0));
      if (this.currentDepth < 0.002) this.currentDepth = 0;
      const eased = this.currentDepth * this.currentDepth * (3 - 2 * this.currentDepth);
      this.currentScale = THREE.MathUtils.lerp(1.0, MIN_SCALE, eased);
      if (Math.abs(1.0 - this.currentScale) < 0.002) this.currentScale = 1.0;
    }

    // 2. Position frameless volumetric refraction core & render external enlarged self-perspective RTT
    const visualNode = collapsingNode ?? nearestActive;
    if (visualNode && (collapsingNode || nearestDist <= 34.0)) {
      this.lensGroup.visible = true;
      // Anchor the volumetric core lower toward the floor & center line as player steps inside
      const floorAnchoredY = THREE.MathUtils.lerp(visualNode.position.y - 0.24, playerPos.y + 0.56, this.currentDepth);
      this.lensGroup.position.set(
        visualNode.position.x,
        floorAnchoredY,
        visualNode.position.z
      );
      this.lensGroup.quaternion.copy(camera.quaternion);

      const collapseFrac =
        visualNode.state === 'collapsing'
          ? Math.min(1, visualNode.collapseTimer / COLLAPSE_DURATION)
          : 0;

      // Core smoothly contracts toward the grounded center point
      const depthRadius = THREE.MathUtils.lerp(1.18, 0.56, this.currentDepth);
      const lensScale =
        visualNode.state === 'collapsing'
          ? THREE.MathUtils.lerp(0.65, 0.03, collapseFrac)
          : depthRadius * (1.0 + Math.sin(time * 1.8) * 0.02);
      this.lensGroup.scale.set(lensScale, lensScale * (1.0 - collapseFrac * 0.90), 1.0);
      this.lensMat.uniforms.uTime.value = time;
      this.lensMat.uniforms.uDepth.value = this.currentDepth;
      this.lensMat.uniforms.uCollapse.value = collapseFrac;

      // Active-only 512×512 30Hz RTT render when player is within 11m of an active anomaly
      if (
        renderer &&
        visualNode.state === 'active' &&
        nearestDist <= PORTAL_ACTIVE_RANGE
      ) {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : time * 1000;
        if (nowMs - this.lastPortalRenderMs >= 33) {
          this.lastPortalRenderMs = nowMs;
          const rt = this.ensurePortalRT();

          // Sync local Layer-2 self-avatar & grounded floor shadow at FULL macro scale (1.0x)
          const avatar = this.ensureSelfAvatar(selfSync?.skinId ?? this.selfAvatarSkin);
          if (avatar) {
            avatar.root.visible = true;
            avatar.applyNetworkState(
              playerPos.x,
              playerPos.y,
              playerPos.z,
              selfSync?.vx ?? 0,
              selfSync?.vy ?? 0,
              selfSync?.vz ?? 0,
              playerYaw,
              selfSync?.pitch ?? 0,
              selfSync?.animState ?? 'walk',
              false,
              selfSync?.flashlightOn ?? false,
              false,
              true
            );
            avatar.root.scale.setScalar(1.0);
            avatar.update(0.033);
            if (this.selfShadowBlob) {
              this.selfShadowBlob.visible = true;
              this.selfShadowBlob.position.set(playerPos.x, playerPos.y + 0.018, playerPos.z);
            }
          }

          // Grounded, low-to-the-floor & centered external perspective looking straight along the floor at YOU!
          this.scratchVec.copy(playerPos).sub(visualNode.position);
          this.scratchVec.y = 0;
          if (this.scratchVec.lengthSq() < 0.04) {
            this.scratchVec.set(Math.sin(playerYaw), 0, Math.cos(playerYaw));
          } else {
            this.scratchVec.normalize();
          }
          const macroDist = THREE.MathUtils.lerp(2.5, 4.1, this.currentDepth);
          // Minimal lateral angle (0.045 rad) keeps the self-view centered right down the corridor axis!
          const sideAngle = 0.045;
          const ox = this.scratchVec.x * Math.cos(sideAngle) - this.scratchVec.z * Math.sin(sideAngle);
          const oz = this.scratchVec.x * Math.sin(sideAngle) + this.scratchVec.z * Math.cos(sideAngle);
          const lowFloorCamY = playerPos.y + THREE.MathUtils.lerp(0.76, 0.46, this.currentDepth);
          this.scratchCamPos.set(
            playerPos.x + ox * macroDist,
            lowFloorCamY,
            playerPos.z + oz * macroDist
          );
          this.portalCamera.fov = THREE.MathUtils.lerp(56, 48, this.currentDepth);
          this.portalCamera.updateProjectionMatrix();
          this.portalCamera.position.copy(this.scratchCamPos);
          this.portalCamera.lookAt(
            playerPos.x * 0.72 + visualNode.position.x * 0.28,
            playerPos.y + THREE.MathUtils.lerp(0.86, 0.62, this.currentDepth),
            playerPos.z * 0.72 + visualNode.position.z * 0.28
          );
          this.portalCamera.updateMatrixWorld();

          const prevTarget = renderer.getRenderTarget();
          this.lensGroup.visible = false;
          renderer.setRenderTarget(rt);
          renderer.clear();
          renderer.render(this.scene, this.portalCamera);
          renderer.setRenderTarget(prevTarget);
          this.lensGroup.visible = true;
          if (avatar) avatar.root.visible = false;
          if (this.selfShadowBlob) this.selfShadowBlob.visible = false;
        }
      }
    } else {
      this.lensGroup.visible = false;
      if (this.selfAvatar) this.selfAvatar.root.visible = false;
      if (this.selfShadowBlob) this.selfShadowBlob.visible = false;
    }

    // 3. Project collapsing anomaly position to screen UV for transparent CRT-TV horizontal collapse shader
    const crtCollapse: CrtCollapseScreenInfo = {
      active: false,
      uvX: 0.5,
      uvY: 0.5,
      progress: 0,
    };
    if (collapsingNode) {
      this.scratchDir.copy(collapsingNode.position).sub(camera.position);
      const fwd = this.scratchVec;
      camera.getWorldDirection(fwd);
      if (this.scratchDir.dot(fwd) > 0.05) {
        this.scratchProj.copy(collapsingNode.position).project(camera);
        crtCollapse.active = true;
        crtCollapse.uvX = THREE.MathUtils.clamp(this.scratchProj.x * 0.5 + 0.5, 0.05, 0.95);
        crtCollapse.uvY = THREE.MathUtils.clamp(this.scratchProj.y * 0.5 + 0.5, 0.05, 0.95);
        crtCollapse.progress = Math.min(1, collapsingNode.collapseTimer / COLLAPSE_DURATION);
      } else {
        // Even if player crossed straight through so the point is right behind them, keep centered collapse shimmer
        crtCollapse.active = true;
        crtCollapse.uvX = 0.5;
        crtCollapse.uvY = 0.5;
        crtCollapse.progress = Math.min(1, collapsingNode.collapseTimer / COLLAPSE_DURATION);
      }
    }

    return {
      playerScale: this.currentScale,
      inRecursion: this.engagedNode !== null || this.currentDepth > 0.02,
      recursionDepth: this.currentDepth,
      anomalyCenter: this.engagedNode ? this.engagedNode.position : null,
      cycleReturnPos,
      justCollapsed,
      crtCollapse,
      nearestActiveDist: nearestDist,
    };
  }

  public dispose(): void {
    this.scene.remove(this.lensGroup);
    this.lensCore.geometry.dispose();
    this.lensMat.dispose();
    if (this.selfAvatar) {
      this.scene.remove(this.selfAvatar.root);
      this.selfAvatar.dispose();
      this.selfAvatar = null;
    }
    if (this.selfShadowBlob) {
      this.scene.remove(this.selfShadowBlob);
      this.selfShadowBlob.geometry.dispose();
      (this.selfShadowBlob.material as THREE.Material).dispose();
      this.selfShadowBlob = null;
    }
    this.portalRT?.dispose();
    this.portalRT = null;
  }
}
