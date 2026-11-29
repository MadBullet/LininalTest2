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
  } finally {if(old)Object.defineProperty(globalThis,'localStorage',old);else Reflect.deleteProperty(globalThis,'localStorage');}
});

test('first person springboard rig lasts less than half a second and is invisible to reflection cameras',()=>{
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(), rig=new SpringboardView(camera,scene) as any;
  assert.equal(camera.parent,scene);assert.equal(rig.root.visible,false);
  rig.play();assert.equal(rig.root.visible,true);
  const probe=new THREE.PerspectiveCamera();let count=0;
  rig.root.traverse((obj:THREE.Object3D)=>{if((obj as THREE.Mesh).isMesh){count++;assert.equal(obj.layers.test(camera.layers),true);assert.equal(obj.layers.test(probe.layers),false);}});
  assert.ok(count>8);
  rig.update(.2);assert.equal(rig.root.visible,true);
  rig.update(SPRINGBOARD_ANIMATION_DURATION);assert.equal(rig.root.visible,false);
  rig.play();rig.cancel();assert.equal(rig.root.visible,false);
});
