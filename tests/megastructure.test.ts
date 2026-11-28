import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { archiveVoidLedge, atriumBalconyHeight, atriumBridge, isArchiveVoid, isArchiveVoidBlock, isAtriumBlock, isAtriumVoid, isDistrictBoundaryCell, isParkourBoundary, isStairBlock, isStairShaftCell, megastructureCell, megastructureCeilingHeight, megastructureFloorY, stairCatwalk, stairGallery, stairRingIndex, structureDistrict, STRUCTURE_BLOCK } from '../src/world/MegastructureLayout';

test('megastructure doors and jump gaps are deterministic at every shared boundary', () => {
  for (const seed of [1337, -197, 9256, 55555]) for (const tier of [-2, 0, 3]) {
    for (let bx = -8; bx <= 8; bx++) for (let bz = -8; bz <= 8; bz++) {
      for (const vertical of [false, true]) {
        let doors = 0;
        for (let a = 1; a < STRUCTURE_BLOCK; a++) {
          const x = (bx * STRUCTURE_BLOCK) + (vertical ? 0 : a);
          const z = (bz * STRUCTURE_BLOCK) + (vertical ? a : 0);
          const kind = megastructureCell(x, z, tier, seed);
          assert.equal(kind, megastructureCell(x, z, tier, seed));
          if (kind === 'wall') continue;
          doors++;
          // Both approaches to a door/jump are stable walkable platforms.
          assert.equal(megastructureCell(x + (vertical ? -1 : 0), z + (vertical ? 0 : -1), tier, seed), 'floor');
          assert.equal(megastructureCell(x + (vertical ? 1 : 0), z + (vertical ? 0 : 1), tier, seed), 'floor');
        }
        assert.ok(doors === 1 || doors === 2 || doors === 4 || doors === 11, `unexpected opening width ${doors}`);
      }
    }
  }
});

test('rooms, loops and jumps form a connected two-dimensional network over many blocks', () => {
  const radius = 48;
  for (const seed of [1337, 9256, -197]) {
    const walk = (x: number, z: number) => !isStairShaftCell(x, z) && megastructureCell(x, z, 0, seed) === 'floor';
    const queue: Array<[number, number]> = [[1, 1]];
    const seen = new Set(['1,1']);
    let jumps = 0, branches = 0;
    for (let i = 0; i < queue.length; i++) {
      const [x, z] = queue[i];
      let degree = 0;
      for (const [dx, dz] of [[1,0], [-1,0], [0,1], [0,-1]]) {
        let nx = x + dx, nz = z + dz;
        if (Math.abs(nx) > radius || Math.abs(nz) > radius) continue;
        if (megastructureCell(nx, nz, 0, seed) === 'jump') {
          nx += dx; nz += dz;
          if (Math.abs(nx) > radius || Math.abs(nz) > radius) continue;
          if (walk(nx, nz)) jumps++;
        }
        if (!walk(nx, nz)) continue;
        degree++;
        const key = `${nx},${nz}`;
        if (!seen.has(key)) { seen.add(key); queue.push([nx, nz]); }
      }
      if (degree >= 3) branches++;
    }
    for (let x = -radius + 1; x < radius; x++) for (let z = -radius + 1; z < radius; z++) {
      if (walk(x, z)) assert.ok(seen.has(`${x},${z}`), `unreachable ${seed}: ${x},${z}`);
    }
    assert.ok(jumps > 3 && branches > 500, `too few jumps or branches: ${jumps}, ${branches}`);
    assert.ok(queue.some(([x, z]) => x < -40 && z < -40));
    assert.ok(queue.some(([x, z]) => x > 40 && z > 40));
    assert.ok(queue.some(([x, z]) => x > 40 && z < -40));
  }
});

test('experimental geometry uses the room plan for real colliders on both sides of chunk seams', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  for (const tier of [-1, 0, 1]) for (let x = 8; x <= 20; x++) for (let z = -25; z <= -13; z++) {
    const kind = megastructureCell(x, z, tier, 1337);
    const chunk = world.generateChunk(Math.floor(x / 8), Math.floor(z / 8), tier);
    const key = `${tier}:${x}:${z}`;
    const collider = chunk.colliders.find((c: any) => c.cellKey === key);
    const mesh = chunk.shelfBoxes.find((b: any) => b.cellKey === key);
    if (kind === 'jump') { assert.equal(collider, undefined); assert.equal(mesh, undefined); continue; }
    assert.ok(collider && mesh);
    if (kind === 'wall') { assert.ok(collider.topY - megastructureFloorY(x, z, tier) >= 3.4); }
    else assert.equal(collider.topY, megastructureFloorY(x, z, tier));
    assert.ok(collider.minX >= x * GRID_PITCH - GRID_PITCH / 2 - 1e-8 && collider.minX <= x * GRID_PITCH - GRID_PITCH / 2 + 0.701);
    assert.ok(collider.maxZ <= z * GRID_PITCH + GRID_PITCH / 2 + 1e-8 && collider.maxZ >= z * GRID_PITCH + GRID_PITCH / 2 - 0.701);
    assert.equal(mesh.topY, collider.topY);
    assert.ok(Math.abs(mesh.topY - mesh.sy - collider.minY) < 1e-9);
  }
});

