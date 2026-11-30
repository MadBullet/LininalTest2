import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { WorldGenerator, type AABBCollider } from '../src/world/WorldGenerator';
import { MajorCollapse } from '../src/world/MajorCollapse';
import { VolumetricFogPass } from '../src/graphics/VolumetricFog';
import { AtmosphereAndPost } from '../src/graphics/AtmosphereAndPost';
import { RealtimeReflections } from '../src/graphics/RealtimeReflections';
import { CollapseVisuals } from '../src/world/CollapseVisuals';
import { PlayerController } from '../src/player/PlayerController';
import { shouldRefreshVoiceAcoustics } from '../src/coop/VoiceChat';
import { buildTextureJob } from '../src/graphics/ProceduralTextureBuilders';
import { createLibraryTexturesAsync } from '../src/graphics/ProceduralTextures';
import { architectureCell } from '../src/world/BlockArchitecture';

function makeStubTextures() {
  const tex = new THREE.Texture();
  return new Proxy(
    { plaqueMaps: [tex, tex, tex, tex] },
    { get(target, key) { return Reflect.get(target, key) ?? tex; } }
  );
}

test('2x2 regional batching enables real Three.js Frustum culling while keeping shadow policy balanced and EyeTrial hiding intact', () => {
  const scene = new THREE.Scene();
  const world = new WorldGenerator(scene, makeStubTextures() as never, 1337);
  const regionMeshes = world.getRegionMeshes();
  assert.ok(world.getRegionCount() >= 8, `expected multiple 2x2 regions, got ${world.getRegionCount()}`);
  assert.ok(regionMeshes.length > 0);

  // Verify balanced shadow policy: shelves/slabs/bridge decks cast shadows, thin iron supports do not
  const shared = (world as any).sharedAssets;
  const shelfMeshes = regionMeshes.filter((m) => m.material === shared.shelfMat || m.material === shared.desolShelfMat);
  const supportMeshes = regionMeshes.filter((m) => m.material === shared.ironMat);
  assert.ok(shelfMeshes.length > 0);
  for (const m of shelfMeshes) assert.equal(m.castShadow, true);
  assert.ok(supportMeshes.length > 0);
  for (const m of supportMeshes) {
    assert.equal(m.castShadow, false, 'thin iron bridge supports should not cast shadows');
    assert.equal(m.receiveShadow, true);
  }

  // Real Three.js Frustum test: camera looking down -Z must cull regions behind it (+Z)
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 140);
  cam.position.set(0, 1.7, 0);
  cam.lookAt(0, 1.7, -20);
  cam.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projScreen);

  let visibleCount = 0;
  let culledCount = 0;
  for (const m of regionMeshes) {
    assert.equal(m.frustumCulled, true);
    assert.ok(m.boundingSphere && m.boundingSphere.radius > 0);
    if (frustum.intersectsObject(m)) visibleCount++;
    else culledCount++;
  }
  assert.ok(visibleCount > 0, 'camera must see regions ahead');
  assert.ok(culledCount > 0, 'frustum must cull regions behind the camera');

  // Balanced PointLight budgets: 8 lamp lights + 3 anomaly lights
  assert.equal((world as any).lampLights.length, 8);
  assert.equal((world as any).anomalyLights.length, 3);

  // updatePerFrame runs cleanly, computes nearest lamp distance, and uses addUpdateRange on lampHaloInst
  const nearestDist = world.updatePerFrame(cam, 1.25, 0.016);
  assert.ok(Number.isFinite(nearestDist) && nearestDist < 100);
  const haloInst = (world as any).lampHaloInst as THREE.InstancedMesh;
  assert.ok(haloInst.count <= 256);
  if (haloInst.count > 0) {
    assert.equal(haloInst.instanceMatrix.updateRanges.length, 1);
    assert.equal(haloInst.instanceMatrix.updateRanges[0].count, haloInst.count * 16);
  }

  // EyeTrial hiding hides the entire WorldRegionsRoot group and restores it cleanly
  const regionsRoot = (world as any).regionBatcher.rootGroup as THREE.Group;
  assert.equal(regionsRoot.visible, true);
  const fakeStage = { group: new THREE.Group(), queryColliders: () => {}, dispose: () => {} };
  world.enterEyeTrial(fakeStage as never);
  assert.equal(regionsRoot.visible, false);
  world.leaveEyeTrial(0, 0, 2.35);
  assert.equal(regionsRoot.visible, true);

  world.dispose();
});

