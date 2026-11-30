import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { architectureCell, blocksForRegion, clearFloorAtHeight } from '../src/world/BlockArchitecture';
import { WorldGenerator, GRID_PITCH } from '../src/world/WorldGenerator';

function world(seed=1337){const t=new THREE.Texture(),textures=new Proxy({plaqueMaps:[t,t,t,t]},{get(o,k){return Reflect.get(o,k)??t;}});return new WorldGenerator(new THREE.Scene(),textures as never,seed) as any;}

test('volumes are independently generated from three-dimensional regions and cross region faces',()=>{
  let volumes=0,horizontal=0,vertical=0;const floors=new Set<number>(),sizes=new Set<string>(),kinds=new Set<string>();
  for(const seed of [1337,9256,-197,55555])for(let rx=-5;rx<=5;rx++)for(let ry=-2;ry<=2;ry++)for(let rz=-5;rz<=5;rz++){
    const blocks=blocksForRegion(rx,ry,rz,seed);
    assert.deepEqual(blocks,blocksForRegion(rx,ry,rz,seed));
    for(const b of blocks){volumes++;kinds.add(b.kind);floors.add(((b.floor%30)+30)%30);sizes.add(`${b.halfX}:${b.halfZ}:${b.height}`);
      if(b.x-b.halfX<rx*12||b.x+b.halfX>=(rx+1)*12||b.z-b.halfZ<rz*12||b.z+b.halfZ>=(rz+1)*12)horizontal++;
      if(Math.floor((b.floor-b.footing)/30)!==Math.floor((b.floor+b.height)/30))vertical++;
    }
  }
  assert.ok(volumes>3500&&horizontal>1000&&vertical>1000,`${volumes}/${horizontal}/${vertical}`);
  assert.equal(kinds.size,3);assert.ok(floors.size>80&&sizes.size>100);
});

test('volumes never introduce floors through structural walls across owner chunks',()=>{
  let floors=0,solids=0,cross=0;
  for(const seed of [1337,9256,-197,55555])for(let x=-35;x<=35;x++)for(let z=-35;z<=35;z++)for(let band=-1;band<=1;band++){
    const p=architectureCell(x,z,band,seed);assert.deepEqual(p,architectureCell(x,z,band,seed));solids+=p.shelves.length;
    for(const d of p.decks){floors++;const y=band*30+d.y;
      for(let neighbour=band-1;neighbour<=band+1;neighbour++)for(const s of architectureCell(x,z,neighbour,seed).shelves){
        const bottom=neighbour*30+s.y;
        assert.ok(y<=bottom+.001||y>=bottom+s.height-.001,`${seed}/${x}/${z}: floor ${y}, wall ${bottom}..${bottom+s.height}`);
        if(neighbour!==band&&bottom<band*30+30&&bottom+s.height>band*30)cross++;
      }
    }
  }
  assert.ok(floors>10000&&solids>5000&&cross>200,`${floors}/${solids}/${cross}`);
});

test('spawn is a small protected entrance volume rather than a full generated storey',async()=>{
  const ow=Object.getOwnPropertyDescriptor(globalThis,'window'),od=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener(){}}});Object.defineProperty(globalThis,'document',{configurable:true,value:{activeElement:null}});
  try {
    const {PlayerController}=await import('../src/player/PlayerController');
    for(const seed of [1337,9256,-197,55555]){
      const w=world(seed),scene=new THREE.Scene();
      for(const x of [-1.25,-.42,.42,1.25]){
        const p=new PlayerController(new THREE.PerspectiveCamera(),scene,w,new Proxy({},{get:()=>()=>{}}) as never) as any;
        p.teleportTo(new THREE.Vector3(x,0,2.35),0,0);p.isPlaying=true;p.keys.add('KeyW');
        for(let i=0;i<120;i++){p.update(1/60);assert.notEqual(p.phase,'dead_blackout');}
        assert.ok(p.position.z<0&&p.position.y>-.2,`${seed}/${x}: ${p.position.toArray()}`);
      }
      for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)assert.ok(clearFloorAtHeight(x,z,0,seed,0),`${seed} ${x}/${z}`);
    }
  } finally {if(ow)Object.defineProperty(globalThis,'window',ow);else Reflect.deleteProperty(globalThis,'window');if(od)Object.defineProperty(globalThis,'document',od);else Reflect.deleteProperty(globalThis,'document');}
});

test('streamed meshes and physics agree and stay within instancing capacities',()=>{
  for(const seed of [1337,9256,-197,55555]){
    const w=world(seed);
    for(const [x,y,z] of [[0,0,0],[95,30,-60],[-140,-30,140],[250,75,200]]){
      w.updateAroundPlayer(x*GRID_PITCH,y,z*GRID_PITCH,true);const chunks=[...w.chunks.values()] as any[];
      const totals=w.getRenderTotals();
      const regionMeshes=w.getRegionMeshes();
      assert.ok(w.getRegionCount()>0,'expected active 2x2 regions');
      for(const mesh of regionMeshes){
        assert.equal(mesh.frustumCulled,true,'every regional InstancedMesh must enable frustum culling');
        assert.ok(mesh.boundingSphere&&Number.isFinite(mesh.boundingSphere.radius)&&mesh.boundingSphere.radius>0);
        assert.ok(mesh.count<=mesh.instanceMatrix.count&&mesh.count>0);
      }
      for(const [list,key] of [['bridgeParts','bridgeParts'],['bridgeSupports','bridgeSupports'],['bookStacks','folio'],['pages','page']] as const){
        const n=chunks.reduce((v,c)=>v+c[list].length,0);
        assert.equal(totals[key],n,`${key}: expected ${n}, got ${totals[key]}`);
      }
      const deskLampCount=chunks.reduce((v,c)=>v+c.lamps.filter((lp:any)=>(lp.fixture??'desk')==='desk').length,0);
      assert.equal(totals.lampBase,deskLampCount,`lampBase: expected ${deskLampCount}, got ${totals.lampBase}`);
      for(const concrete of [false,true])for(const slab of [false,true]){
        const key=slab?(concrete?'concreteSlab':'woodSlab'):(concrete?'desolShelfBody':'shelfBody');
        const n=chunks.reduce((v,c)=>v+c.shelfBoxes.filter((b:any)=>!!b.slab===slab&&!!b.isConcrete===concrete).length,0);
        assert.equal(totals[key],n,`${key}: expected ${n}, got ${totals[key]}`);
      }
    }
  }
});

test('entrance volume does not bury players or seal its nearby hall for sampled seeds',()=>{
  for(let i=0;i<50;i++){
    const seed=1337+i*7919,r=18,queue:Array<[number,number]>=[[0,0]],seen=new Set(['0,0']);
    for(let j=0;j<queue.length;j++)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const x=queue[j][0]+dx,z=queue[j][1]+dz,key=`${x},${z}`;
      if(Math.abs(x)>r||Math.abs(z)>r||seen.has(key))continue;
      const p=architectureCell(x,z,0,seed);
      if(!p.decks.some(d=>d.y===0&&!d.bridge))continue;
      if([-1,0,1].some(b=>architectureCell(x,z,b,seed).shelves.some(s=>b*30+s.y<1.8&&b*30+s.y+s.height>.05)))continue;
      seen.add(key);queue.push([x,z]);
    }
    assert.ok(queue.some(([,z])=>z<=-12),`seed ${seed} trapped at entrance`);
  }
});
