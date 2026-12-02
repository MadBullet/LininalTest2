import { hash3i } from '../utils/noise';
import { architectureCell, clearFloorAtHeight } from './BlockArchitecture';

/** Fixed world-space fields, independently reproducible by every room member. */
export interface SpatialField {
  id: string;
  kind: 'breath' | 'reverse_gravity' | 'ash_flow' | 'frozen_time';
  x: number;
  y: number;
  z: number;
}
const CELL_SIZE = 28;
const TIER_STRIDE = 30;
const TIER_BOTTOM = -13.2;

const fieldCache=new Map<string,SpatialField|null>();
export function spatialFieldForCell(cx: number, cz: number, tier: number, seed: number, roomLayout = false): SpatialField | null {
  const key=`${seed}:${tier}:${cx}:${cz}:${roomLayout?1:0}`;
  if(fieldCache.has(key))return fieldCache.get(key)!;
  const field=computeSpatialFieldForCell(cx,cz,tier,seed,roomLayout);
  if(fieldCache.size>20000)fieldCache.clear();
  fieldCache.set(key,field);return field;
}
function computeSpatialFieldForCell(cx: number, cz: number, tier: number, seed: number, roomLayout: boolean): SpatialField | null {
  if (hash3i(cx, tier, cz, seed + 8171) < 0.78) return null;
  let x = (cx + 0.2 + hash3i(cx, tier, cz, seed + 8179) * 0.6) * CELL_SIZE;
  let z = (cz + 0.2 + hash3i(cx, tier, cz, seed + 8191) * 0.6) * CELL_SIZE;
  let y = tier * TIER_STRIDE + 1;
  if (roomLayout) {
    // Resolve against the deterministic plan, not against the current player
    // or loaded chunks. This avoids embedding a field inside a shelf or shaft.
    const pitch = 2.1, centerX = Math.round(x / pitch), centerZ = Math.round(z / pitch);
    let found = false;
    for (let radius = 0; radius <= 4 && !found; radius++) {
      for (let dx = -radius; dx <= radius && !found; dx++) for (let dz = -radius; dz <= radius && !found; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const gx = centerX + dx, gz = centerZ + dz;
        if (Math.floor(gx * pitch / CELL_SIZE) !== cx || Math.floor(gz * pitch / CELL_SIZE) !== cz) continue;
        const plan=architectureCell(gx,gz,tier,seed);
        // A block floor is not necessarily at the base of its streaming band.
        // Keep candidates inside that band so the stable field id remains
        // discoverable when the player crosses a band boundary.
        const levels=plan.decks.filter(d=>!d.bridge&&d.y>=0&&d.y<TIER_STRIDE)
          .map(d=>d.y).sort((a,b)=>a-b);
        const level=levels.find(l=>[[0,0], [1,0], [-1,0], [0,1], [0,-1]].every(([ox,oz]) =>
          clearFloorAtHeight(gx+ox,gz+oz,tier,seed,l)));
        if(level===undefined)continue;
        x = gx * pitch; z = gz * pitch; y = tier*TIER_STRIDE+level+1; found = true;
      }
    }
    if (!found) return null;
  }
  // Keep the entrance region free, including after a dream resets.
  if (tier === 0 && Math.hypot(x, z - 2.35) < 85) return null;
  return {
    id: `${tier}:${cx}:${cz}`,
    kind: (['breath', 'reverse_gravity', 'ash_flow', 'frozen_time'] as const)[Math.floor(hash3i(cx, tier, cz, seed + 8209) * 4)],
    x, y, z,
  };
}

export function nearbySpatialFields(x: number, y: number, z: number, seed: number, roomLayout = false, out?: SpatialField[]): SpatialField[] {
  const tier = Math.floor((y - TIER_BOTTOM) / TIER_STRIDE);
  const cx = Math.floor(x / CELL_SIZE), cz = Math.floor(z / CELL_SIZE);
  const result = out ?? [];
  result.length = 0;
  for (let dt = -1; dt <= 1; dt++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const field = spatialFieldForCell(cx + dx, cz + dz, tier + dt, seed, roomLayout);
    if (field && Math.abs(y - field.y) < 8 && Math.hypot(x - field.x, z - field.z) < 18) result.push(field);
  }
  return result;
}

/** Per-listener warning state. Fields exist independently of this tracker;
 * entering their outer radius plays a spatial cue before the 5m effect zone. */
export class SpatialFieldWarnings {
  private nearby = new Set<string>();
  private nearby2 = new Set<string>();
  // Scratch warnings array — переиспользуется вместо new [] каждый кадр (GC паузы!)
  private warningsScratch: SpatialField[] = [];
  public reset(): void { this.nearby.clear(); this.nearby2.clear(); this.warningsScratch.length = 0; }
  public update(fields: readonly SpatialField[], x: number, y: number, z: number): SpatialField[] {
    // Два преаллокированных Sets, меняемся местами каждый кадр — zero allocation (GC паузы!)
    const warnings = this.warningsScratch;
    warnings.length = 0;
    const oldNearby = this.nearby;
    this.nearby = this.nearby2;
    this.nearby2 = oldNearby;
    this.nearby.clear();
    for (const field of fields) {
      const d = Math.hypot(x - field.x, z - field.z);
      if (d >= 18 || Math.abs(y - field.y) >= 8) continue;
      this.nearby.add(field.id);
      if (!oldNearby.has(field.id) && d > 5) warnings.push(field);
    }
    return warnings;
  }
}

export interface SpatialFieldEffect {
  windX: number;
  windZ: number;
  gravityScale: number;
  speedScale: number;
  mist: number;
}

export function spatialFieldEffect(field: SpatialField, x: number, y: number, z: number, out: SpatialFieldEffect): void {
  out.windX = 0; out.windZ = 0; out.gravityScale = 1; out.speedScale = 1; out.mist = 0;
  const dx = field.x - x, dz = field.z - z, distance = Math.hypot(dx, dz);
  if (distance >= 5 || Math.abs(y - field.y) >= 7) return;
  if (field.kind === 'reverse_gravity') { out.gravityScale = -0.45; return; }
  if (field.kind === 'frozen_time') { out.speedScale = 0.42; return; }
  if (field.kind === 'ash_flow') {
    const [tier, cx, cz] = field.id.split(':').map(Number);
    const angle = hash3i(cx, tier, cz, 7751) * Math.PI * 2;
    out.windX = Math.cos(angle) * 3.2;
    out.windZ = Math.sin(angle) * 3.2;
    out.mist = 0.5;
    return;
  }
  const strength = 2 + 3 * (1 - distance / 5);
  out.windX = dx / Math.max(distance, 0.01) * strength;
  out.windZ = dz / Math.max(distance, 0.01) * strength;
}
