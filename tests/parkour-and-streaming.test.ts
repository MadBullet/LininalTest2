import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  PlayerController,
  FATAL_FALL_HEIGHT,
  ROLL_SURVIVAL_MAX_HEIGHT,
} from '../src/player/PlayerController';
import { AudioEngine } from '../src/audio/AudioEngine';
import { SOUND_CATALOG } from '../src/audio/SoundCatalog';
import { RemoteCharacterAvatar } from '../src/coop/CharacterModel';
import {
  WorldGenerator,
  MIN_RENDER_DISTANCE,
  MAX_RENDER_DISTANCE,
  DEFAULT_RENDER_DISTANCE,
  type AABBCollider,
} from '../src/world/WorldGenerator';

const box = (
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  minY: number,
  topY: number,
  surface: 'wood' | 'concrete' | 'stone' = 'wood'
): AABBCollider => ({ minX, maxX, minZ, maxZ, minY, topY, surface });

function withDomStubs<T>(
  run: (send: (type: string, code: string) => void) => T
): T {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const listeners: Record<string, Array<(e: any) => void>> = {};
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener(name: string, handler: (e: any) => void) {
        (listeners[name] ??= []).push(handler);
      },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { activeElement: null },
  });
  const send = (type: string, code: string) => {
    for (const fn of listeners[type] ?? []) {
      fn({ code, repeat: false, preventDefault() {} });
    }
  };
  try {
    return run(send);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

function makeFakeWorld(colliders: AABBCollider[]) {
  return {
    queryNearbyColliders(_x: number, _z: number, out: AABBCollider[]) {
      out.length = 0;
      for (const c of colliders) out.push(c);
    },
    getOverheadCeilingLimitY() {
      return Infinity;
    },
    getGravityMultiplierAt() {
      return 1;
    },
    updateAroundPlayer() {},
    tryTriggerShelfTip() {},
    isEyeTrialActive() {
      return false;
    },
  };
}

function makeAudioSpy() {
  const calls: Record<string, number> = {};
  const audio = new Proxy(
    {},
    {
      get: (_t, key: string) => (..._args: unknown[]) => {
        calls[key] = (calls[key] ?? 0) + 1;
      },
    }
  );
  return { audio, calls };
}

test('Catalyst springboard performs ledge-grab or brief plant delay, prioritizes vertical climb on Space, and checks surfaces under feet on hold', () => {
  withDomStubs((send) => {
    // 1. Standard railing/book stack approach while holding Space:
    //    goes through mantling or springboard_plant delay BEFORE launching upward,
    //    and climbs steeply upward with tightly bounded horizontal overshoot.
    const ground = box(-20, 20, -30, 30, -1, 0, 'stone');
    const bookStack = box(-0.36, 0.36, -1.2, -0.48, 0, 0.72, 'wood');
    const { audio, calls } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([ground, bookStack]) as never,
      audio as never
    ) as any;

    player.teleportTo(new THREE.Vector3(0, 0, 0.65), 0, 0);
    player.isPlaying = true;
    send('keydown', 'KeyW');
    send('keydown', 'ShiftLeft');
    player.velocity.z = -6.5;
    send('keydown', 'Space');

    let sawPrepPhase = false;
    let prepTicks = 0;
    let launchSpeedHoriz = 0;
    let launchVy = 0;
    let maxY = 0;
    for (let i = 0; i < 180; i++) {
      player.update(1 / 120);
      if (player.phase === 'mantling' || player.phase === 'springboard_plant') {
        sawPrepPhase = true;
        prepTicks++;
      }
      if (calls.playSpringboard === 1 && launchVy === 0) {
        launchVy = player.velocity.y;
        launchSpeedHoriz = Math.hypot(player.velocity.x, player.velocity.z);
      }
      maxY = Math.max(maxY, player.position.y);
    }

    assert.equal(sawPrepPhase, true, 'must enter mantle or springboard_plant beat before launching');
    assert.ok(prepTicks >= 20, `deliberate pre-launch beat lasts at least ~165ms (${prepTicks} ticks)`);
    assert.equal(calls.playSpringboard, 1, 'upward springboard fires once');
    assert.ok(launchVy >= 11.4, `strong vertical launch velocity (${launchVy})`);
    assert.ok(
      launchSpeedHoriz <= 3.3,
      `upward springboard caps horizontal carry for vertical focus (${launchSpeedHoriz})`
    );
    assert.ok(maxY >= 3.8, `reaches high vertical peak (${maxY})`);

    // 2. Under-feet hold check: standing/walking onto a book stack while holding E (or Space)
    //    triggers the plant + launch; standing on a wide flat floor does NOT springboard.
    const { audio: audio2, calls: calls2 } = makeAudioSpy();
    const player2 = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([ground, bookStack]) as never,
      audio2 as never
    ) as any;
    player2.teleportTo(new THREE.Vector3(0, 0.72, -0.84), 0, 0);
    player2.isPlaying = true;
    send('keydown', 'KeyW');
    send('keydown', 'KeyE');
    for (let i = 0; i < 80; i++) player2.update(1 / 120);
    assert.equal(
      calls2.playSpringboardForward,
      1,
      'holding E on a springboard prop beneath feet triggers forward springboard'
    );

    // Wide flat floor alone must NEVER trigger springboard on held E or Space
    const { audio: audio3, calls: calls3 } = makeAudioSpy();
    const player3 = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([ground]) as never,
      audio3 as never
    ) as any;
    player3.teleportTo(new THREE.Vector3(0, 0, 0), 0, 0);
    player3.isPlaying = true;
    send('keydown', 'KeyW');
    send('keydown', 'KeyE');
    for (let i = 0; i < 60; i++) player3.update(1 / 120);
    assert.equal(calls3.playSpringboardForward ?? 0, 0, 'flat floor never triggers forward springboard');
    assert.equal(calls3.playSpringboard ?? 0, 0, 'flat floor never triggers upward springboard');
  });
});

