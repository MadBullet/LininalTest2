import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { CollapseScheduler } from '../src/world/CollapseScheduler';
import { FallingShelfPhysics } from '../src/world/FallingShelfPhysics';
import { startLocalCoopHost } from '../src/coop/HostLaunch';
import { WorldGenerator, GRID_PITCH, mainRouteRow } from '../src/world/WorldGenerator';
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

test('deterministic chamber roll is approximately three times rarer than before', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  const seed = world.getTierSeed(0);
  let previous = 0;
  let current = 0;
  for (let x = -60; x <= 60; x++) {
    for (let z = -60; z <= 60; z++) {
      const gx = x * 24;
      const gz = z * 24;
      const roll = hash2i(gx, gz, seed + 6101);
      if (roll >= 0.46) previous++;
      if (roll >= 0.82) current++;
      // For high rolls the remaining entrance and well exclusions apply; for
      // lower rolls a chamber must never spawn, regardless of location.
      if (roll < 0.82) {
        assert.equal(world.getChamberSpecAtCell(gx, gz, gx, gz, 0), null);
      }
    }
  }
  assert.ok(current / previous > 0.30 && current / previous < 0.37);
  const chamber = world.activeAnomalyChambers[0];
  assert.ok(chamber);
  const colliders: any[] = [];
  world.queryNearbyColliders(chamber.cx, chamber.cz, colliders, 4);
  assert.ok(colliders.some(c => c.topY === chamber.cy && c.maxX - c.minX >= GRID_PITCH * 3 - 0.01));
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
  const neighbour = chunk.colliders.find((c: any) => c !== collider && c.cellKey);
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

test('turning route has stable connected turns and isolated jump gaps across seeds and tiers', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  for (const seed of [1337, 9256, 55555, -197]) {
    world.worldSeed = seed;
    for (const tier of [-2, 0, 3]) {
      let turns = 0, gaps = 0;
      for (let gz = -1; gz >= -1200; gz--) {
        const row = mainRouteRow(gz, tier, seed)!;
        if (row.minX !== row.maxX) turns++;
        for (let gx = row.minX; gx <= row.maxX; gx++) {
          const c = world.getCellWithConnections(gx, gz, tier);
          assert.equal(c.exists, true, `${seed} ${tier} ${gx}:${gz}`);
          assert.equal(c.reachesCeiling, false);
          assert.ok(Math.abs(c.topY - tier * 30) <= 2.16001);
          if (gx < row.maxX) assert.equal(c.connectPosX, true);
        }
        if (gz < -1) {
          const previous = mainRouteRow(gz + 1, tier, seed)!;
          const shared = Math.max(row.minX, previous.minX);
          assert.ok(shared <= Math.min(row.maxX, previous.maxX));
          const c = world.getCellWithConnections(shared, gz, tier);
          const next = world.getCellWithConnections(shared, gz + 1, tier);
          assert.ok(Math.abs(c.topY - next.topY) < 0.08);
          if (!c.connectPosZ) {
            gaps++;
            assert.equal((-gz - 1) % 7, 4);
            assert.equal(row.minX, row.maxX);
          }
        }
      }
      assert.ok(turns > 100 && gaps > 100);
    }
  }
  assert.equal(world.getCellWithConnections(0, -1, 0).topY, 0);
});

test('the real movement controller can traverse forward route and jump its gaps', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const { PlayerController } = await import('../src/player/PlayerController');
    const texture = new THREE.Texture();
    const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
      get(target, key) { return Reflect.get(target, key) ?? texture; },
    });
    for (const collapsed of [false, true]) {
      const scene = new THREE.Scene();
      const world = new WorldGenerator(scene, textures as never, 1337);
      if (collapsed) world.setCollapseState([{ id: 1, x: 0, y: 0, z: -25, tier: 0 }], null);
      const audio = new Proxy({}, { get: () => () => {} });
      const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never) as any;
      player.isPlaying = true;
      const waypoints: Array<{ x: number; z: number; jump: boolean }> = [];
      let lastX = 0;
      for (let gz = -1; gz >= -25; gz--) {
        const row = mainRouteRow(gz, 0, 1337)!;
        waypoints.push({ x: lastX * GRID_PITCH, z: gz * GRID_PITCH, jump: (-gz - 1) % 7 === 4 });
        const step = Math.sign(row.forwardX - lastX);
        for (let x = lastX + step; step !== 0 && (step > 0 ? x <= row.forwardX : x >= row.forwardX); x += step) {
          waypoints.push({ x: x * GRID_PITCH, z: gz * GRID_PITCH, jump: false });
        }
        lastX = row.forwardX;
      }
      let waypoint = 0;
      for (let i = 0; i < 6000 && waypoint < waypoints.length; i++) {
        const target = waypoints[waypoint];
        const dx = target.x - player.position.x, dz = target.z - player.position.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.25) { waypoint++; continue; }
        player.yaw = Math.atan2(-dx, -dz);
        player.keys.add('KeyW');
        if (target.jump && player.grounded && distance < 1.5) player.jumpBufferTimer = 0.15;
        player.update(1 / 60);
        assert.notEqual(player.phase, 'dead_blackout');
        assert.ok(player.position.y > -4, `fell at waypoint ${waypoint}: ${player.position.toArray()}`);
      }
      assert.equal(waypoint, waypoints.length, `blocked at waypoint ${waypoint}: ${player.position.toArray()}`);
    }
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('both shelf types use matching visible and shadow cutouts without cutting caps', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  const shelf = world.shelfBodyInst as THREE.InstancedMesh;
  const material = shelf.material as THREE.MeshStandardMaterial;
  const depth = shelf.customDepthMaterial as THREE.MeshDepthMaterial;
  assert.equal(material.alphaMap, texture);
  assert.equal(depth.alphaMap, texture);
  assert.equal(material.alphaTest, 0.5);
  assert.equal(depth.alphaTest, 0.5);
  const surfaceShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  const depthShader = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader, fragmentShader: THREE.ShaderLib.depth.fragmentShader };
  material.onBeforeCompile(surfaceShader as never, {} as never);
  depth.onBeforeCompile(depthShader as never, {} as never);
  assert.match(surfaceShader.vertexShader, /vAlphaMapUv = sUV/);
  assert.match(depthShader.vertexShader, /vAlphaMapUv = vec2\(horiz/);
  assert.match(surfaceShader.fragmentShader, /vIsCapFace < 0\.5/);
  assert.match(depthShader.fragmentShader, /vShelfCap < 0\.5/);
  assert.doesNotMatch(depthShader.vertexShader, /\\n/);
  assert.doesNotMatch(depthShader.fragmentShader, /\\n/);
  const desol = world.desolShelfBodyInst as THREE.InstancedMesh;
  const desolMaterial = desol.material as THREE.MeshStandardMaterial;
  const desolDepth = desol.customDepthMaterial as THREE.MeshDepthMaterial;
  assert.equal(desolMaterial.alphaMap, texture);
  assert.equal(desolDepth.alphaMap, texture);
  assert.equal(desolMaterial.alphaTest, 0.5);
  assert.equal(desolDepth.alphaTest, 0.5);
  const desolShader = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader, fragmentShader: THREE.ShaderLib.depth.fragmentShader };
  desolDepth.onBeforeCompile(desolShader as never, {} as never);
  assert.match(desolShader.vertexShader, /vAlphaMapUv = vec2\(horiz/);
  assert.match(desolShader.fragmentShader, /vShelfCap < 0\.5/);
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
