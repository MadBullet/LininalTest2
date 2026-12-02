import { getOptimalWorkerCount } from '../utils/threading';
import type { ChunkBuildParams, ChunkData } from './ChunkBuilder';
import type { ChunkWorkerRequest, ChunkWorkerResponse } from './chunkWorker';

interface QueuedChunkTask {
  key: string;
  cx: number;
  cz: number;
  tier: number;
  distSq: number;
  params: ChunkBuildParams;
  lod?: number;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  activeKey: string | null;
}

/**
 * Multi-core Web Worker pool for background circular chunk streaming.
 * Automatically sizes itself via getOptimalWorkerCount() (cores - 2, clamped to 1..8)
 * and degrades cleanly to unavailable in Node tests or worker-restricted environments.
 */
export class ChunkWorkerPool {
  private slots: WorkerSlot[] = [];
  private queue: QueuedChunkTask[] = [];
  private queuedKeys = new Set<string>();
  private inFlightKeys = new Set<string>();
  private completed: ChunkData[] = [];
  private completedKeys = new Set<string>();
  private generation = 1;
  private nextRequestId = 1;
  private available = false;

  constructor(maxWorkers = 8) {
    if (typeof Worker === 'undefined' || typeof window === 'undefined') {
      return;
    }

    const count = getOptimalWorkerCount(maxWorkers);
    try {
      for (let i = 0; i < count; i++) {
        const worker = new Worker(new URL('./chunkWorker.ts', import.meta.url), { type: 'module' });
        const slot: WorkerSlot = { worker, busy: false, activeKey: null };
        worker.addEventListener('message', (event: MessageEvent<ChunkWorkerResponse>) => {
          this.handleWorkerMessage(slot, event.data);
        });
        worker.addEventListener('error', () => {
          this.handleWorkerError(slot);
        });
        this.slots.push(slot);
      }
      this.available = this.slots.length > 0;
    } catch {
      this.dispose();
    }
  }

  public isAvailable(): boolean {
    return this.available && this.slots.length > 0;
  }

  public getWorkerCount(): number {
    return this.slots.length;
  }

  public hasKey(key: string): boolean {
    return this.queuedKeys.has(key) || this.inFlightKeys.has(key) || this.completedKeys.has(key);
  }

  public getPendingCount(): number {
    return this.queue.length + this.inFlightKeys.size + this.completed.length;
  }

  public enqueue(
    key: string,
    cx: number,
    cz: number,
    tier: number,
    distSq: number,
    params: ChunkBuildParams,
    lod = 1
  ): void {
    if (!this.available || this.hasKey(key)) return;
    this.queuedKeys.add(key);
    this.queue.push({ key, cx, cz, tier, distSq, params, lod });
  }

  /** Sort queued chunks nearest-first and dispatch across all idle CPU worker slots. */
  public flush(): void {
    if (!this.available) return;
    if (this.queue.length > 1) {
      this.queue.sort((a, b) => a.distSq - b.distSq);
    }
    this.dispatchIdleWorkers();
  }

  /** Remove queued/completed chunks outside the active circular radius and refresh distances. */
  public pruneOutside(centerCx: number, centerCz: number, centerTier: number, maxRadiusSq: number): void {
    if (this.queue.length > 0) {
      const kept: QueuedChunkTask[] = [];
      for (let i = 0; i < this.queue.length; i++) {
        const task = this.queue[i];
        const dx = task.cx - centerCx;
        const dz = task.cz - centerCz;
        const dt = task.tier - centerTier;
        const horizDistSq = dx * dx + dz * dz;
        if (Math.abs(dt) <= 1 && horizDistSq <= maxRadiusSq) {
          task.distSq = horizDistSq + dt * dt * 3.5;
          kept.push(task);
        } else {
          this.queuedKeys.delete(task.key);
        }
      }
      this.queue = kept;
    }

    if (this.completed.length > 0) {
      const keptCompleted: ChunkData[] = [];
      for (let i = 0; i < this.completed.length; i++) {
        const ch = this.completed[i];
        const dx = ch.cx - centerCx;
        const dz = ch.cz - centerCz;
        const dt = ch.tier - centerTier;
        if (Math.abs(dt) <= 1 && dx * dx + dz * dz <= maxRadiusSq) {
          keptCompleted.push(ch);
        } else {
          this.completedKeys.delete(ch.key);
        }
      }
      this.completed = keptCompleted;
    }
  }

  /** Increment generation so any in-flight chunks from a previous seed/realm are ignored. */
  public resetGeneration(): void {
    this.generation++;
    this.queue.length = 0;
    this.queuedKeys.clear();
    this.inFlightKeys.clear();
    this.completed.length = 0;
    this.completedKeys.clear();
    for (const slot of this.slots) {
      slot.activeKey = null;
    }
  }

  /** Harvest completed chunks ready to attach to the world on the main thread. */
  public drainCompleted(maxCount = 6): ChunkData[] {
    if (this.completed.length === 0) return [];
    const batch =
      this.completed.length <= maxCount
        ? this.completed.splice(0, this.completed.length)
        : this.completed.splice(0, maxCount);
    for (let i = 0; i < batch.length; i++) {
      this.completedKeys.delete(batch[i].key);
    }
    return batch;
  }

  public dispose(): void {
    for (const slot of this.slots) {
      try {
        slot.worker.terminate();
      } catch {
        // Ignore teardown errors
      }
    }
    this.slots = [];
    this.queue.length = 0;
    this.queuedKeys.clear();
    this.inFlightKeys.clear();
    this.completed.length = 0;
    this.completedKeys.clear();
    this.available = false;
  }

  private dispatchIdleWorkers(): void {
    for (let i = 0; i < this.slots.length && this.queue.length > 0; i++) {
      const slot = this.slots[i];
      if (slot.busy) continue;
      const task = this.queue.shift()!;
      this.queuedKeys.delete(task.key);
      this.inFlightKeys.add(task.key);
      slot.busy = true;
      slot.activeKey = task.key;
      const request: ChunkWorkerRequest = {
        id: this.nextRequestId++,
        generation: this.generation,
        cx: task.cx,
        cz: task.cz,
        tier: task.tier,
        params: task.params,
        lod: task.lod,
      };
      slot.worker.postMessage(request);
    }
  }

  private handleWorkerMessage(slot: WorkerSlot, msg: ChunkWorkerResponse): void {
    const key = slot.activeKey;
    slot.busy = false;
    slot.activeKey = null;
    if (key) {
      this.inFlightKeys.delete(key);
    }
    if (msg && msg.generation === this.generation && msg.chunk) {
      if (!this.completedKeys.has(msg.chunk.key)) {
        this.completedKeys.add(msg.chunk.key);
        this.completed.push(msg.chunk);
      }
    }
    this.dispatchIdleWorkers();
  }

  private handleWorkerError(slot: WorkerSlot): void {
    const key = slot.activeKey;
    slot.busy = false;
    slot.activeKey = null;
    if (key) {
      this.inFlightKeys.delete(key);
    }
    // Disable pool cleanly on worker error so WorldGenerator seamlessly falls back to main thread
    this.dispose();
  }
}