test('incremental region updates keep co-op shelf removal and collapse caching 100% consistent regardless of camera view', () => {
  const world = new WorldGenerator(new THREE.Scene(), makeStubTextures() as never, 1337) as any;
  const beforeTotals = world.getRenderTotals();

  // Find two distinct collapse-eligible shelves
  const candidates = Array.from(world.chunks.values())
    .flatMap((c: any) => c.colliders)
    .filter((c: any) => {
      if (!c.cellKey || c.cellKey.startsWith('0:0:')) return false;
      const [tier, gx, gz] = c.cellKey.split(':').map(Number);
      return architectureCell(gx, gz, tier, 1337).shelves.some((s) => s.keyed);
    });
  assert.ok(candidates.length >= 2);
  const candidate = candidates[0];
  const candidate2 = candidates.find((c: any) => c.cellKey !== candidate.cellKey);
  assert.ok(candidate2);

  // Apply remote co-op shelf expiration: ONLY affected region updates and total shelf count decreases by 1
  const expired = world.applySharedShelfExpired(candidate.cellKey);
  assert.equal(expired, true);
  const afterExpire = world.getRenderTotals();
  assert.equal(
    afterExpire.shelfBody + afterExpire.desolShelfBody,
    beforeTotals.shelfBody + beforeTotals.desolShelfBody - 1
  );
  assert.equal(world.isShelfAvailable(candidate.cellKey), false);

  // Test collapse cache population and invalidation on setCollapseState using an intact shelf
  const [tier] = candidate2.cellKey.split(':').map(Number);
  const cx = (candidate2.minX + candidate2.maxX) * 0.5;
  const cz = (candidate2.minZ + candidate2.maxZ) * 0.5;
  world.setCollapseState([{ id: 1, x: cx, y: candidate2.topY, z: cz, tier }], null);
  const cache = world.collapseDestroyedCache as Map<string, boolean>;
  assert.ok(cache.size > 0, 'collapse cache should populate during region rebuild');
  const cachedVal = cache.get(candidate2.cellKey);
  assert.equal(cachedVal, true);

  // Clearing collapse state must invalidate cache and restore regional geometry
  world.setCollapseState([], null);
  assert.equal(cache.size, 0, 'clearing collapse must invalidate collapse cache');

  world.dispose();
});

test('MajorCollapse lazy anchor resolver is only invoked when the collapse timer is due', () => {
  const collapse = new MajorCollapse(() => 0);
  const nearby = [{ x: 30, y: 0, z: -30 }];
  let calls = 0;
  const resolveAnchor = () => {
    calls++;
    return { x: 30, y: 0, z: -30, tier: 0 };
  };

  // Simulate 600 frames (~10 seconds): timer is nowhere near 480s, so anchor resolver must NEVER be called
  for (let i = 0; i < 600; i++) {
    collapse.advance(1 / 60, true, resolveAnchor, nearby);
  }
  assert.equal(calls, 0, 'lazy anchor resolver must not be called on normal frames');
  assert.equal(collapse.getEvent(), null);

  // Advance to trigger threshold (480s): resolver should be invoked exactly once
  const changed = collapse.advance(470.5, true, resolveAnchor, nearby);
  assert.equal(changed, true);
  assert.equal(calls, 1, 'lazy anchor resolver should run exactly once when due');
  assert.ok(collapse.getEvent());

  // While an event is already active, resolver must still not be called
  collapse.advance(1.0, true, resolveAnchor, nearby);
  assert.equal(calls, 1);
});

