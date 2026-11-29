import * as THREE from 'three';

export const SPRINGBOARD_ANIMATION_DURATION = 0.44;

/** Camera-only procedural impulse for upward and forward springboards.
 * Intentionally renders no first-person body or limb meshes (the game has no
 * first-person body model; external body animations live in CharacterModel for co-op). */
export class SpringboardView {
  public readonly root = new THREE.Group();
  private elapsed = SPRINGBOARD_ANIMATION_DURATION;
  private active = false;
  private mode: 'up' | 'forward' = 'up';

  public pitchOffset = 0;
  public rollOffset = 0;
  public dipOffset = 0;

  constructor(camera: THREE.PerspectiveCamera, scene: THREE.Scene) {
    if (!camera.parent) scene.add(camera);
    this.root.visible = false;
    camera.add(this.root);
  }

  public isActive(): boolean {
    return this.active;
  }

  public play(mode: 'up' | 'forward' = 'up'): void {
    this.mode = mode;
    this.elapsed = 0;
    this.active = true;
    this.root.visible = false;
    this.sample();
  }

  public update(dt: number): void {
    if (!this.active) return;
    this.elapsed = Math.min(SPRINGBOARD_ANIMATION_DURATION, this.elapsed + Math.max(0, dt));
    if (this.elapsed >= SPRINGBOARD_ANIMATION_DURATION) {
      this.cancel();
    } else {
      this.sample();
    }
  }

  public cancel(): void {
    this.elapsed = SPRINGBOARD_ANIMATION_DURATION;
    this.active = false;
    this.root.visible = false;
    this.pitchOffset = 0;
    this.rollOffset = 0;
    this.dipOffset = 0;
  }

  private sample(): void {
    const t = this.elapsed / SPRINGBOARD_ANIMATION_DURATION;
    const envelope = Math.sin(Math.PI * t) * Math.pow(1 - t, 0.55);
    if (this.mode === 'forward') {
      // Snappy forward vault surge: subtle forward dip then level-out.
      this.pitchOffset = -0.055 * envelope;
      this.rollOffset = 0.032 * Math.sin(Math.PI * t);
      this.dipOffset = 0.05 * Math.sin(Math.min(1, t * 2.2) * Math.PI);
    } else {
      // Catalyst upward springboard: crisp upward lift impulse.
      this.pitchOffset = 0.075 * envelope;
      this.rollOffset = -0.024 * Math.sin(Math.PI * t);
      this.dipOffset = -0.04 * envelope;
    }
  }
}