test('real controller can jump across a prototype doorway using its generated geometry', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const THREE = await import('three');
    const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
    const { PlayerController } = await import('../src/player/PlayerController');
    const texture = new THREE.Texture();
    const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
      get(target, key) { return Reflect.get(target, key) ?? texture; },
    });
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337, { experimentalMegastructure: true });
    let gapZ = 0;
    for (let z = -30; z <= 30; z++) if (megastructureCell(12, z, 0, 1337) === 'jump') { gapZ = z; break; }
    assert.notEqual(gapZ, 0);
    world.updateAroundPlayer(11 * GRID_PITCH, 0, gapZ * GRID_PITCH, true);
    const audio = new Proxy({}, { get: () => () => {} });
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never) as any;
    player.position.set(11 * GRID_PITCH, megastructureFloorY(11, gapZ, 0), gapZ * GRID_PITCH);
    player.isPlaying = true;
    player.yaw = -Math.PI / 2;
    player.keys.add('KeyW');
    let jumped = false;
    for (let i = 0; i < 240; i++) {
      const distance = 13 * GRID_PITCH - player.position.x;
      if (!jumped && distance < 3.5 && player.grounded) { player.jumpBufferTimer = 0.15; jumped = true; }
      player.update(1 / 60);
      assert.notEqual(player.phase, 'dead_blackout');
      if (player.position.x >= 13 * GRID_PITCH - 0.3 && player.grounded) break;
    }
    assert.ok(jumped);
    assert.ok(player.position.x >= 13 * GRID_PITCH - 0.3, `did not cross: ${player.position.toArray()}`);
    assert.ok(player.position.y > -1, `fell through jump: ${player.position.toArray()}`);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('prototype entrance opens into left and right rooms rather than a straight runway', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const THREE = await import('three');
    const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
    const { PlayerController } = await import('../src/player/PlayerController');
    const texture = new THREE.Texture();
    const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
      get(target, key) { return Reflect.get(target, key) ?? texture; },
    });
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337, { experimentalMegastructure: true });
    const audio = new Proxy({}, { get: () => () => {} });
    for (const side of [-1, 1]) {
      const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never) as any;
      player.isPlaying = true;
      const points = [{ x: side * GRID_PITCH, z: -GRID_PITCH }, { x: side * GRID_PITCH, z: -3 * GRID_PITCH }];
      let point = 0;
      for (let i = 0; i < 1800 && point < points.length; i++) {
        const dx = points[point].x - player.position.x, dz = points[point].z - player.position.z;
        if (Math.hypot(dx, dz) < 0.35) { point++; continue; }
        player.yaw = Math.atan2(-dx, -dz); player.keys.add('KeyW');
        player.update(1 / 60);
        assert.notEqual(player.phase, 'dead_blackout');
      }
      assert.equal(point, points.length, `blocked on side ${side}: ${player.position.toArray()}`);
    }
    const colliders: any[] = [];
    world.queryNearbyColliders(0, -2 * GRID_PITCH, colliders, 0.5);
    assert.ok(colliders.some(c => c.cellKey === '0:0:-2' && c.topY > 8), 'forward view ends at a wall');
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('experimental rooms deterministically populate usable floors and every sand pile has a physical source', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH, TIER_STRIDE } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  let lamps = 0, books = 0, notes = 0, streams = 0;
  for (let cx = -5; cx <= 5; cx++) for (let cz = -5; cz <= 5; cz++) {
    const a = world.generateChunk(cx, cz, 0);
    const b = world.generateChunk(cx, cz, 0);
    assert.deepEqual(a.lamps, b.lamps);
    assert.deepEqual(a.bookStacks, b.bookStacks);
    assert.deepEqual(a.plaques, b.plaques);
    assert.deepEqual(a.sandStreams, b.sandStreams);
    lamps += a.lamps.length; books += a.bookStacks.length;
    notes += a.plaques.length; streams += a.sandStreams.length;
    for (const s of a.sandStreams) {
      const gx = Math.round(s.x / GRID_PITCH), gz = Math.round(s.z / GRID_PITCH);
      assert.equal(megastructureCell(gx, gz, 0, 1337), 'floor');
      assert.notEqual(megastructureCell(gx, gz, 1, 1337), 'jump');
      assert.ok(a.sandDrifts.some((p: any) => p.x === s.x && p.z === s.z));
      const source = [...a.colliders, ...world.generateChunk(cx, cz, 1).colliders].find((c: any) =>
        c.minX <= s.x && c.maxX >= s.x && c.minZ <= s.z && c.maxZ >= s.z &&
        Math.abs(c.minY - (s.y + s.height / 2)) < 1e-8);
      assert.ok(source, `no physical source at ${gx}, ${gz}`);
      assert.equal(s.height, megastructureCeilingHeight(gx, gz, 0, 1337) ?? TIER_STRIDE - (isAtriumBlock(Math.floor(gx/12),Math.floor(gz/12),1337) ? 0.7 : 4));
    }
    for (const pile of a.sandDrifts) assert.ok(a.sandStreams.some((s: any) => s.x === pile.x && s.z === pile.z));
  }
  assert.ok(lamps > 30 && books > 30 && notes > 2 && streams > 0, `lamps ${lamps}, books ${books}, notes ${notes}, streams ${streams}`);
});

test('walkable slopes vary in elevation without step-height cliffs', () => {
  let low = Infinity, high = -Infinity;
  for (let x = -250; x <= 250; x += 1) for (let z = -250; z <= 250; z += 1) {
    const y = megastructureFloorY(x, z, 0);
    low = Math.min(low, y); high = Math.max(high, y);
    assert.ok(Math.abs(y - megastructureFloorY(x + 1, z, 0)) < 0.39);
    assert.ok(Math.abs(y - megastructureFloorY(x, z + 1, 0)) < 0.39);
    assert.ok(Math.abs(megastructureFloorY(x,z,1) - y - 30) < 1e-8);
  }
  assert.ok(high - low > 8, `not enough relief: ${low}, ${high}`);
});

test('ceiling patches vary in height and leave open high spaces', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  const heights = new Set<number | null>();
  for (let x=-45; x<=45; x++) for (let z=-45; z<=45; z++) {
    if (isStairShaftCell(x,z) || megastructureCell(x,z,0,1337) !== 'floor') continue;
    const h = megastructureCeilingHeight(x,z,0,1337); heights.add(h);
    if (h === null) continue;
    const chunk = world.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
    const floor = megastructureFloorY(x,z,0);
    assert.ok(chunk.colliders.some((c: any) => !c.cellKey && Math.abs(c.minY-floor-h)<1e-8 && Math.abs((c.minX+c.maxX)/2-x*GRID_PITCH)<1e-8 && Math.abs((c.minZ+c.maxZ)/2-z*GRID_PITCH)<1e-8));
  }
  assert.ok(heights.has(null) && heights.size >= 3, `expected open halls and varied sheltered ceilings: ${Array.from(heights)}`);
});

test('stair hall has a clear vertical shaft and exactly aligned landings across tiers', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  const baseX = 3 * STRUCTURE_BLOCK, baseZ = 3 * STRUCTURE_BLOCK;
  const positions: Array<[number, number]> = [];
  for (let x = baseX + 4; x <= baseX + 8; x++) for (let z = baseZ + 4; z <= baseZ + 8; z++) {
    const index = stairRingIndex(x, z);
    const chunk = world.generateChunk(Math.floor(x / 8), Math.floor(z / 8), 0);
    const at = chunk.colliders.filter((c: any) => !c.cellKey && (c.minX + c.maxX) / 2 === x * GRID_PITCH && (c.minZ + c.maxZ) / 2 === z * GRID_PITCH);
    const stairs = at.filter((c: any) => Math.abs(c.topY - c.minY - 0.55) < 1e-8);
    const bridge = stairCatwalk(x,z,0);
    assert.equal(at.length - stairs.length, bridge ? 2 : 0);
    if (index < 0) { assert.equal(stairs.length, 0); continue; }
    positions[index] = [x, z];
    assert.equal(stairs.length, 2);
    assert.equal(stairs[0].topY, index * 30 / 32);
    assert.equal(stairs[1].topY, 15 + index * 30 / 32);
  }
  assert.equal(positions.length, 16);
  for (let n = 0; n < 16; n++) {
    const [x,z] = positions[n], [nx,nz] = positions[(n+1)%16];
    assert.equal(Math.abs(x-nx) + Math.abs(z-nz), 1);
  }
  const [x,z] = positions[0];
  const upper = world.generateChunk(Math.floor(x/8), Math.floor(z/8), 1).colliders.find((c: any) => !c.cellKey && (c.minX + c.maxX) / 2 === x * GRID_PITCH && (c.minZ+c.maxZ)/2 === z * GRID_PITCH);
  assert.equal(upper.topY, 30);
  const outsideX = x + (x % STRUCTURE_BLOCK === 4 ? -1 : 1);
  assert.equal(megastructureFloorY(outsideX, z, 1), 30);
});