test('Wallrun neck-tethered camera limits, progressive edge resistance, and Q quickturn (180 deg vertical, ~76 deg horizontal)', () => {
  // 1) Vertical wallrun: symmetric left/right neck limit + weighted edge resistance + Q 180-deg quickturn + Space kick-off
  withDomStubs((send) => {
    const ground = box(-20, 20, -20, 20, -1, 0, 'stone');
    const tallWall = box(-3, 3, -3.5, -2.5, 0, 12, 'wood');
    const { audio, calls } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([ground, tallWall]) as never,
      audio as never
    ) as any;

    player.teleportTo(new THREE.Vector3(0, 1.0, -2.1), 0, -0.35);
    player.isPlaying = true;
    player.grounded = false;
    player.hasJumpedInAir = true;
    player.velocity.set(0, 5.2, -5.8);
    send('keydown', 'KeyW');

    // Enter vertical wallrun
    for (let i = 0; i < 12 && player.phase !== 'wallrun_vert'; i++) {
      player.update(1 / 120);
    }
    assert.equal(player.phase, 'wallrun_vert', 'entered vertical wallrun');

    // Measure turn speed near center vs near the left neck boundary
    const baseYaw = player.wallBaseYaw;
    player.yaw = baseYaw;
    player.applyLookDelta(0.10, 0);
    const stepCenter = Math.abs(player.yaw - baseYaw);

    player.yaw = baseYaw + 1.15; // near ~76 deg (1.32 rad) neck limit
    const beforeEdge = player.yaw;
    player.applyLookDelta(0.10, 0);
    const stepNearEdge = Math.abs(player.yaw - beforeEdge);
    assert.ok(
      stepNearEdge < stepCenter * 0.45,
      `vertical wallrun turn gets progressively heavier near neck limit (${stepNearEdge.toFixed(4)} vs ${stepCenter.toFixed(4)})`
    );

    // Aggressive turns left & right cannot exceed symmetric vertical neck limit (~76 deg)
    for (let i = 0; i < 40; i++) player.applyLookDelta(0.25, 0);
    assert.ok(Math.abs(player.yaw - baseYaw) <= 1.33, `left neck clamp respected (${player.yaw - baseYaw})`);
    for (let i = 0; i < 80; i++) player.applyLookDelta(-0.25, 0);
    assert.ok(Math.abs(player.yaw - baseYaw) <= 1.33, `right neck clamp respected (${player.yaw - baseYaw})`);

    // Re-center and test Q 180-deg quickturn (smoother 0.32s, halts upward climb, horizon +~3 deg)
    player.yaw = baseYaw;
    const yawBefore = player.yaw;
    const yBeforeQ = player.position.y;
    send('keydown', 'KeyQ');
    assert.equal(calls.playQuickturn, 1, 'quickturn sound triggered');
    assert.equal(player.velocity.y, 0, 'vertical wallrun Q immediately halts upward climb');

    for (let i = 0; i < 40; i++) player.update(1 / 120);
    assert.ok(
      Math.abs(Math.abs(player.yaw - yawBefore) - Math.PI) < 0.05,
      `vertical wallrun Q rotated 180 deg (${yawBefore} -> ${player.yaw})`
    );
    assert.ok(
      Math.abs(player.position.y - yBeforeQ) < 0.05,
      `vertical wallrun Q holds chosen height without climbing further (${yBeforeQ} -> ${player.position.y})`
    );
    assert.ok(
      player.pitch > 0.02 && player.pitch < 0.10,
      `pitch leveled closer to horizon but slightly above center (${player.pitch})`
    );
    assert.notEqual(player.phase, 'mantling', 'quickturn suppresses auto-mantling back onto the wall');

    send('keydown', 'Space');
    player.update(1 / 120);
    assert.equal(player.phase, 'normal');
    assert.ok(player.velocity.z > 5.0, `kicked outward away from wall (${player.velocity.z})`);
    assert.ok(player.velocity.y > 6.5, `strong vertical wall kick (${player.velocity.y})`);
  });

  // 2) Horizontal wallrun: hard <= 68 deg neck limit away from wall (~150-160 deg visible sector with FOV), weighted resistance, & Q turns ~62 deg away
  withDomStubs((send) => {
    const ground = box(-20, 20, -30, 30, -1, 0, 'stone');
    const rightWall = box(1.0, 2.0, -20, 4, 0, 12, 'wood');
    const { audio, calls } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([ground, rightWall]) as never,
      audio as never
    ) as any;

    player.teleportTo(new THREE.Vector3(0.58, 1.5, 0), -0.22, -0.25);
    player.isPlaying = true;
    player.grounded = false;
    player.hasJumpedInAir = true;
    player.velocity.set(2.1, 2.8, -5.8);
    send('keydown', 'KeyW');

    for (let i = 0; i < 15 && player.phase !== 'wallrun_horiz'; i++) {
      player.update(1 / 120);
    }
    assert.equal(player.phase, 'wallrun_horiz', 'entered horizontal wallrun');
    const baseYaw = player.wallBaseYaw; // 0 (along -Z)

    // Measure turn speed near center vs near the 68-degree away-from-wall neck stop
    player.yaw = baseYaw;
    player.applyLookDelta(0.10, 0);
    const stepCenter = Math.abs(player.yaw - baseYaw);

    player.yaw = baseYaw + THREE.MathUtils.degToRad(62); // near 68 deg neck stop
    const beforeEdge = player.yaw;
    player.applyLookDelta(0.10, 0);
    const stepNearEdge = Math.abs(player.yaw - beforeEdge);
    assert.ok(
      stepNearEdge < stepCenter * 0.45,
      `horizontal wallrun turn gets progressively heavier near 68 deg neck stop (${stepNearEdge.toFixed(4)} vs ${stepCenter.toFixed(4)})`
    );

    // Turning away from wall (left, +yaw) CANNOT exceed ~68 degrees
    for (let i = 0; i < 60; i++) player.applyLookDelta(0.25, 0);
    const maxAwayDeg = ((player.yaw - baseYaw) * 180) / Math.PI;
    assert.ok(maxAwayDeg <= 68.1 && maxAwayDeg >= 67.5, `hard ~68 deg clamp away from wall (${maxAwayDeg.toFixed(2)} deg)`);

    // Turning INTO right wall (-yaw) is tightly constrained (~10 deg) so camera doesn't clip into wall
    for (let i = 0; i < 60; i++) player.applyLookDelta(-0.25, 0);
    const maxTowardDeg = ((player.yaw - baseYaw) * 180) / Math.PI;
    assert.ok(maxTowardDeg >= -10.5 && maxTowardDeg <= -9.5, `cannot turn deep into solid wall (${maxTowardDeg.toFixed(2)} deg)`);

    // Reset to forward along wall and press Q: must turn ~62 deg AWAY from right wall (+yaw)
    player.yaw = baseYaw;
    send('keydown', 'KeyQ');
    assert.equal(calls.playQuickturn, 1, 'quickturn sound triggered on horizontal wallrun');

    for (let i = 0; i < 30; i++) player.update(1 / 120);
    const turnedDeg = ((player.yaw - baseYaw) * 180) / Math.PI;
    assert.ok(
      turnedDeg >= 58 && turnedDeg <= 67,
      `horizontal wallrun Q turned ~62 deg away from right wall (${turnedDeg.toFixed(1)} deg)`
    );
    assert.ok(
      player.pitch > 0.02 && player.pitch < 0.10,
      `horizontal wallrun pitch leveled closer to horizon (${player.pitch})`
    );
    assert.equal(player.phase, 'wallrun_horiz', 'remains on wall briefly so player can kick off after turning');

    send('keydown', 'Space');
    player.update(1 / 120);
    assert.equal(player.phase, 'normal');
    assert.ok(player.velocity.x < -3.5, `kicked away from right wall (${player.velocity.x})`);
  });
});

