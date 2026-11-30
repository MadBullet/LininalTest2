import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { FlashlightBounce } from '../src/graphics/FlashlightBounce';
import type { AABBCollider } from '../src/world/WorldGenerator';

test('flashlight bounce uses the closest physical surface and turns off with the flashlight', () => {
  const scene = new THREE.Scene();
  let obstacles: AABBCollider[] = [
    { minX: -1, maxX: 1, minY: 0, topY: 3, minZ: -8, maxZ: -7, surface: 'wood' },
    { minX: -1, maxX: 1, minY: 0, topY: 3, minZ: -4, maxZ: -3, surface: 'concrete' },
  ];
  const bounce = new FlashlightBounce(scene, { queryNearbyColliders(_x, _z, out) { out.push(...obstacles); } });
  const camera = new THREE.PerspectiveCamera(); camera.position.y = 1.7; camera.updateMatrixWorld();
  const light = scene.children[0] as THREE.PointLight;
  bounce.update(0.1, camera, true);
  assert.ok(light.intensity > 0 && light.intensity <= 0.65, `soft diffuse bounce intensity ${light.intensity}`);
  // v1.2 wide diffuse standoff stays far clear of the wall surface (>= 1.15m) to eliminate center-screen hotspots
  const standoff = light.position.z - (-3);
  assert.ok(standoff >= 1.15 && standoff <= 2.40, `standoff=${standoff}`);
  assert.ok(light.decay <= 1.0 && light.distance >= 12.0, `broad soft falloff decay=${light.decay} dist=${light.distance}`);
  assert.equal(light.color.getHexString(), 'c8c6b2');
  bounce.update(0.1, camera, false); assert.equal(light.intensity, 0);
  obstacles = [];
  bounce.update(0.1, camera, true); assert.equal(light.intensity, 0);
});

test('bounce stays on the camera side of a struck face and varies by surface and angle', () => {
  const scene = new THREE.Scene();
  let c: AABBCollider = {minX: -5, maxX: 5, minY: -0.5, topY: 0, minZ: -20, maxZ: 0, surface: 'wood'};
  const bounce = new FlashlightBounce(scene, {queryNearbyColliders(_x,_z,out) {out.push(c)}});
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 2, 0);
  camera.rotation.x = -Math.PI / 2; camera.updateMatrixWorld();
  bounce.update(0.1,camera,true);
  const light=scene.children[0] as THREE.PointLight;
  assert.ok(light.position.y >= 1.15 && light.position.y <= 2.40, `camera-side diffuse standoff y=${light.position.y}`);
  assert.equal(light.color.getHexString(), 'cfa878');
  const direct=light.intensity;
  camera.rotation.x=-Math.PI/4;camera.updateMatrixWorld();bounce.update(0.1,camera,true);
  assert.ok(light.intensity>0 && light.intensity<direct);
  c={minX:-1,maxX:1,minY:1,topY:3,minZ:-1,maxZ:1,surface:'concrete'};
  bounce.update(0.1,camera,true);assert.equal(light.intensity,0);
});