test('real controller climbs the stair hall across one complete tier', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const THREE = await import('three');
    const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
    const { PlayerController } = await import('../src/player/PlayerController');
    const texture = new THREE.Texture();
    const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
    const scene = new THREE.Scene(), world = new WorldGenerator(scene, textures as never, 1337, { experimentalMegastructure: true });
    const baseX = 3 * STRUCTURE_BLOCK, baseZ = 3 * STRUCTURE_BLOCK;
    const points: Array<[number,number]> = [];
    for (let x = baseX + 4; x <= baseX + 8; x++) for (let z = baseZ + 4; z <= baseZ + 8; z++) {
      const index = stairRingIndex(x,z); if (index >= 0) points[index] = [x * GRID_PITCH, z * GRID_PITCH];
    }
    world.updateAroundPlayer(points[0][0], 0, points[0][1], true);
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, new Proxy({}, { get: () => () => {} }) as never) as any;
    // Walk in from the surrounding floor instead of teleporting onto a step.
    const outSign = (Math.round(points[0][0] / GRID_PITCH) % STRUCTURE_BLOCK === 4) ? -1 : 1;
    const entryX = points[0][0] + outSign * GRID_PITCH;
    player.teleportTo(new THREE.Vector3(entryX, 0, points[0][1])); player.isPlaying = true;
    player.yaw = Math.atan2(outSign, 0); player.keys.add('KeyW');
    for (let i = 0; i < 90 && Math.abs(player.position.x - points[0][0]) > 0.3; i++) player.update(1/60);
    player.keys.delete('KeyW');
    assert.ok(Math.abs(player.position.x - points[0][0]) < 0.4 && player.position.y >= -0.02, 'cannot enter stair from surrounding floor');
    player.velocity.set(0, 0, 0);
    for (let step = 1; step <= 32; step++) {
      const [x,z] = points[step % 16], expectedY = step * 30 / 32;
      let done = false, jumped = false;
      for (let frame = 0; frame < 220; frame++) {
        const dx = x-player.position.x, dz = z-player.position.z;
        const dist = Math.hypot(dx,dz);
        if (player.grounded && Math.abs(player.position.y-expectedY) < 0.08 && dist < 0.65) { done=true; player.keys.delete('KeyW'); break; }
        player.yaw = Math.atan2(-dx,-dz);
        if (dist > 0.18) player.keys.add('KeyW'); else player.keys.delete('KeyW');
        if (!jumped && player.grounded) { player.jumpBufferTimer = 0.15; jumped = true; }
        player.update(1/60);
        assert.notEqual(player.phase, 'dead_blackout', `died on step ${step}`);
        assert.ok(player.position.y > expectedY - 6, `fell at step ${step}, ${player.position.toArray()}`);
      }
      assert.ok(done, `failed step ${step}: ${player.position.toArray()}, phase ${player.phase}`);
    }
    assert.equal(player.position.y, 30);
    // The last platform also connects to the surrounding upper-tier floor.
    player.yaw = Math.atan2(-outSign, 0); player.keys.add('KeyW');
    for (let i = 0; i < 100 && Math.abs(player.position.x - entryX) > 0.3; i++) player.update(1/60);
    assert.ok(Math.abs(player.position.x - entryX) <= 0.4 && player.position.y > 29.9, `blocked at upper landing: ${player.position.toArray()}`);
    // Return to the landing and descend one level at a time without relying
    // on fatal freefall or teleportation.
    player.keys.delete('KeyW'); player.velocity.set(0, 0, 0);
    player.yaw = Math.atan2(outSign, 0); player.keys.add('KeyW');
    for (let i = 0; i < 100 && Math.abs(player.position.x - points[0][0]) > 0.3; i++) player.update(1/60);
    player.keys.delete('KeyW'); player.velocity.set(0, 0, 0);
    assert.ok(Math.abs(player.position.x - points[0][0]) < 0.4);
    for (let step = 31; step >= 0; step--) {
      const [x,z] = points[step % 16], expectedY = step * 30 / 32;
      let done = false;
      for (let frame = 0; frame < 240; frame++) {
        const dx = x-player.position.x, dz = z-player.position.z, dist = Math.hypot(dx,dz);
        if (player.grounded && Math.abs(player.position.y-expectedY) < 0.08 && dist < 0.65) { done = true; player.keys.delete('KeyW'); break; }
        player.yaw = Math.atan2(-dx,-dz);
        if (dist > 0.18) player.keys.add('KeyW'); else player.keys.delete('KeyW');
        player.update(1/60);
        assert.notEqual(player.phase, 'dead_blackout', `died descending step ${step}`);
        assert.ok(player.position.y > expectedY - 6, `fell descending step ${step}: ${player.position.toArray()}`);
      }
      assert.ok(done, `failed descending step ${step}: ${player.position.toArray()}, phase ${player.phase}`);
    }
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('collapsed or tipping room walls retain their separate floor and do not remove the route', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  let wall: any, floor: any;
  for (const chunk of world.chunks.values()) {
    wall = chunk.colliders.find((c: any) => {
      if (!c.cellKey?.startsWith('0:') || c.topY <= 6) return false;
      const [,gx,gz] = c.cellKey.split(':').map(Number);
      return !isDistrictBoundaryCell(gx,gz,1337);
    });
    if (wall) {
      const x = (wall.minX + wall.maxX)/2, z = (wall.minZ + wall.maxZ)/2;
      floor = chunk.colliders.find((c: any) => !c.cellKey && (c.minX+c.maxX)/2 === x && (c.minZ+c.maxZ)/2 === z && Math.abs(c.topY-wall.minY)<1e-8);
      if (floor) break;
    }
  }
  assert.ok(wall && floor);
  const x = (wall.minX+wall.maxX)/2, z = (wall.minZ+wall.maxZ)/2;
  const area = { id: 1, x, z, y: wall.minY, tier: 0 };
  world.setCollapseState([area], null);
  const colliders: any[] = [];
  world.queryNearbyColliders(x, z, colliders, 0.2);
  assert.ok(!colliders.includes(wall), 'wall should be removed');
  assert.ok(colliders.includes(floor), 'floor should survive under removed wall');
  const gx = Math.round(x/GRID_PITCH), gz = Math.round(z/GRID_PITCH);
  const nearbyFloor = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz]) => world.getShelfCollider(`0:${gx+dx}:${gz+dz}`))
    .find((c: any) => c && c.topY < 4);
  if (nearbyFloor) assert.equal(world.isShelfAvailable(nearbyFloor.cellKey), true);
});

test('room collapse selects a supported floor ahead and a real upper shelf underside', async () => {
  const THREE = await import('three');
  const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true }) as any;
  let count=0;
  for (const tier of [-1,0,1]) for (let x=-60;x<=60;x+=20) for(let z=-60;z<=60;z+=20) {
    const y=tier*30;
    const site=world.findCollapseSiteAhead(x,y,z,0);
    if(!site) continue;
    count++;
    assert.ok(z-site.z>=5);
    const gx=Math.round(site.x/GRID_PITCH),gz=Math.round(site.z/GRID_PITCH);
    assert.equal(megastructureCell(gx,gz,tier,1337),'floor');
    assert.equal(isStairShaftCell(gx,gz),false);
    const upper=world.generateChunk(Math.floor(gx/8),Math.floor(gz/8),tier+1);
    const here=world.generateChunk(Math.floor(gx/8),Math.floor(gz/8),tier);
    assert.ok([...here.colliders, ...upper.colliders].some((c:any)=>c.minX <= site.x && c.maxX >= site.x && c.minZ <= site.z && c.maxZ >= site.z && Math.abs(c.minY-site.sourceY)<1e-8), `no physical source at ${gx},${gz}`);
  }
  assert.ok(count>100, `not enough viable collapse sites: ${count}`);
});

