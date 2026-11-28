import { hash3i } from '../utils/noise';

export const YELLOW_DURATION = 30;
export const YELLOW_RADIUS = 8;
export const YELLOW_GRAVITY = 0.7;
const MAX_CONSUMED = 128;
const KEY = /^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/;

export interface YellowPlayer { id: string; x: number; y: number; z: number; }
export interface YellowSnapshot {
  version: 1;
  world: string;
  consumed: string[];
  inventory: string[];
  effects: Array<{ id: string; remaining: number }>;
}

/** Candidate is stable for a particular shelf and world seed. */
export function isYellowShelf(key: string, seed: number): boolean {
  if (!KEY.test(key)) return false;
  const [tier, gx, gz] = key.split(':').map(Number);
  if ([tier, gx, gz].some(n => !Number.isSafeInteger(n) || Math.abs(n) > 1000000)) return false;
  if (tier === 0 && Math.hypot(gx, gz) < 20) return false;
  return hash3i(gx, tier, gz, seed + 29341) > 0.9995;
}

/** Host owns pickups and applies an activation to the roster at that instant.
 * Snapshots are bounded for both relays; when full, no additional pickup is
 * allowed in that world rather than silently respawning consumed items. */
export class YellowAnomaly {
  private world = '';
  private consumed = new Set<string>();
  private inventory = new Set<string>();
  private effects = new Map<string, number>();

  public changeWorld(world: string): void {
    if (world === this.world) return;
    this.world = world;
    this.consumed.clear(); // personal items survive a new dream/death
  }
  public reset(): void { this.world = ''; this.consumed.clear(); this.inventory.clear(); this.effects.clear(); }
  public hasItem(id: string): boolean { return this.inventory.has(id); }
  public isConsumed(key: string): boolean { return this.consumed.has(key); }
  public remaining(id: string): number { return this.effects.get(id) ?? 0; }
  public pickup(id: string, key: string): boolean {
    if (!id || !KEY.test(key) || this.inventory.has(id) || this.consumed.has(key) || this.consumed.size >= MAX_CONSUMED) return false;
    this.inventory.add(id); this.consumed.add(key); return true;
  }
  public use(id: string, players: readonly YellowPlayer[]): boolean {
    if (!this.inventory.has(id)) return false;
    const owner = players.find(p => p.id === id);
    if (!owner) return false;
    this.inventory.delete(id);
    for (const p of players) {
      if (Math.hypot(p.x - owner.x, p.y - owner.y, p.z - owner.z) <= YELLOW_RADIUS) this.effects.set(p.id, YELLOW_DURATION);
    }
    return true;
  }
  public advance(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const [id, remaining] of this.effects) {
      const next = remaining - dt;
      if (next <= 1e-9) this.effects.delete(id); else this.effects.set(id, next);
    }
  }
  public retainPlayers(ids: readonly string[]): void {
    const live = new Set(ids);
    for (const id of this.inventory) if (!live.has(id)) this.inventory.delete(id);
    for (const id of this.effects.keys()) if (!live.has(id)) this.effects.delete(id);
  }
  public snapshot(): YellowSnapshot {
    return { version: 1, world: this.world, consumed: [...this.consumed], inventory: [...this.inventory],
      effects: [...this.effects].map(([id, remaining]) => ({ id, remaining })) };
  }
  public restore(value: unknown, expectedWorld: string): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as YellowSnapshot;
    const validId = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 80;
    if (s.version !== 1 || s.world !== expectedWorld || !Array.isArray(s.consumed) || s.consumed.length > MAX_CONSUMED ||
        !s.consumed.every(k => typeof k === 'string' && KEY.test(k)) || new Set(s.consumed).size !== s.consumed.length ||
        !Array.isArray(s.inventory) || s.inventory.length > 4 || !s.inventory.every(validId) || new Set(s.inventory).size !== s.inventory.length ||
        !Array.isArray(s.effects) || s.effects.length > 4 || !s.effects.every(e => e && validId(e.id) && typeof e.remaining === 'number' && Number.isFinite(e.remaining) && e.remaining > 0 && e.remaining <= YELLOW_DURATION) ||
        new Set(s.effects.map(e => e.id)).size !== s.effects.length) return false;
    this.world = s.world;
    this.consumed = new Set(s.consumed);
    this.inventory = new Set(s.inventory);
    this.effects = new Map(s.effects.map(e => [e.id, e.remaining]));
    return true;
  }
}
