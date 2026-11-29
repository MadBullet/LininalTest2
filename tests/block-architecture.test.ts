import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { architectureCell, itemFloorHeight } from '../src/world/BlockArchitecture';
import { WorldGenerator, GRID_PITCH } from '../src/world/WorldGenerator';
import { isYellowShelf } from '../src/world/YellowAnomaly';
import { isRecordShelf } from '../src/world/RecordPlayerDirector';
function world(seed=1337){const t=new THREE.Texture(),textures=new Proxy({plaqueMaps:[t,t,t,t]},{get(o,k){return Reflect.get(o,k)??t;}});return new WorldGenerator(new THREE.Scene(),textures as never,seed) as any;}

test('block-owned walls and floors survive horizontal and vertical streaming boundaries',()=>{
  const w=world();let walls=0,floors=0,cross=0;
  for(let x=-65;x<=65;x++)for(let z=-65;z<=65;z++){
    if(x%8!==0&&z%8!==0)continue;
    const p=architectureCell(x,z,0,1337),wx=x*GRID_PITCH,wz=z*GRID_PITCH;
    if(!p.shelves.length&&!p.decks.length)continue;
    const c=w.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
    for(const s of p.shelves){
      assert.ok(c.colliders.some((q:any)=>q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz&&Math.abs(q.minY-s.y)<1e-8&&Math.abs(q.topY-(s.y+s.height))<1e-8));walls++;
      if((s.y<0||s.y+s.height>30)&&cross<6){const y=s.y<0?-.1:30.1;w.updateAroundPlayer(wx,y,wz,true);const near:any[]=[];w.queryNearbyColliders(wx,wz,near,.1);
        assert.ok(near.some(q=>q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz&&Math.abs(q.minY-s.y)<1e-8&&Math.abs(q.topY-(s.y+s.height))<1e-8));cross++;}
    }
    for(const d of p.decks.filter(d=>!d.bridge)){
      assert.ok(c.colliders.some((q:any)=>q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz&&Math.abs(q.topY-d.y)<1e-8));floors++;
    }
    if(walls>200&&floors>200&&cross>=6)break;
  }
  assert.ok(walls>200&&floors>200&&cross>=6,`${walls}/${floors}/${cross}`);
});

test('bridge types and railings have colliders and broken spans remain physically open',()=>{
  const w=world();let planks=0,rails=0,gaps=0,stone=0,rope=0;
  for(let x=-65;x<=65;x++)for(let z=-65;z<=65;z++){
    const p=architectureCell(x,z,0,1337);if(!p.decks.some(d=>d.bridge))continue;
    const wx=x*GRID_PITCH,wz=z*GRID_PITCH,c=w.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
    for(const d of p.decks.filter(d=>d.bridge)){
      if(d.style==='masonry') {
        assert.ok(c.colliders.some((q:any)=>q.isConcrete&&Math.abs(q.topY-d.y)<1e-8&&q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz));
        assert.ok(c.colliders.some((q:any)=>q.arch&&q.topY<d.y&&Math.abs((q.minX+q.maxX)/2-wx)<2&&Math.abs((q.minZ+q.maxZ)/2-wz)<2));stone++;
      } else {
        assert.ok(c.colliders.some((q:any)=>q.bridgePlank&&Math.abs(q.topY-d.y)<1e-8&&q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz));planks++;
        if(d.style==='rope') {assert.ok(c.colliders.some((q:any)=>q.railing&&q.minY>=d.y+.4&&q.topY<=d.y+1));rope++;}
      }
      const [dx,dz]=d.axis==='x'?[1,0]:[0,1],gap=architectureCell(x+dx,z+dz,0,1337),end=architectureCell(x+2*dx,z+2*dz,0,1337);
      if(!gap.decks.some(q=>Math.abs(q.y-d.y)<.001)&&end.decks.some(q=>q.bridge&&Math.abs(q.y-d.y)<.001)){
        const gx=x+dx,gz=z+dz,g=w.generateChunk(Math.floor(gx/8),Math.floor(gz/8),0),xx=gx*GRID_PITCH,zz=gz*GRID_PITCH;
        assert.ok(!g.colliders.some((q:any)=>q.minX<xx&&q.maxX>xx&&q.minZ<zz&&q.maxZ>zz&&Math.abs(q.topY-d.y)<1e-7));gaps++;
      }
    }
  }
  w.updateAroundPlayer(100,0,-100,true);
  for(const chunk of w.chunks.values())for(const c of chunk.colliders.filter((q:any)=>q.railing)){
    const x=(c.minX+c.maxX)/2,y=(c.minY+c.topY)/2,z=(c.minZ+c.maxZ)/2;
    assert.ok(chunk.bridgeSupports.some((q:any)=>Math.abs(q.x-x)<1e-8&&Math.abs(q.y-y)<1e-8&&Math.abs(q.z-z)<1e-8&&
      Math.abs(q.sx-(c.maxX-c.minX))<1e-8&&Math.abs(q.sy-(c.topY-c.minY))<1e-8&&Math.abs(q.sz-(c.maxZ-c.minZ))<1e-8));rails++;
  }
  assert.ok(planks>100&&stone>50&&rope>30&&gaps>10&&rails>100,`${planks}/${stone}/${rope}/${gaps}/${rails}`);
});