test('real controller climbs and traverses a staggered half-level gallery', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const THREE = await import('three');
    const { WorldGenerator, GRID_PITCH } = await import('../src/world/WorldGenerator');
    const { mezzanineHeight } = await import('../src/world/MegastructureLayout');
    const { PlayerController } = await import('../src/player/PlayerController');
    const texture = new THREE.Texture();
    const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
    let route: Array<[number,number]> | null = null;
    for (let x=-90;x<90 && !route;x++) for(let z=-90;z<90 && !route;z++) for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      if ([1,2,3,4].every(n => Math.abs((mezzanineHeight(x+dx*n,z+dz*n,0,1337) ?? -1) - n*0.85)<1e-8) &&
        mezzanineHeight(x,z,0,1337) === null && megastructureCell(x,z,0,1337)==='floor' &&
        mezzanineHeight(x+dx*5,z+dz*5,0,1337) === 3.4) {
        route = Array.from({length:6},(_,n)=>[x+dx*n,z+dz*n]); break;
      }
    }
    assert.ok(route);
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337, { experimentalMegastructure: true });
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, new Proxy({}, {get:()=>()=>{}}) as never) as any;
    const [sx,sz] = route[0];
    player.teleportTo(new THREE.Vector3(sx*GRID_PITCH, megastructureFloorY(sx,sz,0), sz*GRID_PITCH));
    player.isPlaying = true;
    world.updateAroundPlayer(player.position.x,player.position.y,player.position.z,true);
    for (let n=1;n<route.length;n++) {
      const [gx,gz] = route[n], x=gx*GRID_PITCH, z=gz*GRID_PITCH;
      const expected = megastructureFloorY(gx,gz,0) + (mezzanineHeight(gx,gz,0,1337) ?? 0);
      let reached=false, jumped=false;
      for (let frame=0;frame<240;frame++) {
        const dx=x-player.position.x,dz=z-player.position.z,dist=Math.hypot(dx,dz);
        if(player.grounded && Math.abs(player.position.y-expected)<0.15 && dist<0.6) { reached=true; player.keys.delete('KeyW'); break; }
        player.yaw=Math.atan2(-dx,-dz);
        if(dist>0.18) player.keys.add('KeyW'); else player.keys.delete('KeyW');
        if(!jumped && player.grounded && n <= 4) { player.jumpBufferTimer=0.15; jumped=true; }
        player.update(1/60);
        assert.notEqual(player.phase,'dead_blackout');
      }
      assert.ok(reached, `could not reach gallery step ${n}: ${player.position.toArray()} expected ${expected}`);
    }
    assert.ok(player.position.y - megastructureFloorY(route[5][0],route[5][1],0) > 3);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('irregular districts require a jump to leave, while remaining connected with jumps', () => {
  for (const seed of [1337, -197, 9256, 55555]) {
    const origin = structureDistrict(0, 0, seed);
    const queue: Array<[number,number]> = [[1,1]], seen = new Set(['1,1']);
    for (let i=0;i<queue.length;i++) {
      const [x,z]=queue[i];
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nx=x+dx,nz=z+dz;
        if (Math.abs(nx)>85 || Math.abs(nz)>85 || isStairShaftCell(nx,nz) || megastructureCell(nx,nz,0,seed)!=='floor') continue;
        const key=`${nx},${nz}`;
        if(!seen.has(key)) { seen.add(key); queue.push([nx,nz]); }
      }
    }
    assert.ok(queue.length > 100);
    assert.ok(queue.every(([x,z]) => structureDistrict(Math.floor(x/STRUCTURE_BLOCK),Math.floor(z/STRUCTURE_BLOCK),seed)===origin), `walking escapes entrance district for seed ${seed}`);
    assert.ok(queue.every(([x,z]) => Math.abs(x)<24 && Math.abs(z)<24), `unbounded entrance district for seed ${seed}`);
    let boundaries=0, options=0;
    for(let bx=-8;bx<=8;bx++) for(let bz=-8;bz<=8;bz++) for(const vertical of [true,false]) {
      if(!isParkourBoundary(bx,bz,vertical,seed)) continue;
      boundaries++;
      for(let a=1;a<12;a++) {
        const x=bx*12+(vertical?0:a),z=bz*12+(vertical?a:0);
        const cell=megastructureCell(x,z,0,seed);
        assert.notEqual(cell,'floor', `walkable boundary ${seed}/${x}/${z}`);
        if(cell==='jump') options++;
      }
    }
    assert.ok(boundaries>40 && options>=boundaries);
  }
});

test('controller crosses irregular district gaps in both directions on both axes', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const THREE=await import('three');
    const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
    const {PlayerController}=await import('../src/player/PlayerController');
    const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
    const scene=new THREE.Scene(), world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true});
    for(const vertical of [true,false]) for(const sign of [-1,1]) {
      let site: {x:number;z:number}|null=null;
      for(let bx=-4;bx<=4&&!site;bx++) for(let bz=-4;bz<=4&&!site;bz++) {
        if(!isParkourBoundary(bx,bz,vertical,1337)) continue;
        for(let a=1;a<12;a++) {
          const x=bx*12+(vertical?0:a), z=bz*12+(vertical?a:0);
          if(megastructureCell(x,z,0,1337)==='jump') {site={x,z};break;}
        }
      }
      assert.ok(site);
      const dx=vertical?sign:0, dz=vertical?0:sign;
      const startX=site.x-dx,startZ=site.z-dz, targetX=(site.x+dx)*GRID_PITCH,targetZ=(site.z+dz)*GRID_PITCH;
      const startY=megastructureFloorY(startX,startZ,0);
      world.updateAroundPlayer(startX*GRID_PITCH,startY,startZ*GRID_PITCH,true);
      const runner=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
      runner.teleportTo(new THREE.Vector3(startX*GRID_PITCH,startY,startZ*GRID_PITCH)); runner.isPlaying=true;
      runner.yaw=Math.atan2(-dx,-dz); runner.keys.add('KeyW'); runner.keys.add('ShiftLeft');
      runner.velocity.set(dx*6.85,0,dz*6.85);
      let ranAcross=false, usedParkour=false;
      for(let i=0;i<80;i++) {
        runner.update(1/60);
        if (runner.phase === 'mantling' || runner.phase === 'wallrun_horiz' || runner.phase === 'wallrun_vert') usedParkour=true;
        const progress=(runner.position.x-site.x*GRID_PITCH)*dx+(runner.position.z-site.z*GRID_PITCH)*dz;
        if(progress>GRID_PITCH*0.55 && runner.grounded && runner.position.y>startY-0.5){ranAcross=true;break;}
        if(runner.position.y<startY-2) break;
      }
      assert.ok(!ranAcross || usedParkour, `gap crossed by plain sprint with no jump/mantle/wallrun: ${site.x},${site.z}; pos=${runner.position.toArray()}`);
      const player=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
      player.teleportTo(new THREE.Vector3(startX*GRID_PITCH,startY,startZ*GRID_PITCH));player.isPlaying=true;
      player.yaw=Math.atan2(-dx,-dz);player.keys.add('KeyW');
      let jumped=false,reached=false;
      for(let i=0;i<240;i++) {
        const distance=Math.hypot(targetX-player.position.x,targetZ-player.position.z);
        if(!jumped && distance<3.5 && player.grounded){player.jumpBufferTimer=0.15;jumped=true;}
        player.update(1/60);
        if(distance<0.6 && player.grounded && Math.abs(player.position.y-megastructureFloorY(site.x+dx,site.z+dz,0))<0.5){reached=true;break;}
        assert.notEqual(player.phase,'dead_blackout');
      }
      assert.ok(jumped && reached, `cannot cross ${vertical?'x':'z'} ${sign}: ${player.position.toArray()}`);
    }
  } finally {
    if(oldWindow) Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('controller can reach the spiral along the suspended plank crossing', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const THREE=await import('three');
    const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
    const {PlayerController}=await import('../src/player/PlayerController');
    const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
    const bx=3*STRUCTURE_BLOCK,bz=3*STRUCTURE_BLOCK;
    let route: Array<[number,number]> | null=null;
    for(let x=bx+2;x<=bx+10&&!route;x++) for(let z=bz+2;z<=bz+10&&!route;z++) {
      if(stairCatwalk(x,z,0)?.heights[0] !== 30/32) continue;
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        if (stairCatwalk(x+dx,z+dz,0)?.heights[0] === 2*30/32 && stairRingIndex(x+dx*5,z+dz*5) === 2) {
          route=Array.from({length:7},(_,n)=>[x+dx*(n-1),z+dz*(n-1)]);break;
        }
      }
    }
    assert.ok(route);
    const scene=new THREE.Scene(), world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true}) as any;
    const [sx,sz]=route[0]; world.updateAroundPlayer(sx*GRID_PITCH,0,sz*GRID_PITCH,true);
    for(let n=1;n<=5;n++) {
      const [gx,gz]=route[n], chunk=world.generateChunk(Math.floor(gx/8),Math.floor(gz/8),0);
      const info=stairCatwalk(gx,gz,0)!;
      for(const top of info.heights) {
        assert.ok(chunk.colliders.some((c:any)=>Math.abs(c.topY-top)<1e-8 && Math.abs((c.minX+c.maxX)/2-gx*GRID_PITCH)<1e-8 && Math.abs((c.minZ+c.maxZ)/2-gz*GRID_PITCH)<1e-8));
        assert.ok(chunk.bridgeParts.filter((p:any)=>Math.abs(p.y-(top-0.08))<1e-8).length>=4);
      }
      if (info.support) {
        const cables=chunk.bridgeSupports.filter((p:any)=>Math.abs(p.y-(info.heights[0]+info.heights[1]-0.31)/2)<1e-8);
        assert.equal(cables.length,2);
        assert.ok(cables.every((p:any)=>Math.abs(p.y-p.sy/2-info.heights[0])<1e-8 && Math.abs(p.y+p.sy/2-(info.heights[1]-0.31))<1e-8));
      }
    }
    const player=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
    player.teleportTo(new THREE.Vector3(sx*GRID_PITCH,0,sz*GRID_PITCH));player.isPlaying=true;
    for(let n=1;n<route.length;n++) {
      const [gx,gz]=route[n], x=gx*GRID_PITCH,z=gz*GRID_PITCH;
      const expected=n===1?30/32:2*30/32;
      let reached=false,jumped=false;
      for(let frame=0;frame<240;frame++) {
        const dx=x-player.position.x,dz=z-player.position.z,dist=Math.hypot(dx,dz);
        if(player.grounded && Math.abs(player.position.y-expected)<0.12 && dist<0.55){reached=true;player.keys.delete('KeyW');break;}
        player.yaw=Math.atan2(-dx,-dz);
        if(dist>0.18)player.keys.add('KeyW');else player.keys.delete('KeyW');
        if(n<=2 && !jumped && player.grounded){player.jumpBufferTimer=0.15;jumped=true;}
        player.update(1/60);
        assert.notEqual(player.phase,'dead_blackout');
      }
      assert.ok(reached, `bridge cell ${n} failed: ${player.position.toArray()}`);
    }
  } finally {
    if(oldWindow) Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('collapse and unstable shelves cannot turn a required separator into a walking bridge', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  const world=new WorldGenerator(new THREE.Scene(),textures as never,1337,{experimentalMegastructure:true}) as any;
  let checks=0;
  for(let bx=-3;bx<=3;bx++) for(let bz=-3;bz<=3;bz++) for(const vertical of [true,false]) {
    if(!isParkourBoundary(bx,bz,vertical,1337))continue;
    const gx=bx*12,gz=bz*12, key=`0:${gx}:${gz}`, c=world.getShelfCollider(key);
    assert.ok(c && !c.canTip);
    world.setCollapseState([{id:1,x:gx*GRID_PITCH,y:0,z:gz*GRID_PITCH,tier:0}],null);
    assert.equal(world.isShelfAvailable(key),true,`corner support lost after collapse: ${key}`);
    for(let along=1;along<12;along++) {
      const x=gx+(vertical?0:along), z=gz+(vertical?along:0);
      assert.equal(megastructureCell(x,z,0,1337),'jump');
      assert.equal(world.getShelfCollider(`0:${x}:${z}`),null);
    }
    checks++;
  }
  assert.ok(checks>10);
});