test('VolumetricFogPass runs half-resolution raymarch with trig-free hash and depth-aware bilateral composite', () => {
  const pass = new VolumetricFogPass(1920, 1080);
  assert.deepEqual(pass.getHalfResolution(), { width: 960, height: 540 });

  pass.setSize(1281, 721);
  assert.deepEqual(pass.getHalfResolution(), { width: 641, height: 361 });

  const raymarchSrc = pass.getRaymarchShaderSource();
  const raymarchCodeOnly = raymarchSrc.replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(raymarchCodeOnly, /\bsin\s*\(/, 'volumetric fog raymarch code should use fast arithmetic hash without sin()');
  assert.match(raymarchCodeOnly, /if\s*\(rayLength\s*<\s*1\.25\)/, 'raymarch should early-out for close surfaces');

  const compositeSrc = pass.getCompositeShaderSource();
  assert.match(compositeSrc, /linearViewZ/, 'bilateral upscale must compute linear depth');
  assert.match(compositeSrc, /tFogHalf/, 'composite shader must sample half-res fog buffer');

  pass.dispose();
});

test('procedural height & roughness textures use compact RedFormat/RGFormat and release CPU heap buffers after WebGL upload', async () => {
  // Minimal OffscreenCanvas mock so buildTextureJob runs the real pixel generators in Node
  class MockCanvas2D {
    public width: number;
    public height: number;
    private pixels: Uint8ClampedArray;
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
      this.pixels = new Uint8ClampedArray(w * h * 4);
    }
    getContext() {
      const self = this;
      const noop = () => {};
      const grad = { addColorStop: noop };
      return new Proxy(
        {
          createLinearGradient: () => grad,
          createRadialGradient: () => grad,
          createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: (img: { data: Uint8ClampedArray }) => {
            self.pixels.set(img.data.subarray(0, self.pixels.length));
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            width: w,
            height: h,
            data: new Uint8ClampedArray(self.pixels.subarray(0, w * h * 4)),
          }),
        },
        { get(target, prop) { return (target as any)[prop] ?? noop; } }
      );
    }
  }

  const prevOffscreen = (globalThis as any).OffscreenCanvas;
  const prevWorker = (globalThis as any).Worker;
  (globalThis as any).OffscreenCanvas = MockCanvas2D;
  (globalThis as any).Worker = undefined;

  try {
    // Check raw pixel buffers directly for compact channel packing
    const shelfJob = buildTextureJob('shelf');
    assert.equal(shelfJob.shelfHeight.channels, 1);
    assert.equal(shelfJob.shelfHeight.width, 512);
    assert.equal(shelfJob.shelfHeight.data.byteLength, 512 * 512);
    assert.equal(shelfJob.shelfRoughness.channels, 2);
    assert.equal(shelfJob.shelfRoughness.width, 1024);
    assert.equal(shelfJob.shelfRoughness.data.byteLength, 1024 * 1024 * 2);
    // Roughness R === G so Three.js texelRoughness.g matches exact roughness value
    for (let i = 0; i < 64; i++) {
      assert.equal(shelfJob.shelfRoughness.data[i * 2], shelfJob.shelfRoughness.data[i * 2 + 1]);
    }

    const woodJob = buildTextureJob('wood');
    assert.equal(woodJob.woodRoughness.channels, 2);
    assert.equal(woodJob.woodRoughness.width, 512);
    assert.equal(woodJob.woodRoughness.data.byteLength, 512 * 512 * 2);

    // Verify Three.js DataTexture formats, unpackAlignment, and post-upload CPU buffer release
    const set = await createLibraryTexturesAsync(1);
    const shelfHeight = set.shelfHeight as THREE.DataTexture;
    const shelfRough = set.shelfRoughness as THREE.DataTexture;
    const woodMap = set.woodMap as THREE.DataTexture;

    assert.equal(shelfHeight.format, THREE.RedFormat);
    assert.equal(shelfHeight.unpackAlignment, 1);
    assert.equal(shelfRough.format, THREE.RGFormat);
    assert.equal(shelfRough.unpackAlignment, 1);
    assert.equal(woodMap.format, THREE.RGBAFormat);
    assert.equal(woodMap.unpackAlignment, 4);

    assert.ok(shelfHeight.image.data instanceof Uint8Array);
    assert.ok(typeof shelfHeight.onUpdate === 'function');
    // Simulate WebGLTextures.uploadTexture calling texture.onUpdate after GPU upload
    shelfHeight.onUpdate();
    assert.equal(shelfHeight.image.data, null, 'CPU pixel buffer must be released after GPU upload');
    assert.equal((shelfHeight as any).onUpdate, null, 'onUpdate hook should clear itself after running once');
  } finally {
    if (prevOffscreen === undefined) delete (globalThis as any).OffscreenCanvas;
    else (globalThis as any).OffscreenCanvas = prevOffscreen;
    if (prevWorker === undefined) delete (globalThis as any).Worker;
    else (globalThis as any).Worker = prevWorker;
  }
});

