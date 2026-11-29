import { hash3i } from '../utils/noise';

/** Integer horizontal cells are used for ownership and collision. Vertical
 * region indices only locate candidate features; their actual dimensions and
 * elevations are independent of both region and streaming chunk boundaries. */
export const CELL_PITCH=2.1;
export const STREAM_HEIGHT=30;
const REGION_CELLS=12, REGION_HEIGHT=23;

export type BlockSpecial = 'ancient_vault' | 'anomaly_room' | 'precipice';
export type Deck={
  y:number; bridge:boolean; brokenEdge:number; axis:'x'|'z';
  style?:'rope'|'masonry'; spanIndex?:number; spanLength?:number; spanDirection?:1|-1;
  special?:BlockSpecial; blockId?:string; blockCenter?:boolean;
  cliffAxis?:'x'|'z'; cliffSide?:1|-1; entranceHall?:boolean;
};
export type Shelf={y:number; height:number; tip:boolean; keyed?:boolean; structural?:boolean; solid?:boolean; special?:BlockSpecial};
export type Flight={y:number; along:number; axis:'x'|'z'; direction:1|-1; broken:boolean; gapStart:number; rise:number};
export type Room={
  y:number; role:'door'|'interior'; axis:'x'|'z'; table:boolean;
  special?:BlockSpecial; center?:boolean; blockHeight?:number;
  anomalyKind?:'vortex'|'upward_ash'|'sanctum';
};
export interface ArchitectureCell { decks:Deck[]; shelves:Shelf[]; flights:Flight[]; rooms:Room[]; spawn:boolean; }
export interface BlockVolume {
  id:string; x:number; z:number; halfX:number; halfZ:number; floor:number; height:number; footing:number;
  kind:'archive'|'hall'|'ruin'; wallAxis:'x'|'z'; wallSide:1|-1; secondWall:boolean;
  roof:boolean; bridgeAxis:'x'|'z'; bridgeDirection:1|-1; bridgeLength:number; broken:boolean; gap:number;
  stairs:boolean; damage:boolean; bridgeStyle:'plank'|'rope'|'masonry';
  special?:BlockSpecial; cliffAxis?:'x'|'z'; cliffSide?:1|-1;
  anomalyKind?:'vortex'|'upward_ash'|'sanctum';
}

const regions=new Map<string,readonly BlockVolume[]>();
/** Features are created from 3D region coordinates, not a global set of
 * floors. A feature has one owner (the stream chunk containing its anchor),
 * even if its geometry crosses any of the six region/chunk faces. */
