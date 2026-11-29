import * as THREE from 'three';

export const SPRINGBOARD_ANIMATION_DURATION = 0.46;
const FIRST_PERSON_LAYER = 1;

/** Short procedural first-person takeoff, not original Mirror's Edge assets.
 * It is rendered only by the player camera, never into reflection probes or
 * shadow maps. It doesn't move the camera, collision body, or flashlight. */
export class SpringboardView {
  private readonly root = new THREE.Group();
  private readonly shin: THREE.Mesh;
  private readonly boot: THREE.Group;
  private readonly sleeves: THREE.Mesh[] = [];
  private readonly gloves: THREE.Group[] = [];
  private elapsed = SPRINGBOARD_ANIMATION_DURATION;
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly direction = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera, scene: THREE.Scene) {
    if (!camera.parent) scene.add(camera);
    camera.layers.enable(FIRST_PERSON_LAYER);
    this.root.visible = false;
    camera.add(this.root);

    const material = (color: number, emissive: number) => new THREE.MeshStandardMaterial({
      color, emissive, emissiveIntensity: 0.25, roughness: 0.95,
      depthTest: false, depthWrite: false, fog: false,
    });
    const pants = material(0x48433d, 0x353029);
    const leather = material(0x27231f, 0x241b15);
    const sole = material(0x191716, 0x17130f);
    const cloth = material(0x454039, 0x302a22);
    const glove = material(0x655d50, 0x312a22);
    const mesh = (geometry: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.root) => {
      const part = new THREE.Mesh(geometry, mat);
      part.layers.set(FIRST_PERSON_LAYER);
      part.frustumCulled = false;
      part.renderOrder = 1000;
      parent.add(part);
      return part;
    };

    this.shin = mesh(new THREE.CylinderGeometry(0.105, 0.13, 1, 9), pants);
    this.boot = new THREE.Group();
    this.root.add(this.boot);
    const shoe = mesh(new THREE.SphereGeometry(1, 16, 10), leather, this.boot);
    shoe.scale.set(0.105, 0.08, 0.20);
    shoe.position.z = -0.07;
    const shoeSole = mesh(new THREE.SphereGeometry(1, 16, 8), sole, this.boot);
    shoeSole.scale.set(0.11, 0.025, 0.20);
    shoeSole.position.set(0, -0.066, -0.07);
    for (let i = 0; i < 2; i++) {
      this.sleeves.push(mesh(new THREE.CylinderGeometry(0.082, 0.105, 1, 12), cloth));
      const hand = new THREE.Group();
      this.root.add(hand);
      const palm = mesh(new THREE.SphereGeometry(1, 12, 8), glove, hand);
      palm.scale.set(0.068, 0.032, 0.090);
      for (let f = 0; f < 4; f++) {
        const finger = mesh(new THREE.CapsuleGeometry(0.014, 0.055, 4, 6), glove, hand);
        finger.position.set((f - 1.5) * 0.029, 0, -0.11 - (f === 1 || f === 2 ? 0.01 : 0));
        finger.rotation.x = Math.PI / 2;
      }
      const thumb = mesh(new THREE.CapsuleGeometry(0.019, 0.052, 4, 6), glove, hand);
      thumb.position.set((i === 0 ? 1 : -1) * 0.075, -0.005, -0.025);
      thumb.rotation.set(Math.PI / 2, 0, (i === 0 ? 1 : -1) * 0.65);
      this.gloves.push(hand);
    }
  }

  private segment(mesh: THREE.Mesh, start: THREE.Vector3, end: THREE.Vector3): void {
    this.direction.subVectors(end, start);
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.scale.set(1, this.direction.length(), 1);
    mesh.quaternion.setFromUnitVectors(this.up, this.direction.normalize());
  }

  public play(): void {
    this.elapsed = 0;
    this.root.visible = true;
    this.pose();
  }

  public update(dt: number): void {
    if (!this.root.visible) return;
    this.elapsed = Math.min(SPRINGBOARD_ANIMATION_DURATION, this.elapsed + Math.max(0, dt));
    if (this.elapsed >= SPRINGBOARD_ANIMATION_DURATION) this.cancel();
    else this.pose();
  }

  public cancel(): void {
    this.elapsed = SPRINGBOARD_ANIMATION_DURATION;
    this.root.visible = false;
  }

  private pose(): void {
    const t = this.elapsed / SPRINGBOARD_ANIMATION_DURATION;
    // A short foot plant, an explosive push and then a return out of view.
    const reach = Math.pow(Math.sin(Math.PI * t), 0.72);
    const ankle = new THREE.Vector3(0.22, -0.99 + 0.62 * reach, -0.65 - 0.38 * reach);
    const knee = new THREE.Vector3(0.26, -1.08 + 0.18 * reach, -0.54 - 0.10 * reach);
    this.segment(this.shin, knee, ankle);
    this.boot.position.copy(ankle);
    this.boot.rotation.x = -0.2 + 0.4 * reach;
    this.boot.rotation.z = -0.1 * reach;

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const shoulder = new THREE.Vector3(side * 0.64, -0.92, -0.48);
      const hand = new THREE.Vector3(side * (0.45 - 0.07 * reach), -0.91 + 0.39 * reach, -0.75 - 0.18 * reach);
      this.segment(this.sleeves[i], shoulder, hand);
      this.gloves[i].position.copy(hand);
      this.gloves[i].rotation.set(-0.2 * reach, side * 0.2, -side * 0.18);
    }
  }
}