test('Landing roll (Ctrl / C) eliminates squat, saves falls between 13.8m and 20.5m, keeps deep falls fatal, and animates camera + co-op character', () => {
  const dropTest = (dropHeight: number, holdRoll: boolean, keyCode = 'KeyC') =>
    withDomStubs((send) => {
      const ground = box(-30, 30, -30, 30, -1, 0, 'concrete');
      const { audio, calls } = makeAudioSpy();
      const cam = new THREE.PerspectiveCamera();
      const player = new PlayerController(
        cam,
        new THREE.Scene(),
        makeFakeWorld([ground]) as never,
        audio as never
      ) as any;
      const sfxEvents: string[] = [];
      player.onLocalActionSfx = (kind: string) => sfxEvents.push(kind);

      player.teleportTo(new THREE.Vector3(0, dropHeight, 0), 0, 0);
      player.isPlaying = true;
      player.grounded = false;
      player.fallPeakY = dropHeight;
      player.velocity.set(0, -1, -5.0);
      send('keydown', 'KeyW');
      if (holdRoll) send('keydown', keyCode);

      let sawRollAnim = false;
      let sawCameraInverted = false;
      let minUpY = 1;
      const upVec = new THREE.Vector3();

      for (let i = 0; i < 360; i++) {
        player.update(1 / 120);
        if (player.getAnimState() === 'roll') {
          sawRollAnim = true;
          upVec.set(0, 1, 0).applyQuaternion(cam.quaternion);
          minUpY = Math.min(minUpY, upVec.y);
          if (upVec.y < -0.5) sawCameraInverted = true;
        }
      }

      return {
        phase: player.phase,
        squatAmplitude: player.squatAmplitude,
        sawRollAnim,
        sawCameraInverted,
        minUpY,
        calls,
        sfxEvents,
        finalUpY: new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion).y,
      };
    });

  // 1) 6m fall WITH KeyC -> smooth roll, zero squat, full 360 camera rotation, upright at end, roll SFX!
  const midRoll = dropTest(6.0, true, 'KeyC');
  assert.equal(midRoll.phase, 'normal');
  assert.equal(midRoll.sawRollAnim, true, 'entered roll anim state');
  assert.equal(midRoll.sawCameraInverted, true, `camera tumbled through 360 roll (minUpY=${midRoll.minUpY})`);
  assert.ok(midRoll.finalUpY > 0.95, `camera recovered cleanly upright (${midRoll.finalUpY})`);
  assert.equal(midRoll.squatAmplitude, 0, 'roll eliminates landing squat');
  assert.equal(midRoll.calls.playRoll, 1, 'played roll audio');
  assert.ok(midRoll.sfxEvents.includes('roll'), 'emitted co-op roll SFX event');

  // 2) 17.5m fall (> 13.8m FATAL_FALL_HEIGHT, < 20.5m ROLL_SURVIVAL_MAX_HEIGHT):
  //    FATAL without Ctrl, SURVIVED with ControlLeft!
  assert.ok(17.5 > FATAL_FALL_HEIGHT && 17.5 < ROLL_SURVIVAL_MAX_HEIGHT);
  const fatalNoRoll = dropTest(17.5, false);
  const savedWithCtrl = dropTest(17.5, true, 'ControlLeft');
  assert.equal(fatalNoRoll.phase, 'dead_blackout', '17.5m fall without roll is fatal');
  assert.equal(savedWithCtrl.phase, 'normal', '17.5m fall with Ctrl roll is survived');
  assert.equal(savedWithCtrl.sawRollAnim, true);
  assert.equal(savedWithCtrl.calls.playRoll, 1);

  // 3) 24m abyss fall (>= ROLL_SURVIVAL_MAX_HEIGHT): STILL FATAL even holding Ctrl!
  const abyssFall = dropTest(24.0, true, 'ControlLeft');
  assert.equal(abyssFall.phase, 'dead_blackout', '24m abyss drop remains fatal even with Ctrl held');

  // 4) Roll sound catalog variants & 3D remote playback
  const rollCat = SOUND_CATALOG.find((c) => c.id === 'roll');
  assert.ok(rollCat, 'roll category exists in SOUND_CATALOG');
  assert.deepEqual(
    rollCat!.variants.map((v) => v.id),
    ['roll_parkour_tuck', 'roll_soft_tumble', 'roll_heavy_shoulder']
  );
  const audio = new AudioEngine() as any;
  for (const v of rollCat!.variants) for (const f of v.files) audio.buffers.set(f, f);
  const remote: unknown[] = [];
  audio.playWorld3DBuffer = (buf: unknown) => remote.push(buf);
  audio.playRemotePlayerAction3D('roll', 'concrete', 0, 0, 0);
  assert.ok(remote.length >= 2, 'remote 3D roll playback emits layered foley buffers');

  // 5) External co-op character model animates 'roll' with a full 360 shoulder tumble and wraps cleanly back to sprint
  const oldDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const fakeCtx = new Proxy({}, { get: () => () => {} });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ width: 384, height: 80, getContext: () => fakeCtx }) },
  });
  try {
    const model = new RemoteCharacterAvatar('Runner', 'archivist') as any;
    model.applyNetworkState(0, 0, 0, 0, 0, -5.5, 0, 0, 'roll', false, false, false, true);
    let maxRollPitch = 0;
    for (let i = 0; i < 12; i++) {
      model.update(0.05);
      maxRollPitch = Math.max(maxRollPitch, Math.abs(model.bodyTilt.rotation.x));
    }
    assert.ok(maxRollPitch > 1.5, `remote co-op avatar pitches deeply through roll (${maxRollPitch})`);
    model.applyNetworkState(0, 0, -3, 0, 0, -6.0, 0, 0, 'sprint', false, false, false, false);
    for (let i = 0; i < 15; i++) model.update(0.05);
    assert.ok(Math.abs(model.bodyTilt.rotation.x) < 0.5, `avatar recovers smoothly out of roll (${model.bodyTilt.rotation.x})`);
  } finally {
    if (oldDoc) Object.defineProperty(globalThis, 'document', oldDoc);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('Uniform circular chunk streaming, Minecraft-style per-frame budgeting, and render distance slider bounds', () => {
  const texture = new THREE.Texture();
  const textures = new Proxy(
    { plaqueMaps: [texture, texture, texture, texture] },
    { get(t, k) { return Reflect.get(t, k) ?? texture; } }
  );
  const world = new WorldGenerator(new THREE.Scene(), textures as never, 1337) as any;
  assert.equal(world.getRenderDistance(), DEFAULT_RENDER_DISTANCE);

  // 1) Check circular symmetry & fog alignment across every render distance 2..6
  for (let dist = MIN_RENDER_DISTANCE; dist <= MAX_RENDER_DISTANCE; dist++) {
    world.setRenderDistance(dist, true);
    assert.equal(world.getRenderDistance(), dist);
    const maxAllowedR = dist + 0.55;
    let maxCardinal = 0;
    let maxDiagonal = 0;
    for (const ch of world.chunks.values()) {
      const r = Math.hypot(ch.cx, ch.cz);
      assert.ok(r <= maxAllowedR + 1e-6, `chunk (${ch.cx},${ch.cz}) exceeds circular radius ${maxAllowedR}`);
      if (ch.cx === 0 || ch.cz === 0) maxCardinal = Math.max(maxCardinal, r);
      if (Math.abs(ch.cx) === Math.abs(ch.cz)) maxDiagonal = Math.max(maxDiagonal, r);
    }
    assert.ok(
      Math.abs(maxCardinal - maxDiagonal) <= 0.85,
      `uniform circular reach at R=${dist}: cardinal=${maxCardinal.toFixed(2)}, diag=${maxDiagonal.toFixed(2)}`
    );

    const rimMeters = world.getRenderDistanceMeters();
    const fogStart = world.fogUniforms.uFogFadeStart.value;
    const fogEnd = world.fogUniforms.uFogFadeEnd.value;
    assert.ok(
      fogStart < fogEnd && fogEnd < rimMeters,
      `fog fades uniformly inside circular chunk rim (${fogStart} < ${fogEnd} < ${rimMeters})`
    );
  }

  // 2) Minecraft-style incremental budgeted streaming on movement (force = false):
  //    moves player far away -> loads immediate safety core right away, queues outer circular
  //    rings nearest-first, and drains incrementally across subsequent ticks!
  world.setRenderDistance(4, true);
  world.lastStreamTickMs = -1000;
  world.updateAroundPlayer(500, 0, 500, false);
  const queuedAfterMove = world.getPendingChunkCount();
  assert.ok(queuedAfterMove > 10, `outer rings queued for budgeted streaming (${queuedAfterMove})`);

  // Verify nearest-first radial sort order on the remaining queue
  const queue = world.pendingChunkQueue as Array<{ distSq: number }>;
  for (let i = 1; i < queue.length; i++) {
    assert.ok(queue[i - 1].distSq <= queue[i].distSq, 'pending chunk queue sorted nearest-first');
  }

  // Verify immediate core chunk under player (cx, cz, 0) is ALREADY loaded synchronously for airtight physics
  const span = 8 * 2.1;
  const cx = Math.floor(500 / span);
  const cz = Math.floor(500 / span);
  assert.equal(world.chunks.has(`${cx},${cz},0`), true, 'immediate core chunk under player always loaded synchronously');

  // Drain across frames and confirm queue shrinks smoothly to 0
  let steps = 0;
  while (world.getPendingChunkCount() > 0 && steps < 200) {
    world.lastStreamTickMs = -1000; // simulate next frame
    world.updateAroundPlayer(500, 0, 500, false);
    steps++;
  }
  assert.equal(world.getPendingChunkCount(), 0, 'all queued circular chunks streamed cleanly');
  assert.ok(steps >= 5, `streamed progressively over multiple frames (${steps}) instead of stalling 1 frame`);
});

test('Auto-mantle avoids accidental side grabs on railings, book stacks, and off-angle ledges while still climbing when looking straight at them', () => {
  // 1) Running and jumping straight along a narrow bridge right beside a railing does NOT snag the railing
  withDomStubs((send) => {
    const bridge = box(-2, 2, -20, 4, -0.5, 0, 'wood');
    const rightRailing = box(0.55, 0.72, -18, 2, 0, 0.96, 'wood');
    const { audio } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([bridge, rightRailing]) as never,
      audio as never
    ) as any;

    player.teleportTo(new THREE.Vector3(0.16, 0, 1.0), 0, 0);
    player.isPlaying = true;
    send('keydown', 'KeyW');
    player.velocity.set(0, 0, -4.15);
    send('keydown', 'Space');
    send('keyup', 'Space');

    let mantledRailing = false;
    for (let i = 0; i < 100; i++) {
      player.update(1 / 120);
      if (player.phase === 'mantling') mantledRailing = true;
    }
    assert.equal(mantledRailing, false, 'jumping parallel beside a railing never accidentally mantles it');
  });

  // 2) Jumping past a book stack at an off-angle (~52 deg away) does NOT snag it;
  //    normal quick jump past a low book stack without holding springboard also does NOT hijack into mantle.
  withDomStubs((send) => {
    const floor = box(-10, 10, -10, 10, -0.5, 0, 'wood');
    const bookStack = box(-0.35, 0.35, -1.2, -0.5, 0, 0.65, 'wood');
    const { audio } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([floor, bookStack]) as never,
      audio as never
    ) as any;

    // Look 52 deg to the left of the book stack while jumping forward
    player.teleportTo(new THREE.Vector3(0, 0, -0.05), 0.92, 0);
    player.isPlaying = true;
    player.grounded = false;
    player.hasJumpedInAir = true;
    player.velocity.set(-3.2, 2.0, -2.6);
    send('keydown', 'KeyW');
    assert.equal(
      player.canMantleAhead(),
      false,
      'off-angle gaze past a book stack does not offer auto-mantle'
    );

    // Rising normal tap jump straight over a low book stack (NOT holding Space/E) does not hijack into mantle
    player.teleportTo(new THREE.Vector3(0, 0.05, 0.02), 0, 0);
    player.isPlaying = true;
    player.grounded = false;
    player.hasJumpedInAir = true;
    player.velocity.set(0, 5.2, -4.15);
    send('keydown', 'KeyW');
    assert.equal(
      player.canMantleAhead(),
      false,
      'normal upward jump over a low book stack without holding springboard key is not hijacked by mantle'
    );
  });

  // 3) Looking directly at a railing OR a tall shelf and jumping straight into it DOES cleanly climb
  withDomStubs((send) => {
    const floor = box(-10, 10, -10, 10, -0.5, 0, 'wood');
    const frontRailing = box(-2.5, 2.5, -1.25, -1.1, 0, 0.96, 'wood');
    const { audio } = makeAudioSpy();
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([floor, frontRailing]) as never,
      audio as never
    ) as any;

    // Facing straight at frontRailing (-Z), jumping into it
    player.teleportTo(new THREE.Vector3(0, 0.15, -0.68), 0, 0);
    player.isPlaying = true;
    player.grounded = false;
    player.hasJumpedInAir = true;
    player.velocity.set(0, 1.8, -3.5);
    send('keydown', 'KeyW');
    assert.equal(
      player.canMantleAhead(),
      true,
      'looking directly at a railing and jumping straight into it intentionally climbs it'
    );

    // Tall shelf ahead: looking straight -> climbs; looking 60 deg away -> ignores
    const tallShelf = box(-2, 2, -2.0, -1.0, 0, 1.9, 'wood');
    const player2 = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      makeFakeWorld([floor, tallShelf]) as never,
      audio as never
    ) as any;
    player2.teleportTo(new THREE.Vector3(0, 0.6, -0.52), 0, 0);
    player2.isPlaying = true;
    player2.grounded = false;
    player2.velocity.set(0, 1.0, -3.5);
    send('keydown', 'KeyW');
    assert.equal(player2.canMantleAhead(), true, 'direct gaze toward tall shelf triggers mantle');

    player2.yaw = 1.08; // ~62 deg off-angle
    assert.equal(player2.canMantleAhead(), false, 'looking 62 deg away from tall shelf prevents accidental grab');
  });
});

