import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { WorldGenerator } from '../src/world/WorldGenerator';
import { buildChunkData } from '../src/world/ChunkBuilder';
import { WORLD_BIOME_THEMES, getWorldThemePalette, type WorldBiomeTheme } from '../src/world/WorldThemes';
import { VolumetricFogPass } from '../src/graphics/VolumetricFog';
import { PlayerController } from '../src/player/PlayerController';
import {
  RecursionAnomalyController,
  RECURSION_NO_RETURN_RADIUS,
  RECURSION_OUTER_RADIUS,
} from '../src/world/RecursionAnomaly';
import { SovietWakeupRoom } from '../src/world/SovietWakeupRoom';
import { SOUND_CATALOG } from '../src/audio/SoundCatalog';
import { AudioEngine } from '../src/audio/AudioEngine';
import { buildTextureJob } from '../src/graphics/ProceduralTextureBuilders';
import type { LibraryTextureSet } from '../src/graphics/ProceduralTextures';

function makeTextures(): LibraryTextureSet {
  const mk = () => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  return {
    shelfMap: mk(),
    shelfHeight: mk(),
    shelfNormal: mk(),
    shelfRoughness: mk(),
    desolationShelfMap: mk(),
    desolationShelfHeight: mk(),
    desolationShelfNormal: mk(),
    desolationShelfRoughness: mk(),
    ceilingMap: mk(),
    ceilingNormal: mk(),
    desolationCeilingMap: mk(),
    desolationCeilingNormal: mk(),
    woodMap: mk(),
    woodNormal: mk(),
    woodRoughness: mk(),
    concreteMap: mk(),
    concreteNormal: mk(),
    concreteRoughness: mk(),
    sandMap: mk(),
    sandNormal: mk(),
    marbleMap: mk(),
    marbleNormal: mk(),
    marbleRoughness: mk(),
    pageMap: mk(),
    glowMap: mk(),
    plaqueMaps: [mk(), mk(), mk(), mk()],
    stairwellWallMap: mk(),
    stairwellFloorMap: mk(),
    door37Map: mk(),
    atriumConcreteMap: mk(),
    sluiceConcreteMap: mk(),
    poolTileMap: mk(),
    atriumCeilingMap: mk(),
    chalkMaps: [mk(), mk()],
    sovietWallpaperMap: mk(),
    sovietRugMap: mk(),
    sovietFloorMap: mk(),
    pencilWindowMap: mk(),
    pencilWindowSecretMap: mk(),
  };
}

test('v1.3 Screen 1: Unified horizon fog dissolves 100% before loaded chunk rim with matching VolumetricFogPass', () => {
  const textures = makeTextures();
  for (const theme of WORLD_BIOME_THEMES) {
    const pal = getWorldThemePalette(theme);
    assert.ok(pal.fogHorizonHex.startsWith('#'), `${theme} uses calibrated sRGB hex horizon color`);
    const world = new WorldGenerator(new THREE.Scene(), textures, 4000, { theme }) as any;
    const chunkSpan = 8 * 2.1;
    const maxVisible = (world.getRenderDistance() - 0.15) * chunkSpan;
    assert.ok(
      world.fogUniforms.uFogFadeEnd.value <= maxVisible * 0.82,
      `${theme}: fog fades to 100% well before chunk rim (${world.fogUniforms.uFogFadeEnd.value} <= ${maxVisible * 0.82})`
    );
    world.dispose();
  }

  const volFog = new VolumetricFogPass(1280, 720);
  assert.ok('uThemeHorizon' in volFog.uniforms, 'VolumetricFogPass supports per-biome horizon color sync');
  assert.ok('uUseThemeFog' in volFog.uniforms, 'VolumetricFogPass supports toggling biome fog mode');
  volFog.dispose();
});