export function blocksForRegion(rx:number,ry:number,rz:number,seed:number):readonly BlockVolume[] {
  const key=`${seed}:${rx}:${ry}:${rz}`,cached=regions.get(key);if(cached)return cached;
  const result:BlockVolume[]=[];
  // A single entrance hall is also a 3D feature, rather than a hidden
  // infinite ground plane. It gives the balcony something to explore before
  // the unplanned passages and drops begin. The rest of the world does not
  // inherit its elevation or footprint.
  if(rx===0&&ry===0&&rz===-1){
    const side:1|-1=hash3i(0,0,-1,seed+6983)>.5?1:-1;
    result.push({id:'entrance-hall',x:Math.floor(hash3i(0,0,-1,seed+6989)*5)-2,z:-15,
      halfX:4,halfZ:5,floor:0,height:7.25,footing:5,kind:'hall',wallAxis:'x',wallSide:side,
      secondWall:false,roof:true,bridgeAxis:'z',bridgeDirection:-1,bridgeLength:5,broken:true,gap:3,stairs:false,damage:false,bridgeStyle:'rope'});
  }
  for(let i=0;i<2;i++) {
    const h=(salt:number)=>hash3i(rx*3+i,ry,rz*3+i,seed+salt);
    if(h(7001)<0.15)continue;
    const kindRoll=h(7003),kind=kindRoll<.24?'archive':kindRoll<.67?'hall':'ruin';
    const x=rx*REGION_CELLS+2+Math.floor(h(7013)*9),z=rz*REGION_CELLS+2+Math.floor(h(7019)*9);
    const floor=ry*REGION_HEIGHT+2+Math.floor(h(7027)*84)*.25;
    const height=h(7037)<.23?5.25:6+Math.floor(h(7043)*33)*.25;
    const halfX=3+Math.floor(h(7049)*3),halfZ=2+Math.floor(h(7057)*3);
    const wallAxis=h(7069)<.5?'x':'z',wallSide:1|-1=h(7079)<.5?-1:1;
    const bridgeAxis=h(7103)<.5?'x':'z',bridgeDirection:1|-1=h(7109)<.5?-1:1;
    const stairs=height===5.25&&h(7129)>.3;
    const farFromSpawn=ry!==0||Math.hypot(x,z)>11;
    const specialRoll=h(7211);
    let special:BlockSpecial|undefined;
    let anomalyKind:'vortex'|'upward_ash'|'sanctum'|undefined;
    let cliffAxis:'x'|'z'|undefined;
    let cliffSide:1|-1|undefined;
    if(kind==='archive'){
      if(farFromSpawn&&specialRoll<.34){
        special='anomaly_room';
        const ak=h(7219);
        anomalyKind=ak<.42?'vortex':ak<.74?'upward_ash':'sanctum';
      } else if(specialRoll<.78){
        special='ancient_vault';
      }
    } else if(!stairs){
      if(specialRoll<.34){
        special='precipice';
        cliffAxis=wallAxis==='x'?'z':'x';
        cliffSide=h(7229)<.5?-1:1;
      } else if(kind==='hall'&&halfX>=4&&halfZ>=3&&specialRoll>.82){
        special='ancient_vault';
      }
    }
    result.push({id:`${rx}:${ry}:${rz}:${i}`,x,z,halfX,halfZ,floor,height,
      footing:2+Math.floor(h(7087)*72)*.25,kind,wallAxis,wallSide,secondWall:h(7091)>.38,
      roof:kind==='archive'||h(7097)>.4,bridgeAxis,bridgeDirection,bridgeLength:3+Math.floor(h(7117)*5),
      broken:h(7121)>.55,gap:2+Math.floor(h(7127)*3),stairs,damage:h(7133)>.8,
      bridgeStyle:h(7141)<.32?'rope':h(7141)<.58?'masonry':'plank',
      special,cliffAxis,cliffSide,anomalyKind});
  }
  if(regions.size>30000)regions.clear();regions.set(key,result);return result;
}

