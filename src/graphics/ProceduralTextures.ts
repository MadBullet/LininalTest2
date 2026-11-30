import * as THREE from 'three';
import { getOptimalWorkerCount } from '../utils/threading';
import {
  buildTextureJob,
  TEXTURE_JOBS,
  type RawTextureBuffer,
  type TextureJobId,
} from './ProceduralTextureBuilders';
import type { TextureWorkerRequest, TextureWorkerResponse } from './textureWorker';

export interface LibraryTextureSet {
  shelfMap: THREE.Texture;
  shelfHeight: THREE.Texture;
  shelfNormal: THREE.Texture;
  shelfRoughness: THREE.Texture;

  desolationShelfMap: THREE.Texture;
  desolationShelfHeight: THREE.Texture;
  desolationShelfNormal: THREE.Texture;
  desolationShelfRoughness: THREE.Texture;

  ceilingMap: THREE.Texture;
  ceilingNormal: THREE.Texture;

  desolationCeilingMap: THREE.Texture;
  desolationCeilingNormal: THREE.Texture;

  woodMap: THREE.Texture;
  woodNormal: THREE.Texture;
  woodRoughness: THREE.Texture;

  concreteMap: THREE.Texture;
  concreteNormal: THREE.Texture;
  concreteRoughness: THREE.Texture;

  sandMap: THREE.Texture;
  sandNormal: THREE.Texture;

  marbleMap: THREE.Texture;
  marbleNormal: THREE.Texture;
  marbleRoughness: THREE.Texture;

  pageMap: THREE.Texture;
  glowMap: THREE.Texture;
  plaqueMaps: THREE.Texture[];

  // v1.2 / v1.3 Gigastructure biome & Soviet wakeup room textures
  stairwellWallMap: THREE.Texture;
  stairwellFloorMap?: THREE.Texture;
  door37Map: THREE.Texture;
  atriumConcreteMap?: THREE.Texture;
  sluiceConcreteMap?: THREE.Texture;
  poolTileMap: THREE.Texture;
  atriumCeilingMap: THREE.Texture;
  chalkMaps: THREE.Texture[];
  sovietWallpaperMap?: THREE.Texture;
  sovietRugMap?: THREE.Texture;
  sovietFloorMap?: THREE.Texture;
  pencilWindowMap?: THREE.Texture;
  pencilWindowSecretMap?: THREE.Texture;

  // v1.3 Stairwell variant textures & per-biome subtle high-res parkour hints
  stairwellFreshWallMap?: THREE.Texture;
  stairwellFreshFloorMap?: THREE.Texture;
  stairwellRawConcreteMap?: THREE.Texture;
  stairwellBurnedWallMap?: THREE.Texture;
  vineFoliageMap?: THREE.Texture;
  rootBarkMap?: THREE.Texture;
  wakeupDoorMap?: THREE.Texture;
  elevatorDoorMap?: THREE.Texture;
  parkourHintAtriumMap?: THREE.Texture;
  parkourHintSluiceMap?: THREE.Texture;
  parkourHintStairwellMap?: THREE.Texture;
  parkourHintArchiveMap?: THREE.Texture;
}

export interface TextureLoadProgress {
  completed: number;
  total: number;
  label: string;
  workerCount: number;
}

function rawBufferToTexture(raw: RawTextureBuffer, anisotropy: number): THREE.DataTexture {
  const channels = raw.channels ?? 4;
  const format =
    channels === 1
      ? THREE.RedFormat
      : channels === 2
        ? THREE.RGFormat
        : THREE.RGBAFormat;
  const tex = new THREE.DataTexture(raw.data, raw.width, raw.height, format);
  // Matches CanvasTexture top-down canvas coordinates identically across all WebGL2 drivers
  tex.flipY = true;
  tex.unpackAlignment = channels === 4 ? 4 : 1;
  tex.wrapS = raw.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = raw.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.colorSpace = raw.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = raw.parallaxHeight ? 1 : raw.repeat ? anisotropy : 1;
  tex.generateMipmaps = true;
  tex.minFilter = raw.parallaxHeight ? THREE.LinearMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  // Release the CPU-side pixel buffer right after WebGL upload & mipmap generation
  // so ~120+ MB of redundant JS heap RAM is freed once textures live in VRAM.
  tex.onUpdate = () => {
    const img = tex.image as { data?: Uint8Array | null } | undefined;
    if (img && img.data) {
      img.data = null;
    }
    (tex as unknown as { onUpdate: (() => void) | null }).onUpdate = null;
  };
  tex.needsUpdate = true;
  return tex;
}

