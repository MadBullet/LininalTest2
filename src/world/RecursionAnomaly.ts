import * as THREE from 'three';
import type { WorldGenerator } from './WorldGenerator';
import type { CrtCollapseScreenInfo } from '../graphics/AtmosphereAndPost';

export interface RecursionAnomalyNode {
  id: string;
  position: THREE.Vector3;
  state: 'active' | 'collapsing' | 'consumed';
  collapseTimer: number;
}

export interface RecursionUpdateResult {
  /** Scale to apply to the local player (1.0 normal, down to 0.24 inside recursion radius) */
  playerScale: number;
  /** True while local player is actively inside the 2m recursion anomaly */
  inRecursion: boolean;
  /** Active anomaly center (for co-op duplicate synchronization) */
  anomalyCenter: THREE.Vector3 | null;
  /** Optional world-space horizontal nudge when completing the 1-cycle return to 1.0 scale */
  cycleReturnPos: THREE.Vector3 | null;
  /** True on the exact frame the anomaly begins its CRT collapse + vacuum pop */
  justCollapsed: boolean;
  /** Screen-space transparent CRT horizontal air-collapse info for AtmosphereAndPost */
  crtCollapse: CrtCollapseScreenInfo;
  /** Distance to nearest active unconsumed anomaly */
  nearestActiveDist: number;
}

const TRIGGER_RADIUS = 2.0;
const RELEASE_RADIUS = 2.45;
const MIN_SCALE = 0.24;
const SHRINK_CYCLE_SECONDS = 2.35;
const COLLAPSE_DURATION = 0.52;
const PORTAL_ACTIVE_RANGE = 13.0;

/**
 * Spatial "Recursion" Anomaly:
 * - Spawns ONLY in open, non-cramped spaces (verified via `world.isOpenSpaceForAnomaly`).
 * - Within a 2 m radius, smoothly shrinks the player (1.0 -> 0.24) while rendering a
 *   lightweight 256×256 30Hz RTT recursive perspective (active ONLY when within 13 m; 0 ms GPU otherwise).
 * - After 1 full cycle, snaps the player back to 1.0 scale, triggers a transparent localized
 *   horizontal CRT-TV collapse distortion + vacuum pop SFX, and permanently consumes that location.
 */
export class RecursionAnomalyController {
  private readonly scene: THREE.Scene;
  private readonly nodes: RecursionAnomalyNode[] = [];
  private readonly consumedIds = new Set<string>();

  private activeNode: RecursionAnomalyNode | null = null;
  private shrinkingNode: RecursionAnomalyNode | null = null;
  private cycleProgress = 0;
  private currentScale = 1.0;

  // Visual lens mesh + low-res active-only RTT portal camera
  private readonly lensGroup = new THREE.Group();
  private readonly lensDisc: THREE.Mesh;
  private readonly lensRing: THREE.Mesh;
  private readonly lensMat: THREE.ShaderMaterial;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly portalCamera = new THREE.PerspectiveCamera(74, 1, 0.15, 75);
  private portalRT: THREE.WebGLRenderTarget | null = null;
  private lastPortalRenderMs = -1000;
  private autoSpawnCooldown = 14.0;
  private spawnCounter = 0;

  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchProj = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.lensGroup.name = 'RecursionAnomalyLens';
    this.lensGroup.visible = false;

    // Transparent swirling Droste-lens shader showing the outer recursive RTT view
    this.lensMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        tPortal: { value: null },
        uHasPortal: { value: 0.0 },
        uTime: { value: 0.0 },
        uIntensity: { value: 0.0 },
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
        uniform float uIntensity;
        uniform float uCollapse;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          // Subtle transparent spatial refraction ripple
          float ang = atan(p.y, p.x);
          float ripple = sin(r * 18.0 - uTime * 3.8 + sin(ang * 3.0)) * 0.022;
          vec2 pUv = clamp(vUv + normalize(p + vec2(0.0001)) * ripple, vec2(0.01), vec2(0.99));

