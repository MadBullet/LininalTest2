import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AnomalyHazards, HazardEvent, HazardKind, HAZARD_KINDS, HAZARD_WARNING_SECONDS } from '../src/world/AnomalyHazards';

function state(kind: HazardKind, age: number): object {
  const event: HazardEvent = { id: 1, kind, x: 0, y: 0, z: 0, directionX: 1, directionZ: 0, age, triggered: false };
  if (kind === 'footstep_echo') event.shelfKey = '0:3:-5';
  return { version: 1, sequence: 1, nextIn: 0, event };
}

test('all anomalies warn before applying their effects and fade outside their region', () => {
  for (const kind of HAZARD_KINDS) {
    const h = new AnomalyHazards();
    let warnings = 0;
    h.onWarning = () => warnings++;
    assert.equal(h.restore(state(kind, 0)), true);
    assert.equal(warnings, 1);
    const neutral = h.effectsAt(2, 0, 0);
    assert.deepEqual(neutral, { windX: 0, windZ: 0, speedScale: 1, gravityScale: 1, mist: 0 });
    h.advance(HAZARD_WARNING_SECONDS, false);
    const effect = h.effectsAt(2, 0, 0);
    if (kind === 'breath') assert.ok(effect.windX < 0);
    if (kind === 'reverse_gravity') assert.ok(effect.gravityScale < 0);
    if (kind === 'ash_flow') { assert.ok(effect.windX > 0); assert.ok(effect.mist > 0); }
    if (kind === 'frozen_time') assert.ok(effect.speedScale < 1);
    assert.deepEqual(h.effectsAt(100, 0, 0), neutral);
  }
});

test('marked echo waits for warning and only triggers once', () => {
  const h = new AnomalyHazards();
  h.restore(state('footstep_echo', 0));
  assert.equal(h.markEchoTriggered(), false);
  h.advance(4, true);
  assert.equal(h.markEchoTriggered(), true);
  assert.equal(h.markEchoTriggered(), false);
  assert.equal(h.getEvent()?.triggeredAt, 4);
});

test('late join and authority migration preserve active warning and cooldown', () => {
  const host = new AnomalyHazards();
  let warnings = 0;
  host.onWarning = () => warnings++;
  const target = { x: 5, y: 2, z: -4, directionX: 1, directionZ: 0, shelfKey: '0:2:-2' };
  assert.equal(host.advance(45, true, () => target), true);
  assert.equal(warnings, 1);
  host.advance(2, true);
  const joiner = new AnomalyHazards();
  assert.equal(joiner.restore(JSON.parse(JSON.stringify(host.snapshot()))), true);
  assert.equal(joiner.getEvent()?.age, 2);
  joiner.advance(2, false);
  assert.equal(joiner.getEvent()?.age, 4);
  assert.equal(joiner.restore(host.snapshot()), true);
  host.advance(12.1, true);
  assert.equal(joiner.restore(host.snapshot()), true);
  assert.equal(joiner.getEvent(), null);
  assert.equal(joiner.advance(20, true, () => target), false);
  assert.equal(joiner.advance(30, true, () => target), true);
});

test('invalid snapshots are rejected without mutating anomaly state', () => {
  const h = new AnomalyHazards();
  assert.equal(h.restore(state('breath', 1)), true);
  const saved = h.snapshot();
  assert.equal(h.restore({ ...saved, event: { ...saved.event, x: NaN } }), false);
  assert.equal(h.restore({ ...saved, event: { ...saved.event, kind: 'unknown' } }), false);
  assert.deepEqual(h.snapshot(), saved);
});
