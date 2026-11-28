import * as THREE from 'three';
import type { RecordEvent } from './RecordPlayerDirector';

/** A small physical-looking record player and its dark eye. Neither is a
 * glowing hazard marker. The object is visible only for the shared event. */
export class RecordPlayerVisuals {
  private root = new THREE.Group();
  private eye = new THREE.Group();
  private platter: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x30251b, roughness: 0.72 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x242321, roughness: 0.45, metalness: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0b0908, roughness: 0.55 });
    const iris = new THREE.MeshStandardMaterial({ color: 0x30241d, roughness: 0.32 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.20, 0.48), wood);
    base.position.y = 0.10; base.castShadow = true; base.receiveShadow = true; this.root.add(base);
    this.platter = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.025, 24), dark);
    this.platter.position.set(-0.08, 0.216, 0); this.root.add(this.platter);
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.028, 20), iris);
    this.platter.add(label);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.27), metal);
    arm.position.set(0.23, 0.24, 0.02); arm.rotation.y = -0.35; this.root.add(arm);
    const eyeBall = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), dark);
    eyeBall.scale.set(0.68, 0.43, 0.3); this.eye.add(eyeBall);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), iris);
    pupil.position.z = 0.29; pupil.scale.set(0.19, 0.26, 0.06); this.eye.add(pupil);
    this.eye.position.y = 2.7;
    this.root.add(this.eye);
    this.root.visible = false;
    scene.add(this.root);
  }
  public update(event: Readonly<RecordEvent> | null, camera: THREE.Camera, enabled = true): void {
    this.root.visible = Boolean(event && enabled);
    if (!event || !enabled) return;
    this.root.position.set(event.x, event.y, event.z);
    this.eye.lookAt(camera.position);
    this.platter.rotation.y = event.age * 3.5;
  }
  public eyePosition(event: Readonly<RecordEvent>): THREE.Vector3 {
    return new THREE.Vector3(event.x, event.y + 2.7, event.z);
  }
}

export function isLookingAtEye(camera: THREE.Camera, eye: THREE.Vector3, maxDistance = 20): boolean {
  const toEye = eye.clone().sub(camera.position);
  const distance = toEye.length();
  if (distance < 1 || distance > maxDistance) return false;
  const forward = camera.getWorldDirection(new THREE.Vector3());
  return forward.dot(toEye.divideScalar(distance)) > 0.985;
}