test('some shelf clusters form tall physical structures reaching upper slabs', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  const world=new WorldGenerator(new THREE.Scene(),textures as never,1337,{experimentalMegastructure:true}) as any;
  let joined=0,low=0;
  for(let cx=-4;cx<=4;cx++) for(let cz=-4;cz<=4;cz++) {
    const current=world.generateChunk(cx,cz,0),upper=world.generateChunk(cx,cz,1);
    for(const c of current.colliders) {
      if(!c.cellKey || c.topY-c.minY<3)continue;
      const [tier,gx,gz]=c.cellKey.split(':').map(Number);
      if(tier!==0 || megastructureCell(gx,gz,0,1337)!=='wall')continue;
      if(c.topY-c.minY < 14) low++;
      if(Math.abs(c.topY-c.minY-28.4)>1e-6)continue;
      const x=gx*GRID_PITCH,z=gz*GRID_PITCH;
      if(upper.colliders.some((u:any)=>u.minX<=x&&u.maxX>=x&&u.minZ<=z&&u.maxZ>=z&&u.minY<c.topY&&u.topY>c.topY)) joined++;
    }
  }
  assert.ok(joined>10 && low>100, `tall joined ${joined}, low walls ${low}`);
});

test('plank geometry remains within its instancing budget around distinct shafts', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  const world=new WorldGenerator(new THREE.Scene(),textures as never,1337,{experimentalMegastructure:true}) as any;
  for(const [x,z] of [[42,42],[-30,42],[114,-30],[0,0]]) {
    world.updateAroundPlayer(x*GRID_PITCH,0,z*GRID_PITCH,true);
    const total=Array.from(world.chunks.values()).reduce((n:number,c:any)=>n+c.bridgeParts.length,0);
    assert.ok(total>0 && total<=world.bridgePartsInst.instanceMatrix.count, `bridge instance overflow: ${total}`);
    assert.equal(world.bridgePartsInst.count,total);
    const supports=Array.from(world.chunks.values()).reduce((n:number,c:any)=>n+c.bridgeSupports.length,0);
    assert.ok(supports<=world.bridgeSupportsInst.instanceMatrix.count);
    assert.equal(world.bridgeSupportsInst.count,supports);
  }
});

test('rotated shaft crossings connect the entry to the matching stair in every orientation', () => {
  const directions=new Set<string>(); let halls=0;
  for(let bx=-20;bx<=20;bx++) for(let bz=-20;bz<=20;bz++) {
    if(!isStairBlock(bx,bz))continue;
    let entry: [number,number]|null=null;
    for(let x=bx*12+2;x<=bx*12+10;x++)for(let z=bz*12+2;z<=bz*12+10;z++)
      if(stairCatwalk(x,z,0)?.heights[0]===30/32)entry=[x,z];
    assert.ok(entry);
    const [x,z]=entry;
    const dir=[[1,0],[-1,0],[0,1],[0,-1]].find(([dx,dz])=>
      stairCatwalk(x+dx,z+dz,0)?.heights[0]===2*30/32 && stairRingIndex(x+5*dx,z+5*dz)===2);
    assert.ok(dir, `disconnected catwalk in ${bx},${bz}`);
    directions.add(dir.join(',')); halls++;
    for(let n=0;n<5;n++) {
      const gx=x+dir[0]*n,gz=z+dir[1]*n;
      assert.equal(megastructureCell(gx,gz,0,1337),'floor');
      const a=stairCatwalk(gx,gz,0)!, b=stairCatwalk(gx,gz,1)!;
      assert.deepEqual(b.heights,a.heights.map(y=>y+30));
    }
    assert.equal(megastructureCell(x-dir[0],z-dir[1],0,1337),'floor');
  }
  assert.ok(halls>=10); assert.equal(directions.size,4);
});

