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

  // Frameless, borderless floor-anchored refraction core + 3D miniature diorama replica right on the floor!
  private readonly lensGroup = new THREE.Group();
  private readonly lensCore: THREE.Mesh;
  private readonly lensMat: THREE.ShaderMaterial;
  private readonly floorBaseMesh: THREE.Mesh;
  private readonly floorBaseMat: THREE.ShaderMaterial;
  private readonly miniatureGroup = new THREE.Group();
  private readonly miniatureMesh: THREE.InstancedMesh;
  private readonly miniatureMat: THREE.MeshStandardMaterial;
  private readonly miniPlayerMarker: THREE.Mesh;
  private builtMiniatureNodeId: string | null = null;
  private readonly miniDummy = new THREE.Object3D();
  private readonly miniColor = new THREE.Color();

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
  // Scratch CRT collapse info — переиспользуется каждый кадр вместо аллокации (GC паузы)
  private crtCollapseScratch: CrtCollapseScreenInfo = { active: false, uvX: 0.5, uvY: 0.5, progress: 0 };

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

          // Ultra-soft Gaussian falloff grounded directly on the floor (zero harsh border or sharpness!)
          float floorGround = smoothstep(-0.98, -0.25, p.y);
          float softMask = exp(-r * r * mix(4.6, 2.55, uDepth)) * (1.0 - smoothstep(0.62, 1.0, r)) * (0.58 + 0.42 * floorGround);
          float ang = atan(p.y, p.x);

          // Gentle optical air-refraction shimmer (soft, dreamy, never overly sharp)
          float wave1 = sin(r * 11.0 - uTime * 1.8 + sin(ang * 3.0 + uTime * 0.5));
          float wave2 = cos(r * 16.0 + uTime * 1.4 - ang * 2.0);
          float shimmer = 0.5 + 0.5 * (wave1 * 0.6 + wave2 * 0.4);
          vec2 radial = normalize(p + vec2(0.0001));
          vec2 distort = radial * (wave1 * 0.010 * (1.0 - r));

          // Floor-anchored perspective zoom inside the shrinking center
          float zoom = mix(0.98, 0.82, uDepth);
          vec2 centeredUv = vec2((vUv.x - 0.5) * zoom + 0.5, (vUv.y - 0.36) * zoom + 0.36);
          vec2 pUv = clamp(centeredUv + distort, vec2(0.015), vec2(0.985));

          vec3 col = vec3(0.36, 0.41, 0.46) * (0.22 + 0.16 * shimmer);
          if (uHasPortal > 0.5) {
            // Soft 5-tap optical blur so the floor-level portal blends smoothly without harsh aliasing/sharpness!
            float blurR = mix(0.0065, 0.0032, uDepth) * (0.65 + 0.85 * r);
            vec3 c0 = texture2D(tPortal, pUv).rgb;
            vec3 c1 = texture2D(tPortal, clamp(pUv + vec2(blurR, 0.0), vec2(0.01), vec2(0.99))).rgb;
            vec3 c2 = texture2D(tPortal, clamp(pUv - vec2(blurR, 0.0), vec2(0.01), vec2(0.99))).rgb;
            vec3 c3 = texture2D(tPortal, clamp(pUv + vec2(0.0, blurR), vec2(0.01), vec2(0.99))).rgb;
            vec3 c4 = texture2D(tPortal, clamp(pUv - vec2(0.0, blurR), vec2(0.01), vec2(0.99))).rgb;
            vec3 outerView = c0 * 0.36 + (c1 + c2 + c3 + c4) * 0.16;

            vec2 echoUv = clamp((centeredUv - vec2(0.5, 0.36)) * 1.55 + vec2(0.5, 0.36) + distort, vec2(0.01), vec2(0.99));
            vec3 echoView = texture2D(tPortal, echoUv).rgb;
            float echoMask = exp(-r * r * 10.0) * uDepth * 0.28;
            col = mix(outerView, echoView, echoMask);
            col *= mix(0.84, 1.0, exp(-r * r * 1.55));
          }

          float idleAlpha = softMask * (0.025 + 0.065 * shimmer);
          float engagedAlpha = softMask * mix(0.14, 0.82, smoothstep(0.02, 0.62, uDepth));
          float alpha = mix(idleAlpha, engagedAlpha, smoothstep(0.0, 0.22, uDepth)) * (1.0 - uCollapse);
          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    // Single frameless circular quad anchored right above the floor miniature
    this.lensCore = new THREE.Mesh(new THREE.CircleGeometry(1.12, 36), this.lensMat);
    this.lensGroup.add(this.lensCore);
    this.scene.add(this.lensGroup);

    // 2. Soft floor-plane vignette disc grounding the 3D miniature replica seamlessly into the real floor
    this.floorBaseMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uDepth: { value: 0.0 },
        uCollapse: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uDepth;
        uniform float uCollapse;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float soft = exp(-r * r * 3.1) * (1.0 - smoothstep(0.68, 1.0, r));
          float ripple = 0.92 + 0.08 * sin(r * 14.0 - uTime * 1.6);
          float alpha = soft * mix(0.10, 0.44, smoothstep(0.0, 0.55, uDepth)) * (1.0 - uCollapse) * ripple;
          gl_FragColor = vec4(0.06, 0.08, 0.10, alpha);
        }
      `,
    });
    this.floorBaseMesh = new THREE.Mesh(new THREE.CircleGeometry(1.42, 36), this.floorBaseMat);
    this.floorBaseMesh.rotation.x = -Math.PI * 0.5;
    this.floorBaseMesh.visible = false;
    this.scene.add(this.floorBaseMesh);

    // 3. True 3D Miniature Replica of the surrounding location right on the floor!
    // Built dynamically from WorldGenerator.sampleMiniatureGeometry() around each active anomaly node!
    this.miniatureGroup.name = 'RecursionFloorMiniature';
    this.miniatureGroup.visible = false;
    this.miniatureMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      roughness: 0.90,
      metalness: 0.04,
      transparent: true,
      opacity: 0.0,
    });
    this.miniatureMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.miniatureMat, 160);
    this.miniatureMesh.count = 0;
    this.miniatureMesh.frustumCulled = false;
    this.miniatureMesh.castShadow = false;
    this.miniatureMesh.receiveShadow = true;
    this.miniatureGroup.add(this.miniatureMesh);

    // Tiny synchronized player silhouette marker standing inside the floor miniature!
    const markerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#cfc6b4'),
      roughness: 0.85,
      transparent: true,
      opacity: 0.75,
    });
    this.miniPlayerMarker = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.095, 4, 8), markerMat);
    this.miniPlayerMarker.visible = false;
    this.miniatureGroup.add(this.miniPlayerMarker);
    this.scene.add(this.miniatureGroup);
  }

  /**
   * Populates the floor-anchored 3D miniature replica from real nearby world architecture
   * within a 12.5m radius around the anomaly center!
   */
  private rebuildFloorMiniature(node: RecursionAnomalyNode, world: WorldGenerator): void {
    this.builtMiniatureNodeId = node.id;
    const floorY = node.position.y - 1.32;
    const radius = 12.5;
    const parts = typeof world.sampleMiniatureGeometry === 'function'
      ? world.sampleMiniatureGeometry(node.position.x, floorY, node.position.z, radius, 160)
      : [];

    const MINI_SCALE = 0.095; // ~1:10.5 faithful miniature scale directly on the floor!
    let count = 0;
    for (let i = 0; i < parts.length && count < 160; i++) {
      const p = parts[i];
      const distRatio = Math.hypot(p.dx, p.dz) / radius;
      // Soft architectural taper near outer edge of the floor diorama so nothing clips harshly
      const edgeTaper = THREE.MathUtils.clamp(1.0 - Math.max(0, distRatio - 0.65) / 0.35, 0.18, 1.0);
      this.miniDummy.position.set(p.dx * MINI_SCALE, p.dy * MINI_SCALE * edgeTaper, p.dz * MINI_SCALE);
      this.miniDummy.rotation.set(0, p.rotY, 0);
      this.miniDummy.scale.set(
        Math.max(0.015, p.sx * MINI_SCALE),
        Math.max(0.015, p.sy * MINI_SCALE * edgeTaper),
        Math.max(0.015, p.sz * MINI_SCALE)
      );
      this.miniDummy.updateMatrix();
      this.miniatureMesh.setMatrixAt(count, this.miniDummy.matrix);
      this.miniColor.setHex(p.colorHex).multiplyScalar(0.72 + 0.28 * edgeTaper);
      this.miniatureMesh.setColorAt(count, this.miniColor);
      count++;
    }
    this.miniatureMesh.count = count;
    this.miniatureMesh.instanceMatrix.needsUpdate = true;
    if (this.miniatureMesh.instanceColor) this.miniatureMesh.instanceColor.needsUpdate = true;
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
    this.floorBaseMesh.visible = false;
    this.miniatureGroup.visible = false;
    this.builtMiniatureNodeId = null;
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

    // 2. Position floor-anchored 3D miniature replica + ultra-low floor-level refraction perspective!
    const visualNode = collapsingNode ?? nearestActive;
    if (visualNode && (collapsingNode || nearestDist <= 34.0)) {
      const floorY = visualNode.position.y - 1.32;
      const collapseFrac =
        visualNode.state === 'collapsing'
          ? Math.min(1, visualNode.collapseTimer / COLLAPSE_DURATION)
          : 0;

      // Rebuild the 3D miniature replica of the immediate room when a new anomaly becomes active
      if (this.builtMiniatureNodeId !== visualNode.id) {
        this.rebuildFloorMiniature(visualNode, world);
      }

      // Grounded soft floor vignette disc lying flush on the floor (y = floorY + 0.006)
      this.floorBaseMesh.visible = true;
      this.floorBaseMesh.position.set(visualNode.position.x, floorY + 0.006, visualNode.position.z);
      const discScale = THREE.MathUtils.lerp(1.0, 0.72, this.currentDepth) * (1.0 - collapseFrac * 0.92);
      this.floorBaseMesh.scale.setScalar(Math.max(0.05, discScale));
      this.floorBaseMat.uniforms.uDepth.value = this.currentDepth;
      this.floorBaseMat.uniforms.uCollapse.value = collapseFrac;
      this.floorBaseMat.uniforms.uTime.value = time;

      // 3D Miniature Replica standing directly on the floor!
      // Becomes gently visible as player approaches (< 8m) and solidifies cleanly as player shrinks down into it,
      // matching scale smoothly so the miniature rooms feel like the true micro-world beneath your feet!
      const approachAlpha = THREE.MathUtils.clamp(1.0 - (nearestDist - 1.8) / 7.2, 0.14, 1.0);
      const miniOpacity = THREE.MathUtils.lerp(0.24 * approachAlpha, 0.90, smoothstepVal(0.0, 0.45, this.currentDepth)) * (1.0 - collapseFrac);
      this.miniatureGroup.visible = this.miniatureMesh.count > 0 && miniOpacity > 0.02;
      this.miniatureGroup.position.set(visualNode.position.x, floorY + 0.008, visualNode.position.z);
      const miniScaleMult = (1.0 - collapseFrac * 0.92);
      this.miniatureGroup.scale.set(miniScaleMult, miniScaleMult * (1.0 - collapseFrac * 0.6), miniScaleMult);
      this.miniatureMat.opacity = miniOpacity;

      // Synchronize the tiny player silhouette inside the floor miniature!
      const MINI_SCALE = 0.095;
      const relX = (playerPos.x - visualNode.position.x) * MINI_SCALE;
      const relZ = (playerPos.z - visualNode.position.z) * MINI_SCALE;
      const relDist = Math.hypot(relX, relZ);
      this.miniPlayerMarker.visible = this.miniatureGroup.visible && relDist < 1.15;
      this.miniPlayerMarker.position.set(relX, 0.072 * this.currentScale, relZ);
      this.miniPlayerMarker.scale.setScalar(Math.max(0.25, this.currentScale));

      // Floor-level optical perspective lens lowered ALL the way onto the floor (no floating mid-air sphere!)
      this.lensGroup.visible = true;
      const floorAnchoredY = floorY + THREE.MathUtils.lerp(0.32, 0.13, this.currentDepth);
      this.lensGroup.position.set(
        visualNode.position.x,
        floorAnchoredY,
        visualNode.position.z
      );
      this.lensGroup.quaternion.copy(camera.quaternion);

      const depthRadius = THREE.MathUtils.lerp(0.86, 0.42, this.currentDepth);
      const lensScale =
        visualNode.state === 'collapsing'
          ? THREE.MathUtils.lerp(0.55, 0.03, collapseFrac)
          : depthRadius * (1.0 + Math.sin(time * 1.6) * 0.015);
      this.lensGroup.scale.set(lensScale, lensScale * 0.72 * (1.0 - collapseFrac * 0.90), 1.0);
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

          // Floor-hugging perspective looking right along the floor tiles at the player so scale feels genuinely grounded!
          this.scratchVec.copy(playerPos).sub(visualNode.position);
          this.scratchVec.y = 0;
          if (this.scratchVec.lengthSq() < 0.04) {
            this.scratchVec.set(Math.sin(playerYaw), 0, Math.cos(playerYaw));
          } else {
            this.scratchVec.normalize();
          }
          const macroDist = THREE.MathUtils.lerp(2.6, 4.4, this.currentDepth);
          const sideAngle = 0.04;
          const ox = this.scratchVec.x * Math.cos(sideAngle) - this.scratchVec.z * Math.sin(sideAngle);
          const oz = this.scratchVec.x * Math.sin(sideAngle) + this.scratchVec.z * Math.cos(sideAngle);
          const lowFloorCamY = floorY + THREE.MathUtils.lerp(0.38, 0.16, this.currentDepth);
          this.scratchCamPos.set(
            playerPos.x + ox * macroDist,
            lowFloorCamY,
            playerPos.z + oz * macroDist
          );
          this.portalCamera.fov = THREE.MathUtils.lerp(54, 46, this.currentDepth);
          this.portalCamera.updateProjectionMatrix();
          this.portalCamera.position.copy(this.scratchCamPos);
          this.portalCamera.lookAt(
            playerPos.x * 0.72 + visualNode.position.x * 0.28,
            floorY + THREE.MathUtils.lerp(0.54, 0.34, this.currentDepth),
            playerPos.z * 0.72 + visualNode.position.z * 0.28
          );
          this.portalCamera.updateMatrixWorld();

          const prevTarget = renderer.getRenderTarget();
          this.lensGroup.visible = false;
          this.miniatureGroup.visible = false;
          this.floorBaseMesh.visible = false;
          renderer.setRenderTarget(rt);
          renderer.clear();
          renderer.render(this.scene, this.portalCamera);
          renderer.setRenderTarget(prevTarget);
          this.lensGroup.visible = true;
          this.floorBaseMesh.visible = true;
          this.miniatureGroup.visible = this.miniatureMesh.count > 0 && miniOpacity > 0.02;
          if (avatar) avatar.root.visible = false;
          if (this.selfShadowBlob) this.selfShadowBlob.visible = false;
        }
      }
    } else {
      this.lensGroup.visible = false;
      this.floorBaseMesh.visible = false;
      this.miniatureGroup.visible = false;
      if (this.selfAvatar) this.selfAvatar.root.visible = false;
      if (this.selfShadowBlob) this.selfShadowBlob.visible = false;
    }

    // 3. Project collapsing anomaly position to screen UV for transparent CRT-TV horizontal collapse shader
    this.crtCollapseScratch.active = false;
    this.crtCollapseScratch.uvX = 0.5;
    this.crtCollapseScratch.uvY = 0.5;
    this.crtCollapseScratch.progress = 0;
    if (collapsingNode) {
      this.scratchDir.copy(collapsingNode.position).sub(camera.position);
      const fwd = this.scratchVec;
      camera.getWorldDirection(fwd);
      if (this.scratchDir.dot(fwd) > 0.05) {
        this.scratchProj.copy(collapsingNode.position).project(camera);
        this.crtCollapseScratch.active = true;
        this.crtCollapseScratch.uvX = THREE.MathUtils.clamp(this.scratchProj.x * 0.5 + 0.5, 0.05, 0.95);
        this.crtCollapseScratch.uvY = THREE.MathUtils.clamp(this.scratchProj.y * 0.5 + 0.5, 0.05, 0.95);
        this.crtCollapseScratch.progress = Math.min(1, collapsingNode.collapseTimer / COLLAPSE_DURATION);
      } else {
        // Even if player crossed straight through so the point is right behind them, keep centered collapse shimmer
        this.crtCollapseScratch.active = true;
        this.crtCollapseScratch.uvX = 0.5;
        this.crtCollapseScratch.uvY = 0.5;
        this.crtCollapseScratch.progress = Math.min(1, collapsingNode.collapseTimer / COLLAPSE_DURATION);
      }
    }

    return {
      playerScale: this.currentScale,
      inRecursion: this.engagedNode !== null || this.currentDepth > 0.02,
      recursionDepth: this.currentDepth,
      anomalyCenter: this.engagedNode ? this.engagedNode.position : null,
      cycleReturnPos,
      justCollapsed,
      crtCollapse: this.crtCollapseScratch,
      nearestActiveDist: nearestDist,
    };
  }

  public dispose(): void {
    this.scene.remove(this.lensGroup);
    this.scene.remove(this.floorBaseMesh);
    this.scene.remove(this.miniatureGroup);
    this.lensCore.geometry.dispose();
    this.lensMat.dispose();
    this.floorBaseMesh.geometry.dispose();
    this.floorBaseMat.dispose();
    this.miniatureMesh.geometry.dispose();
    this.miniatureMat.dispose();
    this.miniPlayerMarker.geometry.dispose();
    (this.miniPlayerMarker.material as THREE.Material).dispose();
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

function smoothstepVal(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
