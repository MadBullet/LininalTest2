import * as THREE from 'three';
import { HazardEvent, HAZARD_WARNING_SECONDS } from './AnomalyHazards';

/** World-space warning: a marked surface/rift is visible before the effect. */
export class HazardVisuals {
  private group = new THREE.Group();
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private beam: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  private motes: THREE.InstancedMesh;
  private material: THREE.MeshBasicMaterial;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 32), new THREE.MeshBasicMaterial({
      color: 0xe6b779, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.06;
    this.group.add(this.ring);
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.7, 4, 16, 1, true), new THREE.MeshBasicMaterial({
      color: 0xe6b779, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.beam.position.y = 2;
    this.group.add(this.beam);
    this.material = new THREE.MeshBasicMaterial({ color: 0xd7c8a5, transparent: true, opacity: 0.75, depthWrite: false });
    this.motes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), this.material, 28);
    this.group.add(this.motes);
    this.group.visible = false;
    scene.add(this.group);
  }

  public update(event: Readonly<HazardEvent> | null): void {
    this.group.visible = Boolean(event);
    if (!event) return;
    this.group.position.set(event.x, event.y, event.z);
    const colors = { breath: 0xb3dbdf, reverse_gravity: 0xb3a4e4, ash_flow: 0xb5a998, frozen_time: 0x94c7e2, footstep_echo: 0xe9a05a };
    const color = colors[event.kind];
    this.ring.material.color.setHex(color);
    this.beam.material.color.setHex(color);
    this.material.color.setHex(color);
    const warning = event.age < HAZARD_WARNING_SECONDS;
    this.ring.visible = event.kind !== 'frozen_time';
    this.beam.visible = event.kind !== 'frozen_time';
    this.material.opacity = event.kind === 'frozen_time' ? 0.10 : 0.75;
    const pulse = 0.65 + 0.35 * Math.sin(event.age * (warning ? 8 : 3));
    this.ring.material.opacity = warning ? 0.45 + pulse * 0.35 : 0.45;
    this.beam.material.opacity = warning ? 0.06 + pulse * 0.10 : 0.10;
    const radius = event.kind === 'footstep_echo' ? 0.56 : 2.2 + 0.15 * pulse;
    this.ring.scale.setScalar(radius);
    for (let i = 0; i < 28; i++) {
      const phase = i * 2.399963 + event.age * (event.kind === 'frozen_time' ? 0.15 : 0.7);
      const scatter = 0.5 + (i % 7) * 0.25;
      const breakAge = event.triggeredAt === undefined ? -1 : event.age - event.triggeredAt;
      const falling = event.kind === 'footstep_echo' && breakAge >= 0;
      this.dummy.position.set(
        Math.cos(phase) * scatter * (falling ? 0.7 + breakAge : 1),
        falling ? 0.4 + (i % 4) * 0.22 - breakAge * breakAge * 3.5 : 0.3 + ((i * 0.43 + event.age * 0.8) % 3),
        Math.sin(phase) * scatter * (falling ? 0.7 + breakAge : 1),
      );
      this.dummy.rotation.set(phase, phase * 0.7, phase * 0.2);
      this.dummy.scale.setScalar(falling ? Math.max(0, 1 - breakAge / 3) : 1);
      this.dummy.updateMatrix();
      this.motes.setMatrixAt(i, this.dummy.matrix);
    }
    this.motes.instanceMatrix.needsUpdate = true;
  }
}
