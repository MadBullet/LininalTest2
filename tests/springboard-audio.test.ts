import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { AudioEngine } from '../src/audio/AudioEngine';
import { SOUND_CATALOG } from '../src/audio/SoundCatalog';
import { SpringboardView, SPRINGBOARD_ANIMATION_DURATION } from '../src/player/SpringboardView';

test('springboard sound defaults to B, supports all three selections, and preserves saved settings',()=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const store=new Map<string,string>();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value)}});
  try {
    const category=SOUND_CATALOG.find(c=>c.id==='springboard')!;
    assert.deepEqual(category.variants.map(v=>v.id),['spring_cloth','spring_soft','spring_air']);
    const audio=new AudioEngine() as any;
    assert.equal(audio.getSelectedVariant('springboard'),'spring_soft');
    audio.setSelectedVariant('springboard','spring_air');
    assert.equal(new AudioEngine().getSelectedVariant('springboard'),'spring_air');
    const saved=JSON.parse([...store.values()][0]);saved.springboard='invalid';store.set([...store.keys()][0],JSON.stringify(saved));
    assert.equal(new AudioEngine().getSelectedVariant('springboard'),'spring_soft');

    const calls:Array<{buffer:unknown,opts:any}>=[];
    for(const variant of category.variants)for(const file of variant.files)audio.buffers.set(file,file);
    audio.playBufferOneShot=(buffer:unknown,opts:any)=>calls.push({buffer,opts});
    const accents=['audio/cloth_2.ogg','audio/soft_med_0.ogg','audio/swing_air.ogg'];
    category.variants.forEach((v,i)=>{
      calls.length=0;audio.playSpringboard('wood',v.id,true);
      assert.deepEqual(calls.map(c=>c.buffer),['audio/wood_light_0.ogg',accents[i]]);
      assert.ok(calls.every(c=>c.opts.trackPreview));
    });
    calls.length=0;audio.playSpringboard('concrete');
    assert.deepEqual(calls.map(c=>c.buffer),['audio/step_conc_k0.ogg','audio/swing_air.ogg']);
    const remote:unknown[]=[];audio.playWorld3DBuffer=(buffer:unknown)=>{remote.push(buffer);};
    audio.playRemotePlayerAction3D('springboard','wood',0,0,0);
    assert.deepEqual(remote,['audio/wood_light_0.ogg','audio/swing_air.ogg']);

    // Forward springboard (KeyE) catalog category, default selection, persistence, and playback
    const fwdCategory=SOUND_CATALOG.find(c=>c.id==='springboard_forward')!;
    assert.ok(fwdCategory,'springboard_forward category exists in SOUND_CATALOG');
    assert.deepEqual(fwdCategory.variants.map(v=>v.id),['fwd_vault_whoosh','fwd_cloth_dash','fwd_heavy_lunge']);
    assert.equal(audio.getSelectedVariant('springboard_forward'),'fwd_vault_whoosh');
    audio.setSelectedVariant('springboard_forward','fwd_heavy_lunge');
    assert.equal(new AudioEngine().getSelectedVariant('springboard_forward'),'fwd_heavy_lunge');
    for(const variant of fwdCategory.variants)for(const file of variant.files)audio.buffers.set(file,file);
    calls.length=0;audio.playSpringboardForward('wood','fwd_vault_whoosh',true);
    assert.deepEqual(calls.map(c=>c.buffer),['audio/wood_light_0.ogg','audio/mantle_grip_leather1.ogg','audio/swing_air.ogg']);
    assert.ok(calls.every(c=>c.opts.trackPreview));
    remote.length=0;audio.playRemotePlayerAction3D('springboard_forward','concrete',0,0,0);
    assert.deepEqual(remote,['audio/step_conc_k0.ogg','audio/soft_heavy_0.ogg','audio/slide_air_whoosh.wav']);
  } finally {if(old)Object.defineProperty(globalThis,'localStorage',old);else Reflect.deleteProperty(globalThis,'localStorage');}
});

test('first person springboard view is camera-only (no 1st-person body meshes) and finishes under half a second',()=>{
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(), rig=new SpringboardView(camera,scene) as any;
  assert.equal(camera.parent,scene);assert.equal(rig.root.visible,false);assert.equal(rig.isActive(),false);
  let meshCount=0;
  rig.root.traverse((obj:THREE.Object3D)=>{if((obj as THREE.Mesh).isMesh)meshCount++;});
  assert.equal(meshCount,0,'no 1st-person body/limb meshes should exist');

  rig.play('up');
  assert.equal(rig.root.visible,false,'root stays hidden with no 1st-person body');
  assert.equal(rig.isActive(),true);
  rig.update(0.14);
  assert.equal(rig.isActive(),true);
  assert.ok(Math.abs(rig.pitchOffset)>0.01,'camera pitch impulse active for upward springboard');
  rig.update(SPRINGBOARD_ANIMATION_DURATION);
  assert.equal(rig.isActive(),false);
  assert.equal(rig.pitchOffset,0);

  rig.play('forward');
  assert.equal(rig.root.visible,false);
  assert.equal(rig.isActive(),true);
  rig.update(0.12);
  assert.ok(Math.abs(rig.rollOffset)>0.005 || Math.abs(rig.pitchOffset)>0.005,'camera impulse active for forward springboard');
  rig.cancel();
  assert.equal(rig.isActive(),false);
  assert.equal(rig.pitchOffset,0);
  assert.equal(rig.rollOffset,0);
  assert.equal(rig.dipOffset,0);
});
