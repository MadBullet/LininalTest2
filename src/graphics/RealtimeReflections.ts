import * as THREE from 'three';

export const PROBE_ENVIRONMENT_INTENSITY = 0.20;
const FACE_CAPTURE_INTERVAL = 0.20;
const IDLE_REFRESH_INTERVAL = 2.40;
const MOVE_TRIGGER_DIST_SQ = 1.8 * 1.8;

/** Amortized local environment capture, not hardware RT or screen-space
 * reflection. The visible probe is never written while it is in use: a second
 * cube is filled face-by-face and published only when all six faces are ready. */
export class RealtimeReflections {
  private readonly targets = [0, 1].map(() => new THREE.WebGLCubeRenderTarget(64, {
    type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter,
  }));
  private readonly probe = new THREE.CubeCamera(0.3, 95, this.targets[0]);
  private captureIndex = 0;
  private activeIndex: number | null = null;
  private face = 0;
  private remaining = 0;
  private idleRemaining = 0;
  private enabled = true;
  private readonly capturePosition = new THREE.Vector3();
  private readonly publishedPosition = new THREE.Vector3();
  private readonly originalEnvironment: THREE.Texture | null;
  private readonly originalIntensity: number;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    this.originalEnvironment = scene.environment;
    this.originalIntensity = scene.environmentIntensity;
    this.probe.coordinateSystem = renderer.coordinateSystem;
    this.probe.updateCoordinateSystem();
  }

  private ownsEnvironment(): boolean {
    return this.targets.some(target => this.scene.environment === target.texture);
  }

  public setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.face = 0;
    this.remaining = 0;
    this.idleRemaining = 0;
    if (!enabled && this.ownsEnvironment()) {
      this.scene.environment = this.originalEnvironment;
      this.scene.environmentIntensity = this.originalIntensity;
    } else if (enabled && this.activeIndex !== null) {
      this.scene.environment = this.targets[this.activeIndex].texture;
      this.scene.environmentIntensity = PROBE_ENVIRONMENT_INTENSITY;
    }
  }

  public update(dt: number, position: THREE.Vector3, enabled: boolean): void {
    if (!this.enabled || !enabled || !Number.isFinite(dt) || dt < 0) return;
    const step = Math.min(dt, 0.1);

    // When a full cubemap is already active and we are between cycles (face === 0),
    // pause redundant CubeCamera + PMREM refreshes while stationary; resume immediately
    // once the camera moves >= 1.8m or after a 2.4s lighting refresh interval.
    if (this.activeIndex !== null && this.face === 0) {
      if (position.distanceToSquared(this.publishedPosition) >= MOVE_TRIGGER_DIST_SQ) {
        this.idleRemaining = 0;
        this.remaining = 0;
      } else {
        this.idleRemaining -= step;
        if (this.idleRemaining > 0) return;
        this.remaining = 0;
      }
    } else {
      this.remaining -= step;
      if (this.remaining > 0) return;
    }
    this.remaining = FACE_CAPTURE_INTERVAL;

    // A teleport or fast relocation must not combine old and new locations in
    // a single reflection. Restart without exposing the incomplete cube.
    if (this.face > 0 && position.distanceToSquared(this.capturePosition) > 144) this.face = 0;
    if (this.face === 0) {
      this.capturePosition.copy(position);
      this.probe.position.copy(position);
      this.probe.updateMatrixWorld();
    }
    const target = this.targets[this.captureIndex];
    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousMip = renderer.getActiveMipmapLevel();
    const previousEnvironment = this.scene.environment;
    const previousXR = renderer.xr.enabled;
    const previousShadows = renderer.shadowMap.autoUpdate;
    try {
      // No environment feedback, and reuse the main frame's shadow map.
      this.scene.environment = null;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(target, this.face);
      renderer.render(this.scene, this.probe.children[this.face] as THREE.PerspectiveCamera);
    } finally {
      renderer.setRenderTarget(previousTarget, previousFace, previousMip);
      renderer.xr.enabled = previousXR;
      renderer.shadowMap.autoUpdate = previousShadows;
      this.scene.environment = previousEnvironment;
    }
    this.face++;
    if (this.face === 6) {
      this.face = 0;
      this.idleRemaining = IDLE_REFRESH_INTERVAL;
      this.publishedPosition.copy(this.capturePosition);
      target.texture.needsPMREMUpdate = true;
      this.activeIndex = this.captureIndex;
      this.captureIndex = 1 - this.captureIndex;
      this.scene.environment = target.texture;
      this.scene.environmentIntensity = PROBE_ENVIRONMENT_INTENSITY;
    }
  }

  public dispose(): void {
    if (this.ownsEnvironment()) {
      this.scene.environment = this.originalEnvironment;
      this.scene.environmentIntensity = this.originalIntensity;
    }
    for (const target of this.targets) target.dispose();
  }
}
