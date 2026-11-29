import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { RealtimeReflections, PROBE_ENVIRONMENT_INTENSITY } from '../src/graphics/RealtimeReflections';

test('local reflection probe amortizes captures and restores renderer state', () => {
  const scene = new THREE.Scene();
  const external = new THREE.Texture();
  scene.environment = external;
  const originalTarget = new THREE.WebGLRenderTarget(4, 4);
  let currentTarget: any = originalTarget;
  let currentFace = 3, currentMip = 1, calls = 0;
  const faces: number[] = [];
  const renderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: { enabled: true }, shadowMap: { autoUpdate: true },
    getRenderTarget: () => currentTarget, getActiveCubeFace: () => currentFace,
    getActiveMipmapLevel: () => currentMip,
    setRenderTarget(target: any, face = 0, mip = 0) { currentTarget = target; currentFace = face; currentMip = mip; },
    render(_scene: THREE.Scene, camera: THREE.Camera) {
      assert.equal(scene.environment, null);
      assert.equal(this.xr.enabled, false); assert.equal(this.shadowMap.autoUpdate, false);
      assert.equal(camera.isPerspectiveCamera, true);
      faces.push(currentFace); calls++;
    },
  } as unknown as THREE.WebGLRenderer;
  const probe = new RealtimeReflections(renderer, scene);
  probe.update(0.1, new THREE.Vector3(), false);
  assert.equal(calls, 0);
  for (let face = 0; face < 6; face++) {
    // Timer is capped at 0.1 per call. Capturing doesn't happen on every frame.
    for (let i = 0; i < 2; i++) probe.update(0.1, new THREE.Vector3(1, 2, 3), true);
  }
  assert.deepEqual(faces, [0, 1, 2, 3, 4, 5]);
  assert.notEqual(scene.environment, external);
  assert.ok(scene.environment?.isCubeTexture);
  assert.equal(scene.environmentIntensity, PROBE_ENVIRONMENT_INTENSITY);
  assert.equal(currentTarget, originalTarget);
  assert.equal(currentFace, 3); assert.equal(currentMip, 1);
  assert.equal(renderer.xr.enabled, true); assert.equal(renderer.shadowMap.autoUpdate, true);
  probe.setEnabled(false);
  assert.equal(scene.environment, external);
  for (let i = 0; i < 10; i++) probe.update(0.1, new THREE.Vector3(), true);
  assert.equal(calls, 6);
  probe.setEnabled(true);
  assert.ok(scene.environment?.isCubeTexture);
  probe.dispose();
  assert.equal(scene.environment, external);
  assert.equal(scene.environmentIntensity, 1);
  originalTarget.dispose(); external.dispose();
});

test('reflection probe restores state if a capture throws', () => {
  const scene = new THREE.Scene(), env = new THREE.Texture(); scene.environment = env;
  const original = new THREE.WebGLRenderTarget(4, 4);
  let current: any = original;
  const fake = { coordinateSystem: THREE.WebGLCoordinateSystem, xr: { enabled: true }, shadowMap: { autoUpdate: true },
    getRenderTarget: () => current, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget: (target: any) => { current = target; }, render: () => { throw new Error('capture'); } };
  const probe = new RealtimeReflections(fake as unknown as THREE.WebGLRenderer, scene);
  assert.throws(() => probe.update(0.1, new THREE.Vector3(), true), /capture/);
  assert.equal(current, original); assert.equal(scene.environment, env);
  assert.equal(fake.xr.enabled, true); assert.equal(fake.shadowMap.autoUpdate, true);
  probe.dispose(); original.dispose(); env.dispose();
});

test('a new cube is published atomically, and teleport restarts an incomplete capture', () => {
  const scene=new THREE.Scene();let target:any=null;const writes:Array<{target:any,face:number}>=[];
  const renderer={coordinateSystem:THREE.WebGLCoordinateSystem,xr:{enabled:false},shadowMap:{autoUpdate:true},
    getRenderTarget:()=>target,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
    setRenderTarget(t:any,face=0){target=t;if(t)writes.push({target:t,face});},render(){}} as unknown as THREE.WebGLRenderer;
  const probe=new RealtimeReflections(renderer,scene), p=new THREE.Vector3();
  for(let i=0;i<11;i++)probe.update(0.1,p,true);
  const first=scene.environment;assert.ok(first);
  probe.update(0.1,p,true);probe.update(0.1,p,true);
  assert.equal(scene.environment,first,'incomplete cube became visible');
  const lastBefore=writes.length;
  probe.update(0.1,new THREE.Vector3(30,0,0),true);probe.update(0.1,new THREE.Vector3(30,0,0),true);
  assert.equal(writes[lastBefore].face,0,'teleport should restart at face zero');
  assert.equal(scene.environment,first);
  for(let i=0;i<11;i++)probe.update(0.1,new THREE.Vector3(30,0,0),true);
  assert.notEqual(scene.environment,first);
  assert.ok(writes.some(w=>w.target.texture===first));
  assert.ok(writes.some(w=>w.target.texture===scene.environment));
  probe.dispose();
});