test('Optimization 3.0 #1: AtmosphereAndPost uses single 4x MSAA sceneRT, zero-MSAA no-depth postRT, and merged toneMapping+sRGB dream pass', () => {
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = { innerWidth: 1280, innerHeight: 720 };
  let pixelRatio = 1.5;
  const fakeRenderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 0.92,
    getPixelRatio: () => pixelRatio,
    getSize: (v: THREE.Vector2) => v.set(1280, 720),
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: () => {},
    setClearColor: () => {},
    render: () => {},
    clear: () => {},
    autoClear: true,
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
  } as unknown as THREE.WebGLRenderer;

  try {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(80, 16 / 9, 0.08, 130);
    const post = new AtmosphereAndPost(fakeRenderer, scene, cam, makeStubTextures() as never);
    const stats = post.getPipelineStats();
    assert.equal(stats.sceneSamples, 4, 'sceneRT must preserve 4x MSAA anti-aliasing');
    assert.equal(stats.hasSceneDepthTexture, true, 'sceneRT must have a depthTexture for volumetric fog');
    assert.equal(stats.postSamples, 0, 'postRT must have 0 MSAA samples to avoid redundant blits');
    assert.equal(stats.hasPostDepthBuffer, false, 'postRT must skip unused depth buffer allocation');
    assert.equal(stats.mergedOutputPass, true, 'OutputPass must be merged into DreamPass');
    assert.equal(stats.drawWidth, 1920);
    assert.equal(stats.drawHeight, 1080);

    // Performance mode resizes cleanly when pixelRatio changes
    pixelRatio = 1.0;
    post.setPerformanceMode(true);
    assert.equal(post.getPipelineStats().drawWidth, 1280);
    assert.equal(post.getPipelineStats().drawHeight, 720);

    const dreamSrc = post.getDreamShaderSource();
    assert.match(dreamSrc, /toneMapping\(/, 'merged dream shader must apply Three.js toneMapping');
    assert.match(dreamSrc, /linearToOutputTexel\(/, 'merged dream shader must apply output color-space transfer');
    assert.doesNotMatch(dreamSrc, /#include\s*<tonemapping_pars_fragment>/, 'must not duplicate ShaderMaterial preamble');
    assert.match(dreamSrc, /if\s*\(ca\s*<\s*0\.00001\)/, 'must keep single-sample fast path when chromatic aberration is zero');

    post.dispose();
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
  }
});

test('Optimization 3.0 #2: flashlight keeps castShadow=true permanently and toggles shadow.autoUpdate to skip 1024px shadow pass when off', () => {
  const prevWin = (globalThis as any).window;
  const prevDoc = (globalThis as any).document;
  (globalThis as any).window = { addEventListener: () => {} };
  (globalThis as any).document = { addEventListener: () => {}, pointerLockElement: null };

  try {
    const cam = new THREE.PerspectiveCamera(80, 16 / 9, 0.08, 130);
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, makeStubTextures() as never, 1337);
    const stubAudio = new Proxy({}, { get: () => () => {} });
    const player = new PlayerController(cam, scene, world, stubAudio as never, { requestPointerLock: () => {} } as never) as any;

    assert.equal(player.flashlightOn, false);
    assert.equal(player.spotMain.castShadow, true, 'castShadow must remain true to avoid shader recompilation');
    assert.equal(player.spotMain.shadow.autoUpdate, false, 'shadow map autoUpdate must be off while flashlight is off');

    player.toggleFlashlight(true);
    assert.equal(player.spotMain.castShadow, true);
    assert.equal(player.spotMain.shadow.autoUpdate, true);
    assert.equal(player.spotMain.shadow.needsUpdate, true);

    player.toggleFlashlight(false);
    assert.equal(player.spotMain.castShadow, true, 'turning flashlight off must not flip castShadow');
    assert.equal(player.spotMain.shadow.autoUpdate, false);

    world.dispose();
  } finally {
    if (prevWin === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDoc;
  }
});

test('Optimization 3.0 #3: adaptive VoiceChat acoustics cadence & bit-identical fast 3D-AABB acoustic occlusion', () => {
  // Adaptive acoustics scheduling checks
  assert.equal(shouldRefreshVoiceAcoustics(1000, -Infinity, 990, 0, 0, false, false), true, 'first evaluation always runs');
  assert.equal(shouldRefreshVoiceAcoustics(1016, 1000, 1000, 0, 0, false, false), false, 'skips redundant 60Hz work within 50ms when stationary');
  assert.equal(shouldRefreshVoiceAcoustics(1050, 1000, 1020, 0, 0, false, false), true, 'runs at 20Hz while speaking');
  assert.equal(shouldRefreshVoiceAcoustics(1016, 1000, 1000, 0.4 * 0.4, 0, false, false), true, 'triggers immediately on >=0.35m listener movement');
  assert.equal(shouldRefreshVoiceAcoustics(1016, 1000, 1000, 0, 0.4 * 0.4, false, false), true, 'triggers immediately on >=0.35m speaker movement');
  assert.equal(shouldRefreshVoiceAcoustics(2100, 2000, 1000, 0, 0, false, false), false, 'silent peer uses 200ms keep-warm interval');
  assert.equal(shouldRefreshVoiceAcoustics(2200, 2000, 1000, 0, 0, false, false), true, 'silent peer refreshes at 5Hz');
  assert.equal(shouldRefreshVoiceAcoustics(1010, 1000, 1000, 0, 0, true, false), true, 'radio mode toggle refreshes immediately');
  assert.equal(shouldRefreshVoiceAcoustics(1010, 1000, 1000, 0, 0, false, true), true, 'leaving isolation refreshes immediately');

  // Bit-identical verification of fast 3D-AABB computeAcousticOcclusion against brute-force reference
  const world = new WorldGenerator(new THREE.Scene(), makeStubTextures() as never, 1337);
  const allBuf: AABBCollider[] = [];
  const bruteOcclusion = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.8) return 0;
    world.queryNearbyColliders((ax + bx) * 0.5, (az + bz) * 0.5, allBuf, Math.min(48, dist * 0.55 + 2.5));
    const steps = Math.min(36, Math.max(6, Math.ceil(dist / 0.85)));
    let blocked = 0, concrete = 0;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = ax + dx * t, py = ay + dy * t, pz = az + dz * t;
      for (const c of allBuf) {
        if (px > c.minX + 0.03 && px < c.maxX - 0.03 && pz > c.minZ + 0.03 && pz < c.maxZ - 0.03 && py > c.minY && py < c.topY - 0.03) {
          blocked++;
          if (c.surface === 'concrete' || c.surface === 'stone') concrete++;
          break;
        }
      }
    }
    return blocked === 0 ? 0 : Math.min(1, 0.32 + blocked * 0.16 + concrete * 0.08);
  };

  let blockedRays = 0;
  let clearRays = 0;
  for (let i = 0; i < 40; i++) {
    const a1 = i * 0.91;
    const a2 = i * 1.73 + 0.5;
    const ax = Math.cos(a1) * 14;
    const ay = 1.6 + (i % 5) * 1.4;
    const az = Math.sin(a1) * 14;
    const bx = Math.cos(a2) * 18;
    const by = 1.6 + ((i + 2) % 5) * 1.4;
    const bz = Math.sin(a2) * 18;
    const fast = world.computeAcousticOcclusion(ax, ay, az, bx, by, bz);
    const ref = bruteOcclusion(ax, ay, az, bx, by, bz);
    assert.equal(fast, ref, `ray #${i} occlusion must be bit-identical`);
    if (fast > 0) blockedRays++;
    else clearRays++;
  }
  assert.ok(blockedRays > 0 && clearRays > 0, 'test must exercise both occluded and clear lines of sight');
  world.dispose();
});