test('bent side galleries join ground and spiral in every orientation', () => {
  const directions=new Set<string>();
  for(let bx=-20;bx<=20;bx++)for(let bz=-20;bz<=20;bz++) {
    if(!isStairBlock(bx,bz))continue;
    let entry:[number,number]|null=null;
    for(let x=bx*12+2;x<=bx*12+10;x++)for(let z=bz*12+2;z<=bz*12+10;z++)
      if(stairGallery(x,z,0)?.heights[0]===30/32)entry=[x,z];
    assert.ok(entry); const [x,z]=entry;
    const across=[[1,0],[-1,0],[0,1],[0,-1]].find(([dx,dz])=>stairGallery(x+dx,z+dz,0)?.heights[0]===2*30/32);
    assert.ok(across); directions.add(across.join(','));
    const turn=[-across[1],across[0]];
    const inward=[turn,turn.map(v=>-v)].find(([dx,dz])=>stairGallery(x+across[0]+dx,z+across[1]+dz,0)?.heights[0]===3*30/32);
    assert.ok(inward);
    assert.equal(stairGallery(x+across[0]+inward[0]*2,z+across[1]+inward[1]*2,0)?.heights[0],4*30/32);
    assert.equal(stairGallery(x+inward[0]*2,z+inward[1]*2,0)?.heights[0],4*30/32);
    assert.equal(stairRingIndex(x-across[0]+inward[0]*2,z-across[1]+inward[1]*2),4);
    assert.equal(megastructureCell(x-across[0],z-across[1],0,1337),'floor');
  }
  assert.equal(directions.size,4);
});

test('player can follow the bent gallery from the room onto the stair', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const {PlayerController}=await import('../src/player/PlayerController');
  const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  const scene=new THREE.Scene();
  const world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true}) as any;
  let first:[number,number]|null=null;
  for(let x=38;x<47&&!first;x++)for(let z=38;z<47&&!first;z++) if(stairGallery(x,z,0)?.heights[0]===30/32)first=[x,z];
  assert.ok(first); const [x,z]=first;
  const across=[[1,0],[-1,0],[0,1],[0,-1]].find(([dx,dz])=>stairGallery(x+dx,z+dz,0)?.heights[0]===2*30/32)!;
  const inward=[[-across[1],across[0]],[across[1],-across[0]]].find(([dx,dz])=>stairGallery(x+across[0]+dx,z+across[1]+dz,0)?.heights[0]===3*30/32)!;
  const audio=new Proxy({}, {get:()=>()=>{}}), camera=new THREE.PerspectiveCamera();
  const player=new PlayerController(camera,scene,world,audio as never) as any;
  world.updateAroundPlayer(x*GRID_PITCH,0,z*GRID_PITCH,true);
  player.teleportTo(new THREE.Vector3((x-across[0])*GRID_PITCH,0,(z-across[1])*GRID_PITCH),Math.atan2(-across[0],-across[1]));player.isPlaying=true;
  const route:[[number,number,number],...Array<[number,number,number]>]=[
    [x,z,1], [x+across[0],z+across[1],2],
    [x+across[0]+inward[0],z+across[1]+inward[1],3],
    [x+across[0]+2*inward[0],z+across[1]+2*inward[1],4],
    [x+2*inward[0],z+2*inward[1],4],
    [x-across[0]+2*inward[0],z-across[1]+2*inward[1],4],
  ];
  for(const [gx,gz,height] of route) {
    let reached=false,jumped=false;
    for(let frame=0;frame<300;frame++) {
      const dx=gx*GRID_PITCH-player.position.x,dz=gz*GRID_PITCH-player.position.z,dist=Math.hypot(dx,dz);
      if(player.grounded && Math.abs(player.position.y-height*30/32)<0.12 && dist<0.55){reached=true;player.keys.delete('KeyW');break;}
      player.yaw=Math.atan2(-dx,-dz);
      if(dist>0.18)player.keys.add('KeyW');else player.keys.delete('KeyW');
      if(!jumped && player.grounded && player.position.y<height*30/32-0.2){player.jumpBufferTimer=0.15;jumped=true;}
      player.update(1/60);
      assert.notEqual(player.phase,'dead_blackout');
    }
    assert.ok(reached,`gallery cell ${gx},${gz}, height ${height} failed: ${player.position.toArray()}`);
  }
  } finally {
    if(oldWindow) Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('irregular archive wells stay open through vertical bands and leave perimeter routes intact', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  for(const seed of [1337,-197,9256,55555]) {
    const world=new WorldGenerator(new THREE.Scene(),textures as never,seed,{experimentalMegastructure:true}) as any;
    let found=0;
    for(let bx=-6;bx<=6 && found<3;bx++) for(let bz=-6;bz<=6 && found<3;bz++) {
      if(!isArchiveVoidBlock(bx,bz,seed))continue;
      found++;
      for(let lx=1;lx<=11;lx++)for(let lz=1;lz<=11;lz++) {
        const x=bx*12+lx,z=bz*12+lz;
        if(lx<=2||lz<=2||lx>=10||lz>=10)assert.equal(isArchiveVoid(x,z,seed),false);
        if(!isArchiveVoid(x,z,seed))continue;
        for(const tier of [-2,-1,0,1,2]) {
          assert.equal(megastructureCell(x,z,tier,seed),'jump');
          assert.equal(megastructureCeilingHeight(x,z,tier,seed),null);
          const chunk=world.generateChunk(Math.floor(x/8),Math.floor(z/8),tier);
          const wx=x*GRID_PITCH,wz=z*GRID_PITCH;
          const colliders=chunk.colliders.filter((c:any)=>wx>c.minX && wx<c.maxX && wz>c.minZ && wz<c.maxZ);
          const ledge=archiveVoidLedge(x,z,tier,seed);
          if (ledge) {
            assert.equal(colliders.length,1);
            assert.ok(Math.abs(colliders[0].topY-ledge.top)<1e-8);
            assert.ok(chunk.bridgeParts.some((p:any)=>Math.abs(p.y-(ledge.top-0.08))<1e-8));
          } else assert.equal(colliders.length,0);
        }
      }
    }
    assert.equal(found,3);
  }
});