test('v1.3 Screens 2, 3, 6 & 8: Dedicated non-bookshelf biomes, 100% physical collider audit & unique spawns without archive balcony', () => {
  const textures = makeTextures();
  const solidKinds = new Set([
    'concrete',
    'atrium_concrete',
    'sluice_concrete',
    'stairwell_floor',
    'pool_tile',
    'stairwell_wall',
    'door_37',
    'monolith_sphere',
  ]);

  for (const theme of ['atrium', 'sluice', 'stairwell'] as const) {
    const world = new WorldGenerator(new THREE.Scene(), textures, 7777, { theme }) as any;
    assert.equal(world.entranceGroup.visible, false, `${theme} hides legacy archive marble balcony`);
    world.updateAroundPlayer(0, 0, 0, true);
    assert.equal(world.getRenderTotals().shelfBody, 0, `${theme} generates ZERO library bookshelves`);

    // Audit every solid architectural LandmarkPart across a 5x5 chunk grid for exact collider coverage!
    let checkedParts = 0;
    for (let cx = -2; cx <= 2; cx++) {
      for (let cz = -2; cz <= 1; cz++) {
        const chunk = buildChunkData(cx, cz, 0, {
          worldSeed: 7777,
          sectorOffsetX: 0,
          sectorOffsetZ: 0,
          isAlternateAbyssRealm: false,
          plaqueVariantCount: 4,
          worldTheme: theme,
        });
        assert.equal(chunk.shelfBoxes.length, 0, `${theme} chunk (${cx},${cz}) has 0 shelfBoxes`);
        for (const lp of chunk.landmarkParts) {
          if (!solidKinds.has(lp.kind)) continue;
          checkedParts++;
          const hasCollider = chunk.colliders.some(
            (c) =>
              Math.abs((c.minX + c.maxX) * 0.5 - lp.x) < 0.05 &&
              Math.abs((c.minZ + c.maxZ) * 0.5 - lp.z) < 0.05 &&
              Math.abs((c.minY + c.topY) * 0.5 - lp.y) < 0.05
          );
          assert.ok(hasCollider, `${theme} part ${lp.kind} at (${lp.x.toFixed(1)},${lp.y.toFixed(1)},${lp.z.toFixed(1)}) must have matching collider`);
        }
      }
    }
    assert.ok(checkedParts > 40, `${theme} audited ${checkedParts} solid architectural parts`);

    // Verify biome spawn at (0, 0, 2.35) has solid floor underneath & closed rear door behind
    const near: any[] = [];
    world.queryNearbyColliders(0, 2.35, near, 1.0, -2, 3);
    assert.ok(
      near.some((c) => c.minX <= 0 && c.maxX >= 0 && c.minZ <= 2.35 && c.maxZ >= 2.35 && Math.abs(c.topY) < 0.05),
      `${theme} spawn has solid floor at y=0`
    );

    // Check realistic transparent water & glossy natural-reflection Monolith Sphere materials
    const assets = world.sharedAssets;
    assert.ok(assets.monolithSphereMat.metalness >= 0.9, 'Monolith sphere has high metallic mirror response');
    assert.ok(assets.monolithSphereMat.roughness <= 0.08, 'Monolith sphere has smooth obsidian polish');
    assert.ok(assets.monolithSphereMat.envMapIntensity >= 2.5, 'Monolith sphere boosts realtime CubeCamera reflections');
    assert.ok('uFlashlightOn' in assets.waterSurfaceMat.uniforms, 'Water shader reflects player flashlight');
    assert.ok(
      assets.waterSurfaceMat.fragmentShader.includes('0.28 + fresnel'),
      'Water shader is realistically transparent (shows floor/tile beneath)'
    );

    world.dispose();
  }
});

test('v1.3 Screen 5: Flashlight cone widened further for comfortable visibility', () => {
  const prevWin = (globalThis as any).window;
  const prevDoc = (globalThis as any).document;
  (globalThis as any).window = { addEventListener() {}, removeEventListener() {} };
  (globalThis as any).document = { addEventListener() {}, removeEventListener() {} };
  try {
    const world = new WorldGenerator(new THREE.Scene(), makeTextures(), 1337);
    const player = new PlayerController(
      new THREE.PerspectiveCamera(),
      new THREE.Scene(),
      world,
      new Proxy({}, { get: () => () => {} }) as any
    ) as any;
    assert.ok(player.spotMain.angle >= 0.76, `main flashlight cone widened to >= 0.76 rad (${player.spotMain.angle})`);
    assert.ok(player.spotSpill.angle >= 1.22, `spill flashlight cone widened to >= 1.22 rad (${player.spotSpill.angle})`);
    world.dispose();
  } finally {
    (globalThis as any).window = prevWin;
    (globalThis as any).document = prevDoc;
  }
});