test('Optimization 3.0 #4: CollapseVisuals skips redundant GPU matrix uploads when idle or rubble areas are unchanged', () => {
  const scene = new THREE.Scene();
  const visuals = new CollapseVisuals(scene, makeStubTextures() as never) as any;

  // Idle frame with empty areas: zero uploads
  visuals.rubble.instanceMatrix.version = 0;
  visuals.fragments.instanceMatrix.version = 0;
  visuals.dust.instanceMatrix.version = 0;
  visuals.blockade.instanceMatrix.version = 0;
  visuals.update(null, []);
  assert.equal(visuals.rubble.instanceMatrix.version, 0);
  assert.equal(visuals.fragments.instanceMatrix.version, 0);

  // Add one collapse area: rubble uploads ONCE, then subsequent frames with same areas upload ZERO times
  const areas = [{ id: 1, x: 10, y: 0, z: -10, tier: 0 }];
  visuals.update(null, areas);
  const rubbleVersionAfterAdd = visuals.rubble.instanceMatrix.version;
  assert.equal(rubbleVersionAfterAdd, 1);
  assert.ok(visuals.rubble.count > 0);
  assert.equal(visuals.rubble.instanceMatrix.updateRanges.length, 1);

  for (let i = 0; i < 10; i++) {
    visuals.update(null, areas);
  }
  assert.equal(visuals.rubble.instanceMatrix.version, rubbleVersionAfterAdd, 'unchanged rubble must not re-upload every frame');
  assert.equal(visuals.fragments.instanceMatrix.version, 0, 'idle fragments must not upload');
  assert.equal(visuals.dust.instanceMatrix.version, 0, 'idle dust must not upload');

  // Active event uploads fragments/dust with updateRanges and builds blockade once (age >= 5s)
  const activeEvent = { id: 2, x: 12, y: 0, z: -12, tier: 0, age: 7.0, sourceY: 16.8 };
  visuals.update(activeEvent, areas);
  assert.equal(visuals.fragments.count, 64);
  assert.equal(visuals.fragments.instanceMatrix.updateRanges[0].count, 64 * 16);
  const blockadeVer = visuals.blockade.instanceMatrix.version;
  assert.equal(blockadeVer, 1);
  visuals.update({ ...activeEvent, age: 7.5 }, areas);
  assert.equal(visuals.blockade.instanceMatrix.version, blockadeVer, 'static blockade must not re-upload every frame');

  // Event ends: counts reset to 0 cleanly
  visuals.update(null, areas);
  assert.equal(visuals.fragments.count, 0);
  assert.equal(visuals.dust.count, 0);
  assert.equal(visuals.blockade.count, 0);
});

