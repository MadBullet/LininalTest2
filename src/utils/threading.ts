/**
 * Smart automatic CPU thread detection for Web Worker pools.
 * Leaves 2 logical threads free for the JS Main Thread (game loop + WebGL2),
 * GPU compositor, and Web Audio rendering thread, and caps pool size to avoid
 * excessive V8 isolate memory and scheduling overhead on 16+ thread CPUs.
 */
export const DEFAULT_MAX_WORKERS = 8;

export function getDetectedCpuThreads(): number {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const reported = nav && typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 4;
  if (!Number.isFinite(reported) || reported < 1) return 4;
  return Math.floor(reported);
}

/**
 * Computes safe worker count from available hardware threads:
 * - 1..3 threads -> 1 worker
 * - 4 threads    -> 2 workers
 * - 8 threads    -> 6 workers
 * - 10+ threads  -> capped at maxWorkers (default 8)
 */
export function getOptimalWorkerCount(
  maxWorkers = DEFAULT_MAX_WORKERS,
  hardwareConcurrency = getDetectedCpuThreads()
): number {
  const cap = Math.max(1, Math.floor(maxWorkers));
  const cores = Math.max(1, Math.floor(hardwareConcurrency));
  return Math.max(1, Math.min(cap, cores - 2));
}
