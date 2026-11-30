import { CollapseScheduler, CollapseSchedulerSnapshot } from './CollapseScheduler';

export const COLLAPSE_WARNING_SECONDS = 5;
export const COLLAPSE_IMPACT_SECONDS = 5;
export const COLLAPSE_BLOCK_SECONDS = 15;
export const COLLAPSE_AREA_RADIUS = 6.0;

export interface CollapseArea {
  id: number;
  x: number;
  y: number;
  z: number;
  tier: number;
  /** Underside of a real upper construction selected by the host. */
  sourceY?: number;
}
export interface CollapseEvent extends CollapseArea { age: number; }
export interface CollapseSnapshot {
  version: 1;
  sequence: number;
  clock: CollapseSchedulerSnapshot;
  event: CollapseEvent | null;
  areas: CollapseArea[];
}

/** Host owns scheduling, impacts and retention; replicas can predict the
 * visual event but never choose a new collapse. A snapshot contains the
 * independent clock, current warning/impact and persistent local damage. */
export class MajorCollapse {
  private clock: CollapseScheduler;
  private sequence = 0;
  private event: CollapseEvent | null = null;
  private areas: CollapseArea[] = [];
  public onWarning?: (event: CollapseEvent) => void;
  public onImpact?: (event: CollapseEvent) => void;

  constructor(private readonly random: () => number = Math.random) { this.clock = new CollapseScheduler(random); }
  public reset(): void { this.clock = new CollapseScheduler(this.random); this.sequence = 0; this.event = null; this.areas = []; }
  /** A new dream removes geometry, but a death must not reset the regular timer. */
  public clearWorld(): void { this.event = null; this.areas = []; }
  public recordDeath(): void { this.clock.recordDeath(); }
  public getEvent(): Readonly<CollapseEvent> | null { return this.event; }
  public getAreas(): readonly CollapseArea[] { return this.areas; }

  public snapshot(): CollapseSnapshot {
    return {
      version: 1, sequence: this.sequence, clock: this.clock.snapshot(),
      event: this.event ? { ...this.event } : null, areas: this.areas.map(area => ({ ...area })),
    };
  }

  public restore(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as Partial<CollapseSnapshot>;
    if (s.version !== 1 || !Number.isSafeInteger(s.sequence) || (s.sequence as number) < 0 ||
        !Array.isArray(s.areas) || s.areas.length > 64) return false;
    const validArea = (a: unknown): a is CollapseArea => {
      if (!a || typeof a !== 'object') return false;
      const v = a as CollapseArea;
      return Number.isSafeInteger(v.id) && v.id > 0 && v.id <= (s.sequence as number) &&
        Number.isSafeInteger(v.tier) && Math.abs(v.tier) <= 1000000 &&
        [v.x, v.y, v.z].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7) &&
        (v.sourceY === undefined || (typeof v.sourceY === 'number' && Number.isFinite(v.sourceY) &&
          v.sourceY > v.y + 3 && v.sourceY <= v.y + 60));
    };
    if (!s.areas.every(validArea) || new Set(s.areas.map(a => a.id)).size !== s.areas.length) return false;
    if (s.event !== null) {
      const e = s.event as CollapseEvent | undefined;
      if (!validArea(e) || typeof (e as CollapseEvent).age !== 'number' ||
          !Number.isFinite((e as CollapseEvent).age) || (e as CollapseEvent).age < 0 || (e as CollapseEvent).age >= COLLAPSE_BLOCK_SECONDS) return false;
    }
    const testClock = new CollapseScheduler(this.random);
    if (!testClock.restore(s.clock)) return false;
    const oldEvent = this.event;
    this.sequence = s.sequence as number;
    this.clock = testClock;
    this.areas = s.areas.map(a => ({ ...a }));
    this.event = s.event ? { ...s.event } : null;
    if (this.event && this.event.id !== oldEvent?.id && this.event.age < COLLAPSE_WARNING_SECONDS) this.onWarning?.({ ...this.event });
    if (this.event && this.event.age >= COLLAPSE_WARNING_SECONDS && (!oldEvent || oldEvent.id !== this.event.id || oldEvent.age < COLLAPSE_WARNING_SECONDS)) this.onImpact?.({ ...this.event });
    return true;
  }

  public advance(
    dt: number,
    authoritative: boolean,
    anchor: Omit<CollapseArea, 'id'> | null | (() => Omit<CollapseArea, 'id'> | null),
    players: readonly { x: number; y: number; z: number }[]
  ): boolean {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    let changed = false;
    if (this.event) {
      const before = this.event.age;
      this.event.age += dt;
      if (before < COLLAPSE_WARNING_SECONDS && this.event.age >= COLLAPSE_WARNING_SECONDS) {
        if (authoritative) this.areas.push({ id: this.event.id, x: this.event.x, y: this.event.y, z: this.event.z, tier: this.event.tier, sourceY: this.event.sourceY });
        this.onImpact?.({ ...this.event });
        changed = true;
      }
      if (this.event.age >= COLLAPSE_BLOCK_SECONDS) { this.event = null; changed = true; }
    }
    if (authoritative) {
      // Retain damage while at least one participant remains in the area,
      // regardless of where the host's own camera is.
      const count = this.areas.length;
      this.areas = this.areas.filter(area => players.some(p =>
        Math.abs(p.x - area.x) <= 125 && Math.abs(p.z - area.z) <= 125 && Math.abs(p.y - area.y) <= 100));
      if (this.areas.length !== count) changed = true;
      if (typeof anchor === 'function') {
        if (!this.event && this.clock.willTrigger(dt)) {
          const resolved = anchor();
          if (resolved && this.clock.advance(dt)) {
            this.sequence++;
            this.event = { ...resolved, id: this.sequence, age: 0 };
            this.onWarning?.({ ...this.event });
            changed = true;
          }
        } else {
          this.clock.advance(dt);
        }
      } else if (anchor && this.clock.advance(dt) && !this.event) {
        this.sequence++;
        this.event = { ...anchor, id: this.sequence, age: 0 };
        this.onWarning?.({ ...this.event });
        changed = true;
      }
    }
    return changed;
  }

  /** The falling rubble occupies the same footprint across three tiers. */
  public isImpactAt(x: number, y: number, z: number): boolean {
    const e = this.event;
    return Boolean(e && e.age >= COLLAPSE_WARNING_SECONDS && e.age < COLLAPSE_WARNING_SECONDS + COLLAPSE_IMPACT_SECONDS &&
      Math.abs(x - e.x) < COLLAPSE_AREA_RADIUS && Math.abs(z - e.z) < COLLAPSE_AREA_RADIUS &&
      y <= (e.sourceY ?? (e.tier * 30 + 16.8)) && y >= (e.tier - 3) * 30 + 16.8);
  }
}
