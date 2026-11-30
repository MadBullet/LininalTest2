import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { CollapseScheduler } from '../src/world/CollapseScheduler';
import { FallingShelfPhysics } from '../src/world/FallingShelfPhysics';
import { startLocalCoopHost } from '../src/coop/HostLaunch';
import { WorldGenerator, GRID_PITCH } from '../src/world/WorldGenerator';
import { hash2i } from '../src/utils/noise';

test('long survival triggers once and events respect the five-minute cooldown', () => {
  const scheduler = new CollapseScheduler(() => 0);
  assert.equal(scheduler.advance(479), false);
  assert.equal(scheduler.advance(1), true);
  assert.equal(scheduler.advance(299), false);
  assert.equal(scheduler.advance(1), false);
  assert.equal(scheduler.advance(299), false);
  assert.equal(scheduler.advance(1), true);
});

test('a death resets the survival streak but not the regular event timer', () => {
  const scheduler = new CollapseScheduler(() => 0);
  assert.equal(scheduler.advance(400), false);
  scheduler.recordDeath();
  assert.equal(scheduler.advance(199), false);
  assert.equal(scheduler.advance(1), true);
  assert.equal(scheduler.advance(279), false);
  assert.equal(scheduler.advance(20), false); // survival is due but cooldown remains
  assert.equal(scheduler.advance(1), true);
});

test('collapse clock survives JSON transfer and host migration without resetting cooldown', () => {
  const host = new CollapseScheduler(() => 0);
  host.advance(480);
  host.recordDeath();
  host.advance(200);
  const snapshot = JSON.parse(JSON.stringify(host.snapshot()));
  const successor = new CollapseScheduler(() => 0);
  assert.equal(successor.restore(snapshot), true);
  assert.equal(successor.advance(99), false);
  assert.equal(successor.advance(1), false);
  assert.equal(successor.advance(300), true);
});

test('collapse clock rejects invalid snapshots without partially mutating state', () => {
  const clock = new CollapseScheduler(() => 0);
  const before = clock.snapshot();
  assert.equal(clock.restore({ ...before, elapsed: 10, lastDeath: 11 }), false);
  assert.equal(clock.restore({ ...before, nextScheduled: Infinity }), false);
  assert.equal(clock.restore({ ...before, lastCollapse: undefined }), false);
  assert.deepEqual(clock.snapshot(), before);
  assert.equal(clock.restore(JSON.parse(JSON.stringify(before))), true);
});

test('invalid frame deltas do not advance the scheduler', () => {
  const scheduler = new CollapseScheduler(() => 1);
  assert.equal(scheduler.advance(NaN), false);
  assert.equal(scheduler.advance(-500), false);
  assert.equal(scheduler.advance(Infinity), false);
  assert.equal(scheduler.advance(479), false);
  assert.equal(scheduler.advance(1), true);
});

test('a shelf rotates physically and lands on a static surface without a fixed angle', () => {
  const shelf = new FallingShelfPhysics({ center: { x: 0, y: 3.01, z: 0 }, width: 1, height: 6, depth: 1 });
  shelf.setStaticBoxes([{ minX: -50, maxX: 50, minY: -1, maxY: 0, minZ: -50, maxZ: 50 }]);
  shelf.release(1, 0, 3);
  for (let i = 0; i < 1200; i++) shelf.step(1 / 120);
  const q = shelf.getQuaternion();
  // A body lying on the floor has rotated roughly 90 degrees, beyond the old 33–53° animation.
  assert.ok(Math.abs(q.z) > 0.55, `rotation was ${q.z}`);
  assert.ok(shelf.getPosition().y < 1.5, `height was ${shelf.getPosition().y}`);
});

