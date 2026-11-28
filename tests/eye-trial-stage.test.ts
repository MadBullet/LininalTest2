import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { EyeTrialStage } from '../src/world/EyeTrialStage';
import { WorldGenerator } from '../src/world/WorldGenerator';

const texture = new THREE.Texture();
const textures = new Proxy({ plaqueMaps: [texture, texture, texture, texture] }, {
  get(target, key) { return Reflect.get(target, key) ?? texture; },
});

test('trial platforms and visual meshes agree on their collision and finish', () => {
  const stage = new EyeTrialStage(textures as never, 100, 20, -200);
  assert.equal(stage.platforms.length, 19);
  assert.deepEqual(stage.spawn.toArray(), [100, 20, -200]);
  assert.equal(stage.reachedFinish(stage.finish.x, stage.finish.y, stage.finish.z), true);
  assert.equal(stage.reachedFinish(stage.spawn.x, stage.spawn.y, stage.spawn.z), false);
  for (let i = 0; i < stage.platforms.length; i++) {
    const p = stage.platforms[i], c = stage.colliders[i];
    assert.equal(c.topY, p.y);
    assert.ok(Math.abs(c.maxX - c.minX - p.width) < 1e-9);
    assert.ok(Math.abs(c.maxZ - c.minZ - p.depth) < 1e-9);
    if (i) {
      const prev = stage.platforms[i - 1];
      const gap = prev.z - prev.depth / 2 - (p.z + p.depth / 2);
      assert.ok(gap > 0 && gap <= 1.3, `gap ${i}: ${gap}`);
      assert.ok(Math.abs(p.y - prev.y) < 0.5);
    }
  }
  stage.dispose();
});

test('real player controller can complete the prototype obstacle course by jumping', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const { PlayerController } = await import('../src/player/PlayerController');
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337);
    const original = scene.children.map(object => ({ object, visible: object.visible }));
    const stage = new EyeTrialStage(textures as never);
    world.enterEyeTrial(stage);
    assert.equal(world.isEyeTrialActive(), true);
    assert.ok(original.every(entry => !entry.object.visible));
    const trialColliders: any[] = [];
    world.queryNearbyColliders(0, 0, trialColliders, 0.1);
    assert.equal(trialColliders.length, 1);
    const audio = new Proxy({}, { get: () => () => {} });
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never) as any;
    player.position.copy(stage.spawn);
    player.isPlaying = true;
    let target = 1;
    let jumped = false;
    for (let i = 0; i < 15000 && target < stage.platforms.length; i++) {
      const p = stage.platforms[target];
      const dx = p.x - player.position.x, dz = p.z - player.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 0.55 && player.grounded) { target++; jumped = false; continue; }
      player.yaw = Math.atan2(-dx, -dz);
      player.keys.add('KeyW');
      if (!jumped && player.grounded && distance < 3.8) { player.jumpBufferTimer = 0.15; jumped = true; }
      player.update(1 / 60);
      assert.notEqual(player.phase, 'dead_blackout', `died before platform ${target}`);
      assert.ok(player.position.y > -8, `fell before platform ${target}: ${player.position.toArray()}`);
    }
    assert.equal(target, stage.platforms.length, `blocked before platform ${target}: ${player.position.toArray()}`);
    assert.ok(stage.reachedFinish(player.position.x, player.position.y, player.position.z));
    world.leaveEyeTrial(0, 0, 2.35);
    assert.equal(world.isEyeTrialActive(), false);
    assert.equal(stage.group.parent, null);
    assert.ok(original.every(entry => entry.object.visible === entry.visible));
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('local trial respawn preserves the shared dream and returns to the trial start', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const { PlayerController } = await import('../src/player/PlayerController');
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337);
    const stage = new EyeTrialStage(textures as never, 20000, 0, -20000);
    const audio = new Proxy({}, { get: () => () => {} });
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never);
    const saved = player.position.clone();
    world.enterEyeTrial(stage);
    player.teleportTo(stage.spawn);
    player.onRespawnOverride = () => { player.teleportTo(stage.spawn); return true; };
    player.position.set(20010, -5, -20050);
    player.respawnOnBalcony(true);
    assert.deepEqual(player.position.toArray(), stage.spawn.toArray());
    assert.equal(player.cycleCount, 1);
    assert.equal(world.getSeed(), 1337);
    assert.equal(world.isEyeTrialActive(), true);
    player.onRespawnOverride = undefined;
    world.leaveEyeTrial(saved.x, saved.y, saved.z);
    player.teleportTo(saved);
    assert.deepEqual(player.position.toArray(), saved.toArray());
    assert.equal(world.isEyeTrialActive(), false);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('trial session warns before a gust, respawns locally and restores the capture location', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement: null } });
  try {
    const { PlayerController } = await import('../src/player/PlayerController');
    const { EyeTrialSession } = await import('../src/world/EyeTrialSession');
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, textures as never, 1337);
    const audio = new Proxy({}, { get: () => () => {} });
    const player = new PlayerController(new THREE.PerspectiveCamera(), scene, world, audio as never);
    player.isPlaying = true;
    const session = new EyeTrialSession(world, player, textures as never);
    let warnings = 0, respawns = 0, finished = 0;
    session.onGustWarning = () => warnings++;
    session.onTrialRespawn = () => respawns++;
    session.onFinish = () => finished++;
    const capture = { position: new THREE.Vector3(12, 1, -24), yaw: 0.8, pitch: 0.1 };
    assert.equal(session.start(capture), true);
    assert.equal(session.start(capture), false);
    const start = player.position.clone();
    for (let i = 0; i < 70; i++) assert.equal(session.update(0.1).windX, 0);
    assert.equal(warnings, 1);
    for (let i = 0; i < 24; i++) assert.equal(session.update(0.1).windX, 0);
    assert.notEqual(session.update(0.1).windX, 0);
    player.position.set(20010, -3, -20030);
    player.respawnOnBalcony(true);
    assert.equal(respawns, 1);
    assert.deepEqual(player.position.toArray(), start.toArray());
    assert.equal(world.getSeed(), 1337);
    assert.equal(session.update(0.1).windX, 0);
    player.position.y = start.y - 13;
    session.update(0.1);
    assert.equal(player.phase, 'dead_blackout');
    player.respawnOnBalcony(true);
    assert.deepEqual(player.position.toArray(), start.toArray());
    assert.equal(respawns, 2);
    // The stage dimensions are public and deterministic, so reaching its last
    // platform can be verified independently from a rendered scene.
    const end = new EyeTrialStage(textures as never, 20000, 0, -20000);
    player.teleportTo(end.finish);
    end.dispose();
    session.update(0.1);
    assert.equal(session.isActive(), false);
    assert.equal(world.isEyeTrialActive(), false);
    assert.equal(finished, 1);
    assert.deepEqual(player.position.toArray(), capture.position.toArray());
    assert.equal(player.yaw, capture.yaw);
    assert.equal(player.pitch, capture.pitch);
    const priorDistance = player.maxDistanceMeters;
    session.start(capture);
    player.update(0.02);
    assert.equal(player.maxDistanceMeters, priorDistance);
    // A new room may reset the player before the local trial is cleaned up.
    player.teleportTo(new THREE.Vector3(1, 0, 2.35));
    session.cancel();
    assert.deepEqual(player.position.toArray(), [1, 0, 2.35]);
    assert.equal(world.isEyeTrialActive(), false);
    session.start(capture);
    session.cancel();
    assert.deepEqual(player.position.toArray(), [0, 0, 2.35]);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});
