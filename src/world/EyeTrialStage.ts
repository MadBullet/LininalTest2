import * as THREE from 'three';
import type { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { AABBCollider } from './WorldGenerator';

export interface TrialPlatform { x: number; y: number; z: number; width: number; depth: number; }

/** A bounded, per-player obstacle course. Its coordinates are deliberately far
 * from ordinary exploration; its colliders must be selected only during the
 * trial, not injected into the shared library world. */
export class EyeTrialStage {
  public readonly group = new THREE.Group();
  public readonly platforms: TrialPlatform[] = [];
  public readonly colliders: AABBCollider[] = [];
  public readonly spawn: THREE.Vector3;
  public readonly finish: THREE.Vector3;
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly material: THREE.MeshStandardMaterial;
  private readonly eyeGeometry = new THREE.SphereGeometry(1, 32, 20);
  private readonly eyeMaterial = new THREE.MeshStandardMaterial({ color: 0x10100e, roughness: 0.52 });
  private readonly irisGeometry = new THREE.SphereGeometry(1, 24, 16);
  private readonly irisMaterial = new THREE.MeshStandardMaterial({ color: 0x352b24, roughness: 0.35 });

  constructor(textures: LibraryTextureSet, originX = 0, originY = 0, originZ = 0) {
    this.material = new THREE.MeshStandardMaterial({ map: textures.shelfMap, roughness: 0.88, color: 0x66513e });
    // Staggered centres create changes of direction, rather than a straight
    // bridge. Each successive gap is at least one metre wide and jumpable.
    const lanes = [0, 0, 1, 2, 2, 1, 0, -1, -2, -2, -1, 0, 1, 2, 2, 1, 0, -1, 0];
    for (let i = 0; i < lanes.length; i++) {
      const p: TrialPlatform = {
        x: originX + lanes[i] * 1.4,
        y: originY + (i === 0 ? 0 : Math.sin(i * 0.65) * 0.45),
        z: originZ - i * 4.6,
        width: i === 0 || i === lanes.length - 1 ? 4.8 : 3.4,
        depth: i === 0 || i === lanes.length - 1 ? 4.8 : 3.4,
      };
      this.platforms.push(p);
      this.colliders.push({ minX: p.x - p.width / 2, maxX: p.x + p.width / 2,
        minZ: p.z - p.depth / 2, maxZ: p.z + p.depth / 2,
        minY: p.y - 3.5, topY: p.y, surface: 'wood' });
      const block = new THREE.Mesh(this.geometry, this.material);
      block.position.set(p.x, p.y - 1.75, p.z);
      block.scale.set(p.width, 3.5, p.depth);
      block.castShadow = true; block.receiveShadow = true;
      this.group.add(block);
    }
    // Towering, stretched shelf silhouettes enclose the course laterally.
    // Their collision bounds match their visible shapes.
    for (let i = 0; i < 9; i++) for (const side of [-1, 1]) {
      const x = originX + side * 11, z = originZ - i * 10;
      const block = new THREE.Mesh(this.geometry, this.material);
      block.position.set(x, originY + 8, z);
      block.scale.set(2.6, 24, 2.6);
      block.castShadow = true; block.receiveShadow = true;
      this.group.add(block);
      this.colliders.push({ minX: x - 1.3, maxX: x + 1.3, minZ: z - 1.3, maxZ: z + 1.3,
        minY: originY - 4, topY: originY + 20, surface: 'wood' });
    }
    this.spawn = new THREE.Vector3(this.platforms[0].x, this.platforms[0].y, this.platforms[0].z);
    const end = this.platforms[this.platforms.length - 1];
    this.finish = new THREE.Vector3(end.x, end.y, end.z);

    // The eye is a scene object in the trial, not the gaze-triggering NPC.
    const eye = new THREE.Mesh(this.eyeGeometry, this.eyeMaterial);
    eye.position.set(originX, originY + 19, originZ - 40);
    eye.scale.set(8.5, 5, 3);
    this.group.add(eye);
    const iris = new THREE.Mesh(this.irisGeometry, this.irisMaterial);
    iris.position.set(originX, originY + 18, originZ - 36.9);
    iris.scale.set(2.0, 2.7, 0.65);
    this.group.add(iris);
    // Local illumination remains available at the isolated course coordinates.
    const light = new THREE.HemisphereLight(0x8a7767, 0x171319, 0.85);
    this.group.add(light);
  }

  public queryColliders(x: number, z: number, out: AABBCollider[], radius = 2.8): void {
    out.length = 0;
    for (const c of this.colliders) if (x + radius >= c.minX && x - radius <= c.maxX &&
        z + radius >= c.minZ && z - radius <= c.maxZ) out.push(c);
  }

  public reachedFinish(x: number, y: number, z: number): boolean {
    const end = this.platforms[this.platforms.length - 1];
    return Math.abs(x - end.x) < end.width * 0.4 && Math.abs(z - end.z) < end.depth * 0.4 &&
      Math.abs(y - end.y) < 1.2;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.geometry.dispose(); this.material.dispose();
    this.eyeGeometry.dispose(); this.eyeMaterial.dispose();
    this.irisGeometry.dispose(); this.irisMaterial.dispose();
  }
}
