import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { WorldGenerator } from '../src/world/WorldGenerator';
import {
  WORLD_BIOME_THEMES,
  getWorldThemePalette,
  pickThemeForSeed,
  type WorldBiomeTheme,
} from '../src/world/WorldThemes';
import { RecursionAnomalyController } from '../src/world/RecursionAnomaly';
import { PlayerController } from '../src/player/PlayerController';
import { RemoteCharacterAvatar } from '../src/coop/CharacterModel';
import { AtmosphereAndPost } from '../src/graphics/AtmosphereAndPost';
import type { LibraryTextureSet } from '../src/graphics/ProceduralTextures';

function makeDummyTextures(): LibraryTextureSet {
  const mkTex = () => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  return {
    shelfMap: mkTex(),
    shelfHeight: mkTex(),
    shelfNormal: mkTex(),
    shelfRoughness: mkTex(),
    desolationShelfMap: mkTex(),
    desolationShelfHeight: mkTex(),
    desolationShelfNormal: mkTex(),
    desolationShelfRoughness: mkTex(),
    ceilingMap: mkTex(),
    ceilingNormal: mkTex(),
    desolationCeilingMap: mkTex(),
    desolationCeilingNormal: mkTex(),
    woodMap: mkTex(),
    woodNormal: mkTex(),
    woodRoughness: mkTex(),
    concreteMap: mkTex(),
    concreteNormal: mkTex(),
    concreteRoughness: mkTex(),
    sandMap: mkTex(),
    sandNormal: mkTex(),
    marbleMap: mkTex(),
    marbleNormal: mkTex(),
    marbleRoughness: mkTex(),
    pageMap: mkTex(),
    glowMap: mkTex(),
    plaqueMaps: [mkTex(), mkTex(), mkTex(), mkTex()],
    stairwellWallMap: mkTex(),
    door37Map: mkTex(),
    poolTileMap: mkTex(),
    atriumCeilingMap: mkTex(),
    chalkMaps: [mkTex(), mkTex()],
  };
}