test('a raised cantilever at an open well is reachable with the real player controller', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const THREE=await import('three');
    const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
    const {PlayerController}=await import('../src/player/PlayerController');
    const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
    let site:{x:number,z:number,nx:number,nz:number,top:number}|null=null;
    for(let x=-90;x<90&&!site;x++)for(let z=-90;z<90&&!site;z++) {
      const ledge=archiveVoidLedge(x,z,0,1337);if(!ledge)continue;
      const dirs=ledge.axis==='x'?[[1,0],[-1,0]]:[[0,1],[0,-1]];
      for(const [dx,dz] of dirs) {
        const nx=x+dx,nz=z+dz;
        if(megastructureCell(nx,nz,0,1337)==='floor' && Math.abs(ledge.top-megastructureFloorY(nx,nz,0)-0.85)<1e-8) {site={x,z,nx,nz,top:ledge.top};break;}
      }
    }
    assert.ok(site);const {x,z,nx,nz,top}=site;
    const scene=new THREE.Scene(),world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true}) as any;
    world.updateAroundPlayer(nx*GRID_PITCH,megastructureFloorY(nx,nz,0),nz*GRID_PITCH,true);
    const player=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
    player.teleportTo(new THREE.Vector3(nx*GRID_PITCH,megastructureFloorY(nx,nz,0),nz*GRID_PITCH));player.isPlaying=true;
    let reached=false;
    for(let frame=0;frame<240;frame++) {
      const dx=x*GRID_PITCH-player.position.x,dz=z*GRID_PITCH-player.position.z,dist=Math.hypot(dx,dz);
      if(player.grounded && Math.abs(player.position.y-top)<0.12 && dist<0.55){reached=true;break;}
      player.yaw=Math.atan2(-dx,-dz);
      if(dist>0.2)player.keys.add('KeyW');else player.keys.delete('KeyW');
      if(frame===0)player.jumpBufferTimer=0.15;
      player.update(1/60);assert.notEqual(player.phase,'dead_blackout');
    }
    assert.ok(reached,`cannot reach cantilever from ${nx},${nz} to ${x},${z}: ${player.position.toArray()}`);
  } finally {
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('large atria open between vertical bands, with physically broken bridges and clear approaches', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(),textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  for(const seed of [1337,-197,9256,55555]) {
    const world=new WorldGenerator(new THREE.Scene(),textures as never,seed,{experimentalMegastructure:true}) as any;
    let examined=0;
    for(let bx=-4;bx<=4 && examined<4;bx++)for(let bz=-4;bz<=4 && examined<4;bz++) {
      if(!isAtriumBlock(bx,bz,seed))continue;
      examined++;
      let size=0;
      for(let lx=1;lx<12;lx++)for(let lz=1;lz<12;lz++) {
        const x=bx*12+lx,z=bz*12+lz;
        if(!isAtriumVoid(x,z,seed))continue;
        size++;
        assert.equal(megastructureCell(x,z,0,seed),'jump');
        for(const tier of [-1,0,1]) assert.equal(megastructureCeilingHeight(x,z,tier,seed),null);
      }
      assert.ok(size>=25 && size<=37,`unexpected compact atrium ${size}`);
      const b=Array.from({length:7},(_,i)=>[bx*12+i+3,bz*12+6] as const);
      const zbridge=atriumBridge(b[0][0],b[0][1],0,seed)===null;
      const route=zbridge ? b.map(([x,z])=>[bx*12+6,bz*12+(x-bx*12)] as const) : b;
      assert.equal(atriumBridge(...route[3],0,seed),null);
      for(const i of [0,1,2,4,5,6])assert.ok(atriumBridge(...route[i],0,seed));
      const dx=zbridge?0:1,dz=zbridge?1:0;
      for(const [x,z] of [[route[0][0]-dx,route[0][1]-dz],[route[6][0]+dx,route[6][1]+dz]])assert.equal(megastructureCell(x,z,0,seed),'floor');
      const mid=route[3],gap=world.generateChunk(Math.floor(mid[0]/8),Math.floor(mid[1]/8),0);
      assert.ok(!gap.colliders.some((c:any)=>mid[0]*GRID_PITCH>c.minX && mid[0]*GRID_PITCH<c.maxX && mid[1]*GRID_PITCH>c.minZ && mid[1]*GRID_PITCH<c.maxZ));
      const edge=route[2],chunk=world.generateChunk(Math.floor(edge[0]/8),Math.floor(edge[1]/8),0);
      const deck=chunk.colliders.find((c:any)=>c.surface==='wood' && Math.abs(c.topY-atriumBridge(...edge,0,seed)!.top)<1e-7 &&
        c.minX<edge[0]*GRID_PITCH && c.maxX>edge[0]*GRID_PITCH && c.minZ<edge[1]*GRID_PITCH && c.maxZ>edge[1]*GRID_PITCH);
      assert.ok(deck);assert.ok(Math.abs((zbridge?deck.maxZ-edge[1]*GRID_PITCH:deck.maxX-edge[0]*GRID_PITCH)-0.65)<1e-7);
    }
    assert.equal(examined,4);
  }
});

test('controller climbs and descends a connected atrium gallery', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const THREE=await import('three');
    const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
    const {PlayerController}=await import('../src/player/PlayerController');
    const texture=new THREE.Texture(), textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
    let route:Array<[number,number,number]>|null=null;
    for(let x=-75;x<75&&!route;x++)for(let z=-75;z<75&&!route;z++) {
      if(atriumBalconyHeight(x,z,0,1337)!==0.85)continue;
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        if(atriumBalconyHeight(x+dx,z+dz,0,1337)!==1.7 || megastructureCell(x-dx,z-dz,0,1337)!=='floor')continue;
        const seq:Array<[number,number,number]>=Array.from({length:7},(_,i)=>[x+dx*i,z+dz*i,Math.min(i+1,4)*0.85]);
        const end=seq[6];
        const side=[[-dz,dx],[dz,-dx]].find(([sx,sz])=>atriumBalconyHeight(end[0]+sx,end[1]+sz,0,1337)===3.4 && atriumBalconyHeight(end[0]+sx*6,end[1]+sz*6,0,1337)===2.55);
        if(side) {
          const desc=[3.4,3.4,3.4,3.4,3.4,2.55,1.7,0.85,0];
          route=[[x-dx,z-dz,0],...seq,...desc.map((h,i):[number,number,number]=>[end[0]+side[0]*(i+1),end[1]+side[1]*(i+1),h])];break;
        }
      }
    }
    assert.ok(route); const scene=new THREE.Scene(),world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true}) as any;
    const [sx,sz]=route[0];world.updateAroundPlayer(sx*GRID_PITCH,megastructureFloorY(sx,sz,0),sz*GRID_PITCH,true);
    const player=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
    player.teleportTo(new THREE.Vector3(sx*GRID_PITCH,megastructureFloorY(sx,sz,0),sz*GRID_PITCH));player.isPlaying=true;
    for(const [x,z,h] of route.slice(1)) {
      const expected=megastructureFloorY(x,z,0)+h;
      let reached=false,jumped=false;
      for(let frame=0;frame<300;frame++) {
        const dx=x*GRID_PITCH-player.position.x,dz=z*GRID_PITCH-player.position.z,dist=Math.hypot(dx,dz);
        if(player.grounded && Math.abs(player.position.y-expected)<0.14 && dist<0.5){reached=true;player.keys.delete('KeyW');break;}
        player.yaw=Math.atan2(-dx,-dz);
        if(dist>0.18)player.keys.add('KeyW');else player.keys.delete('KeyW');
        if(!jumped && player.grounded && player.position.y<expected-0.3){player.jumpBufferTimer=0.15;jumped=true;}
        player.update(1/60);assert.notEqual(player.phase,'dead_blackout');
      }
      assert.ok(reached,`balcony ${x},${z} failed: ${player.position.toArray()} expected ${expected}`);
    }
  } finally {
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('the interrupted atrium bridge can be crossed using the real controller', async () => {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'), oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const THREE=await import('three');
    const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
    const {PlayerController}=await import('../src/player/PlayerController');
    const texture=new THREE.Texture(),textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
    for(const axis of ['x','z'] as const) {
      let site:{x:number,z:number}|null=null;
      for(let bx=-6;bx<=6&&!site;bx++)for(let bz=-6;bz<=6&&!site;bz++) {
        const x=bx*12+(axis==='x'?5:6),z=bz*12+(axis==='x'?6:5);
        if(atriumBridge(x,z,0,1337)?.axis===axis)site={x,z};
      }
      assert.ok(site);const scene=new THREE.Scene(),world=new WorldGenerator(scene,textures as never,1337,{experimentalMegastructure:true}) as any;
      const dx=axis==='x'?1:0,dz=axis==='z'?1:0;
      world.updateAroundPlayer(site.x*GRID_PITCH,0,site.z*GRID_PITCH,true);
      for(const dir of [1,-1]) {
        const sx=site.x+(dir<0?2*dx:0),sz=site.z+(dir<0?2*dz:0),tx=site.x+(dir>0?2*dx:0),tz=site.z+(dir>0?2*dz:0);
        const player=new PlayerController(new THREE.PerspectiveCamera(),scene,world,new Proxy({},{get:()=>()=>{}}) as never) as any;
        player.teleportTo(new THREE.Vector3(sx*GRID_PITCH,atriumBridge(sx,sz,0,1337)!.top,sz*GRID_PITCH),Math.atan2(-dir*dx,-dir*dz));player.isPlaying=true;player.keys.add('KeyW');
        let jumped=false,reached=false;
        for(let frame=0;frame<240;frame++) {
          const distance=Math.hypot(tx*GRID_PITCH-player.position.x,tz*GRID_PITCH-player.position.z);
          if(!jumped && distance<3.5 && player.grounded){player.jumpBufferTimer=0.15;jumped=true;}
          player.update(1/60);
          if(distance<0.6 && player.grounded && Math.abs(player.position.y-atriumBridge(tx,tz,0,1337)!.top)<0.5){reached=true;break;}
          assert.notEqual(player.phase,'dead_blackout');
        }
        assert.ok(jumped&&reached,`bridge ${axis} ${dir}: ${player.position.toArray()}`);
      }
    }
  } finally {
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
});

test('atrium instance pools do not silently truncate in representative streamed regions', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(),textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  for(const seed of [1337,-197,9256,55555]) {
    const world=new WorldGenerator(new THREE.Scene(),textures as never,seed,{experimentalMegastructure:true}) as any;
    for(const [x,z] of [[-58,-44],[42,42],[0,0]]) {
      world.updateAroundPlayer(x*GRID_PITCH,0,z*GRID_PITCH,true);
      const chunks=Array.from(world.chunks.values()) as any[];
      const planks=chunks.reduce((n,c)=>n+c.bridgeParts.length,0),iron=chunks.reduce((n,c)=>n+c.bridgeSupports.length,0);
      assert.ok(planks<=world.bridgePartsInst.instanceMatrix.count,`plank overflow seed ${seed}: ${planks}`);
      assert.ok(iron<=world.bridgeSupportsInst.instanceMatrix.count,`iron overflow seed ${seed}: ${iron}`);
      assert.equal(world.bridgePartsInst.count,planks);assert.equal(world.bridgeSupportsInst.count,iron);
      const slabs=chunks.flatMap(c=>c.shelfBoxes).filter((s:any)=>s.slab);
      const wood=slabs.filter((s:any)=>!s.isConcrete).length,concrete=slabs.length-wood;
      assert.ok(wood<=world.woodSlabInst.instanceMatrix.count && concrete<=world.concreteSlabInst.instanceMatrix.count);
      assert.equal(world.woodSlabInst.count,wood);assert.equal(world.concreteSlabInst.count,concrete);
      assert.equal(world.woodSlabInst.castShadow,true);assert.equal(world.concreteSlabInst.receiveShadow,true);
      const lamps=chunks.reduce((n,c)=>n+c.lamps.length,0);
      assert.ok(lamps<=world.lampBaseInst.instanceMatrix.count, `lamp overflow seed ${seed}: ${lamps}`);
      assert.equal(world.lampBaseInst.count,lamps);
    }
  }
});