function assembleTextureSet(
  rawMap: Record<string, RawTextureBuffer>,
  maxAnisotropy: number
): LibraryTextureSet {
  const aniso = Math.min(16, Math.max(4, maxAnisotropy));
  const get = (key: string): THREE.DataTexture => rawBufferToTexture(rawMap[key], aniso);
  const getOpt = (key: string, fallbackKey: string): THREE.DataTexture =>
    rawBufferToTexture(rawMap[key] ?? rawMap[fallbackKey], aniso);
  return {
    shelfMap: get('shelfMap'),
    shelfHeight: get('shelfHeight'),
    shelfNormal: get('shelfNormal'),
    shelfRoughness: get('shelfRoughness'),

    desolationShelfMap: get('desolationShelfMap'),
    desolationShelfHeight: get('desolationShelfHeight'),
    desolationShelfNormal: get('desolationShelfNormal'),
    desolationShelfRoughness: get('desolationShelfRoughness'),

    ceilingMap: get('ceilingMap'),
    ceilingNormal: get('ceilingNormal'),

    desolationCeilingMap: get('desolationCeilingMap'),
    desolationCeilingNormal: get('desolationCeilingNormal'),

    woodMap: get('woodMap'),
    woodNormal: get('woodNormal'),
    woodRoughness: get('woodRoughness'),

    concreteMap: get('concreteMap'),
    concreteNormal: get('concreteNormal'),
    concreteRoughness: get('concreteRoughness'),

    sandMap: get('sandMap'),
    sandNormal: get('sandNormal'),

    marbleMap: get('marbleMap'),
    marbleNormal: get('marbleNormal'),
    marbleRoughness: get('marbleRoughness'),

    pageMap: get('pageMap'),
    glowMap: get('glowMap'),
    plaqueMaps: [
      get('plaqueMap_0'),
      get('plaqueMap_1'),
      get('plaqueMap_2'),
      get('plaqueMap_3'),
    ],

    stairwellWallMap: getOpt('stairwellWallMap', 'concreteMap'),
    stairwellFloorMap: getOpt('stairwellFloorMap', 'concreteMap'),
    door37Map: getOpt('door37Map', 'woodMap'),
    atriumConcreteMap: getOpt('atriumConcreteMap', 'concreteMap'),
    sluiceConcreteMap: getOpt('sluiceConcreteMap', 'concreteMap'),
    poolTileMap: getOpt('poolTileMap', 'marbleMap'),
    atriumCeilingMap: getOpt('atriumCeilingMap', 'ceilingMap'),
    chalkMaps: [
      getOpt('chalkMap_0', 'plaqueMap_0'),
      getOpt('chalkMap_1', 'plaqueMap_1'),
    ],
    sovietWallpaperMap: getOpt('sovietWallpaperMap', 'concreteMap'),
    sovietRugMap: getOpt('sovietRugMap', 'woodMap'),
    sovietFloorMap: getOpt('sovietFloorMap', 'woodMap'),
    pencilWindowMap: getOpt('pencilWindowMap', 'pageMap'),
    pencilWindowSecretMap: getOpt('pencilWindowSecretMap', 'pageMap'),

    stairwellFreshWallMap: getOpt('stairwellFreshWallMap', 'concreteMap'),
    stairwellFreshFloorMap: getOpt('stairwellFreshFloorMap', 'concreteMap'),
    stairwellRawConcreteMap: getOpt('stairwellRawConcreteMap', 'concreteMap'),
    stairwellBurnedWallMap: getOpt('stairwellBurnedWallMap', 'concreteMap'),
    vineFoliageMap: getOpt('vineFoliageMap', 'woodMap'),
    rootBarkMap: getOpt('rootBarkMap', 'woodMap'),
    wakeupDoorMap: getOpt('wakeupDoorMap', 'woodMap'),
    elevatorDoorMap: getOpt('elevatorDoorMap', 'concreteMap'),
    parkourHintAtriumMap: getOpt('parkourHintAtriumMap', 'plaqueMap_0'),
    parkourHintSluiceMap: getOpt('parkourHintSluiceMap', 'plaqueMap_0'),
    parkourHintStairwellMap: getOpt('parkourHintStairwellMap', 'plaqueMap_0'),
    parkourHintArchiveMap: getOpt('parkourHintArchiveMap', 'plaqueMap_0'),
  };
}