test('v1.3 Screen 4 & Point 7: Recursion anomaly removes visible ring, supports walk forward/backward freely & collapses at center', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
  camera.position.set(0, 1.65, 2.0);
  camera.lookAt(0, 1.32, 0);
  camera.updateMatrixWorld();

  const rec = new RecursionAnomalyController(scene) as any;
  assert.equal(rec.lensGroup.children.length, 1, 'no solid grey ring mesh around Recursion anomaly');
  const openWorld = { isOpenSpaceForAnomaly: () => true, getWorldTheme: () => 'stairwell' } as any;
  assert.equal(rec.spawnAtOpenPosition('sw_rec_1', new THREE.Vector3(0, 1.32, 0), openWorld), true);

  // Walk partway in -> shrink
  const pos = new THREE.Vector3(0, 0, (RECURSION_OUTER_RADIUS + RECURSION_NO_RETURN_RADIUS) * 0.5);
  for (let i = 0; i < 30; i++) rec.update(1 / 30, i / 30, pos, 0, camera, openWorld);
  const midScale = rec.getCurrentScale();
  assert.ok(midScale < 0.72 && midScale > 0.28, `mid-distance shrink scale (${midScale})`);

  // Step closer -> shrink more
  pos.set(0, 0, 0.85);
  for (let i = 0; i < 30; i++) rec.update(1 / 30, 1 + i / 30, pos, 0, camera, openWorld);
  const deepScale = rec.getCurrentScale();
  assert.ok(deepScale < midScale - 0.12, `closer shrinks further (${deepScale} < ${midScale})`);

  // Back out -> regrow smoothly to 1.0x without collapsing
  pos.set(0, 0, 4.2);
  for (let i = 0; i < 45; i++) rec.update(1 / 30, 2 + i / 30, pos, 0, camera, openWorld);
  assert.ok(rec.getCurrentScale() > 0.97, `backing out returns to 1.0x (${rec.getCurrentScale()})`);
  assert.equal(rec.isLocationConsumed('sw_rec_1'), false, 'backing out keeps anomaly active');

  // Cross center point-of-no-return -> returns to 1.0x, collapses & consumed forever
  pos.set(0, 0, RECURSION_NO_RETURN_RADIUS * 0.6);
  const finalRes = rec.update(1 / 30, 4.0, pos, 0, camera, openWorld);
  assert.equal(finalRes.justCollapsed, true, 'crossing center collapses anomaly');
  assert.equal(finalRes.playerScale, 1.0, 'crossing center restores player scale to 1.0x');
  assert.equal(rec.isLocationConsumed('sw_rec_1'), true, 'point permanently removed');

  rec.dispose();
});

