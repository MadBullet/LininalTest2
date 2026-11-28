export type HazardKind = 'breath' | 'reverse_gravity' | 'ash_flow' | 'frozen_time' | 'footstep_echo';
export const HAZARD_KINDS: readonly HazardKind[] = ['breath', 'reverse_gravity', 'ash_flow', 'frozen_time', 'footstep_echo'];
export const HAZARD_LABELS: Record<HazardKind, string> = {
  breath: 'ВДОХ БИБЛИОТЕКИ',
  reverse_gravity: 'ОБРАТНАЯ ТЯЖЕСТЬ',
  ash_flow: 'ПЕПЕЛЬНЫЙ ПОТОК',
  frozen_time: 'ЗАСТЫВШИЙ ЧАС',
  footstep_echo: 'ЭХО ШАГА',
};
export const HAZARD_WARNING_SECONDS = 4;
export const HAZARD_ACTIVE_SECONDS = 10;

export interface HazardTarget {
  x: number; y: number; z: number;
  directionX: number; directionZ: number;
  shelfKey?: string;
}
export interface HazardEvent extends HazardTarget {
  id: number;
  kind: HazardKind;
  age: number;
  triggered: boolean;
  triggeredAt?: number;
}
export interface HazardSnapshot {
  version: 1;
  sequence: number;
  nextIn: number;
  event: HazardEvent | null;
}
export interface HazardEffects {
  windX: number;
  windZ: number;
  speedScale: number;
  gravityScale: number;
  mist: number;
}

/** One room authority owns this clock. Other players apply snapshots and
 * predict time between them; snapshots also let a successor continue it. */
export class AnomalyHazards {
  private sequence = 0;
  private nextIn = 45;
  private event: HazardEvent | null = null;
  public onWarning?: (event: HazardEvent) => void;

  public snapshot(): HazardSnapshot {
    return { version: 1, sequence: this.sequence, nextIn: this.nextIn, event: this.event ? { ...this.event } : null };
  }

  public reset(): void { this.sequence = 0; this.nextIn = 45; this.event = null; }

  public restore(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as Partial<HazardSnapshot>;
    if (s.version !== 1 || !Number.isSafeInteger(s.sequence) || (s.sequence as number) < 0 ||
        typeof s.nextIn !== 'number' || !Number.isFinite(s.nextIn) || s.nextIn < 0 || s.nextIn > 3600) return false;
    if (s.event !== null) {
      const e = s.event as HazardEvent | undefined;
      if (!e || !HAZARD_KINDS.includes(e.kind) || !Number.isSafeInteger(e.id) || e.id < 1 || e.id > (s.sequence as number) ||
          ![e.x, e.y, e.z, e.directionX, e.directionZ, e.age].every(n => typeof n === 'number' && Number.isFinite(n)) ||
          Math.max(Math.abs(e.x), Math.abs(e.y), Math.abs(e.z)) > 1e7 || e.age < 0 ||
          e.age > HAZARD_WARNING_SECONDS + HAZARD_ACTIVE_SECONDS || typeof e.triggered !== 'boolean' ||
          (e.triggeredAt !== undefined && (typeof e.triggeredAt !== 'number' || !Number.isFinite(e.triggeredAt) || e.triggeredAt < 0 || e.triggeredAt > e.age)) ||
          (e.shelfKey !== undefined && (typeof e.shelfKey !== 'string' || !/^-?\d+:-?\d+:-?\d+$/.test(e.shelfKey))) ||
          (e.kind === 'footstep_echo' && !e.shelfKey)) return false;
    }
    const wasId = this.event?.id;
    this.sequence = s.sequence as number;
    this.nextIn = s.nextIn;
    this.event = s.event ? { ...s.event } : null;
    if (this.event && this.event.id !== wasId && this.event.age < HAZARD_WARNING_SECONDS) this.onWarning?.({ ...this.event });
    return true;
  }

  /** Returns true whenever authoritative state changes and should be sent. */
  public advance(dt: number, authoritative: boolean, selectTarget?: (kind: HazardKind) => HazardTarget | null): boolean {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    if (this.event) {
      this.event.age += dt;
      if (this.event.age >= HAZARD_WARNING_SECONDS + HAZARD_ACTIVE_SECONDS) {
        this.event = null;
        if (authoritative) this.nextIn = 38 + (this.sequence % 4) * 7;
        return authoritative;
      }
      return false;
    }
    if (!authoritative) return false;
    this.nextIn = Math.max(0, this.nextIn - dt);
    if (this.nextIn > 0 || !selectTarget) return false;
    // If the current surroundings cannot host a marked unstable shelf, try
    // another effect instead of creating a misleading warning in empty space.
    for (let offset = 0; offset < HAZARD_KINDS.length; offset++) {
      const kind = HAZARD_KINDS[(this.sequence + offset) % HAZARD_KINDS.length];
      const target = selectTarget(kind);
      if (!target || (kind === 'footstep_echo' && !target.shelfKey)) continue;
      this.sequence++;
      this.event = { ...target, id: this.sequence, kind, age: 0, triggered: false };
      this.onWarning?.({ ...this.event });
      return true;
    }
    this.nextIn = 5;
    return false;
  }

  public getEvent(): Readonly<HazardEvent> | null { return this.event; }
  public markEchoTriggered(): boolean {
    if (!this.event || this.event.kind !== 'footstep_echo' || this.event.triggered ||
        this.event.age < HAZARD_WARNING_SECONDS) return false;
    this.event.triggered = true;
    this.event.triggeredAt = this.event.age;
    return true;
  }

  public effectsAt(x: number, y: number, z: number): HazardEffects {
    const neutral = { windX: 0, windZ: 0, speedScale: 1, gravityScale: 1, mist: 0 };
    const e = this.event;
    if (!e || e.age < HAZARD_WARNING_SECONDS || Math.abs(y - e.y) > 8) return neutral;
    const dx = e.x - x, dz = e.z - z;
    const distance = Math.hypot(dx, dz);
    if (distance >= 9) return neutral;
    const proximity = Math.max(0, 1 - distance / 9);
    switch (e.kind) {
      case 'breath': {
        const pulse = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin((e.age - HAZARD_WARNING_SECONDS) * 2.2));
        const force = (1.8 + 3.2 * proximity) * pulse;
        return { ...neutral, windX: dx / Math.max(distance, 0.01) * force, windZ: dz / Math.max(distance, 0.01) * force };
      }
      case 'reverse_gravity': return { ...neutral, gravityScale: -0.45 };
      case 'ash_flow': return { ...neutral, windX: e.directionX * 3.2, windZ: e.directionZ * 3.2, mist: 0.5 + 0.2 * proximity };
      case 'frozen_time': return { ...neutral, speedScale: 0.42 };
      case 'footstep_echo': return neutral;
    }
  }
}