test('compact atrium forms vary while shelf masses meet real upper floor geometry', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(),textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  const world=new WorldGenerator(new THREE.Scene(),textures as never,1337,{experimentalMegastructure:true}) as any;
  const shapes=new Set<string>();let connected=0,atriums=0;
  for(let bx=-5;bx<=5;bx++)for(let bz=-5;bz<=5;bz++) {
    if(!isAtriumBlock(bx,bz,1337))continue;atriums++;
    let pattern='';
    for(let u=3;u<=9;u++)for(let v=3;v<=9;v++)pattern+=isAtriumVoid(bx*12+u,bz*12+v,1337)?'1':'0';
    shapes.add(pattern);
    for(let u=3;u<=9;u++)for(let v=3;v<=9;v++) {
      const x=bx*12+u,z=bz*12+v;
      if(megastructureCell(x,z,0,1337)!=='wall')continue;
      const chunk=world.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
      const wall=chunk.colliders.find((c:any)=>c.cellKey===`0:${x}:${z}`);
      if(!wall || Math.abs(wall.topY-wall.minY-29.45)>1e-7)continue;
      const upper=world.generateChunk(Math.floor(x/8),Math.floor(z/8),1);
      const wx=x*GRID_PITCH,wz=z*GRID_PITCH;
      assert.ok(upper.colliders.some((c:any)=>c.minX<=wx&&c.maxX>=wx&&c.minZ<=wz&&c.maxZ>=wz&&c.minY<wall.topY&&c.topY>wall.topY));
      connected++;
    }
  }
  assert.ok(atriums>50 && shapes.size>10 && connected>80,`atriums=${atriums}, shapes=${shapes.size}, joined=${connected}`);
});

test('balcony loops have two landings and retain both decks at bridge overlaps', async () => {
  const THREE=await import('three');
  const {WorldGenerator,GRID_PITCH}=await import('../src/world/WorldGenerator');
  const texture=new THREE.Texture(),textures=new Proxy({plaqueMaps:[texture,texture,texture,texture]},{get(t,k){return Reflect.get(t,k)??texture;}});
  let loops=0,overlaps=0;
  for(const seed of [1337,-197,9256,55555]) {
    const world=new WorldGenerator(new THREE.Scene(),textures as never,seed,{experimentalMegastructure:true}) as any;
    for(const tier of [-1,0,2])for(let bx=-3;bx<=3;bx++)for(let bz=-3;bz<=3;bz++) {
      const cells=new Map<string,{x:number,z:number,h:number}>();
      for(let u=1;u<12;u++)for(let v=1;v<12;v++) {
        const x=bx*12+u,z=bz*12+v,h=atriumBalconyHeight(x,z,tier,seed);
        if(h!==null)cells.set(`${x}:${z}`,{x,z,h});
      }
      if(!cells.size)continue;loops++;
      const first=cells.values().next().value!;const queue=[first],visited=new Set([`${first.x}:${first.z}`]);
      for(let i=0;i<queue.length;i++)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const next=cells.get(`${queue[i].x+dx}:${queue[i].z+dz}`);
        if(next && Math.abs(next.h-queue[i].h)<=0.85+1e-8 && !visited.has(`${next.x}:${next.z}`)) {
          visited.add(`${next.x}:${next.z}`);queue.push(next);
        }
      }
      assert.equal(visited.size,cells.size,'gallery is disconnected');
      const endpoints=[...cells.values()].filter(c=>c.h===0.85);
      assert.equal(endpoints.length,2);
      for(const c of endpoints)assert.ok([[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz])=>
        !cells.has(`${c.x+dx}:${c.z+dz}`) && megastructureCell(c.x+dx,c.z+dz,tier,seed)==='floor'));
      for(const c of cells.values()) {
        const bridge=atriumBridge(c.x,c.z,tier,seed);
        if(!bridge)continue;overlaps++;
        const chunk=world.generateChunk(Math.floor(c.x/8),Math.floor(c.z/8),tier);
        const wx=c.x*GRID_PITCH,wz=c.z*GRID_PITCH,top=megastructureFloorY(c.x,c.z,tier)+c.h;
        for(const expected of [bridge.top,top])assert.ok(chunk.colliders.some((col:any)=>
          col.minX<wx&&col.maxX>wx&&col.minZ<wz&&col.maxZ>wz&&Math.abs(col.topY-expected)<1e-7),
          `missing crossing deck ${seed}:${tier}:${c.x}:${c.z} at ${expected}`);
      }
    }
  }
  assert.ok(loops>100 && overlaps>10,`loops=${loops} overlaps=${overlaps}`);
});
