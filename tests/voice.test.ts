import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { VoiceChat } from '../src/coop/VoiceChat';

function withBrowser(mediaDevices: object): () => void {
  const navDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {} } });
  return () => {
    if (navDescriptor) Object.defineProperty(globalThis, 'navigator', navDescriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  };
}

test('leaving during microphone permission stops the eventually returned stream', async () => {
  let resolveMic!: (value: unknown) => void;
  const requested = new Promise<unknown>(resolve => { resolveMic = resolve; });
  let stopped = false;
  const restore = withBrowser({ getUserMedia: () => requested });
  try {
    const audio = { init: async () => {}, getAudioContext: () => ({ sampleRate: 48000 }) };
    const voice = new VoiceChat(audio as never, {} as never);
    const starting = voice.startMicrophone();
    await Promise.resolve();
    voice.stopMicrophone();
    resolveMic({ getTracks: () => [{ stop: () => { stopped = true; } }] });
    assert.equal(await starting, false);
    assert.equal(stopped, true);
  } finally { restore(); }
});

test('a stale microphone request cannot replace the latest stream', async () => {
  const resolvers: Array<(value: unknown) => void> = [];
  const restore = withBrowser({
    getUserMedia: () => new Promise(resolve => resolvers.push(resolve)),
    enumerateDevices: async () => [],
  });
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 0 }, onaudioprocess: null });
  const context = { sampleRate: 48000, destination: node(), createMediaStreamSource: node, createScriptProcessor: node, createGain: node };
  const audio = { init: async () => {}, getAudioContext: () => context };
  let oldStopped = false, newStopped = false;
  try {
    const voice = new VoiceChat(audio as never, {} as never);
    const old = voice.startMicrophone();
    await Promise.resolve();
    const latest = voice.startMicrophone();
    await Promise.resolve();
    assert.equal(resolvers.length, 2);
    resolvers[1]({ getTracks: () => [{ stop: () => { newStopped = true; } }] });
    assert.equal(await latest, true);
    resolvers[0]({ getTracks: () => [{ stop: () => { oldStopped = true; } }] });
    assert.equal(await old, false);
    assert.equal(oldStopped, true);
    assert.equal(newStopped, false);
    voice.stopMicrophone();
    assert.equal(newStopped, true);
  } finally { restore(); }
});