const plans=new Map<string,ArchitectureCell>();
const neighbourhoods=new Map<string,readonly BlockVolume[]>();
function cellFeatures(x:number,z:number,band:number,seed:number):BlockVolume[] {
  const rx=Math.floor(x/REGION_CELLS),rz=Math.floor(z/REGION_CELLS),base=band*STREAM_HEIGHT;
  const key=`${seed}:${rx}:${band}:${rz}`;
  let candidates=neighbourhoods.get(key);
  if(!candidates){
    const bottom=Math.floor((base-24)/REGION_HEIGHT),top=Math.floor((base+STREAM_HEIGHT+24)/REGION_HEIGHT),list:BlockVolume[]=[];
    for(let cy=bottom;cy<=top;cy++)for(let cx=rx-2;cx<=rx+2;cx++)for(let cz=rz-2;cz<=rz+2;cz++)
      list.push(...blocksForRegion(cx,cy,cz,seed));
    if(neighbourhoods.size>3000)neighbourhoods.clear();neighbourhoods.set(key,list);candidates=list;
  }
  return candidates.filter(block=>{
    const reachX=block.halfX+(block.bridgeAxis==='x'?block.bridgeLength:0),reachZ=block.halfZ+(block.bridgeAxis==='z'?block.bridgeLength:0);
    return Math.abs(x-block.x)<=reachX&&Math.abs(z-block.z)<=reachZ;
  });
}
function inBlock(b:BlockVolume,x:number,z:number):boolean {return Math.abs(x-b.x)<=b.halfX&&Math.abs(z-b.z)<=b.halfZ;}
function atWall(b:BlockVolume,x:number,z:number):boolean {
  if(!inBlock(b,x,z))return false;
  const dx=x-b.x,dz=z-b.z,face=b.wallAxis==='x'?dx:dz,side=b.wallAxis==='x'?dz:dx;
  const limit=b.wallAxis==='x'?b.halfX:b.halfZ,other=b.wallAxis==='x'?b.halfZ:b.halfX;
  const main=face===b.wallSide*limit,opposite=b.secondWall&&face===-b.wallSide*limit;
  const endWall=b.kind==='archive'&&Math.abs(side)===other;
  // The opening is a real gap in one wall, with a separate lintel above.
  const doorway=main&&side===0;
  return (main&&!doorway)||opposite||endWall;
}
function inSpawn(x:number,z:number):boolean {
  return (Math.abs(x)<=4&&z>=-5&&z<=4) || (x>4&&x<=9&&z>=-3&&z<=2) ||
    (x< -4&&x>=-9&&z>=-2&&z<=3) || (z< -5&&z>=-13&&x>=-2&&x<=3);
}

/** Produce only the parts owned by a particular vertical stream chunk. A
 * block is evaluated against neighbouring 3D regions, not clipped to them. */
