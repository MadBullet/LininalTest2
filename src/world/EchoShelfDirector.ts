import { hash3i } from '../utils/noise';

export interface EchoSite { shelfKey: string; x: number; y: number; z: number; }
export interface EchoEvent extends EchoSite { id: number; age: number; triggeredAt: number | null; fallen: boolean; }
export interface EchoSnapshot { version: 1; world: string; sequence: number; nextIn: number; event: EchoEvent | null; }
export const ECHO_WARNING_SECONDS = 4;
export const ECHO_FALL_DELAY = 2;

/** A property of a shelf, not something placed in front of a player. */
export function isEchoShelf(key: string, seed: number): boolean {
  if (!/^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/.test(key)) return false;
  const [tier, x, z] = key.split(':').map(Number);
  if ([tier, x, z].some(n => !Number.isSafeInteger(n) || Math.abs(n) > 1000000)) return false;
  return (Math.abs(tier) > 1 || Math.hypot(x, z - 1) >= 45) && hash3i(x, tier, z, seed + 29201) > 0.65;
}

/** Host-owned clock for a fixed unstable shelf. Snapshot includes the trigger
 * time so a successor does not restart its warning or apply a second fall. */
export class EchoShelfDirector {
  private world = '';
  private sequence = 0;
  private nextIn = 12;
  private event: EchoEvent | null = null;
  public reset(world: string): void { this.world = world; this.sequence = 0; this.nextIn = 12; this.event = null; }
  public getEvent(): Readonly<EchoEvent> | null { return this.event; }
  public snapshot(): EchoSnapshot { return { version: 1, world: this.world, sequence: this.sequence,
    nextIn: this.nextIn, event: this.event ? { ...this.event } : null }; }
  public restore(value: unknown, expectedWorld: string): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as EchoSnapshot;
    if (s.version !== 1 || s.world !== expectedWorld || typeof s.world !== 'string' || s.world.length > 80 ||
        !Number.isSafeInteger(s.sequence) || s.sequence < 0 || !Number.isFinite(s.nextIn) || s.nextIn < 0 || s.nextIn > 3600) return false;
    if (s.event !== null) {
      const e = s.event;
      if (!e || !Number.isSafeInteger(e.id) || e.id < 1 || e.id > s.sequence ||
          typeof e.shelfKey !== 'string' || !/^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/.test(e.shelfKey) ||
          ![e.x, e.y, e.z, e.age].every(n => typeof n === 'number' && Number.isFinite(n)) ||
          Math.max(Math.abs(e.x), Math.abs(e.y), Math.abs(e.z)) > 1e7 || e.age < 0 || e.age > 30 ||
          typeof e.fallen !== 'boolean' || (e.triggeredAt !== null &&
            (typeof e.triggeredAt !== 'number' || !Number.isFinite(e.triggeredAt) || e.triggeredAt < ECHO_WARNING_SECONDS || e.triggeredAt > e.age)) ||
          (e.fallen && (e.triggeredAt === null || e.age < e.triggeredAt + ECHO_FALL_DELAY))) return false;
    }
    this.world = s.world; this.sequence = s.sequence; this.nextIn = s.nextIn;
    this.event = s.event ? { ...s.event } : null;
    return true;
  }
  public advance(dt: number, authority: boolean, select?: () => EchoSite | null): 'changed' | 'fall' | null {
    if (!Number.isFinite(dt) || dt <= 0) return null;
    if (this.event) {
      this.event.age += dt;
      if (authority && !this.event.fallen && this.event.triggeredAt !== null && this.event.age >= this.event.triggeredAt + ECHO_FALL_DELAY) {
        this.event.fallen = true; return 'fall';
      }
      if (this.event.age >= 20 || (this.event.triggeredAt !== null && this.event.age >= this.event.triggeredAt + 5)) {
        this.event = null;
        if (authority) this.nextIn = 45;
        return authority ? 'changed' : null;
      }
      return null;
    }
    if (!authority) return null;
    this.nextIn = Math.max(0, this.nextIn - dt);
    if (this.nextIn > 0 || !select) return null;
    const site = select();
    if (!site || typeof site.shelfKey !== 'string' || !/^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/.test(site.shelfKey) ||
        ![site.x, site.y, site.z].every(n => Number.isFinite(n) && Math.abs(n) <= 1e7)) { this.nextIn = 8; return null; }
    this.event = { ...site, id: ++this.sequence, age: 0, triggeredAt: null, fallen: false };
    return 'changed';
  }
  public footstep(x: number, y: number, z: number): boolean {
    const e = this.event;
    if (!e || e.age < ECHO_WARNING_SECONDS || e.triggeredAt !== null ||
        ![x, y, z].every(Number.isFinite) || Math.abs(y - e.y) > 3 || Math.hypot(x - e.x, z - e.z) > 8) return false;
    e.triggeredAt = e.age;
    return true;
  }
}
