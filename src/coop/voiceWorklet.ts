export const VOICE_WORKLET_PROCESSOR_NAME = 'liminal-voice-capture-processor';

export interface VoiceWorkletConfigMessage {
  type: 'config';
  mode: 'ptt' | 'radio';
  pttHeld: boolean;
  muted: boolean;
  micGain: number;
  frozenTime: boolean;
}

export interface VoiceWorkletFrameMessage {
  type: 'frame';
  transmitting: boolean;
  level: number;
  packetBuffer?: ArrayBuffer;
}

/**
 * Self-contained AudioWorkletProcessor script loaded via Blob URL so it works
 * identically under Vite dev, Vite production builds, and the Windows WebView2
 * single-EXE VFS server without extra asset routing.
 *
 * Accumulates 1024 input samples (~21 ms at 48 kHz) on the dedicated real-time
 * audio thread, runs RMS metering + voice-activity gating + 16 kHz resampling +
 * G.711 mu-law encoding off the main thread, and transfers the encoded packet
 * buffer zero-copy to the main thread.
 */
export const VOICE_WORKLET_SOURCE = `
const VOICE_SAMPLE_RATE = 16000;
const FROZEN_VOICE_FLAG = 0x80;
const FRAME_SAMPLES = 1024;

function encodeMuLawSample(sample) {
  const BIAS = 0x84;
  const CLIP = 32635;
  let pcm = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  let sign = 0;
  if (pcm < 0) {
    pcm = -pcm;
    sign = 0x80;
  }
  if (pcm > CLIP) pcm = CLIP;
  pcm += BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; exponent--, expMask >>= 1) {
    // find segment
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

class LiminalVoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mode = 'ptt';
    this.pttHeld = false;
    this.muted = false;
    this.micGain = 1.15;
    this.frozenTime = false;

    this.localMicLevel = 0;
    this.voiceGateHoldTimer = 0;
    this.resampleCarry = 0;
    this.buffer = new Float32Array(FRAME_SAMPLES);
    this.writeOffset = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'config') return;
      if (msg.mode === 'ptt' || msg.mode === 'radio') this.mode = msg.mode;
      if (typeof msg.pttHeld === 'boolean') this.pttHeld = msg.pttHeld;
      if (typeof msg.muted === 'boolean') this.muted = msg.muted;
      if (typeof msg.micGain === 'number') this.micGain = msg.micGain;
      if (typeof msg.frozenTime === 'boolean') this.frozenTime = msg.frozenTime;
    };
  }

  flushFrame() {
    const input = this.buffer;
    const len = FRAME_SAMPLES;
    const gain = this.micGain;

    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const s = input[i] * gain;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    this.localMicLevel = this.localMicLevel * 0.65 + Math.min(1, rms * 4.5) * 0.35;

    const blockSec = len / sampleRate;
    let shouldSend = false;
    if (!this.muted) {
      if (this.mode === 'ptt') {
        shouldSend = this.pttHeld;
      } else {
        if (rms > 0.0095) {
          this.voiceGateHoldTimer = 0.32;
        } else {
          this.voiceGateHoldTimer = Math.max(0, this.voiceGateHoldTimer - blockSec);
        }
        shouldSend = this.voiceGateHoldTimer > 0;
      }
    }

    if (!shouldSend) {
      this.port.postMessage({
        type: 'frame',
        transmitting: false,
        level: this.localMicLevel,
      });
      return;
    }

    const ratio = sampleRate / VOICE_SAMPLE_RATE;
    const estSamples = Math.floor((len - this.resampleCarry) / ratio) + 1;
    if (estSamples <= 0) {
      this.port.postMessage({
        type: 'frame',
        transmitting: true,
        level: this.localMicLevel,
      });
      return;
    }

    const packet = new Uint8Array(2 + estSamples);
    packet[0] = this.mode === 'radio' ? 1 : 0;
    packet[1] = 16 | (this.frozenTime ? FROZEN_VOICE_FLAG : 0);

    let outIdx = 2;
    let pos = this.resampleCarry;
    while (pos < len && outIdx < packet.length) {
      const i0 = Math.floor(pos);
      const i1 = Math.min(len - 1, i0 + 1);
      const frac = pos - i0;
      const sample = (input[i0] + (input[i1] - input[i0]) * frac) * gain;
      packet[outIdx++] = encodeMuLawSample(sample);
      pos += ratio;
    }
    this.resampleCarry = pos - len;

    const trimmed = outIdx === packet.length ? packet : packet.slice(0, outIdx);
    this.port.postMessage(
      {
        type: 'frame',
        transmitting: true,
        level: this.localMicLevel,
        packetBuffer: trimmed.buffer,
      },
      [trimmed.buffer]
    );
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    let readOffset = 0;
    while (readOffset < channel.length) {
      const space = FRAME_SAMPLES - this.writeOffset;
      const copyCount = Math.min(space, channel.length - readOffset);
      this.buffer.set(channel.subarray(readOffset, readOffset + copyCount), this.writeOffset);
      this.writeOffset += copyCount;
      readOffset += copyCount;

      if (this.writeOffset >= FRAME_SAMPLES) {
        this.writeOffset = 0;
        this.flushFrame();
      }
    }
    return true;
  }
}

registerProcessor('${VOICE_WORKLET_PROCESSOR_NAME}', LiminalVoiceCaptureProcessor);
`;

const loadedContexts = new WeakSet<AudioContext>();

export async function ensureVoiceWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (
    typeof AudioWorkletNode === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    !ctx.audioWorklet ||
    typeof ctx.audioWorklet.addModule !== 'function'
  ) {
    return false;
  }

  if (loadedContexts.has(ctx)) {
    return true;
  }

  const blob = new Blob([VOICE_WORKLET_SOURCE], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(blobUrl);
    loadedContexts.add(ctx);
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
