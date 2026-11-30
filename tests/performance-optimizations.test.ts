import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { WorldGenerator } from '../src/world/WorldGenerator';
import { MajorCollapse } from '../src/world/MajorCollapse';
import { VolumetricFogPass } from '../src/graphics/VolumetricFog';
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