test('reading spaces contain physical roofs, tables and arched openings',()=>{
  const w=world();let roofs=0,doors=0,tables=0;
  for(let x=-45;x<=45;x++)for(let z=-45;z<=45;z++){
    const p=architectureCell(x,z,0,1337);if(!p.rooms.length)continue;
    const wx=x*GRID_PITCH,wz=z*GRID_PITCH,c=w.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
    for(const r of p.rooms){if(!p.decks.some(d=>Math.abs(d.y-r.y)<.001))continue;
      if(r.role==='door'){
        assert.ok(c.colliders.some((q:any)=>q.arch&&q.minY>r.y+2.4&&q.topY<r.y+3.6));doors++;
      }
      if(r.table&&!p.shelves.some(s=>s.y<=r.y+.01&&s.y+s.height>r.y+.01)){
        assert.ok(c.colliders.some((q:any)=>q.minX<wx&&q.maxX>wx&&q.minZ<wz&&q.maxZ>wz&&Math.abs(q.topY-r.y-.85)<1e-7));tables++;
      }
      if(p.decks.some(d=>d.y>r.y+5)){roofs++;}
    }
  }
  assert.ok(roofs>50&&doors>5&&tables>5,`${roofs}/${doors}/${tables}`);
});

test('event keys resolve to one actual clear surface or one unstable shelf',()=>{
  const w=world();let items=0,tips=0,raised=0;
  for(let x=-110;x<=110;x++)for(let z=-110;z<=110;z++){
    const key=`0:${x}:${z}`,p=architectureCell(x,z,0,1337),flag=isYellowShelf(key,1337)||isRecordShelf(key,1337);
    const tip=p.shelves.find(s=>s.keyed),height=flag?itemFloorHeight(x,z,0,1337):undefined;
    if(!tip&&height===undefined)continue;
    const c=w.generateChunk(Math.floor(x/8),Math.floor(z/8),0),matching=c.colliders.filter((q:any)=>q.cellKey===key);
    assert.equal(matching.length,1,`duplicate key ${key}`);
    if(tip){assert.equal(matching[0].canTip,true);assert.ok(Math.abs(matching[0].minY-tip.y)<1e-7);tips++;}
    else {assert.ok(Math.abs(matching[0].topY-height!)<1e-7);assert.equal(w.isClearItemShelf(key),true);items++;if(height!>0)raised++;}
  }
  assert.ok(items>20&&tips>20&&raised>10,`${items}/${tips}/${raised}`);
});

test('3D feature stairs have physical treads, including deliberately missing ones',()=>{
  const w=world();let treads=0,missing=0;const axes=new Set<string>();
  for(let x=-90;x<=90;x++)for(let z=-90;z<=90;z++){
    const plan=architectureCell(x,z,0,1337);if(!plan.flights.length)continue;
    const c=w.generateChunk(Math.floor(x/8),Math.floor(z/8),0);
    for(const f of plan.flights){axes.add(f.axis);
      for(let n=0;n<3;n++){
        const index=f.along*3+n+1,top=f.y+index*f.rise/18,offset=(n-1)*GRID_PITCH/3;
        const xx=x*GRID_PITCH+(f.axis==='x'?offset:0),zz=z*GRID_PITCH+(f.axis==='z'?offset:0);
        const exists=c.colliders.some((q:any)=>q.minX<xx&&q.maxX>xx&&q.minZ<zz&&q.maxZ>zz&&Math.abs(q.topY-top)<1e-7);
        if(f.broken&&(index===f.gapStart||index===f.gapStart+1)){
          // A different volume can physically obstruct this location; count
          // only gaps that did not coincide with another solid surface.
          if(!exists)missing++;
        } else {assert.ok(exists);treads++;}
      }
    }
  }
  assert.ok(treads>100&&missing>5&&axes.size===2,`${treads}/${missing}/${[...axes]}`);
});