function withDomStubs<T>(fn: (send: (type: string, code: string) => void) => T): T {
  const listeners = new Map<string, Set<(e: any) => void>>();
  const prevWin = (globalThis as any).window;
  const prevDoc = (globalThis as any).document;
  (globalThis as any).window = {
    addEventListener(type: string, cb: (e: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: (e: any) => void) {
      listeners.get(type)?.delete(cb);
    },
  };
  (globalThis as any).document = {
    pointerLockElement: {},
    createElement() {
      return {
        width: 384,
        height: 80,
        getContext() {
          return new Proxy({}, { get: () => () => {} });
        },
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const send = (type: string, code: string) => {
    for (const cb of listeners.get(type) ?? []) {
      cb({ code, repeat: false, preventDefault() {} });
    }
  };
  try {
    return fn(send);
  } finally {
    (globalThis as any).window = prevWin;
    (globalThis as any).document = prevDoc;
  }
}

test('v1.2 Variant B: any of the 4 gigastructure themes can become the starting realm & generates signature landmarks', () => {
  assert.equal(pickThemeForSeed(1337), 'archive', 'legacy seed 1337 keeps archive compatibility');

  // Verify random seeds hit all 4 themes evenly
  const seen = new Set<WorldBiomeTheme>();
  for (let s = 2000; s < 2040; s++) {
    seen.add(pickThemeForSeed(s));
  }
  for (const theme of WORLD_BIOME_THEMES) {
    assert.ok(seen.has(theme), `theme ${theme} must be selectable as a starting realm`);
    const pal = getWorldThemePalette(theme);
    assert.ok(pal.titleRu.length > 0);
  }

  const textures = makeDummyTextures();

  // Mega-Atrium: turquoise swimmable pool, cliffside waterfall, bus stop & office — ZERO bookshelves!
  const atriumWorld = new WorldGenerator(new THREE.Scene(), textures, 4444, { theme: 'atrium' });
  assert.equal(atriumWorld.getWorldTheme(), 'atrium');
  atriumWorld.updateAroundPlayer(0, 0, -24, true);
  const poolAnchor = atriumWorld.findNearestLandmark(0, 0, -24, 'pool');
  const waterfallAnchor = atriumWorld.findNearestLandmark(-8, 0, -24, 'waterfall');
  const wfDist = atriumWorld.getNearestWaterfallDistance(
    waterfallAnchor ? waterfallAnchor.x - 4 : -8.8,
    0,
    waterfallAnchor ? waterfallAnchor.z - 5 : -26.0
  );
  assert.ok(poolAnchor !== null, 'atrium spawns turquoise swimmable pool near start');
  assert.ok(waterfallAnchor !== null, 'atrium spawns cliffside waterfall near start');
  assert.ok(wfDist < 8.0, `atrium spawns waterfall near cliff edge (dist=${wfDist})`);
  assert.equal(atriumWorld.getRenderTotals().shelfBody, 0, 'atrium has zero library bookshelves');
  atriumWorld.dispose();

  // Flooded Sluices: Black Sphere Monolith + flooded swimmable basin — ZERO bookshelves!
  const sluiceWorld = new WorldGenerator(new THREE.Scene(), textures, 5555, { theme: 'sluice' });
  sluiceWorld.updateAroundPlayer(0, 0, -24, true);
  const monolithAnchor = sluiceWorld.findNearestLandmark(0, 0, -24, 'monolith_sphere');
  assert.ok(monolithAnchor !== null, 'sluice spawns Black Sphere Monolith near start');
  assert.equal(sluiceWorld.getRenderTotals().shelfBody, 0, 'sluice has zero library bookshelves');
  sluiceWorld.dispose();

  // Stairwell #37: recursive door #37 enfilade + repeating stairwell shaft
  const stairWorld = new WorldGenerator(new THREE.Scene(), textures, 6666, { theme: 'stairwell' });
  const enfilade = stairWorld.findNearestLandmark(0, 0, -8, 'door37_enfilade');
  const shaft = stairWorld.findNearestLandmark(0, 0, -16, 'stairwell37_shaft');
  assert.ok(enfilade !== null, 'stairwell #37 spawns recursive door enfilade near start');
  assert.ok(shaft !== null, 'stairwell #37 spawns recursive vertical stairwell shaft near start');
  stairWorld.dispose();
});

test('v1.2 Flashlight radius widened & matte wood/concrete direct specular glare suppressed', () => {
  const textures = makeDummyTextures();
  const world = new WorldGenerator(new THREE.Scene(), textures, 1337);
  const mats = world.getShelfMaterials();
  assert.equal(mats.wood.metalness, 0, 'wood shelf material is completely non-metallic');
  assert.equal(mats.concrete.metalness, 0, 'concrete shelf material is completely non-metallic');
  assert.ok(mats.wood.roughness >= 0.9, `wood shelf roughness >= 0.9 (${mats.wood.roughness})`);
  assert.ok(mats.concrete.roughness >= 0.95, `concrete shelf roughness >= 0.95 (${mats.concrete.roughness})`);

  withDomStubs(() => {
    const cam = new THREE.PerspectiveCamera();
    const scene = new THREE.Scene();
    const audio = new Proxy({}, { get: () => () => {} }) as any;
    const player = new PlayerController(cam, scene, world, audio) as any;
    assert.ok(player.spotMain.angle >= 0.64, `widened flashlight main cone angle (${player.spotMain.angle})`);
    assert.ok(player.spotSpill.angle >= 1.10, `widened flashlight spill cone angle (${player.spotSpill.angle})`);
  });
  world.dispose();
});

test('v1.2 Swimmable pool physics, shallow water wading splashes, underwater detection & fall damage negation', () => {
  withDomStubs((send) => {
    const splashes: Array<{ intensity: number; shallow: boolean }> = [];
    let strokes = 0;
    const audio = {
      playFootstep() {},
      playWallStep() {},
      playJump() {},
      playLand() {},
      playRoll() {},
      playSlide() {},
      playMantle() {},
      playQuickturn() {},
      playFatalImpact() {},
      playFlashlightToggle() {},
      playWaterSplash(intensity: number, shallow: boolean) {
        splashes.push({ intensity, shallow });
      },
      playSwimStroke() {
        strokes++;
      },
    };

    const poolFloor = { minX: -10, maxX: 10, minZ: -10, maxZ: 10, minY: -3.0, topY: -2.5, surface: 'concrete' as const };
    const fakeWorld = {
      queryNearbyColliders(_x: number, _z: number, out: any[]) {
        out.length = 0;
        out.push(poolFloor);
      },
      queryWaterAt(x: number, feetY: number, z: number, eyeOffset = 1.56) {
        if (x >= -5 && x <= 5 && z >= -5 && z <= 5 && feetY <= 0.08) {
          return {
            inWater: true,
            submergedDepth: Math.max(0, 0.0 - feetY),
            eyeSubmerged: feetY + eyeOffset < -0.03,
            surfaceY: 0.0,
            bottomY: -2.5,
            kind: 'pool' as const,
          };
        }
        if (x >= 12 && x <= 18 && z >= -5 && z <= 5 && feetY <= 0.25) {
          return {
            inWater: true,
            submergedDepth: 0.22,
            eyeSubmerged: false,
            surfaceY: 0.22,
            bottomY: 0.0,
            kind: 'shallow' as const,
          };
        }
        return null;
      },
      getGravityMultiplierAt: () => 1,
      getOverheadCeilingLimitY: () => 100,
      updateAroundPlayer() {},
      tryTriggerShelfTip() {},
      isEyeTrialActive: () => false,
    };

    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      fakeWorld as any,
      audio as any
    );
    player.isPlaying = true;

    // 1. Plunge into deep pool from high up (must enter swim, splash, NOT die from fall!)
    player.teleportTo(new THREE.Vector3(0, -1.9, 0), 0, 0);
    (player as any).fallPeakY = 22.0;
    player.velocity.set(0, -14.0, 0);
    player.update(1 / 60);

    assert.equal(player.isSwimming, true, 'enters swimming mode inside deep pool');
    assert.equal(player.isUnderwater, true, 'detects head submerged underwater');
    assert.equal(player.getAnimState(), 'swim', 'reports swim animation state for co-op');
    assert.equal(player.phase, 'normal', 'survives deep plunge into pool without fatal impact');
    assert.ok(splashes.length >= 1 && !splashes[0].shallow, 'plays full water plunge splash');

    // 2. Swim forward & ascend with Space
    const yBeforeAscend = player.position.y;
    send('keydown', 'KeyW');
    send('keydown', 'Space');
    for (let i = 0; i < 45; i++) player.update(1 / 60);
    assert.ok(player.position.y > yBeforeAscend + 0.5, 'Space ascends smoothly in swimming pool');
    assert.ok(strokes >= 1, 'triggers swim stroke sound while swimming');

    // 3. Shallow water sets currentSurface = 'water' without entering swim mode
    send('keyup', 'KeyW');
    send('keyup', 'Space');
    const shallowFloor = { minX: 11, maxX: 19, minZ: -6, maxZ: 6, minY: -0.5, topY: 0.0, surface: 'concrete' as const };
    fakeWorld.queryNearbyColliders = (_x: number, _z: number, out: any[]) => {
      out.length = 0;
      out.push(shallowFloor);
    };
    player.teleportTo(new THREE.Vector3(15, 0.01, 0), 0, 0);
    for (let i = 0; i < 6; i++) player.update(1 / 60);
    assert.equal(player.isSwimming, false, 'shallow canal does not force swimming');
    assert.equal(player.inShallowWater, true, 'detects shallow wading water');
    assert.equal(player.getCurrentSurface(), 'water', 'shallow water switches footstep surface to water');
  });
});

test('v1.2 Recursion anomaly: open-space check, 2m shrinking cycle, 1-cycle CRT collapse, permanent removal & co-op dual avatar', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
  camera.position.set(0, 1.7, 1.5);
  camera.lookAt(0, 1.35, 0);
  camera.updateMatrixWorld();

  const recursion = new RecursionAnomalyController(scene);

  // Rejects cramped spaces
  const crampedWorld = { isOpenSpaceForAnomaly: () => false } as any;
  assert.equal(
    recursion.spawnAtOpenPosition('cramped_spot', new THREE.Vector3(0, 1.35, 0), crampedWorld),
    false,
    'refuses to spawn Recursion anomaly in cramped space'
  );

  // Accepts open space
  const openWorld = { isOpenSpaceForAnomaly: () => true } as any;
  assert.equal(
    recursion.spawnAtOpenPosition('open_plaza_1', new THREE.Vector3(0, 1.35, 0), openWorld),
    true,
    'spawns Recursion anomaly in open space'
  );

  // Distance-driven Recursion: stepping inside shrinks smoothly, backing out regrows to 1.0x WITHOUT collapsing!
  const playerPos = new THREE.Vector3(0, 0, 1.15);
  let sawShrinking = false;
  for (let i = 0; i < 40; i++) {
    const res = recursion.update(1 / 30, i / 30, playerPos, 0, camera, openWorld);
    if (res.inRecursion && res.playerScale < 0.65) sawShrinking = true;
    assert.equal(res.justCollapsed, false, 'standing partway in must NOT auto-collapse on a timer');
  }
  assert.ok(sawShrinking, 'shrinks player proportionally to distance inside recursion field');

  // Backing out to 3.8m smoothly restores scale back to 1.0x while leaving anomaly intact
  playerPos.set(0, 0, 3.8);
  let regrownScale = 0;
  for (let i = 0; i < 45; i++) {
    const res = recursion.update(1 / 30, 2 + i / 30, playerPos, 0, camera, openWorld);
    regrownScale = res.playerScale;
  }
  assert.ok(regrownScale > 0.96, `backing out restores player back to 1.0x (got ${regrownScale})`);
  assert.equal(recursion.isLocationConsumed('open_plaza_1'), false, 'anomaly stays intact if player backs out');

  // Stepping into the center point-of-no-return (<= 0.48m) restores 1.0x, triggers CRT collapse & removes forever!
  let sawCollapse = false;
  let sawCrtActive = false;
  playerPos.set(0, 0, 0.32);
  for (let i = 0; i < 25; i++) {
    const res = recursion.update(1 / 30, 4 + i / 30, playerPos, 0, camera, openWorld);
    if (res.justCollapsed) {
      sawCollapse = true;
      assert.equal(res.playerScale, 1.0, 'returns player scale to 1.0 on crossing center');
    }
    if (res.crtCollapse.active) sawCrtActive = true;
  }

  assert.ok(sawCollapse, 'collapses upon crossing the center point-of-no-return');
  assert.ok(sawCrtActive, 'drives transparent CRT-TV horizontal collapse screen effect');
  assert.equal(
    recursion.isLocationConsumed('open_plaza_1'),
    true,
    'permanently consumes the anomaly location after 1 cycle'
  );
  assert.equal(
    recursion.spawnAtOpenPosition('open_plaza_1', new THREE.Vector3(0, 1.35, 0), openWorld),
    false,
    'consumed anomaly point can never respawn at the same location'
  );
  assert.equal(
    recursion.spawnAtOpenPosition('open_plaza_2', new THREE.Vector3(25, 1.35, 0), openWorld),
    true,
    'Recursion anomaly can still exist elsewhere on the map'
  );

  // Co-op remote avatar simultaneously shows shrinking primary body AND approaching full-size duplicate!
  withDomStubs(() => {
    const avatar = new RemoteCharacterAvatar('Peer', 'archivist');
    assert.equal(avatar.isRecursionDuplicateVisible(), false);
    avatar.setRecursionState(0.45);
    assert.equal(avatar.isRecursionDuplicateVisible(), true, 'remote peer shows side duplicate during recursion');
    avatar.setRecursionState(1.0);
    assert.equal(avatar.isRecursionDuplicateVisible(), false, 'duplicate hides once player returns to 1.0x');
    avatar.dispose();
  });

  recursion.dispose();
});

test('v1.2 AtmosphereAndPost integrates underwater tint & transparent CRT air-collapse inside merged dream pass (0 extra passes)', () => {
  const fakeRenderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    getSize: (v: THREE.Vector2) => v.set(1280, 720),
    getPixelRatio: () => 1,
    setClearColor() {},
    toneMappingExposure: 0.92,
  } as any;
  const atm = new AtmosphereAndPost(fakeRenderer, new THREE.Scene(), new THREE.PerspectiveCamera(), makeDummyTextures());
  const frag = atm.getDreamShaderSource();
  assert.ok(frag.includes('uUnderwater'), 'merged dream pass includes underwater tint/refraction');
  assert.ok(frag.includes('uCrtCollapse'), 'merged dream pass includes transparent horizontal CRT-TV collapse');
  const stats = atm.getPipelineStats();
  assert.equal(stats.sceneSamples, 4, 'retains single 4x MSAA sceneRT');
  assert.equal(stats.postSamples, 0, 'retains lean 0-MSAA postRT');
  assert.equal(stats.mergedOutputPass, true, 'no extra fullscreen render passes added');
  atm.dispose();
});