test('Optimization 3.0 #5: RealtimeReflections pauses idle CubeCamera renders while stationary and resumes immediately on movement or timeout', () => {
  let renderCalls = 0;
  const fakeRenderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: () => {},
    render: () => { renderCalls++; },
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
  } as unknown as THREE.WebGLRenderer;

  const scene = new THREE.Scene();
  const refl = new RealtimeReflections(fakeRenderer, scene);
  const pos = new THREE.Vector3(0, 1.7, 0);

  // Initial 6-face capture publishes the first cube (11 steps of 0.1s)
  for (let i = 0; i < 11; i++) refl.update(0.1, pos, true);
  assert.equal(renderCalls, 6);
  assert.ok(scene.environment !== null);

  // Standing still for 1.5s (< 2.4s idle refresh): ZERO additional CubeCamera renders!
  for (let i = 0; i < 15; i++) refl.update(0.1, pos, true);
  assert.equal(renderCalls, 6, 'stationary camera must skip redundant reflection captures during idle window');

  // Moving >= 1.8m resumes capture immediately on the very next update!
  pos.x += 2.0;
  refl.update(0.016, pos, true);
  assert.equal(renderCalls, 7, 'moving >= 1.8m must immediately begin capturing a fresh reflection cube');

  // Finish the second 6-face cycle
  for (let i = 0; i < 10; i++) refl.update(0.1, pos, true);
  assert.equal(renderCalls, 12);

  // Standing still for >= 2.4s eventually triggers a lighting refresh
  for (let i = 0; i < 25; i++) refl.update(0.1, pos, true);
  assert.ok(renderCalls > 12, 'reflection cube must still refresh after 2.4s idle interval');

  refl.dispose();
});