test('a moving shelf snapshot restores position, orientation and motion for a new authority', () => {
  const options = { center: { x: 0, y: 3, z: 0 }, width: 1, height: 6, depth: 1 };
  const host = new FallingShelfPhysics(options);
  host.release(1, 0);
  for (let i = 0; i < 50; i++) host.step(1 / 120);
  const state = JSON.parse(JSON.stringify(host.snapshot()));
  const successor = new FallingShelfPhysics(options);
  assert.equal(successor.restore(state), true);
  assert.deepEqual(successor.snapshot(), state);
  for (let i = 0; i < 50; i++) { host.step(1 / 120); successor.step(1 / 120); }
  assert.ok(host.getPosition().distanceTo(successor.getPosition()) < 1e-7);
});

test('invalid physical snapshots cannot mutate a shelf', () => {
  const shelf = new FallingShelfPhysics({ center: { x: 0, y: 3, z: 0 }, width: 1, height: 6, depth: 1 });
  const original = shelf.snapshot();
  assert.equal(shelf.restore({ ...original, rotation: [0, 0, 0, 0] }), false);
  assert.equal(shelf.restore({ ...original, position: [Infinity, 0, 0] }), false);
  assert.equal(shelf.restore({ ...original, sleeping: true }), false);
  assert.deepEqual(shelf.snapshot(), original);
});

test('a shelf falls freely through an open void and retains a moving collision shape', () => {
  const shelf = new FallingShelfPhysics({ center: { x: 0, y: 3, z: 0 }, width: 1, height: 6, depth: 1 });
  shelf.release(1, 0);
  for (let i = 0; i < 120; i++) shelf.step(1 / 120);
  const p = shelf.getPosition();
  assert.ok(p.y < 0);
  assert.ok(shelf.getVelocity().y < -5);
  const contact = shelf.contactSphere({ x: p.x, y: p.y, z: p.z }, 0.3);
  assert.ok(contact && contact.penetration > 0);
  assert.ok(contact.velocity.y < -5);
  assert.equal(shelf.contactSphere({ x: p.x + 50, y: p.y, z: p.z }, 0.3), null);
});

test('world replaces only the selected shelf with moving collision sections', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  let collider: any;
  let chunk: any;
  for (const candidate of world.chunks.values()) {
    if (candidate.tier !== 0) continue;
    const found = candidate.colliders.find((c: any) => c.canTip);
    if (found) { collider = found; chunk = candidate; break; }
  }
  assert.ok(collider);
  const neighbour = chunk.colliders.find((c: any) => c !== collider && !c.canTip);
  assert.ok(neighbour);
  const neighbourTop = neighbour.topY;
  assert.equal(world.tryTriggerShelfTip(collider, true), true);
  assert.equal(world.tippedShelves.size, 1);
  const x = (collider.minX + collider.maxX) / 2;
  const z = (collider.minZ + collider.maxZ) / 2;
  const found: any[] = [];
  world.queryNearbyColliders(x, z, found, 3);
  assert.equal(found.includes(collider), false);
  assert.ok(found.some(c => c.dynamicShelf));
  world.updateTippingShelves(0.42);
  for (let i = 0; i < 90; i++) world.updateTippingShelves(1 / 60);
  assert.equal(world.tippedShelves.size, 1);
  assert.equal(neighbour.topY, neighbourTop);
  const shelf = world.tippedShelves.get(collider.cellKey);
  assert.ok(Math.abs(shelf.physics.getQuaternion().z) > 0.001 || Math.abs(shelf.physics.getQuaternion().x) > 0.001);
  world.clearTippedShelves();
});

test('a resting rigid body remains settled, unlike a falling shelf', () => {
  const shelf = new FallingShelfPhysics({ center: { x: 0, y: 3.01, z: 0 }, width: 1, height: 6, depth: 1 });
  shelf.setStaticBoxes([{ minX: -50, maxX: 50, minY: -1, maxY: 0, minZ: -50, maxZ: 50 }]);
  shelf.release(1, 0, 3);
  for (let i = 0; i < 60 * 50; i++) shelf.step(1 / 60);
  assert.ok(shelf.getStoppedSeconds() >= 30, `stopped for ${shelf.getStoppedSeconds()}`);
});

