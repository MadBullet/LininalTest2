import * as THREE from 'three';
import { CollapseArea, CollapseEvent, COLLAPSE_AREA_RADIUS, COLLAPSE_WARNING_SECONDS, COLLAPSE_BLOCK_SECONDS } from './MajorCollapse';
import { getTierCeilingY, TIER_STRIDE } from './WorldGenerator';
import { LibraryTextureSet } from '../graphics/ProceduralTextures';

/** Textured, irregular falling masonry and persistent rubble; collision is owned by the world. */
export class CollapseVisuals {
  private group = new THREE.Group();
  private fragments: THREE.InstancedMesh;
  private rubble: THREE.InstancedMesh;
  private blockade: THREE.InstancedMesh;
  private dust: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, textures: LibraryTextureSet) {
    const stone = new THREE.MeshStandardMaterial({ map: textures.concreteMap, normalMap: textures.concreteNormal,
      color: 0x989184, roughness: 1 });
    const geometry = new THREE.DodecahedronGeometry(1, 0);
    const dustMat = new THREE.MeshBasicMaterial({ color: 0x9d907c, transparent: true, opacity: 0.08, depthWrite: false });
    this.fragments = new THREE.InstancedMesh(geometry, stone, 64);
    this.rubble = new THREE.InstancedMesh(geometry, stone, 768);
    this.blockade = new THREE.InstancedMesh(geometry, stone, 18);
    this.dust = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), dustMat, 28);
    for (const mesh of [this.fragments, this.rubble, this.blockade, this.dust]) {
      mesh.frustumCulled = false;
      if (mesh !== this.dust) { mesh.castShadow = true; mesh.receiveShadow = true; }
      this.group.add(mesh);
    }
    scene.add(this.group);
  }

  public update(event: Readonly<CollapseEvent> | null, areas: readonly CollapseArea[]): void {
    if (event) {
      const ceiling = event.sourceY ?? getTierCeilingY(event.tier);
      const warning = event.age < COLLAPSE_WARNING_SECONDS;
      for (let i = 0; i < 64; i++) {
        const t = Math.max(0, event.age - COLLAPSE_WARNING_SECONDS - (i % 8) * 0.08);
        const angle = i * 2.399963;
        const r = 0.3 + (i % 12) / 12 * COLLAPSE_AREA_RADIUS * 0.9;
        this.dummy.position.set(event.x + Math.cos(angle) * r,
          ceiling - (warning ? 0.2 + (i % 5) * 0.12 : Math.min(90, 9 * t * t)), event.z + Math.sin(angle) * r);
        this.dummy.rotation.set(i + t * 1.4, i * 0.5 + t, i * 0.2 + t);
        const size = warning ? 0.045 : 0.18 + (i % 4) * 0.14;
        this.dummy.scale.set(size * 1.5, size * 0.7, size);
        this.dummy.updateMatrix();
        this.fragments.setMatrixAt(i, this.dummy.matrix);
      }
      this.fragments.count = 64;
      for (let i = 0; i < 28; i++) {
        const phase = i * 2.399963 + event.age * 0.15;
        const r = (i % 7) / 7 * COLLAPSE_AREA_RADIUS;
        this.dummy.position.set(event.x + Math.cos(phase) * r,
          warning ? ceiling - 0.3 - (i % 5) * 0.22 : event.y + 0.5 + (i % 6) * 0.6,
          event.z + Math.sin(phase) * r);
        this.dummy.rotation.set(0, 0, 0);
        const size = warning ? 0.14 + (i % 3) * 0.08 : 0.65 + (i % 4) * 0.22;
        this.dummy.scale.set(size, size * 0.65, size);
        this.dummy.updateMatrix();
        this.dust.setMatrixAt(i, this.dummy.matrix);
      }
      this.dust.count = 28;
      const blocked = event.age >= COLLAPSE_WARNING_SECONDS && event.age < COLLAPSE_BLOCK_SECONDS;
      this.blockade.count = blocked ? 18 : 0;
      if (blocked) for (let i = 0; i < 18; i++) {
        const column = i % 6, row = Math.floor(i / 6);
        this.dummy.position.set(event.x - 4.2 + column * 1.68, event.y + 0.35 + row * 0.78, event.z + ((i * 7) % 3 - 1) * 0.65);
        this.dummy.rotation.set(i * 0.53, i * 0.91, i * 0.37);
        this.dummy.scale.set(0.92, 0.65, 0.86);
        this.dummy.updateMatrix();
        this.blockade.setMatrixAt(i, this.dummy.matrix);
      }
    } else {
      this.fragments.count = 0; this.dust.count = 0; this.blockade.count = 0;
    }
    this.fragments.instanceMatrix.needsUpdate = true;
    this.blockade.instanceMatrix.needsUpdate = true;
    this.dust.instanceMatrix.needsUpdate = true;

    let count = 0;
    for (const area of areas) for (let level = 0; level < 3; level++) for (let i = 0; i < 36 && count < 768; i++) {
      const angle = i * 2.399963;
      const r = 1.4 + (i % 8) / 8 * COLLAPSE_AREA_RADIUS;
      this.dummy.position.set(area.x + Math.cos(angle) * r, area.y - level * TIER_STRIDE + 0.10, area.z + Math.sin(angle) * r);
      this.dummy.rotation.set(0.1 * (i % 3), angle, 0.08 * (i % 4));
      this.dummy.scale.set(0.25 + (i % 3) * 0.14, 0.12 + (i % 2) * 0.08, 0.28 + (i % 4) * 0.1);
      this.dummy.updateMatrix();
      this.rubble.setMatrixAt(count++, this.dummy.matrix);
    }
    this.rubble.count = count;
    this.rubble.instanceMatrix.needsUpdate = true;
  }
}
