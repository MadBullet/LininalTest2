import * as THREE from 'three';
import type { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { PlayerController } from '../player/PlayerController';
import { EyeTrialGusts } from './EyeEncounter';
import { EyeTrialStage } from './EyeTrialStage';
import type { WorldGenerator } from './WorldGenerator';

export interface CaptureLocation { position: THREE.Vector3; yaw: number; pitch: number; }

/** Local trial, intentionally separate from the shared dream and inventory. */
export class EyeTrialSession {
  private stage: EyeTrialStage | null = null;
  private returnTo: CaptureLocation | null = null;
  private gusts = new EyeTrialGusts();
  private gustNumber = 0;
  private previousRespawn?: () => boolean;
  public onGustWarning?: (direction: number) => void;
  public onTrialRespawn?: () => void;
  public onFinish?: () => void;

  constructor(private readonly world: WorldGenerator, private readonly player: PlayerController,
    private readonly textures: LibraryTextureSet) {}

  public isActive(): boolean { return this.stage !== null; }

  public start(capture: CaptureLocation): boolean {
    if (this.stage || this.world.isEyeTrialActive()) return false;
    this.returnTo = { position: capture.position.clone(), yaw: capture.yaw, pitch: capture.pitch };
    this.stage = new EyeTrialStage(this.textures, 20000, 0, -20000);
    this.world.enterEyeTrial(this.stage);
    this.previousRespawn = this.player.onRespawnOverride;
    this.player.onRespawnOverride = () => {
      if (!this.stage) return this.previousRespawn?.() ?? false;
      this.gusts.reset(); this.gustNumber = 0;
      this.player.teleportTo(this.stage.spawn);
      this.onTrialRespawn?.();
      return true;
    };
    this.gusts.reset(); this.gustNumber = 0;
    this.player.gazeTarget = null;
    this.player.teleportTo(this.stage.spawn);
    return true;
  }

  /** Returns the currently telegraphed force for the player's hazard effects. */
  public update(dt: number): { windX: number; windZ: number } {
    const stage = this.stage;
    if (!stage || !this.player.isPlaying || this.player.phase === 'dead_blackout') return { windX: 0, windZ: 0 };
    if (this.player.position.y < stage.spawn.y - 12) {
      this.player.killByCollapse();
      return { windX: 0, windZ: 0 };
    }
    if (stage.reachedFinish(this.player.position.x, this.player.position.y, this.player.position.z)) {
      this.finish();
      return { windX: 0, windZ: 0 };
    }
    const oldPhase = this.gusts.getPhase();
    this.gusts.advance(dt);
    const newPhase = this.gusts.getPhase();
    if (oldPhase !== 'warning' && newPhase === 'warning') {
      this.gustNumber++;
      this.onGustWarning?.(this.gustNumber % 2 ? 1 : -1);
    }
    return { windX: newPhase === 'gust' ? (this.gustNumber % 2 ? 3.5 : -3.5) : 0, windZ: 0 };
  }

  /** A room or world change cancels rather than returning to stale coordinates. */
  public cancel(): void {
    if (!this.stage) return;
    const stillInTrial = Math.abs(this.player.position.x) > 10000;
    this.stage = null; this.returnTo = null;
    this.player.onRespawnOverride = this.previousRespawn;
    this.previousRespawn = undefined;
    const position = stillInTrial ? new THREE.Vector3(0, 0, 2.35) : this.player.position.clone();
    this.world.leaveEyeTrial(position.x, position.y, position.z);
    if (stillInTrial) this.player.teleportTo(position);
  }

  public finish(): void {
    if (!this.stage || !this.returnTo) return;
    const capture = this.returnTo;
    this.stage = null; this.returnTo = null;
    this.player.onRespawnOverride = this.previousRespawn;
    this.previousRespawn = undefined;
    this.world.leaveEyeTrial(capture.position.x, capture.position.y, capture.position.z);
    this.player.teleportTo(capture.position, capture.yaw, capture.pitch);
    this.onFinish?.();
  }
}
