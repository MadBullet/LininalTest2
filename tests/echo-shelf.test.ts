import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EchoShelfDirector, isEchoShelf } from '../src/world/EchoShelfDirector';

test('echo waits for a warning and a nearby footstep before exactly one falling event', () => {
  const d = new EchoShelfDirector(); d.reset('seed');
  const site = { shelfKey: '0:50:60', x: 105, y: 0, z: 126 };
  assert.equal(d.advance(12, true, () => site), 'changed');
  assert.equal(d.footstep(site.x, 0, site.z), false);
  d.advance(4, true);
  assert.equal(d.footstep(site.x + 9, 0, site.z), false);
  assert.equal(d.footstep(site.x, 0, site.z), true);
  assert.equal(d.footstep(site.x, 0, site.z), false);
  assert.equal(d.advance(1.9, true), null);
  assert.equal(d.advance(0.1, true), 'fall');
  assert.equal(d.advance(0.5, true), null);
  assert.equal(d.getEvent()?.fallen, true);
  assert.equal(d.advance(3, true), 'changed');
  assert.equal(d.getEvent(), null);
});

test('echo snapshots preserve warnings, pending triggers and authority migration', () => {
  const host = new EchoShelfDirector(); host.reset('world');
  host.advance(12, true, () => ({ shelfKey: '1:-50:50', x: -105, y: 30, z: 105 }));
  host.advance(4.5, true); host.footstep(-105, 30, 105); host.advance(1, true);
  const guest = new EchoShelfDirector();
  assert.equal(guest.restore(JSON.parse(JSON.stringify(host.snapshot())), 'world'), true);
  assert.deepEqual(guest.snapshot(), host.snapshot());
  assert.equal(guest.advance(1, true), 'fall');
  const completed = new EchoShelfDirector();
  assert.equal(completed.restore(guest.snapshot(), 'world'), true);
  assert.equal(completed.advance(0.1, true), null);
  const before = completed.snapshot();
  assert.equal(completed.restore({ ...before, event: { ...before.event, age: NaN } }, 'world'), false);
  assert.equal(completed.restore({ ...before, event: { ...before.event, shelfKey: 'other' } }, 'world'), false);
  assert.equal(completed.restore({ ...before, world: 'other' }, 'world'), false);
  assert.deepEqual(completed.snapshot(), before);
});

test('echo site flags are fixed by seed and excluded near the entrance', () => {
  assert.equal(isEchoShelf('0:0:0', 1337), false);
  assert.equal(isEchoShelf('bad', 1337), false);
  for (let x=-60;x<60;x++) for (let z=-60;z<60;z++) {
    assert.equal(isEchoShelf(`0:${x}:${z}`, 1337), isEchoShelf(`0:${x}:${z}`, 1337));
  }
});

test('room echo selection finds a fixed isolated shelf away from listeners and the entrance', async () => {
  const THREE = await import('three');
  const { WorldGenerator } = await import('../src/world/WorldGenerator');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, { get(target, key) { return Reflect.get(target, key) ?? texture; } });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337, { experimentalMegastructure: true });
  let found = 0;
  for (let x=-240;x<=240;x+=80) for (let z=-240;z<=240;z+=80) {
    const { megastructureFloorY } = await import('../src/world/MegastructureLayout');
    const y = megastructureFloorY(Math.round(x / 2.1), Math.round(z / 2.1), 0);
    const site = world.findEchoShelfNear(x, y, z);
    assert.deepEqual(world.findEchoShelfNear(x, y, z), site);
    if (!site) continue;
    found++;
    const c = world.getShelfCollider(site.shelfKey);
    assert.ok(c?.canTip);
    assert.equal(isEchoShelf(site.shelfKey, 1337), true);
    assert.ok(Math.hypot(site.x-x, site.z-z) >= 12 && Math.hypot(site.x-x, site.z-z) <= 28);
    assert.ok(Math.hypot(site.x, site.z - 2.1) >= 45*2.1-0.1);
    assert.equal(site.y, c.minY);
  }
  assert.ok(found > 3, `too few candidate echoes: ${found}`);
});
