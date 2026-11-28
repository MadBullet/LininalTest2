import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { VoiceChat, planVoicePlayback } from '../src/coop/VoiceChat';

test('frozen voice slows down without unbounded backlog or overlapping queued packets', () => {
  let next = 0, dropped = 0, played = 0;
  for (let frame = 0; frame < 1000; frame++) {
    const now = frame * 0.064;
    const playback = planVoicePlayback(now, next, 0.064, true);
    if (!playback) { dropped++; continue; }
    assert.equal(playback.rate, 0.75);
    assert.ok(playback.start >= now);
    assert.ok(next < now + 0.008 || playback.start >= next);
    assert.ok(playback.next - now < 0.30);
    next = playback.next;
    played++;
  }
  assert.ok(dropped > 0 && played > dropped);
  assert.equal(planVoicePlayback(0, 0, 0.064, false)?.rate, 1);
});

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
