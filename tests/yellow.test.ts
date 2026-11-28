import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { YellowAnomaly, YELLOW_DURATION, YELLOW_GRAVITY, isYellowShelf } from '../src/world/YellowAnomaly';

test('yellow shelf candidates are deterministic, rare and absent at spawn', () => {
  let count = 0;
  for (let x = -100; x <= 100; x++) for (let z = -100; z <= 100; z++) {
    const key = `0:${x}:${z}`;
    assert.equal(isYellowShelf(key, 1337), isYellowShelf(key, 1337));
    if (isYellowShelf(key, 1337)) { count++; assert.ok(Math.hypot(x, z) >= 20); }
  }
  assert.ok(count > 5 && count < 45, `count=${count}`);
  assert.equal(isYellowShelf('0:NaN:3', 1337), false);
});

test('yellow item is personal, one-use and affects only active players within eight metres', () => {
  const item = new YellowAnomaly();
  item.changeWorld('1337:false');
  assert.equal(item.pickup('host', '0:30:30'), true);
  assert.equal(item.pickup('guest', '0:30:30'), false);
  assert.equal(item.pickup('host', '0:31:30'), false);
  assert.equal(item.hasItem('guest'), false);
  const players = [
    { id: 'host', x: 0, y: 0, z: 0 },
    { id: 'guest', x: 8, y: 0, z: 0 },
    { id: 'far', x: 8.01, y: 0, z: 0 },
    { id: 'above', x: 0, y: 9, z: 0 },
  ];
  assert.equal(item.use('host', players), true);
  assert.equal(item.use('host', players), false);
  assert.equal(item.remaining('host'), YELLOW_DURATION);
  assert.equal(item.remaining('guest'), YELLOW_DURATION);
  assert.equal(item.remaining('far'), 0);
  assert.equal(item.remaining('above'), 0);
  assert.equal(YELLOW_GRAVITY, 0.7);
  item.advance(29.9); assert.ok(item.remaining('guest') > 0);
  item.advance(0.1); assert.equal(item.remaining('guest'), 0);
});

test('unused item survives death/world change, snapshots and host migration', () => {
  const host = new YellowAnomaly(); host.changeWorld('1337:false');
  host.pickup('guest', '0:40:40');
  host.changeWorld('9256:false');
  assert.equal(host.hasItem('guest'), true);
  assert.equal(host.isConsumed('0:40:40'), false);
  const snapshot = JSON.parse(JSON.stringify(host.snapshot()));
  const successor = new YellowAnomaly();
  assert.equal(successor.restore(snapshot, '9256:false'), true);
  assert.equal(successor.restore(snapshot, '1337:false'), false);
  assert.equal(successor.hasItem('guest'), true);
  const players = [{ id: 'guest', x: 0, y: 0, z: 0 }, { id: 'other', x: 3, y: 2, z: 0 }];
  assert.equal(successor.use('guest', players), true);
  successor.advance(5);
  const lateJoiner = new YellowAnomaly();
  assert.equal(lateJoiner.restore(JSON.parse(JSON.stringify(successor.snapshot())), '9256:false'), true);
  assert.equal(lateJoiner.remaining('other'), 25);
  const before = lateJoiner.snapshot();
  assert.equal(lateJoiner.restore({ ...before, effects: [{ id: 'other', remaining: Infinity }] }, '9256:false'), false);
  assert.deepEqual(lateJoiner.snapshot(), before);
});