/**
 * Synchronous procedural texture builder (used by Node tests and as fallback).
 */
export function createLibraryTextures(maxAnisotropy = 8): LibraryTextureSet {
  const rawMap: Record<string, RawTextureBuffer> = {};
  for (const job of TEXTURE_JOBS) {
    Object.assign(rawMap, buildTextureJob(job.id));
  }
  return assembleTextureSet(rawMap, maxAnisotropy);
}

async function runTexturesChunkedOnMainThread(
  maxAnisotropy: number,
  onProgress?: (progress: TextureLoadProgress) => void
): Promise<LibraryTextureSet> {
  const rawMap: Record<string, RawTextureBuffer> = {};
  const total = TEXTURE_JOBS.length;
  for (let i = 0; i < total; i++) {
    const job = TEXTURE_JOBS[i];
    onProgress?.({ completed: i, total, label: job.labelRu, workerCount: 1 });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    Object.assign(rawMap, buildTextureJob(job.id));
    onProgress?.({ completed: i + 1, total, label: job.labelRu, workerCount: 1 });
  }
  return assembleTextureSet(rawMap, maxAnisotropy);
}

/**
 * Asynchronous multi-threaded procedural texture builder.
 * Spawns a temporary startup Web Worker pool (automatically sized to CPU threads via
 * getOptimalWorkerCount, up to TEXTURE_JOBS.length) using OffscreenCanvas + zero-copy
 * ArrayBuffer transfers, reports progress as each texture set finishes, and immediately
 * terminates all startup workers upon completion so zero extra worker RAM remains in game.
 */
export async function createLibraryTexturesAsync(
  maxAnisotropy = 8,
  onProgress?: (progress: TextureLoadProgress) => void
): Promise<LibraryTextureSet> {
  const canUseWorkers =
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof window !== 'undefined';

  if (!canUseWorkers) {
    return runTexturesChunkedOnMainThread(maxAnisotropy, onProgress);
  }

  const total = TEXTURE_JOBS.length;
  const workerCount = Math.min(total, getOptimalWorkerCount(total));
  const pendingJobs = [...TEXTURE_JOBS];
  const labelById = new Map<TextureJobId, string>(TEXTURE_JOBS.map((j) => [j.id, j.labelRu]));
  const rawMap: Record<string, RawTextureBuffer> = {};
  const workers: Worker[] = [];

  const cleanupWorkers = (): void => {
    for (const w of workers) {
      try {
        w.terminate();
      } catch {
        // Ignore teardown errors
      }
    }
    workers.length = 0;
  };

  try {
    return await new Promise<LibraryTextureSet>((resolve, reject) => {
      let completed = 0;
      let failed = false;

      onProgress?.({ completed: 0, total, label: TEXTURE_JOBS[0].labelRu, workerCount });

      const assignNext = (worker: Worker): void => {
        if (failed) return;
        const nextJob = pendingJobs.shift();
        if (!nextJob) return;
        const req: TextureWorkerRequest = { jobId: nextJob.id };
        worker.postMessage(req);
      };

      for (let i = 0; i < workerCount; i++) {
        const worker = new Worker(new URL('./textureWorker.ts', import.meta.url), {
          type: 'module',
        });
        workers.push(worker);

        worker.addEventListener('message', (event: MessageEvent<TextureWorkerResponse>) => {
          if (failed) return;
          const msg = event.data;
          Object.assign(rawMap, msg.textures);
          completed++;
          const label = labelById.get(msg.jobId) ?? 'Текстуры';
          onProgress?.({ completed, total, label, workerCount });

          if (completed >= total) {
            cleanupWorkers();
            resolve(assembleTextureSet(rawMap, maxAnisotropy));
          } else {
            assignNext(worker);
          }
        });

        worker.addEventListener('error', (err) => {
          if (failed) return;
          failed = true;
          cleanupWorkers();
          reject(err);
        });

        assignNext(worker);
      }
    });
  } catch {
    cleanupWorkers();
    return runTexturesChunkedOnMainThread(maxAnisotropy, onProgress);
  }
}
