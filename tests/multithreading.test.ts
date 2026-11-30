import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { getOptimalWorkerCount, DEFAULT_MAX_WORKERS } from '../src/utils/threading';
import { buildChunkData, type ChunkBuildParams } from '../src/world/ChunkBuilder';
import { ChunkWorkerPool } from '../src/world/ChunkWorkerPool';
import type { ChunkWorkerRequest, ChunkWorkerResponse } from '../src/world/chunkWorker';
import { WorldGenerator } from '../src/world/WorldGenerator';
import { createLibraryTexturesAsync } from '../src/graphics/ProceduralTextures';
import { TEXTURE_JOBS, type RawTextureBuffer } from '../src/graphics/ProceduralTextureBuilders';
import type { TextureWorkerRequest, TextureWorkerResponse } from '../src/graphics/textureWorker';
import { VoiceChat } from '../src/coop/VoiceChat';
import {
  VOICE_WORKLET_PROCESSOR_NAME,
  VOICE_WORKLET_SOURCE,
  type VoiceWorkletFrameMessage,
} from '../src/coop/voiceWorklet';

function withGlobals(overrides: Record<string, unknown>): () => void {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of Object.keys(overrides)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: overrides[key],
    });
  }
  return () => {
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

function makeFakeTextures(): any {
  const mk = () => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  return {
    shelfMap: mk(),
    shelfHeight: mk(),
    shelfNormal: mk(),
    shelfRoughness: mk(),
    desolationShelfMap: mk(),
    desolationShelfHeight: mk(),
    desolationShelfNormal: mk(),
    desolationShelfRoughness: mk(),
    ceilingMap: mk(),
    ceilingNormal: mk(),
    desolationCeilingMap: mk(),
    desolationCeilingNormal: mk(),
    woodMap: mk(),
    woodNormal: mk(),
    woodRoughness: mk(),
    concreteMap: mk(),
    concreteNormal: mk(),
    concreteRoughness: mk(),
    sandMap: mk(),
    sandNormal: mk(),
    marbleMap: mk(),
    marbleNormal: mk(),
    marbleRoughness: mk(),
    pageMap: mk(),
    glowMap: mk(),
    plaqueMaps: [mk(), mk(), mk(), mk()],
  };
}

test('automatic CPU thread scaling keeps 2 threads free and clamps worker count safely to 1..8', () => {
  assert.equal(DEFAULT_MAX_WORKERS, 8);
  assert.equal(getOptimalWorkerCount(8, 1), 1);
  assert.equal(getOptimalWorkerCount(8, 2), 1);
  assert.equal(getOptimalWorkerCount(8, 3), 1);
  assert.equal(getOptimalWorkerCount(8, 4), 2);
  assert.equal(getOptimalWorkerCount(8, 6), 4);
  assert.equal(getOptimalWorkerCount(8, 8), 6);
  assert.equal(getOptimalWorkerCount(8, 10), 8);
  assert.equal(getOptimalWorkerCount(8, 16), 8);
  assert.equal(getOptimalWorkerCount(8, 32), 8);
  assert.equal(getOptimalWorkerCount(4, 16), 4);

  const restore = withGlobals({ navigator: { hardwareConcurrency: 12 } });
  try {
    assert.equal(getOptimalWorkerCount(), 8);
  } finally {
    restore();
  }
});

test('ChunkWorkerPool dispatches across detected CPU cores, prunes out-of-range tasks, cancels stale generations, and falls back on worker error', () => {
  const createdWorkers: MockChunkWorker[] = [];

  class MockChunkWorker {
    public terminated = false;
    public sent: ChunkWorkerRequest[] = [];
    private listeners = new Map<string, Array<(ev: any) => void>>();

    constructor(_url: URL, _opts?: object) {
      createdWorkers.push(this);
    }

    addEventListener(type: string, cb: (ev: any) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(cb);
      this.listeners.set(type, list);
    }

    postMessage(req: ChunkWorkerRequest): void {
      this.sent.push(req);
    }

    emitComplete(req: ChunkWorkerRequest): void {
      const chunk = buildChunkData(req.cx, req.cz, req.tier, req.params);
      const res: ChunkWorkerResponse = { id: req.id, generation: req.generation, chunk };
      for (const cb of this.listeners.get('message') ?? []) {
        cb({ data: res });
      }
    }

    emitError(): void {
      for (const cb of this.listeners.get('error') ?? []) {
        cb(new Error('Simulated worker failure'));
      }
    }

    terminate(): void {
      this.terminated = true;
    }
  }

  const restore = withGlobals({
    window: {},
    navigator: { hardwareConcurrency: 6 }, // 6 - 2 = 4 workers
    Worker: MockChunkWorker,
  });

  try {
    const pool = new ChunkWorkerPool();
    assert.equal(pool.isAvailable(), true);
    assert.equal(pool.getWorkerCount(), 4);

    const params: ChunkBuildParams = {
      worldSeed: 1337,
      sectorOffsetX: 0,
      sectorOffsetZ: 0,
      isAlternateAbyssRealm: false,
      plaqueVariantCount: 4,
    };

    // Enqueue 6 chunks in reverse order; nearest 4 should be dispatched first
    pool.enqueue('5,0,0', 5, 0, 0, 25, params);
    pool.enqueue('1,0,0', 1, 0, 0, 1, params);
    pool.enqueue('2,0,0', 2, 0, 0, 4, params);
    pool.enqueue('3,0,0', 3, 0, 0, 9, params);
    pool.enqueue('4,0,0', 4, 0, 0, 16, params);
    pool.enqueue('6,0,0', 6, 0, 0, 36, params);
    pool.flush();

    assert.deepEqual(
      createdWorkers.map((w) => w.sent[0]?.cx),
      [1, 2, 3, 4],
      'Workers should immediately pick up the 4 closest chunks in parallel'
    );
    assert.equal(pool.getPendingCount(), 6);

    // Prune tasks outside radius 4.5 (radiusSq = 20.25) -> queued 5 and 6 should be pruned
    pool.pruneOutside(0, 0, 0, 20.25);
    assert.equal(pool.hasKey('5,0,0'), false);
    assert.equal(pool.hasKey('6,0,0'), false);
    assert.equal(pool.getPendingCount(), 4);

    // Complete worker 0 -> stays counted in pending until drained!
    const firstReq = createdWorkers[0].sent[0];
    createdWorkers[0].emitComplete(firstReq);
    assert.equal(pool.hasKey('1,0,0'), true);
    assert.equal(pool.getPendingCount(), 4);

    const drained = pool.drainCompleted(8);
    assert.equal(drained.length, 1);
    assert.equal(drained[0].key, '1,0,0');
    const syncRef = buildChunkData(1, 0, 0, params);
    assert.equal(drained[0].colliders.length, syncRef.colliders.length);
    assert.equal(drained[0].shelfBoxes.length, syncRef.shelfBoxes.length);

    // Reset generation (e.g. switchRealm) -> stale in-flight replies from generation 1 are dropped!
    pool.resetGeneration();
    assert.equal(pool.getPendingCount(), 0);
    createdWorkers[1].emitComplete(createdWorkers[1].sent[0]);
    assert.equal(pool.drainCompleted(8).length, 0);

    // Worker error disables pool cleanly and terminates all workers
    createdWorkers[0].emitError();
    assert.equal(pool.isAvailable(), false);
    assert.ok(createdWorkers.every((w) => w.terminated));

    // Also verify WorldGenerator integrates cleanly with the worker pool and falls back after error
    createdWorkers.length = 0;
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, makeFakeTextures(), 1337);
    assert.equal(world.getChunkWorkerCount(), 4);
    // Moving player shifts outer chunks into the worker pool
    world.updateAroundPlayer(40, 0, 40, false);
    assert.ok(world.getPendingChunkCount() > 0);
    // Triggering worker error mid-stream triggers clean fallback on next frame
    createdWorkers[0].emitError();
    world.updateAroundPlayer(40, 0, 40, false);
    assert.equal(world.getChunkWorkerCount(), 0);
    assert.ok(world.getPendingChunkCount() > 0, 'Dropped worker pool re-queues missing chunks on fallback');
    world.dispose();
  } finally {
    restore();
  }
});

