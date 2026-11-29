import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { PlayerController } from '../src/player/PlayerController';
import type { AABBCollider } from '../src/world/WorldGenerator';

const box = (minX:number,maxX:number,minZ:number,maxZ:number,minY:number,topY:number,surface:'wood'|'concrete'='wood'):AABBCollider =>
  ({minX,maxX,minZ,maxZ,minY,topY,surface});

function simulate(options:{hold:boolean; height?:number; startZ?:number; endZ?:number; speed?:boolean; ceiling?:number; releaseAt?:number; inAirPress?:boolean;}) {
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
  const oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
  const listeners:Record<string,Array<(e:any)=>void>>={};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(name:string,handler:(e:any)=>void){(listeners[name]??=[]).push(handler);}}});
  Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const ground=box(-20,20,-30,30,-1,0),obstacle=box(-2,2,options.endZ??-2,-0.1,0,options.height??0.5,'concrete');
    const world={queryNearbyColliders(_x:number,_z:number,out:AABBCollider[]){out.length=0;out.push(ground,obstacle);},
      getOverheadCeilingLimitY(){return options.ceiling??Infinity;},getGravityMultiplierAt(){return 1;},updateAroundPlayer(){},
      tryTriggerShelfTip(){},isEyeTrialActive(){return false;}};
    let jumps=0;const audio=new Proxy({},{get:(_t,key)=>()=>{if(key==='playJump'||key==='playSpringboard')jumps++;}});
    const player=new PlayerController(new THREE.PerspectiveCamera(),new THREE.Scene(),world as never,audio as never) as any;
    const events:string[]=[];player.onLocalActionSfx=(kind:string)=>events.push(kind);
    const send=(type:string,code:string)=>listeners[type].forEach(fn=>fn({code,repeat:false,preventDefault(){}}));
    player.teleportTo(new THREE.Vector3(0,0,options.startZ??0.8),0,0);player.isPlaying=true;
    if(options.speed!==false){send('keydown','KeyW');player.velocity.z=-4.15;}
    send('keydown','Space');if(!options.hold)send('keyup','Space');
    let maxY=0,triggerY:number|null=null,triggerZ:number|null=null,jumpSoundEvents=0;
    for(let i=0;i<110;i++){
      if(options.releaseAt===i)send('keyup','Space');
      if(options.inAirPress&&i===10){send('keyup','Space');send('keydown','Space');}
      player.update(1/120);maxY=Math.max(maxY,player.position.y);
      if(jumps>jumpSoundEvents){jumpSoundEvents=jumps;if(jumps===2){triggerY=player.position.y;triggerZ=player.position.z;}}
    }
    return {jumps,maxY,triggerY,triggerZ,player,obstacle,events};
  } finally {
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else Reflect.deleteProperty(globalThis,'window');
    if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else Reflect.deleteProperty(globalThis,'document');
  }
}

test('holding the original jump plants on a low obstacle and rebounds once; a tap stays a normal jump',()=>{
  const held=simulate({hold:true}),tapped=simulate({hold:false});
  assert.equal(held.jumps,2,`held ${JSON.stringify({jumps:held.jumps,maxY:held.maxY,z:held.player.position.z})}`);
  assert.equal(tapped.jumps,1);
  assert.equal(held.events.filter((kind:string)=>kind==='springboard').length,1);
  assert.equal(tapped.events.filter((kind:string)=>kind==='springboard').length,0);
  assert.ok(Math.abs(held.triggerY!-0.5)<0.12,`rebound height ${held.triggerY}`);
  assert.ok(held.maxY>tapped.maxY+0.5,`${held.maxY} vs ${tapped.maxY}`);
});

test('springboard requires a low raised surface, a held original press, speed and headroom',()=>{
  assert.equal(simulate({hold:true,height:0.61}).jumps,1,'too tall');
  assert.equal(simulate({hold:true,height:0.05}).jumps,1,'flat step');
  assert.equal(simulate({hold:true,speed:false}).jumps,1,'no forward motion');
  assert.equal(simulate({hold:true,releaseAt:2}).jumps,1,'released');
  assert.equal(simulate({hold:true,inAirPress:true}).jumps,1,'not the original hold');
  assert.equal(simulate({hold:true,ceiling:2.4}).jumps,1,'blocked headroom');
});

test('springboard plants on the approached side and accepts the exact one-third height',()=>{
  const held=simulate({hold:true,startZ:.35,height:.6});
  const tap=simulate({hold:false,startZ:.35,height:.6});
  assert.equal(held.jumps,2,`held at close range ${JSON.stringify({jumps:held.jumps,maxY:held.maxY,z:held.player.position.z})}`);
  assert.ok(Math.abs(held.triggerY!-.6)<.12);
  assert.ok(held.triggerZ!>=-.12,'rebound occurs on the approached edge, not inside the far side');
  assert.equal(tap.jumps,1);
});


test('springboard view clears on teleport, death, and a new grounded contact',()=>{
  const {player}=simulate({hold:true});
  const view=player.springboardView;
  view.play();player.springboardVisualTime=.46;
  player.teleportTo(new THREE.Vector3(0,0,0));
  assert.equal(view.root.visible,false);
  view.play();player.springboardVisualTime=.46;
  player.triggerFatalFallDeath(20);
  assert.equal(view.root.visible,false);
  player.teleportTo(new THREE.Vector3(0,0,1));
  player.phase='normal';player.grounded=false;player.velocity.set(0,-1,0);
  view.play();player.springboardVisualTime=.46;
  player.moveAndCollide(1/120);
  assert.equal(player.grounded,true);
  assert.equal(view.root.visible,false);
});