export function architectureCell(x:number,z:number,band:number,seed:number):ArchitectureCell {
  const key=`${seed}:${band}:${x}:${z}`,cached=plans.get(key);if(cached)return cached;
  const base=band*STREAM_HEIGHT,features=cellFeatures(x,z,band,seed),decks:Deck[]=[],shelves:Shelf[]=[],flights:Flight[]=[],rooms:Room[]=[];
  const spawn=inSpawn(x,z),addDeck=(height:number,bridge:boolean,axis:'x'|'z',brokenEdge=0,block?:BlockVolume,spanIndex?:number,isCenter=false)=>{
    const y=height-base;
    if(!decks.some(d=>Math.abs(d.y-y)<.001))decks.push({y,bridge,axis,brokenEdge,
      style:block&&block.bridgeStyle!=='plank'?block.bridgeStyle:undefined,
      spanIndex,spanLength:block?.bridgeLength,spanDirection:block?.bridgeDirection,
      special:block?.special,blockId:block?.id,blockCenter:isCenter||undefined,
      cliffAxis:block?.cliffAxis,cliffSide:block?.cliffSide,
      entranceHall:block?.id==='entrance-hall'||undefined});
  };
  if(spawn&&band===0)addDeck(0,false,'x');
  for(const b of features) {
    if(Math.floor(b.floor/STREAM_HEIGHT)!==band)continue;
    const dx=x-b.x,dz=z-b.z,inside=inBlock(b,x,z),edgeX=Math.abs(dx)===b.halfX,edgeZ=Math.abs(dz)===b.halfZ;
    const protectedEntry=spawn && b.floor-b.footing<3.2 && b.floor+b.height>-1;
    if(inside&&!protectedEntry) {
      // Ruins have missing floor corners; precipices shear off one outer terrace side into a dramatic drop-off.
      const ruinCut=b.kind==='ruin' && ((dx>0&&dz>0&&dx+dz>b.halfX+b.halfZ-2) ||
        (dx<0&&dz<0&&-dx-dz>b.halfX+b.halfZ-1));
      const cliffCoord=b.cliffAxis==='x'?dx:dz,cliffLimit=b.cliffAxis==='x'?b.halfX:b.halfZ;
      const cliffCross=b.cliffAxis==='x'?dz:dx;
      const cliffCut=b.special==='precipice' && b.cliffAxis && b.cliffSide && !atWall(b,x,z) &&
        !(b.bridgeAxis===b.cliffAxis&&b.bridgeDirection===b.cliffSide&&cliffCross===0) &&
        cliffCoord===b.cliffSide*cliffLimit && (Math.abs(cliffCross)<=1 || hash3i(x,Math.floor(b.floor),z,seed+7237)>.42);
      const cut=ruinCut||cliffCut;
      if(!cut)addDeck(b.floor,false,'x',0,b,undefined,dx===0&&dz===0);
      if(atWall(b,x,z))shelves.push({y:b.floor-b.footing-base,height:b.height+b.footing,tip:false,structural:true,solid:b.kind==='ruin',special:b.special});
      const face=b.wallAxis==='x'?dx:dz,side=b.wallAxis==='x'?dz:dx,limit=b.wallAxis==='x'?b.halfX:b.halfZ;
      const door=face===b.wallSide*limit&&side===0;
      if(door && b.kind==='archive'){
        shelves.push({y:b.floor+3.7-base,height:Math.max(0.6,b.height-3.7),tip:false,structural:true,solid:true,special:b.special});
        rooms.push({y:b.floor-base,role:'door',axis:b.wallAxis,table:false,special:b.special,blockHeight:b.height});
      }
      if(b.kind==='archive'&&!edgeX&&!edgeZ){
        rooms.push({
          y:b.floor-base,role:'interior',axis:b.wallAxis,table:dx===1&&dz===1,
          special:b.special,center:dx===0&&dz===0,blockHeight:b.height,anomalyKind:b.anomalyKind,
        });
      }
      // Anomaly rooms may have a dramatic shattered skylight opening right at center;
      // ancient vaults and archives keep solid roofs with interior mezzanines.
      const roofBreach=b.special==='anomaly_room'&&Math.abs(dx)<=1&&Math.abs(dz)<=1&&dx===0&&dz===0;
      if(b.roof&&!roofBreach&&(b.kind==='archive'||edgeX||edgeZ))addDeck(b.floor+b.height,false,'x',0,b);
      // Six cells of stairs with a real independent rise. They can be damaged
      // or obstructed by other volumes, rather than promising a universal path.
      const axis=b.wallAxis==='x'?'z':'x',along=axis==='x'?dx:dz,across=axis==='x'?dz:dx,half=axis==='x'?b.halfX:b.halfZ;
      if(b.stairs&&b.roof&&half>=3&&across===0&&along>=-half&&along<-half+6) {
        flights.push({y:b.floor-base,along:along+half,axis,direction:1,broken:b.damage,gapStart:b.damage?8:0,rise:b.height});
      }
    }
    const along=b.bridgeAxis==='x'?dx:dz,across=b.bridgeAxis==='x'?dz:dx,half=b.bridgeAxis==='x'?b.halfX:b.halfZ;
    const extension=along*b.bridgeDirection-half;
    if(!protectedEntry && across===0 && extension>0&&extension<=b.bridgeLength && !(b.broken&&extension===b.gap)) {
      const brokenEdge=b.broken?(extension===b.gap-1?b.bridgeDirection:extension===b.gap+1?-b.bridgeDirection:0):0;
      addDeck(b.floor,true,b.bridgeAxis,brokenEdge,b,extension);
    }
  }
  // Merge overlapping solid volumes within the owner chunk. Every object has
  // exactly one owner; its full AABB can cross into the adjoining chunk.
  shelves.sort((a,b)=>a.y-b.y);
  for(let i=shelves.length-1;i>0;i--){const a=shelves[i-1],b=shelves[i],end=a.y+a.height;
    if(b.y<=end+.001){a.height=Math.max(end,b.y+b.height)-a.y;a.solid=a.solid&&b.solid;a.structural=a.structural||b.structural;shelves.splice(i,1);}}
  // Remove floors inside ANY intersecting wall, including walls owned by an
  // adjacent 3D chunk. The converse is evaluated identically when it streams.
  const walls=features.filter(b=>atWall(b,x,z)&&!(spawn&&b.floor-b.footing<3.2&&b.floor+b.height>-1));
  const headers=features.filter(b=>{
    if(b.kind!=='archive'||!inBlock(b,x,z)||(spawn&&b.floor-b.footing<3.2&&b.floor+b.height>-1))return false;
    const face=b.wallAxis==='x'?x-b.x:z-b.z,side=b.wallAxis==='x'?z-b.z:x-b.x;
    return face===b.wallSide*(b.wallAxis==='x'?b.halfX:b.halfZ)&&side===0;
  });
  for(let i=decks.length-1;i>=0;i--){const y=base+decks[i].y;
    if(walls.some(b=>y>b.floor-b.footing+.001&&y<b.floor+b.height-.001) ||
       headers.some(b=>y>b.floor+3.701&&y<b.floor+b.height-.001) ||
       shelves.some(s=>decks[i].y>s.y+.001&&decks[i].y<s.y+s.height-.001))decks.splice(i,1);
  }
  // One small isolated unstable shelf per suitable block, separate from the
  // structural walls. It uses the existing three-coordinate network key.
  const candidate=features.find(b=>Math.floor(b.floor/STREAM_HEIGHT)===band && inBlock(b,x,z) &&
    x===b.x+1&&z===b.z+1&&hash3i(x,Math.floor(b.floor*4),z,seed+7187)>.48);
  if(candidate && !spawn && !flights.length && decks.some(d=>!d.bridge&&Math.abs(d.y-(candidate.floor-base))<.001) &&
    !features.some(b=>atWall(b,x,z)&&b.floor-b.footing<candidate.floor+3.3&&b.floor+b.height>candidate.floor) &&
    !headers.some(b=>b.floor+3.7<candidate.floor+3.3&&b.floor+b.height>candidate.floor) &&
    !features.some(b=>inBlock(b,x,z) && ((b.floor>candidate.floor+.01&&b.floor<candidate.floor+3.3) ||
      (b.roof&&b.floor+b.height>candidate.floor+.01&&b.floor+b.height<candidate.floor+3.3))) &&
    !decks.some(d=>d.y>candidate.floor-base+.01&&d.y<candidate.floor-base+3.3)) {
    shelves.push({y:candidate.floor-base,height:3.2,tip:true,keyed:true});
  }
  const result={decks,shelves,flights,rooms,spawn};
  if(plans.size>120000)plans.clear();plans.set(key,result);return result;
}