test('createLibraryTexturesAsync runs jobs in parallel workers, reports progress, sets DataTexture flipY, and terminates all startup workers immediately', async () => {
  const createdWorkers: MockTextureWorker[] = [];
  const jobKeys: Record<string, string[]> = {
    shelf: ['shelfMap', 'shelfHeight', 'shelfNormal', 'shelfRoughness'],
    desolationShelf: ['desolationShelfMap', 'desolationShelfHeight', 'desolationShelfNormal', 'desolationShelfRoughness'],
    ceiling: ['ceilingMap', 'ceilingNormal'],
    desolationCeiling: ['desolationCeilingMap', 'desolationCeilingNormal'],
    wood: ['woodMap', 'woodNormal', 'woodRoughness'],
    concrete: ['concreteMap', 'concreteNormal', 'concreteRoughness'],
    marble: ['marbleMap', 'marbleNormal', 'marbleRoughness'],
    misc: ['sandMap', 'sandNormal', 'pageMap', 'glowMap', 'plaqueMap_0', 'plaqueMap_1', 'plaqueMap_2', 'plaqueMap_3'],
  };

  class MockTextureWorker {
    public terminated = false;
    private listeners = new Map<string, Array<(ev: any) => void>>();

    constructor(_url: URL, _opts?: object) {
      createdWorkers.push(this);
    }

    addEventListener(type: string, cb: (ev: any) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(cb);
      this.listeners.set(type, list);
    }

    postMessage(req: TextureWorkerRequest): void {
      setTimeout(() => {
        if (this.terminated) return;
        const textures: Record<string, RawTextureBuffer> = {};
        for (const k of jobKeys[req.jobId]) {
          textures[k] = {
            width: 2,
            height: 2,
            data: new Uint8Array(new ArrayBuffer(16)),
            srgb: k.endsWith('Map') || k.startsWith('plaqueMap_'),
            repeat: !k.startsWith('plaqueMap_') && k !== 'pageMap' && k !== 'glowMap',
            parallaxHeight: k.endsWith('Height'),
          };
        }
        const res: TextureWorkerResponse = { jobId: req.jobId, textures };
        for (const cb of this.listeners.get('message') ?? []) {
          cb({ data: res });
        }
      }, 2);
    }

    terminate(): void {
      this.terminated = true;
    }
  }

  class MockOffscreenCanvas {}

  const restore = withGlobals({
    window: {},
    navigator: { hardwareConcurrency: 8 }, // 8 - 2 = 6 workers
    Worker: MockTextureWorker,
    OffscreenCanvas: MockOffscreenCanvas,
  });

  try {
    const progressLog: Array<{ completed: number; total: number; workerCount: number }> = [];
    const set = await createLibraryTexturesAsync(16, (p) => {
      progressLog.push({ completed: p.completed, total: p.total, workerCount: p.workerCount });
    });

    assert.equal(createdWorkers.length, 6, 'Should allocate 6 startup workers on an 8-thread CPU');
    assert.ok(
      createdWorkers.every((w) => w.terminated),
      'Every startup texture worker MUST be terminated immediately once textures finish'
    );
    assert.equal(progressLog[0].completed, 0);
    assert.equal(progressLog[progressLog.length - 1].completed, TEXTURE_JOBS.length);
    assert.equal(progressLog[progressLog.length - 1].total, TEXTURE_JOBS.length);

    assert.equal(set.shelfMap.flipY, true);
    assert.equal(set.shelfMap.colorSpace, THREE.SRGBColorSpace);
    assert.equal(set.shelfMap.anisotropy, 16);
    assert.equal(set.shelfHeight.anisotropy, 1);
    assert.equal(set.shelfNormal.colorSpace, THREE.NoColorSpace);
    assert.equal(set.plaqueMaps.length, 4);
  } finally {
    restore();
  }
});

