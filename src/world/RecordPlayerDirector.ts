import { hash3i } from '../utils/noise';

/** Record-player locations are stable, seed-defined shelves rather than a
 * newly spawned arbitrary point next to a participant. */
export function isRecordShelf(key: string, seed: number): boolean {
  if (!/^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/.test(key)) return false;
  const [tier, gx, gz] = key.split(':').map(Number);
  if ([tier, gx, gz].some(n => !Number.isSafeInteger(n) || Math.abs(n) > 1000000)) return false;
  if (tier === 0 && Math.hypot(gx, gz - 1) < 45) return false;
  return hash3i(gx, tier, gz, seed + 24593) > 0.994;
}

export const RECORD_TRACKS = [
  'audio/record-player/catmint.mp3',
  'audio/record-player/contemplation-0.mp3',
  'audio/record-player/friends-2018.mp3',
  'audio/record-player/november-snow.mp3',
] as const;
export const RECORD_EVENT_DURATION = 100;

export interface RecordSite { shelfKey: string; x: number; y: number; z: number; }
export interface RecordEvent extends RecordSite { id: number; track: number; age: number; }
export interface RecordSnapshot {
  version: 1;
  world: string;
  sequence: number;
  nextIn: number;
  event: RecordEvent | null;
}

function validSite(site: unknown): site is RecordSite {
  if (!site || typeof site !== 'object') return false;
  const s = site as RecordSite;
  return typeof s.shelfKey === 'string' && /^-?\d{1,7}:-?\d{1,7}:-?\d{1,7}$/.test(s.shelfKey) &&
    [s.x, s.y, s.z].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7);
}

/** Room authority schedules rare events; all clients receive bounded snapshots.
 * The authority supplies a pre-existing site, never an arbitrary point in front
 * of a player. Local captures remain separate from the room-wide event. */
export class RecordPlayerDirector {
  private world = '';
  private sequence = 0;
  private nextIn = 0;
  private event: RecordEvent | null = null;
  constructor(private readonly random: () => number = Math.random) { this.reset(''); }
  private roll(): number {
    const r = this.random();
    return Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0.5;
  }
  public reset(world: string): void {
    this.world = world;
    this.sequence = 0;
    this.event = null;
    this.nextIn = 720 + this.roll() * 360;
  }
  public getEvent(): Readonly<RecordEvent> | null { return this.event; }
  public snapshot(): RecordSnapshot {
    return { version: 1, world: this.world, sequence: this.sequence, nextIn: this.nextIn,
      event: this.event ? { ...this.event } : null };
  }
  public restore(value: unknown, expectedWorld: string): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as Partial<RecordSnapshot>;
    if (s.version !== 1 || s.world !== expectedWorld || typeof s.world !== 'string' || s.world.length > 80 ||
        !Number.isSafeInteger(s.sequence) || (s.sequence as number) < 0 ||
        typeof s.nextIn !== 'number' || !Number.isFinite(s.nextIn) || s.nextIn < 0 || s.nextIn > 7200) return false;
    if (s.event !== null) {
      const e = s.event;
      if (!validSite(e) || !Number.isSafeInteger(e.id) || e.id < 1 || e.id > (s.sequence as number) ||
          !Number.isInteger(e.track) || e.track < 0 || e.track >= RECORD_TRACKS.length ||
          typeof e.age !== 'number' || !Number.isFinite(e.age) || e.age < 0 || e.age >= RECORD_EVENT_DURATION) return false;
    }
    this.world = s.world;
    this.sequence = s.sequence as number;
    this.nextIn = s.nextIn;
    this.event = s.event ? { ...s.event } : null;
    return true;
  }
  /** True means an authoritative state transition should be broadcast. */
  public advance(dt: number, authoritative: boolean, selectSite?: () => RecordSite | null): boolean {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    if (this.event) {
      this.event.age += dt;
      if (this.event.age < RECORD_EVENT_DURATION) return false;
      this.event = null;
      if (authoritative) this.nextIn = 1080 + this.roll() * 720;
      return authoritative;
    }
    if (!authoritative) return false;
    this.nextIn = Math.max(0, this.nextIn - dt);
    if (this.nextIn > 0 || !selectSite) return false;
    const site = selectSite();
    if (!validSite(site)) { this.nextIn = 15; return false; }
    this.sequence++;
    this.event = { ...site, id: this.sequence, track: Math.floor(this.roll() * RECORD_TRACKS.length), age: 0 };
    return true;
  }
}
