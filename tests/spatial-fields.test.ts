import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { nearbySpatialFields, spatialFieldEffect, spatialFieldForCell, SpatialFieldWarnings } from '../src/world/SpatialAnomalyField';

test('gravity fields are deterministic world locations and avoid the spawn', () => {
  let seen = 0;
  const kinds = new Set<string>();
  for (let x = -30; x <= 30; x++) for (let z = -30; z <= 30; z++) {
    const a = spatialFieldForCell(x, z, 0, 1337);
    assert.deepEqual(a, spatialFieldForCell(x, z, 0, 1337));
    if (!a) continue;
    seen++;
    kinds.add(a.kind);
    assert.ok(Math.hypot(a.x, a.z - 2.35) >= 85);
    assert.ok(nearbySpatialFields(a.x, a.y, a.z, 1337).some(field => field.id === a.id));
    assert.equal(spatialFieldEffect(a, a.x + 6, a.y, a.z).gravityScale, 1);
    const atEdge = spatialFieldEffect(a, a.x + 1, a.y, a.z);
    if (a.kind === 'breath') assert.ok(atEdge.windX < 0);
    else if (a.kind === 'reverse_gravity') assert.ok(atEdge.gravityScale < 0);
    else if (a.kind === 'frozen_time') assert.ok(atEdge.speedScale < 1);
    else { assert.ok(Math.hypot(atEdge.windX, atEdge.windZ) > 3); assert.ok(atEdge.mist > 0); }
  }
  assert.ok(seen > 500);
  assert.equal(kinds.size, 4);
});

test('fixed fields warn on approach once, rearm on leaving and never make a new field beside the player', () => {
  const field = { id: '0:10:10', kind: 'breath' as const, x: 300, y: 1, z: 300 };
  const tracker = new SpatialFieldWarnings();
  assert.equal(tracker.update([field], 319, 1, 300).length, 0);
  assert.deepEqual(tracker.update([field], 317, 1, 300), [field]);
  assert.deepEqual(tracker.update([field], 310, 1, 300), []);
  assert.deepEqual(tracker.update([field], 303, 1, 300), []);
  assert.deepEqual(tracker.update([], 320, 1, 300), []);
  assert.deepEqual(tracker.update([field], 317, 1, 300), [field]);
  tracker.reset();
  assert.deepEqual(tracker.update([field], 303, 1, 300), []); // no warning after entering the effect
  assert.deepEqual(tracker.update([field], 310, 1, 300), []);
});

test('room-layout fields use fixed, accessible floor clear of walls and stair shafts', async () => {
  const { megastructureCell, megastructureFloorY, isStairShaftCell } = await import('../src/world/MegastructureLayout');
  let count = 0;
  for (const seed of [1337, 9256]) for (const tier of [-1, 0, 1]) for (let cx=-12;cx<=12;cx++) for (let cz=-12;cz<=12;cz++) {
    const field = spatialFieldForCell(cx,cz,tier,seed,true);
    assert.deepEqual(field, spatialFieldForCell(cx,cz,tier,seed,true));
    if (!field) continue;
    count++;
    const x = Math.round(field.x / 2.1), z = Math.round(field.z / 2.1);
    assert.ok(Math.abs(field.y - megastructureFloorY(x,z,tier) - 1) < 1e-8);
    assert.equal(Math.floor(field.x / 28), cx); assert.equal(Math.floor(field.z / 28), cz);
    for (const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) {
      assert.equal(megastructureCell(x+dx,z+dz,tier,seed), 'floor');
      assert.equal(isStairShaftCell(x+dx,z+dz), false);
    }
    assert.ok(nearbySpatialFields(field.x,field.y,field.z,seed,true).some(f => f.id===field.id));
    if (tier === 0) assert.ok(Math.hypot(field.x, field.z - 2.35) >= 85);
  }
  assert.ok(count > 400, `too few fields: ${count}`);
});
