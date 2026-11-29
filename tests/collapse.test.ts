import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { MajorCollapse, COLLAPSE_BLOCK_SECONDS, COLLAPSE_WARNING_SECONDS } from '../src/world/MajorCollapse';
import { WorldGenerator } from '../src/world/WorldGenerator';
import { architectureCell } from '../src/world/BlockArchitecture';

const anchor = { x: 30, y: 0, z: -30, tier: 0 };
const nearby = [{ x: 30, y: 0, z: -30 }];

test('major collapse warns first, damages three tiers, and keeps damage while any player is nearby', () => {
  const collapse = new MajorCollapse(() => 0);
  let warnings = 0, impacts = 0;
  collapse.onWarning = () => warnings++;
  collapse.onImpact = () => impacts++;
  assert.equal(collapse.advance(480, true, anchor, nearby), true);
  assert.equal(warnings, 1);
  assert.equal(collapse.getEvent()?.age, 0);
  assert.equal(collapse.isImpactAt(30, 0, -30), false);
  assert.equal(collapse.getAreas().length, 0);
  collapse.advance(COLLAPSE_WARNING_SECONDS - 0.1, true, anchor, nearby);
  assert.equal(impacts, 0);
  collapse.advance(0.1, true, anchor, nearby);
  assert.equal(impacts, 1);
  assert.equal(collapse.isImpactAt(30, 0, -30), true);
  assert.equal(collapse.isImpactAt(30, -30, -30), true);
  assert.equal(collapse.isImpactAt(30, -60, -30), true);
  assert.equal(collapse.isImpactAt(50, 0, -30), false);
  assert.equal(collapse.getAreas().length, 1);
  collapse.advance(COLLAPSE_BLOCK_SECONDS, true, anchor, nearby);
  assert.equal(collapse.getEvent(), null);
  assert.equal(collapse.getAreas().length, 1);
  collapse.advance(1, true, anchor, [{ x: 1000, y: 0, z: 1000 }, nearby[0]]);
  assert.equal(collapse.getAreas().length, 1);
  collapse.advance(1, true, anchor, [{ x: 1000, y: 0, z: 1000 }]);
  assert.equal(collapse.getAreas().length, 0);
});

test('death and dream change reset survival but do not erase regular event timing', () => {
  const collapse = new MajorCollapse(() => 0);
  collapse.advance(400, true, anchor, nearby);
  collapse.recordDeath();
  collapse.clearWorld();
  collapse.advance(199, true, anchor, nearby);
  assert.equal(collapse.getEvent(), null);
  collapse.advance(1, true, anchor, nearby);
  assert.ok(collapse.getEvent());
});

test('late joiner restores warning and can take over impact and cooldown', () => {
  const host = new MajorCollapse(() => 0);
  host.advance(480, true, anchor, nearby);
  host.advance(2, true, anchor, nearby);
  const successor = new MajorCollapse(() => 0);
  assert.equal(successor.restore(JSON.parse(JSON.stringify(host.snapshot()))), true);
  assert.equal(successor.getEvent()?.age, 2);
  successor.advance(3, true, anchor, nearby);
  assert.equal(successor.getAreas().length, 1);
  successor.advance(10, true, anchor, nearby);
  assert.equal(successor.getEvent(), null);
  successor.recordDeath();
  successor.advance(280, true, anchor, nearby);
  assert.equal(successor.getEvent(), null);
});

test('invalid collapse snapshots are rejected without changing the simulation', () => {
  const collapse = new MajorCollapse(() => 0);
  const before = collapse.snapshot();
  assert.equal(collapse.restore({ ...before, areas: [{ id: 1, x: NaN, y: 0, z: 0, tier: 0 }] }), false);
  assert.equal(collapse.restore({ ...before, clock: { ...before.clock, elapsed: -1 } }), false);
  assert.deepEqual(collapse.snapshot(), before);
});

test('collapse modifies world collision and ceiling holes, then restores geometry when unloaded', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
    get(target, key) { return Reflect.get(target, key) ?? texture; },
  });
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  const candidate = Array.from(world.chunks.values()).flatMap((chunk: any) => chunk.colliders)
    .find((c: any) => {
      if (!c.cellKey || c.cellKey.startsWith('0:0:')) return false;
      const [tier, gx, gz] = c.cellKey.split(':').map(Number);
      // The collapse removes shelf bodies, not the floor beneath them.
      return architectureCell(gx, gz, tier, 1337).shelves.some(s => s.keyed);
    }) as any;
  assert.ok(candidate);
  const [tier] = candidate.cellKey.split(':').map(Number);
  const x = (candidate.minX + candidate.maxX) / 2, z = (candidate.minZ + candidate.maxZ) / 2;
  const area = { id: 1, x, y: candidate.topY, z, tier };
  const event = { ...area, age: COLLAPSE_WARNING_SECONDS };
  world.setCollapseState([area], event);
  assert.equal(world.isPointInCeilingHole(x, z, tier), true);
  assert.equal(world.isPointInCeilingHole(x, z, tier - 1), true);
  assert.equal(world.isPointInCeilingHole(x, z, tier - 2), true);
  const colliders: any[] = [];
  world.queryNearbyColliders(x, z, colliders, 1);
  assert.equal(colliders.includes(candidate), false);
  assert.ok(colliders.some(c => c === world.collapseBlocker));
  world.setCollapseState([area], null);
  world.queryNearbyColliders(x, z, colliders, 1);
  assert.equal(colliders.includes(candidate), false);
  assert.equal(world.collapseBlocker, null);
  world.setCollapseState([], null);
  world.queryNearbyColliders(x, z, colliders, 1);
  assert.equal(colliders.includes(candidate), true);
});
