import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { EyeEncounter, EyeTrialGusts } from '../src/world/EyeEncounter';

test('eye can capture only while the record-player event is active', () => {
  const eye = new EyeEncounter(() => 0);
  assert.equal(eye.update(1, false, true), null);
  assert.equal(eye.update(1, true, false), null);
  assert.equal(eye.update(0, true, true), 'captured');
  assert.equal(eye.isCameraLocked(), true);
  assert.equal(eye.getRemaining(), 5);
  assert.equal(eye.update(0.1, false, false), null);
  assert.equal(eye.isCameraLocked(), true);
  assert.equal(eye.update(4.9, false, false), 'trial');
});

test('mouse movement resists the gaze while the camera remains locked and escape requires looking away', () => {
  const eye = new EyeEncounter(() => 0.5);
  assert.equal(eye.resist(60, 60), null); // input before capture has no effect
  eye.update(0, true, true);
  assert.equal(eye.resist(NaN, 0), null);
  assert.equal(eye.resist(10000, 0), null); // single spikes are capped
  assert.ok(eye.getResistanceProgress() < 1);
  for (let i = 0; i < 5; i++) {
    assert.equal(eye.resist(i % 2 ? -60 : 60, 0), null);
    assert.equal(eye.isCameraLocked(), true);
  }
  assert.equal(eye.resist(0, -60), 'escaped');
  assert.equal(eye.isCameraLocked(), false);
  assert.equal(eye.update(1, true, true), null);
  assert.equal(eye.getPhase(), 'escaped');
  eye.update(0, true, false);
  assert.equal(eye.update(0, true, true), 'captured');
  assert.equal(eye.getResistanceProgress(), 0);
});

test('each participant reaches trial after their random 5 to 10 second deadline if not freed', () => {
  const fast = new EyeEncounter(() => 0), slow = new EyeEncounter(() => 1);
  fast.update(0, true, true); slow.update(0, true, true);
  assert.equal(fast.update(4.99, true, true), null);
  assert.equal(fast.update(0.02, true, true), 'trial');
  for (let i = 0; i < 10; i++) fast.resist(60, 0);
  assert.equal(fast.getPhase(), 'trial'); // resistance cannot undo a completed transfer
  assert.equal(slow.getResistanceProgress(), 0); // capture state is per participant
  assert.equal(slow.update(5.01, true, true), null);
  assert.equal(slow.update(4.99, true, true), 'trial');
  assert.equal(fast.update(1, false, false), null);
});

test('trial gust has a warning phase before it can push', () => {
  const gusts = new EyeTrialGusts();
  for (let i = 0; i < 70; i++) gusts.advance(0.1);
  assert.equal(gusts.getPhase(), 'warning');
  gusts.advance(99); assert.equal(gusts.getPhase(), 'warning');
  for (let i = 0; i < 25; i++) gusts.advance(0.1);
  assert.equal(gusts.getPhase(), 'gust');
  gusts.reset(); assert.equal(gusts.getPhase(), 'waiting');
});

test('player mouse input resists without rotating the locked view, and rotates again after escape', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const listeners = new Map<string, (event: any) => void>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener: (type: string, cb: (event: any) => void) => listeners.set(type, cb) } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { pointerLockElement: {} } });
  try {
    const THREE = await import('three');
    const { PlayerController } = await import('../src/player/PlayerController');
    const player = new PlayerController(new THREE.PerspectiveCamera(), new THREE.Scene(), {} as never, {} as never);
    player.isPlaying = true;
    const eye = new EyeEncounter(() => 0.5);
    player.gazeLock = eye;
    eye.update(0, true, true);
    const move = listeners.get('mousemove')!;
    const yaw = player.yaw, pitch = player.pitch;
    for (let i = 0; i < 7; i++) move({ movementX: 60, movementY: 0 });
    assert.equal(eye.getPhase(), 'escaped');
    assert.equal(player.yaw, yaw);
    assert.equal(player.pitch, pitch);
    move({ movementX: 20, movementY: 10 });
    assert.notEqual(player.yaw, yaw);
    assert.notEqual(player.pitch, pitch);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('locked camera stays aimed at the eye after the player moves', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { pointerLockElement: {} } });
  try {
    const THREE = await import('three');
    const { PlayerController } = await import('../src/player/PlayerController');
    const player = new PlayerController(new THREE.PerspectiveCamera(), new THREE.Scene(), {} as never, {} as never);
    const eye = new EyeEncounter(() => 0);
    eye.update(0, true, true);
    player.gazeLock = eye;
    player.gazeTarget = new THREE.Vector3(4, 4, -7);
    player.teleportTo(new THREE.Vector3(1, 0, 2));
    const forward = player.camera.getWorldDirection(new THREE.Vector3());
    const toEye = player.gazeTarget.clone().sub(player.camera.position).normalize();
    assert.ok(forward.dot(toEye) > 0.99999);
    player.teleportTo(new THREE.Vector3(-2, 1, 1));
    assert.ok(player.camera.getWorldDirection(new THREE.Vector3()).dot(player.gazeTarget.clone().sub(player.camera.position).normalize()) > 0.99999);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
  }
});