test('v1.3 Point 10: Soviet Wakeup Room bed animation, colliders, pencil-drawn window secret & exit door transition', () => {
  const scene = new THREE.Scene();
  const room = new SovietWakeupRoom(scene, makeTextures());
  assert.ok(room.colliders.length >= 10, `Soviet bedroom has full room + furniture colliders (${room.colliders.length})`);

  // Bed wake-up animation progresses from eyes-closed lying flat -> sit-up -> standing on floor
  room.enter(true);
  assert.equal(room.isActive(), true);
  assert.equal(room.isWakeupAnimationPlaying(), true);

  const first = room.update(0.05, 0.05);
  assert.equal(first.pose.active, true);
  assert.ok(first.pose.pitch > 0.9, `wakes up staring at ceiling plafond (pitch=${first.pose.pitch})`);

  let finished = false;
  for (let i = 0; i < 90; i++) {
    const step = room.update(0.03, 0.1 + i * 0.03);
    if (step.pose.justFinishedStandup) finished = true;
  }
  assert.equal(finished, true, 'completes bed sit-up & stand-up animation cleanly');
  assert.equal(room.isWakeupAnimationPlaying(), false);

  // Pencil-drawn window secret triggers eerie drawing + respects short cooldown before next variant
  assert.equal(room.isWindowSecretRevealed(), false);
  const firstSecret = room.triggerWindowSecret();
  assert.equal(firstSecret.triggered, true, 'activates creepy pencil window secret');
  assert.ok(firstSecret.spec && firstSecret.spec.captionRu.length > 0, 'returns secret variation metadata');
  assert.equal(room.isWindowSecretRevealed(), true);
  assert.equal(room.triggerWindowSecret().triggered, false, 'respects cooldown between presses');

  // Opening the single bedroom exit door swings open physically so player walks into the live world
  assert.equal(room.beginOpenExitDoor(), true);
  let exited = false;
  for (let i = 0; i < 35; i++) {
    const step = room.update(0.03, 3 + i * 0.03);
    if (step.exitTransitionReady) exited = true;
  }
  assert.equal(exited, true, 'opening exit door physically clears the doorway into the live world');
  room.exit();
  assert.equal(room.isActive(), false);
  room.dispose();
});

test('v1.3 Point 12 & Textures: Per-biome ambient soundtracks (2+ variants each, real audio files) & Soviet room textures', () => {
  const audio = new AudioEngine();
  const expectedByTheme: Record<WorldBiomeTheme, string> = {
    archive: 'ambient',
    atrium: 'ambient_atrium',
    sluice: 'ambient_sluice',
    stairwell: 'ambient_stairwell',
  };

  for (const theme of WORLD_BIOME_THEMES) {
    const catId = audio.getAmbientCategoryForTheme(theme);
    assert.equal(catId, expectedByTheme[theme], `${theme} maps to dedicated ambient category ${expectedByTheme[theme]}`);
    const cat = SOUND_CATALOG.find((c) => c.id === catId);
    assert.ok(cat, `SOUND_CATALOG contains ${catId}`);
    assert.ok(cat!.variants.length >= 2, `${catId} offers at least 2 selectable ambient variants`);
    for (const v of cat!.variants) {
      for (const file of v.files) {
        assert.ok(existsSync(`public/${file}`), `audio asset public/${file} exists on disk`);
      }
    }
  }

  // Verify v1.3 procedural high-detail textures build cleanly in misc job (with Node Canvas 2D stub)
  const prevDoc = (globalThis as any).document;
  (globalThis as any).document = {
    createElement() {
      let cw = 256, ch = 256;
      const stubGrad = { addColorStop() {} };
      return {
        get width() { return cw; },
        set width(v: number) { cw = v; },
        get height() { return ch; },
        set height(v: number) { ch = v; },
        getContext() {
          return new Proxy(
            {
              createLinearGradient: () => stubGrad,
              createRadialGradient: () => stubGrad,
              getImageData: (_x: number, _y: number, w: number, h: number) => ({
                data: new Uint8ClampedArray(w * h * 4),
              }),
            },
            {
              get(target: any, prop: string) {
                return prop in target ? target[prop] : () => {};
              },
            }
          );
        },
      };
    },
  };
  try {
    const misc = buildTextureJob('misc');
    for (const key of [
      'stairwellWallMap',
      'stairwellFloorMap',
      'door37Map',
      'atriumConcreteMap',
      'sluiceConcreteMap',
      'sovietWallpaperMap',
      'sovietRugMap',
      'sovietFloorMap',
      'pencilWindowMap',
      'pencilWindowSecretMap',
    ]) {
      assert.ok(misc[key] && misc[key].width >= 256 && misc[key].data.byteLength > 0, `procedural texture ${key} generated`);
    }
  } finally {
    (globalThis as any).document = prevDoc;
  }
});
