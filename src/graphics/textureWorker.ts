import { buildTextureJob, type RawTextureBuffer, type TextureJobId } from './ProceduralTextureBuilders';

export interface TextureWorkerRequest {
  jobId: TextureJobId;
}

export interface TextureWorkerResponse {
  jobId: TextureJobId;
  textures: Record<string, RawTextureBuffer>;
}

self.addEventListener('message', (event: MessageEvent<TextureWorkerRequest>) => {
  const { jobId } = event.data;
  const textures = buildTextureJob(jobId);
  const transferables: Transferable[] = [];
  const seen = new Set<ArrayBufferLike>();
  for (const key of Object.keys(textures)) {
    const buf = textures[key].data.buffer;
    if (!seen.has(buf)) {
      seen.add(buf);
      transferables.push(buf as Transferable);
    }
  }
  const response: TextureWorkerResponse = { jobId, textures };
  (self as unknown as Worker).postMessage(response, transferables);
});
