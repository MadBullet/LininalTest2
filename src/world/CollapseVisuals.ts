import * as THREE from 'three';
import { CollapseArea, CollapseEvent, COLLAPSE_WARNING_SECONDS, COLLAPSE_BLOCK_SECONDS } from './MajorCollapse';
import { getTierCeilingY } from './WorldGenerator';

/** Deterministic visual debris. Gameplay damage and colliders live in the world. */
export class CollapseVisuals {
  private group = new THREE.Group();
  private fragments: THREE.InstancedMesh;
  private rubble: THREE.InstancedMesh;
  private blocker: THREE.Mesh;
  private warning: THREE.Mesh;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    const stone = new THREE.MeshStandardMaterial({ color: 0x766f62, roughness: 1 });
    const dust = new THREE.MeshBasicMaterial({ color: 0xc6aa7c, transparent: true, opacity: 0.28, depthWrite: false });
    this.fragments = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stone, 48);
    this.fragments.frustumCulled = false;
    this.group.add(this.fragments);
    this.rubble = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stone, 512);
    this.rubble.frustumCulled = false;
    this.group.add(this.rubble);
    this.warning = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 8, 24, 1, true), dust);
    this.group.add(this.warning);
    this.blocker = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.8, 2.2), stone);
    this.group.add(this.blocker);
    scene.add(this.group);
  }

  public update(event: Readonly<CollapseEvent> | null, areas: readonly CollapseArea[]): void {
    this.warning.visible = Boolean(event);
    this.blocker.visible = Boolean(event && event.age >= COLLAPSE_WARNING_SECONDS && event.age < COLLAPSE_BLOCK_SECONDS);
    if (event) {
      const ceiling = getTierCeilingY(event.tier);
      this.warning.position.set(event.x, ceiling - 4, event.z);
      const warningMaterial = this.warning.material as THREE.MeshBasicMaterial;
      warningMaterial.opacity = event.age < COLLAPSE_WARNING_SECONDS ? 0.12 + 0.11 * (0.5 + 0.5 * Math.sin(event.age * 9)) : 0.24;
      this.blocker.position.set(event.x, event.y + 0.9, event.z);
      for (let i = 0; i < 48; i++) {
        const t = Math.max(0, event.age - COLLAPSE_WARNING_SECONDS - (i % 8) * 0.08);
        const angle = i * 2.399963;
        const r = 0.3 + (i % 7) * 0.4;
        this.dummy.position.set(event.x + Math.cos(angle) * r, ceiling - (event.age < COLLAPSE_WARNING_SECONDS ? 0.3 + (i % 5) * 0.15 : 0.5 * 18 * t * t), event.z + Math.sin(angle) * r);
        this.dummy.rotation.set(i + t * 2, i * 0.5 + t, i * 0.2 + t);
        const size = event.age < COLLAPSE_WARNING_SECONDS ? 0.08 : 0.25 + (i % 4) * 0.14;
        this.dummy.scale.set(size, size * 0.8, size * 1.3);
        this.dummy.updateMatrix();
        this.fragments.setMatrixAt(i, this.dummy.matrix);
      }
      this.fragments.count = 48;
    } else this.fragments.count = 0;
    this.fragments.instanceMatrix.needsUpdate = true;

    let count = 0;
    for (const area of areas) {
      for (let level = 0; level < 3; level++) for (let i = 0; i < 14 && count < 512; i++) {
        const angle = i * 2.399963;
        const r = 1.8 + (i % 4) * 0.5;
        this.dummy.position.set(area.x + Math.cos(angle) * r, area.y - level * 30 + 0.18, area.z + Math.sin(angle) * r);
        this.dummy.rotation.set(0.1 * (i % 3), angle, 0.08 * (i % 4));
        this.dummy.scale.set(0.35 + (i % 3) * 0.2, 0.2 + (i % 2) * 0.14, 0.4 + (i % 4) * 0.11);
        this.dummy.updateMatrix();
        this.rubble.setMatrixAt(count++, this.dummy.matrix);
      }
    }
    this.rubble.count = count;
    this.rubble.instanceMatrix.needsUpdate = true;
  }
}