test('selected intact 3D block stairs can be climbed in both axes',async()=>{
  const ow=Object.getOwnPropertyDescriptor(globalThis,'window'),od=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const {PlayerController}=await import('../src/player/PlayerController');const w=world(),scene=new THREE.Scene(),axes=new Set<string>();
    for(const [x,z] of [[-79,-21],[-41,-114]]){
      const f=architectureCell(x,z,0,1337).flights.find(a=>a.along===0&&!a.broken);assert.ok(f);
      const dx=f.axis==='x'?1:0,dz=f.axis==='z'?1:0;w.updateAroundPlayer(x*GRID_PITCH,f.y,z*GRID_PITCH,true);
      const p=new PlayerController(new THREE.PerspectiveCamera(),scene,w,new Proxy({},{get:()=>()=>{}}) as never) as any;
      p.teleportTo(new THREE.Vector3(x*GRID_PITCH-dx*.6,f.y+.4,z*GRID_PITCH-dz*.6));p.isPlaying=true;p.yaw=dx?-Math.PI/2:Math.PI;p.keys.add('KeyW');let reached=false;
      for(let i=0;i<350;i++){
        p.update(1/60);assert.notEqual(p.phase,'dead_blackout');
        const distance=dx?p.position.x-x*GRID_PITCH:p.position.z-z*GRID_PITCH;
        if(p.position.y>f.y+f.rise-.1&&distance>11.5&&p.grounded){reached=true;break;}
      }
      assert.ok(reached,`${x}/${z}: ${p.position.toArray()}`);axes.add(f.axis);
    }
    assert.equal(axes.size,2);
  } finally {if(ow)Object.defineProperty(globalThis,'window',ow);else Reflect.deleteProperty(globalThis,'window');if(od)Object.defineProperty(globalThis,'document',od);else Reflect.deleteProperty(globalThis,'document');}
});

test('shared surfaces are seamless and deterministic when neighbouring chunks load in either order',()=>{
  const a=world(),b=world();let checked=0;
  for(let x=-48;x<48&&checked<25;x++)for(let z=-40;z<=40&&checked<25;z++){
    if((x+1)%8!==0)continue;
    const p=architectureCell(x,z,0,1337),q=architectureCell(x+1,z,0,1337);
    for(const d of p.decks.filter(d=>!d.bridge)){
      if(!q.decks.some(e=>!e.bridge&&Math.abs(e.y-d.y)<.001))continue;
      const cx=Math.floor(x/8),cz=Math.floor(z/8),left=a.generateChunk(cx,cz,0),right=a.generateChunk(cx+1,cz,0);
      assert.deepEqual(right,b.generateChunk(cx+1,cz,0));assert.deepEqual(left,b.generateChunk(cx,cz,0));
      const zc=z*GRID_PITCH,edge=(x+.5)*GRID_PITCH;
      const l=left.colliders.find((v:any)=>v.minX<x*GRID_PITCH&&v.maxX>x*GRID_PITCH&&v.minZ<zc&&v.maxZ>zc&&Math.abs(v.topY-d.y)<1e-7&&v.topY-v.minY<.5);
      const r=right.colliders.find((v:any)=>v.minX<(x+1)*GRID_PITCH&&v.maxX>(x+1)*GRID_PITCH&&v.minZ<zc&&v.maxZ>zc&&Math.abs(v.topY-d.y)<1e-7&&v.topY-v.minY<.5);
      assert.ok(l&&r,`${x}/${z}/${d.y}`);assert.ok(Math.abs(l.maxX-edge)<1e-7&&Math.abs(r.minX-edge)<1e-7,`gap at ${x}/${z}/${d.y}`);checked++;
    }
  }
  assert.ok(checked>=25,`only ${checked} cross-chunk seams`);
});

test('sand drifts appear only under generated streams with a real overhead slab',()=>{
  const w=world();let streams=0;
  for(let cx=-15;cx<=15;cx++)for(let cz=-15;cz<=15;cz++){
    const c=w.generateChunk(cx,cz,0);
    for(const drift of c.sandDrifts){
      const stream=c.sandStreams.find((s:any)=>Math.abs(s.x-drift.x)<1e-8&&Math.abs(s.z-drift.z)<1e-8);
      assert.ok(stream);assert.ok(Math.abs((stream.y-stream.height/2)-(drift.y+.02))<1e-7);
      assert.ok(c.colliders.some((q:any)=>q.minX<drift.x&&q.maxX>drift.x&&q.minZ<drift.z&&q.maxZ>drift.z&&
        Math.abs(q.minY-(stream.y+stream.height/2))<1e-7));streams++;
    }
  }
  assert.ok(streams>0);
});
