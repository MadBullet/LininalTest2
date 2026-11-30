import * as THREE from 'three';
import type { AABBCollider } from '../world/WorldGenerator';

/** A restrained single-bounce approximation, not global illumination. A ray
 * against the same physical boxes as the player finds the nearest lit
 * surface. A small warm light on its near side suggests diffuse reflection.
 * It does not cast shadows and can leak through thin geometry. */
export class FlashlightBounce {
  // Broad, gentle indirect fill (low decay & diffuse standoff) so the bounce
  // warms surrounding walls/shelves without stamping a bright hotspot blob at
  // the center of the flashlight beam.
  private readonly light = new THREE.PointLight(0xe7c9a2, 0, 9.5, 1.15);
  private readonly direction = new THREE.Vector3();
  private readonly hit = new THREE.Vector3();
  private readonly candidate = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly bestNormal = new THREE.Vector3();
  private readonly midpoint = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly box = new THREE.Box3();
  private readonly colliders: AABBCollider[] = [];
  private timer = 0;

  constructor(
    scene: THREE.Scene,
    private readonly world: {
      queryNearbyColliders(x: number, z: number, out: AABBCollider[], radius: number, minY?: number, maxY?: number): void;
    }
  ) {
    scene.add(this.light);
  }

  public update(dt: number, camera: THREE.Camera, enabled: boolean): void {
    if (!enabled) { this.light.intensity = 0; this.timer = 0; return; }
    this.timer -= Math.max(0, Math.min(dt, 0.1));
    if (this.timer > 0) return;
    this.timer = 0.08;
    camera.getWorldDirection(this.direction);
    this.ray.set(camera.position, this.direction);
    const maxDistance = 18;
    this.midpoint.copy(camera.position).addScaledVector(this.direction, maxDistance / 2);
    const rayEndY = camera.position.y + this.direction.y * maxDistance;
    const minY = Math.min(camera.position.y, rayEndY) - 0.5;
    const maxY = Math.max(camera.position.y, rayEndY) + 0.5;
    this.colliders.length = 0;
    this.world.queryNearbyColliders(this.midpoint.x, this.midpoint.z, this.colliders, maxDistance / 2 + 2, minY, maxY);
    let nearest = maxDistance;
    let bestSurface: AABBCollider['surface'] = 'wood';
    for (const c of this.colliders) {
      this.box.min.set(c.minX, c.minY, c.minZ);
      this.box.max.set(c.maxX, c.topY, c.maxZ);
      // A camera inside a physical box must not create a bounce on its far side.
      if (this.box.containsPoint(camera.position)) continue;
      const hit = this.ray.intersectBox(this.box, this.candidate);
      if (!hit) continue;
      const distance = hit.distanceTo(camera.position);
      if (distance < 0.12 || distance >= nearest) continue;
      let faceDistance = Math.abs(hit.x - c.minX);
      this.normal.set(-1, 0, 0);
      let d = Math.abs(hit.x - c.maxX);
      if (d < faceDistance) { faceDistance = d; this.normal.set(1, 0, 0); }
      d = Math.abs(hit.y - c.minY);
      if (d < faceDistance) { faceDistance = d; this.normal.set(0, -1, 0); }
      d = Math.abs(hit.y - c.topY);
      if (d < faceDistance) { faceDistance = d; this.normal.set(0, 1, 0); }
      d = Math.abs(hit.z - c.minZ);
      if (d < faceDistance) { faceDistance = d; this.normal.set(0, 0, -1); }
      d = Math.abs(hit.z - c.maxZ);
      if (d < faceDistance) this.normal.set(0, 0, 1);
      if (this.normal.dot(this.direction) >= 0) continue;
      nearest = distance;
      bestSurface = c.surface;
      this.hit.copy(hit);
      this.bestNormal.copy(this.normal);
    }
    if (nearest === maxDistance) { this.light.intensity = 0; return; }
    // Keep a generous diffuse standoff on the camera side of the struck face
    // so inverse-distance falloff never creates a bright center clump on the wall.
    const standoff = Math.min(1.25, Math.max(0.55, nearest * 0.35), Math.max(0.2, nearest - 0.12));
    this.light.position.copy(this.hit).addScaledVector(this.bestNormal, standoff);
    this.light.color.set(bestSurface === 'concrete' ? '#c8c6b2' : '#cfa878');
    const incidence = Math.max(0.14, -this.bestNormal.dot(this.direction));
    this.light.intensity = 0.55 * incidence * Math.max(0.18, 1 - nearest / maxDistance);
  }
}