test('a fixed neighbouring wall stops a falling shelf without itself becoming dynamic', () => {
  const shelf = new FallingShelfPhysics({ center: { x: 0, y: 3.01, z: 0 }, width: 1, height: 6, depth: 1 });
  const wall = { minX: 2, maxX: 3, minY: 0, maxY: 5, minZ: -4, maxZ: 4 };
  shelf.setStaticBoxes([{ minX: -50, maxX: 50, minY: -1, maxY: 0, minZ: -50, maxZ: 50 }, wall]);
  shelf.release(1, 0, 3);
  for (let i = 0; i < 1200; i++) shelf.step(1 / 120);
  assert.ok(shelf.getPosition().x < wall.minX);
  assert.deepEqual(wall, { minX: 2, maxX: 3, minY: 0, maxY: 5, minZ: -4, maxZ: 4 });
});

test('standalone hosting is opt-in and uses only a recognized local launcher response', async () => {
  let calls = 0;
  const mock: typeof fetch = async (_input, init) => {
    calls++;
    assert.equal(init?.method, 'POST');
    assert.equal((init?.headers as Record<string, string>)['X-Liminal-Local'], '1');
    return new Response(JSON.stringify({ launcher: 'liminal', port: 5173 }), {
      headers: { 'content-type': 'application/json' },
    });
  };
  assert.equal(calls, 0);
  assert.equal(await startLocalCoopHost(mock), 'ws://127.0.0.1:5173/coop-ws');
  assert.equal(calls, 1);
  assert.equal(await startLocalCoopHost(async () => new Response('', { status: 404 })), '');
  assert.equal(await startLocalCoopHost(async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })), '');
  assert.equal(await startLocalCoopHost(async () => new Response(JSON.stringify({ launcher: 'wrong', port: 5173 }), { headers: { 'content-type': 'application/json' } })), '');
  await assert.rejects(startLocalCoopHost(async () => new Response('', { status: 503 })), /5173/);
});

test('shared shelf snapshots create moving geometry, restore late joiners and transfer authority', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const host = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  const guest = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  guest.replicateShelfState = true;
  const collider = Array.from(host.chunks.values()).flatMap((c: any) => c.colliders).find((c: any) => c.canTip) as any;
  assert.ok(collider);
  assert.equal(host.tryTriggerShelfTip(collider, true), true);
  host.updateTippingShelves(0.42);
  for (let i = 0; i < 60; i++) host.updateTippingShelves(1 / 60);
  const snapshot = JSON.parse(JSON.stringify(host.getSharedShelfStates()[0]));
  assert.equal(guest.applySharedShelfState(snapshot), true);
  assert.deepEqual(guest.getSharedShelfStates()[0], snapshot);
  const original = guest.getSharedShelfStates()[0];
  guest.updateTippingShelves(1 / 60);
  assert.deepEqual(guest.getSharedShelfStates()[0], original); // guest cannot race host
  guest.replicateShelfState = false; // selected as the new authority
  guest.updateTippingShelves(1 / 60);
  assert.notDeepEqual(guest.getSharedShelfStates()[0].physics.position, original.physics.position);
  assert.equal(guest.applySharedShelfExpired(snapshot.key), true);
  assert.equal(guest.getSharedShelfStates().length, 0);
  assert.ok(guest.getSpentShelfKeys().includes(snapshot.key));
  host.clearTippedShelves();
  guest.clearTippedShelves();
});

