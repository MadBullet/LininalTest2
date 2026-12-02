import { buildChunkData, type ChunkBuildParams, type ChunkData } from './ChunkBuilder';

export interface ChunkWorkerRequest {
  id: number;
  generation: number;
  cx: number;
  cz: number;
  tier: number;
  params: ChunkBuildParams;
  lod?: number;
}

export interface ChunkWorkerResponse {
  id: number;
  generation: number;
  chunk: ChunkData;
}

self.addEventListener('message', (event: MessageEvent<ChunkWorkerRequest>) => {
  const req = event.data;
  const chunk = buildChunkData(req.cx, req.cz, req.tier, req.params, req.lod ?? 1);
  const response: ChunkWorkerResponse = {
    id: req.id,
    generation: req.generation,
    chunk,
  };
  self.postMessage(response);
});