test('Optimization 3.0 #6 & #8: queryNearbyColliders Y-filtering is an exact subset with chunk culling, and getSectorAtWorldPos caches architectureCell', () => {
  const world = new WorldGenerator(new THREE.Scene(), makeStubTextures() as never, 1337);
  const full: AABBCollider[] = [];
  const filtered: AABBCollider[] = [];

  // Query near spawn across wide radius (spans multiple tiers t=-1, 0, +1)
  world.queryNearbyColliders(4, -6, full, 16);
  const minY = -1.0;
  const maxY = 4.0;
  world.queryNearbyColliders(4, -6, filtered, 16, minY, maxY);

  const expected = full.filter((c) => c.topY >= minY && c.minY <= maxY);
  assert.equal(filtered.length, expected.length, 'Y-filtered query must return exact matching collider set');
  assert.ok(filtered.length < full.length, 'Y-filtered query must cull out-of-band colliders from other tiers');
  for (let i = 0; i < filtered.length; i++) {
    assert.equal(filtered[i], expected[i]);
  }

  // Verify ChunkData exact collider Y-bounds are populated on generated chunks
  const chunks = Array.from((world as any).chunks.values()) as Array<{ colliders: AABBCollider[]; colliderMinY: number; colliderMaxY: number }>;
  assert.ok(chunks.length > 0);
  for (const ch of chunks) {
    if (ch.colliders.length > 0) {
      assert.ok(Number.isFinite(ch.colliderMinY) && Number.isFinite(ch.colliderMaxY));
      assert.ok(ch.colliderMinY <= ch.colliderMaxY);
    }
  }

  // Verify getSectorAtWorldPos cell caching preserves exact results across cells, heights, and realms
  // GRID_PITCH = 2.1 -> 21.0 and 21.2 both round to gx = 10, -21.0 and -21.2 both round to gz = -10
  const s1 = world.getSectorAtWorldPos(21.0, -21.0, 1.5);
  const s2 = world.getSectorAtWorldPos(21.2, -21.2, 1.7);
  assert.equal(s1, s2);
  assert.equal((world as any).lastSectorCell !== null, true);
  const cachedObj = (world as any).lastSectorCell;
  world.getSectorAtWorldPos(21.1, -21.1, 1.6);
  assert.equal((world as any).lastSectorCell, cachedObj, 'same (gx,gz,band,seed) must reuse cached architectureCell');

  // Crossing into a different cell or switching seed invalidates cache cleanly
  world.getSectorAtWorldPos(50, -50, 1.6);
  assert.notEqual((world as any).lastSectorCell, cachedObj);

  world.dispose();
});

