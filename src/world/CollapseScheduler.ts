export interface CollapseSchedulerSnapshot {
  version: 1;
  elapsed: number;
  lastDeath: number;
  lastCollapse: number | null;
  nextScheduled: number;
  survivalTriggered: boolean;
}

/**
 * Scheduling policy for major collapses. The owner of the simulation is
 * responsible for advancing this clock only while the dream is active and for
 * broadcasting events/deaths to its peers. This class deliberately contains
 * no rendering or networking.
 */
export class CollapseScheduler {
  private elapsed = 0;
  private lastDeath = 0;
  private lastCollapse = -Infinity;
  private nextScheduled: number;
  private survivalTriggered = false;

  constructor(private readonly random: () => number = Math.random) {
    this.nextScheduled = this.nextInterval();
  }

  /** Preserve both independent triggers and cooldown when authority moves. */
  public snapshot(): CollapseSchedulerSnapshot {
    return {
      version: 1,
      elapsed: this.elapsed,
      lastDeath: this.lastDeath,
      lastCollapse: Number.isFinite(this.lastCollapse) ? this.lastCollapse : null,
      nextScheduled: this.nextScheduled,
      survivalTriggered: this.survivalTriggered,
    };
  }

  /** Reject malformed network data atomically rather than corrupting the clock. */
  public restore(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const state = value as Partial<CollapseSchedulerSnapshot>;
    if (state.version !== 1 || typeof state.survivalTriggered !== 'boolean') return false;
    const { elapsed, lastDeath, lastCollapse, nextScheduled } = state;
    if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0 ||
        typeof lastDeath !== 'number' || !Number.isFinite(lastDeath) || lastDeath < 0 || lastDeath > elapsed ||
        typeof nextScheduled !== 'number' || !Number.isFinite(nextScheduled) || nextScheduled < 0 ||
        (lastCollapse !== null && (typeof lastCollapse !== 'number' || !Number.isFinite(lastCollapse) || lastCollapse < 0 || lastCollapse > elapsed))) return false;
    this.elapsed = elapsed;
    this.lastDeath = lastDeath;
    this.lastCollapse = lastCollapse === null ? -Infinity : lastCollapse!;
    this.nextScheduled = nextScheduled;
    this.survivalTriggered = state.survivalTriggered;
    return true;
  }

  private nextInterval(): number {
    // Clamp injected RNG too: malformed random sources should not disable the clock.
    const value = this.random();
    return 600 + (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5) * 300;
  }

  /** Any player's death starts a fresh survival streak. */
  public recordDeath(): void {
    this.lastDeath = this.elapsed;
    this.survivalTriggered = false;
  }

  /** Non-mutating check indicating whether `advance(dt)` would trigger an event on this tick. */
  public willTrigger(dt: number): boolean {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    const nextElapsed = this.elapsed + dt;
    if (nextElapsed - this.lastCollapse < 300) return false;
    const due = nextElapsed >= this.nextScheduled;
    const longSurvival = !this.survivalTriggered && nextElapsed - this.lastDeath >= 480;
    return due || longSurvival;
  }

  /**
   * Returns true at most once per tick. The caller must start a collapse when
   * true is returned. A survival streak triggers at most once, while ordinary
   * events remain possible every 10–15 minutes; both respect the 5-minute
   * minimum interval.
   */
  public advance(dt: number): boolean {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    this.elapsed += dt;
    if (this.elapsed - this.lastCollapse < 300) return false;

    const due = this.elapsed >= this.nextScheduled;
    const longSurvival = !this.survivalTriggered && this.elapsed - this.lastDeath >= 480;
    if (!due && !longSurvival) return false;

    this.lastCollapse = this.elapsed;
    if (longSurvival) this.survivalTriggered = true;
    this.nextScheduled = this.elapsed + this.nextInterval();
    return true;
  }
}