/** Event placements require an actual floor and clear headroom. */
export function clearFloorAtHeight(x:number,z:number,band:number,seed:number,y:number):boolean {
  const p=architectureCell(x,z,band,seed),absolute=band*STREAM_HEIGHT+y;
  if(!p.decks.some(d=>Math.abs(d.y-y)<.001&&!d.bridge) || p.flights.some(f=>Math.abs(f.y-y)<2) ||
     p.rooms.some(r=>r.table&&Math.abs(r.y-y)<.001))return false;
  for(const b of [band-1,band,band+1]) {
    const q=architectureCell(x,z,b,seed),offset=b*STREAM_HEIGHT;
    if(q.shelves.some(s=>offset+s.y<absolute+2.5&&offset+s.y+s.height>absolute+.01) ||
       q.decks.some(d=>offset+d.y>absolute+.01&&offset+d.y<absolute+2.5))return false;
  }
  return true;
}
/** One clear floor per cell for the existing network key. */
export function itemFloorHeight(x:number,z:number,band:number,seed:number):number|undefined {
  const p=architectureCell(x,z,band,seed);
  if(p.shelves.some(s=>s.keyed))return undefined;
  return p.decks.filter(d=>!d.bridge&&d.y>=0&&d.y<STREAM_HEIGHT).map(d=>d.y).sort((a,b)=>a-b)
    .find(y=>clearFloorAtHeight(x,z,band,seed,y));
}
