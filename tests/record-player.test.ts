import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { RECORD_EVENT_DURATION, RECORD_TRACKS, RecordPlayerDirector } from '../src/world/RecordPlayerDirector';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

test('rare event waits for a valid fixed shelf, and selects only a packaged track', () => {
  const director = new RecordPlayerDirector(() => 0);
  director.reset('1337:false');
  assert.equal(director.advance(719, true), false);
  assert.equal(director.advance(1, true, () => null), false);
  assert.equal(director.getEvent(), null);
  assert.equal(director.advance(14, true), false);
  const site = { shelfKey: '0:60:-50', x: 126, y: 0, z: -105 };
  assert.equal(director.advance(1, true, () => site), true);
  assert.deepEqual(director.getEvent(), { ...site, id: 1, track: 0, age: 0 });
  director.advance(99, true);
  assert.ok(director.getEvent());
  assert.equal(director.advance(1, true), true);
  assert.equal(director.getEvent(), null);
  assert.equal(director.snapshot().nextIn, 1080);
  assert.ok(RECORD_TRACKS.every(p => existsSync(`public/${p}`)));
});

test('late join and authority migration preserve the same site, track, elapsed time and cooldown', () => {
  const host = new RecordPlayerDirector(() => 0.99); host.reset('world');
  const site = { shelfKey: '2:-30:40', x: -63, y: 60, z: 84 };
  assert.equal(host.advance(1080, true, () => site), true);
  host.advance(31.5, true);
  const guest = new RecordPlayerDirector(() => 0);
  assert.equal(guest.restore(JSON.parse(JSON.stringify(host.snapshot())), 'world'), true);
  assert.deepEqual(guest.snapshot(), host.snapshot());
  guest.advance(4, false); host.advance(4, true);
  assert.deepEqual(guest.snapshot(), host.snapshot());
  assert.equal(guest.advance(RECORD_EVENT_DURATION - 35.5, true), true);
  assert.equal(guest.getEvent(), null);
  assert.equal(guest.snapshot().nextIn, 1080);
});

test('invalid record snapshots cannot mutate state or reference arbitrary assets', () => {
  const director = new RecordPlayerDirector(() => 0); director.reset('world');
  director.advance(720, true, () => ({ shelfKey: '0:30:40', x: 63, y: 0, z: 84 }));
  const before = director.snapshot();
  const event = before.event!;
  for (const bad of [
    { ...before, world: 'other' },
    { ...before, nextIn: Infinity },
    { ...before, event: { ...event, shelfKey: '../bad' } },
    { ...before, event: { ...event, track: 4 } },
    { ...before, event: { ...event, age: RECORD_EVENT_DURATION } },
    { ...before, event: { ...event, x: NaN } },
  ]) {
    assert.equal(director.restore(bad, 'world'), false);
    assert.deepEqual(director.snapshot(), before);
  }
  assert.equal(director.advance(NaN, true), false);
  assert.deepEqual(director.snapshot(), before);
});

test('bundled record-player tracks match their recorded checksums', () => {
  const hashes = [
    'b838117ba309b3e5cf665c3f2ce6436ea81f13255895de0a51c52457c0f56a45',
    '4cabcf0686469fff3a444a24e46e24ab9bcbbcd33441536c4c96c518ebf93d43',
    'a495c0037892d022e9093f3174fa9b28d99cafa05dea70a6927d2dc29278f447',
    '474853a68e9d511164e51c76f669ff0200c54b89f70cca101a2ba1e0648e3ec1',
  ];
  for (const [i, track] of RECORD_TRACKS.entries()) {
    const bytes = readFileSync(`public/${track}`);
    assert.ok(bytes.length > 500_000);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[i]);
  }
});

test('selected record site is a stable existing shelf at a distance from the entrance and listener', async () => {
  const THREE = await import('three');
  const { WorldGenerator } = await import('../src/world/WorldGenerator');
  const { isRecordShelf } = await import('../src/world/RecordPlayerDirector');
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337);
  const anchor = { x: 140, y: 0, z: -140 };
  const site = world.findRecordSiteNear(anchor.x, anchor.y, anchor.z);
  assert.ok(site);
  assert.deepEqual(world.findRecordSiteNear(anchor.x, anchor.y, anchor.z), site);
  assert.equal(isRecordShelf(site.shelfKey, 1337), true);
  const collider = world.getShelfCollider(site.shelfKey)!;
  assert.equal(site.y, collider.topY);
  assert.ok(Math.hypot(site.x - anchor.x, site.z - anchor.z) >= 24);
  assert.ok(Math.hypot(site.x - anchor.x, site.z - anchor.z) <= 60);
  assert.ok(Math.hypot(site.x, site.z - 2.1) >= 45 * 2.1 - 0.1);
});