          vec3 col = vec3(0.45, 0.62, 0.72);
          if (uHasPortal > 0.5) {
            col = texture2D(tPortal, pUv).rgb;
            // Subtle inner Droste ring echo
            vec2 innerUv = clamp((vUv - 0.5) * 2.2 + 0.5, vec2(0.01), vec2(0.99));
            vec3 innerCol = texture2D(tPortal, innerUv).rgb;
            float innerMask = 1.0 - smoothstep(0.32, 0.44, r);
            col = mix(col, innerCol * 1.08, innerMask * (0.45 + 0.35 * uIntensity));
          }

          // Edge chromatic fresnel shimmer (transparent air distortion look)
          float edge = smoothstep(0.62, 0.96, r) * (1.0 - smoothstep(0.94, 1.0, r));
          col += vec3(0.55, 0.85, 0.98) * edge * 0.65;
          float alpha = (1.0 - smoothstep(0.76, 1.0, r)) * (0.42 + uIntensity * 0.44) * (1.0 - uCollapse);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.lensDisc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 36), this.lensMat);
    this.lensGroup.add(this.lensDisc);

    this.ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#9cd8ee'),
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lensRing = new THREE.Mesh(new THREE.RingGeometry(1.10, 1.18, 40), this.ringMat);
    this.lensGroup.add(this.lensRing);

    this.scene.add(this.lensGroup);
  }

  private ensurePortalRT(): THREE.WebGLRenderTarget {
    if (!this.portalRT) {
      this.portalRT = new THREE.WebGLRenderTarget(256, 256, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
      });
      this.lensMat.uniforms.tPortal.value = this.portalRT.texture;
      this.lensMat.uniforms.uHasPortal.value = 1.0;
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

  /** Resets world-local anomalies when switching realms/seeds (keeps consumed history per realm seed). */
  public resetForNewRealm(): void {
    this.nodes.length = 0;
    this.activeNode = null;
    this.shrinkingNode = null;
    this.cycleProgress = 0;
    this.currentScale = 1.0;
    this.lensGroup.visible = false;
    this.autoSpawnCooldown = 12.0;
  }

  /**
   * Attempts to spawn a "Recursion" anomaly at an explicit open-space position (used by F4 debug menu
   * and open-space world discovery). Refuses cramped locations unless `bypassOpenCheck` is false-fallback.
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

    // Try several open distances in front of the player (prefer 5.5m ahead in open air)
    const candidates: Array<[number, number]> = [
      [5.5, 0],
      [4.2, 0],
      [7.0, 0],
      [5.5, 2.2],
      [5.5, -2.2],
      [3.5, 0],
    ];

    for (const [dist, side] of candidates) {
      const tx = playerPos.x + fwdX * dist + rightX * side;
      const tz = playerPos.z + fwdZ * dist + rightZ * side;
      const ty = playerPos.y;
      if (world.isOpenSpaceForAnomaly(tx, ty, tz)) {
        const pos = new THREE.Vector3(tx, ty + 1.35, tz);
        const id = `f4_rec_${++this.spawnCounter}_${Math.round(tx)}_${Math.round(tz)}`;
        const node: RecursionAnomalyNode = {
          id,
          position: pos,
          state: 'active',
          collapseTimer: 0,
        };
        this.nodes.push(node);
        this.activeNode = node;
        return { ok: true, position: pos, messageRu: 'Аномалия «Рекурсия» появилась впереди.' };
      }
    }

    return {
      ok: false,
      position: null,
      messageRu: 'Слишком тесно! Выйдите на открытую площадку для «Рекурсии».',
    };
  }

  /**
   * Direct spawn helper for deterministic tests and procedural open-space placement.
   */
  public spawnAtOpenPosition(
    id: string,
    position: THREE.Vector3,
    world: WorldGenerator
  ): boolean {
    if (this.consumedIds.has(id)) return false;
    if (!world.isOpenSpaceForAnomaly(position.x, position.y - 1.35, position.z)) {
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
   * Updates anomaly lifecycle, 2m shrinking cycle, 1-cycle permanent consumption,
   * and optional low-res 30Hz RTT recursive projection (runs ONLY when near an active anomaly).
   */
  public update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    camera: THREE.PerspectiveCamera,
    world: WorldGenerator,
    renderer?: THREE.WebGLRenderer
  ): RecursionUpdateResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));

    // Rare organic open-space discovery spawn while exploring (> 28m from spawn)
    this.autoSpawnCooldown -= clampedDt;
    if (this.autoSpawnCooldown <= 0 && this.nodes.filter((n) => n.state === 'active').length < 2) {
      this.autoSpawnCooldown = 26.0;
      const distFromOrigin = Math.hypot(playerPos.x, playerPos.z);
      if (distFromOrigin > 24.0) {
        const fwdX = -Math.sin(playerYaw);
        const fwdZ = -Math.cos(playerYaw);
        const tx = playerPos.x + fwdX * 12.5;
        const tz = playerPos.z + fwdZ * 12.5;
        const cellId = `world_rec_${Math.round(tx / 18)}_${Math.round(playerPos.y / 15)}_${Math.round(tz / 18)}`;
        if (!this.consumedIds.has(cellId) && world.isOpenSpaceForAnomaly(tx, playerPos.y, tz)) {
          this.nodes.push({
            id: cellId,
            position: new THREE.Vector3(tx, playerPos.y + 1.35, tz),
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
      const d = Math.hypot(playerPos.x - n.position.x, playerPos.z - n.position.z);
      const dy = Math.abs(playerPos.y + 1.0 - n.position.y);
      const dist3 = Math.hypot(d, dy);
      if (dist3 < nearestDist) {
        nearestDist = dist3;
        nearestActive = n;
      }
    }

    this.activeNode = nearestActive;

    // 1. Check 2.0m shrinking trigger & 1-cycle completion
    if (this.shrinkingNode && this.shrinkingNode.state !== 'active') {
      this.shrinkingNode = null;
    }

    if (!this.shrinkingNode && nearestActive && nearestDist <= TRIGGER_RADIUS) {
      this.shrinkingNode = nearestActive;
      this.cycleProgress = 0;
    }

    if (this.shrinkingNode) {
      const n = this.shrinkingNode;
      const distHoriz = Math.hypot(playerPos.x - n.position.x, playerPos.z - n.position.z);
      const distY = Math.abs(playerPos.y + 1.0 - n.position.y);
      const dist = Math.hypot(distHoriz, distY);

      if (dist > RELEASE_RADIUS) {
        // Player backed out early before completing the cycle: recover cleanly, keep anomaly intact
        this.cycleProgress = Math.max(0, this.cycleProgress - clampedDt * 1.4);
        if (this.cycleProgress <= 0.001) {
          this.shrinkingNode = null;
          this.currentScale = 1.0;
        } else {
          this.currentScale = THREE.MathUtils.lerp(1.0, MIN_SCALE, this.cycleProgress);
        }
      } else {
        // Inside 2m radius: smoothly shrink 1.0 -> 0.24 through 1 full recursion cycle
        const proximityBoost = 1.0 + (1.0 - Math.min(1, dist / TRIGGER_RADIUS)) * 0.45;
        this.cycleProgress = Math.min(1.0, this.cycleProgress + (clampedDt / SHRINK_CYCLE_SECONDS) * proximityBoost);
        const eased = this.cycleProgress * this.cycleProgress * (3 - 2 * this.cycleProgress);
        this.currentScale = THREE.MathUtils.lerp(1.0, MIN_SCALE, eased);

        if (this.cycleProgress >= 1.0) {
          // 1 full recursion cycle completed!
          // Return player seamlessly to 1.0 scale arriving from the side, trigger CRT air-collapse + vacuum pop,
          // and permanently consume this anomaly node so it NEVER reappears at this spot!
          const sideX = Math.cos(playerYaw) * 1.65;
          const sideZ = -Math.sin(playerYaw) * 1.65;
          const targetX = n.position.x + sideX;
          const targetZ = n.position.z + sideZ;
          if (world.isOpenSpaceForAnomaly(targetX, playerPos.y, targetZ)) {
            cycleReturnPos = new THREE.Vector3(targetX, playerPos.y, targetZ);
          }

          n.state = 'collapsing';
          n.collapseTimer = 0;
          collapsingNode = n;
          this.consumedIds.add(n.id);
          this.shrinkingNode = null;
          this.cycleProgress = 0;
          this.currentScale = 1.0;
          justCollapsed = true;
        }
      }
    } else {
      this.currentScale = THREE.MathUtils.lerp(this.currentScale, 1.0, Math.min(1, clampedDt * 8));
      if (Math.abs(1.0 - this.currentScale) < 0.002) this.currentScale = 1.0;
    }

    // 2. Position billboarded Recursion lens mesh & optionally render 30Hz low-res RTT perspective
    const visualNode = collapsingNode ?? nearestActive;
    if (visualNode && (collapsingNode || nearestDist <= 38.0)) {
      this.lensGroup.visible = true;
      this.lensGroup.position.copy(visualNode.position);
      this.lensGroup.quaternion.copy(camera.quaternion);
      const collapseFrac =
        visualNode.state === 'collapsing'
          ? Math.min(1, visualNode.collapseTimer / COLLAPSE_DURATION)
          : 0;
      const lensScale =
        visualNode.state === 'collapsing'
          ? THREE.MathUtils.lerp(1.0, 0.05, collapseFrac)
          : 1.0 + Math.sin(time * 2.1) * 0.04;
      this.lensGroup.scale.set(lensScale, lensScale * (1.0 - collapseFrac * 0.88), 1.0);
      this.lensMat.uniforms.uTime.value = time;
      this.lensMat.uniforms.uIntensity.value = this.shrinkingNode ? this.cycleProgress : 0.0;
      this.lensMat.uniforms.uCollapse.value = collapseFrac;
      this.ringMat.opacity = (0.24 + (this.shrinkingNode ? this.cycleProgress * 0.45 : 0)) * (1.0 - collapseFrac);

      // Active-only 256×256 30Hz RTT render when player is within 13m of an active anomaly
      if (
        renderer &&
        visualNode.state === 'active' &&
        nearestDist <= PORTAL_ACTIVE_RANGE
      ) {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : time * 1000;
        if (nowMs - this.lastPortalRenderMs >= 33) {
          this.lastPortalRenderMs = nowMs;
          const rt = this.ensurePortalRT();
          const scaleFactor = 1.0 / Math.max(MIN_SCALE, this.currentScale);
          // Outer larger recursive vantage looking back over the anomaly point
          this.scratchVec.copy(camera.position).sub(visualNode.position);
          if (this.scratchVec.lengthSq() < 0.25) {
            this.scratchVec.set(0, 1.4, 2.2);
          }
          this.portalCamera.position
            .copy(visualNode.position)
            .addScaledVector(this.scratchVec, Math.min(3.8, 1.35 * scaleFactor));
          this.portalCamera.position.y += 0.65 * (scaleFactor - 0.6);
          this.portalCamera.lookAt(visualNode.position);
          this.portalCamera.updateMatrixWorld();

          const prevTarget = renderer.getRenderTarget();
          this.lensGroup.visible = false;
          renderer.setRenderTarget(rt);
          renderer.clear();
          renderer.render(this.scene, this.portalCamera);
          renderer.setRenderTarget(prevTarget);
          this.lensGroup.visible = true;
        }
      }
    } else {
      this.lensGroup.visible = false;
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
      }
    }

    return {
      playerScale: this.currentScale,
      inRecursion: this.shrinkingNode !== null,
      anomalyCenter: this.shrinkingNode ? this.shrinkingNode.position : null,
      cycleReturnPos,
      justCollapsed,
      crtCollapse,
      nearestActiveDist: nearestDist,
    };
  }

  public dispose(): void {
    this.scene.remove(this.lensGroup);
    this.lensDisc.geometry.dispose();
    this.lensRing.geometry.dispose();
    this.lensMat.dispose();
    this.ringMat.dispose();
    this.portalRT?.dispose();
    this.portalRT = null;
  }
}