test('VOICE_WORKLET_SOURCE accumulates 1024 audio-thread samples, encodes 16kHz G.711 mu-law with frozen flag, and VoiceChat uses AudioWorkletNode when supported', async () => {
  // 1) Directly execute the worklet processor source in a mocked AudioWorkletGlobalScope
  let registeredName = '';
  let ProcessorCtor: any = null;
  const postedFrames: Array<{ msg: VoiceWorkletFrameMessage; transfer?: unknown[] }> = [];

  class BaseAudioWorkletProcessor {
    public port = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      postMessage: (msg: VoiceWorkletFrameMessage, transfer?: unknown[]) => {
        postedFrames.push({ msg, transfer });
      },
    };
  }

  const evalWorklet = new Function(
    'AudioWorkletProcessor',
    'registerProcessor',
    'sampleRate',
    VOICE_WORKLET_SOURCE
  );
  evalWorklet(
    BaseAudioWorkletProcessor,
    (name: string, ctor: unknown) => {
      registeredName = name;
      ProcessorCtor = ctor;
    },
    48000
  );

  assert.equal(registeredName, VOICE_WORKLET_PROCESSOR_NAME);
  assert.ok(ProcessorCtor, 'Worklet script should register LiminalVoiceCaptureProcessor');

  const proc = new ProcessorCtor();
  proc.port.onmessage({
    data: { type: 'config', mode: 'ptt', pttHeld: true, muted: false, micGain: 1.0, frozenTime: true },
  });

  // Feed 7 x 128 = 896 samples -> no flush yet; 8th quantum reaches 1024 and flushes 1 packet!
  const tone = new Float32Array(128);
  for (let i = 0; i < 128; i++) tone[i] = Math.sin(i * 0.2) * 0.35;
  for (let q = 0; q < 7; q++) {
    assert.equal(proc.process([[tone]]), true);
    assert.equal(postedFrames.length, 0);
  }
  assert.equal(proc.process([[tone]]), true);
  assert.equal(postedFrames.length, 1);

  const frame = postedFrames[0].msg;
  assert.equal(frame.transmitting, true);
  assert.ok(frame.level > 0.1);
  assert.ok(frame.packetBuffer instanceof ArrayBuffer);
  assert.equal(postedFrames[0].transfer?.[0], frame.packetBuffer, 'Packet buffer must be transferred zero-copy');
  const bytes = new Uint8Array(frame.packetBuffer);
  assert.equal(bytes[0], 0, 'PTT mode byte should be 0');
  assert.equal(bytes[1], 16 | 0x80, 'Header byte 1 must preserve 16kHz + frozen flag');
  assert.ok(bytes.length > 300 && bytes.length < 360, `Expected ~343 bytes at 48k->16k, got ${bytes.length}`);

  // 2) Verify VoiceChat.startMicrophone prefers AudioWorkletNode and cleans up cleanly
  let addedModuleUrl = '';
  let workletDisconnected = false;
  let portClosed = false;
  const sentConfigs: any[] = [];
  let workletPortOnMessage: ((ev: { data: VoiceWorkletFrameMessage }) => void) | null = null;

  class MockAudioWorkletNode {
    public port = {
      postMessage: (msg: unknown) => sentConfigs.push(msg),
      set onmessage(fn: ((ev: { data: VoiceWorkletFrameMessage }) => void) | null) {
        workletPortOnMessage = fn;
      },
      close: () => {
        portClosed = true;
      },
    };
    connect(): void {}
    disconnect(): void {
      workletDisconnected = true;
    }
  }

  let scriptProcessorCreated = false;
  const mockNode = () => ({ connect() {}, disconnect() {}, gain: { value: 0 } });
  const mockCtx = {
    sampleRate: 48000,
    destination: mockNode(),
    audioWorklet: {
      addModule: async (url: string) => {
        addedModuleUrl = url;
      },
    },
    createMediaStreamSource: mockNode,
    createGain: mockNode,
    createScriptProcessor: () => {
      scriptProcessorCreated = true;
      return mockNode();
    },
  };

  const origCreateObjUrl = URL.createObjectURL;
  const origRevokeObjUrl = URL.revokeObjectURL;
  (URL as any).createObjectURL = () => 'blob:mock-voice-worklet';
  (URL as any).revokeObjectURL = () => {};

  const restore = withGlobals({
    window: { addEventListener() {} },
    navigator: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
        enumerateDevices: async () => [],
      },
    },
    AudioWorkletNode: MockAudioWorkletNode,
  });

  try {
    const audio = { init: async () => {}, getAudioContext: () => mockCtx };
    const voice = new VoiceChat(audio as never, {} as never);
    const receivedPackets: Uint8Array[] = [];
    voice.onSendVoicePacket = (pkt) => receivedPackets.push(pkt);

    const ok = await voice.startMicrophone();
    assert.equal(ok, true);
    assert.equal(voice.isUsingAudioWorklet(), true);
    assert.equal(scriptProcessorCreated, false, 'Should NOT create deprecated ScriptProcessorNode when AudioWorklet works');
    assert.equal(addedModuleUrl, 'blob:mock-voice-worklet');

    voice.setMode('radio');
    voice.setFrozenTime(true);
    assert.equal(sentConfigs[sentConfigs.length - 1].mode, 'radio');
    assert.equal(sentConfigs[sentConfigs.length - 1].frozenTime, true);

    const fakeBuf = new Uint8Array([1, 16 | 0x80, 0xff, 0xfe]).buffer;
    workletPortOnMessage?.({
      data: { type: 'frame', transmitting: true, level: 0.42, packetBuffer: fakeBuf },
    });
    assert.equal(voice.isTransmittingNow(), true);
    assert.equal(receivedPackets.length, 1);
    assert.deepEqual(Array.from(receivedPackets[0]), [1, 16 | 0x80, 0xff, 0xfe]);

    voice.stopMicrophone();
    assert.equal(voice.isUsingAudioWorklet(), false);
    assert.equal(workletDisconnected, true);
    assert.equal(portClosed, true);
  } finally {
    (URL as any).createObjectURL = origCreateObjUrl;
    (URL as any).revokeObjectURL = origRevokeObjUrl;
    restore();
  }
});
