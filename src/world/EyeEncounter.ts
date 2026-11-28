/* Mechanics only: not scheduled or attached to the game until the record-player
 * event and the separate trial scene exist. A gaze can never begin without an
 * active record-player event. Each participant owns their own capture state. */
export type EyePhase = 'idle' | 'captured' | 'escaped' | 'trial';
export type EyeTransition = 'captured' | 'escaped' | 'trial' | null;

// Pointer deltas are deliberately capped per event to avoid one spike or a
// synthetic movement packet immediately freeing a player.
export const EYE_RESISTANCE_REQUIRED = 420;
const MAX_MOUSE_DELTA = 60;

export class EyeEncounter {
  private phase: EyePhase = 'idle';
  private time = 0;
  private deadline = 0;
  private resistance = 0;
  constructor(private readonly random: () => number = Math.random) {}
  public getPhase(): EyePhase { return this.phase; }
  public getRemaining(): number { return this.phase === 'captured' ? Math.max(0, this.deadline - this.time) : 0; }
  public getResistanceProgress(): number { return Math.min(1, this.resistance / EYE_RESISTANCE_REQUIRED); }
  public isCameraLocked(): boolean { return this.phase === 'captured'; }
  public reset(): void {
    this.phase = 'idle'; this.time = 0; this.deadline = 0; this.resistance = 0;
  }
  /** After returning, require the player to look away before another capture. */
  public finishTrial(): void {
    if (this.phase === 'trial') this.phase = 'escaped';
  }
  public update(dt: number, eventActive: boolean, lookingAtEye: boolean): EyeTransition {
    if (!Number.isFinite(dt) || dt < 0) return null;
    if (this.phase === 'trial') return null;
    // Do not immediately recapture a player who has just broken free.
    if (this.phase === 'escaped') {
      if (!eventActive || !lookingAtEye) this.reset();
      return null;
    }
    if (this.phase === 'idle') {
      if (!eventActive || !lookingAtEye) return null;
      this.phase = 'captured';
      const roll = this.random();
      this.deadline = 5 + Math.max(0, Math.min(1, Number.isFinite(roll) ? roll : 0.5)) * 5;
      return 'captured';
    }
    this.time += dt;
    if (this.time >= this.deadline) { this.phase = 'trial'; return 'trial'; }
    return null;
  }

  /** Feed pointer movement here instead of rotating the locked camera. */
  public resist(dx: number, dy: number): EyeTransition {
    if (this.phase !== 'captured' || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    this.resistance += Math.min(MAX_MOUSE_DELTA, Math.hypot(dx, dy));
    if (this.resistance < EYE_RESISTANCE_REQUIRED) return null;
    this.phase = 'escaped';
    return 'escaped';
  }
}

export type GustPhase = 'waiting' | 'warning' | 'gust';
/** Pure trial clock. The renderer must telegraph warning before applying force. */
export class EyeTrialGusts {
  private phase: GustPhase = 'waiting';
  private remaining = 7;
  public getPhase(): GustPhase { return this.phase; }
  public getRemaining(): number { return this.remaining; }
  public reset(): void { this.phase = 'waiting'; this.remaining = 7; }
  public advance(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    // Do not skip a visible warning even after a long suspended frame.
    this.remaining -= Math.min(dt, 0.1);
    if (this.remaining > 1e-9) return;
    if (this.phase === 'waiting') { this.phase = 'warning'; this.remaining = 2.5; }
    else if (this.phase === 'warning') { this.phase = 'gust'; this.remaining = 1.5; }
    else { this.phase = 'waiting'; this.remaining = 9; }
  }
}