test('wood and concrete shelves are opaque and use their own bounded relief maps', () => {
  const texture = new THREE.Texture(), woodHeight = new THREE.Texture(), concreteHeight = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture], shelfHeight: woodHeight, desolationShelfHeight: concreteHeight }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337);
  const mats = world.getShelfMaterials();
  const regionMeshes = world.getRegionMeshes();
  assert.ok(regionMeshes.length > 0, 'world must populate regional InstancedMeshes');
  for (const [material, height] of [[mats.wood, woodHeight], [mats.concrete, concreteHeight]] as const) {
    assert.equal(material.alphaMap, null);
    assert.equal(material.alphaTest, 0);
    assert.equal(material.transparent, false);
    const matchingMeshes = regionMeshes.filter((m) => m.material === material);
    for (const shelf of matchingMeshes) {
      assert.equal(shelf.castShadow, true);
      assert.equal(shelf.frustumCulled, true);
      assert.ok(shelf.boundingSphere && shelf.boundingSphere.radius > 0);
      assert.equal(shelf.customDepthMaterial, undefined); // solid shadow, no cutout
    }
    const shader = { uniforms: {} as Record<string, {value: unknown}>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(shader as never, {} as never);
    assert.equal(shader.uniforms.uShelfHeight.value, height);
    assert.match(shader.vertexShader, /vShelfFaceNormal/);
    // UV height and parallax's vertical ray must face the same way: a book
    // drawn on the bottom of an atlas bay must sit on the shelf in the world.
    assert.match(shader.vertexShader, /\(wpShelf\.y - aInstanceMeta\.x\) \* 0\.3472/);
    assert.match(shader.fragmentShader, /viewWorld\.y \* 0\.3472/g);
    assert.doesNotMatch(shader.fragmentShader, /-viewWorld\.y \* 0\.3472/);
    // Optimized distance-LOD bounded parallax relief (<= 6 close steps, smooth 1-tap mid-range, zero hard angle-circle cutoff)
    assert.match(shader.fragmentShader, /stepIndex < 6/);
    assert.doesNotMatch(shader.fragmentShader, /stepIndex < 8/);
    assert.doesNotMatch(shader.fragmentShader, /rawFacing < 0\.9/);
    assert.match(shader.fragmentShader, /viewDistSq < 182\.25/);
    assert.match(shader.fragmentShader, /viewDistance >= 6\.8/);
    assert.match(shader.fragmentShader, /lodBlend/);
    assert.match(shader.fragmentShader, /uFogFadeStart/);
    assert.match(shader.fragmentShader, /uFogFadeEnd/);
    assert.match(shader.fragmentShader, /texture2D\(map, shelfUV\)/);
    assert.match(shader.fragmentShader, /texture2D\( normalMap, shelfUV \)/);
    assert.match(shader.fragmentShader, /texture2D\( roughnessMap, shelfUV \)/);
    assert.doesNotMatch(shader.fragmentShader, /texture2D\(alphaMap/);
  }
});

test('overhead clearance follows real geometry instead of a tier-wide ceiling', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const scene = new THREE.Scene();
  const world = new WorldGenerator(scene, textures as never, 1337) as any;
  // No giant player-following tier planes are created.
  assert.equal(scene.children.some((child: any) => child.geometry?.parameters?.width === 480), false);
  const colliders: any[] = Array.from(world.chunks.values()).flatMap((chunk: any) => chunk.colliders);
  const upper = colliders.find(c => c.minY > 5 && c.minY < 35 && c.maxX - c.minX > 0.2 && c.maxZ - c.minZ > 0.2);
  assert.ok(upper, 'expected an actual shelf on an upper tier');
  const x = (upper.minX + upper.maxX) / 2, z = (upper.minZ + upper.maxZ) / 2;
  const nearby: any[] = [];
  world.queryNearbyColliders(x, z, nearby, 0.35);
  const expected = Math.min(...nearby.filter(c => c.minY > 0.3 && x + 0.24 > c.minX && x - 0.24 < c.maxX && z + 0.24 > c.minZ && z - 0.24 < c.maxZ).map(c => c.minY));
  assert.equal(world.getOverheadCeilingLimitY(x, 0, z), expected);
  // Empty space at heights above all loaded geometry has no invisible ceiling.
  assert.equal(world.getOverheadCeilingLimitY(0, 1000, 0), Infinity);
});
