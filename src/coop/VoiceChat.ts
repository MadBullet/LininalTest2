import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { WorldGenerator } from '../world/WorldGenerator';
import {
  ensureVoiceWorkletLoaded,
  VOICE_WORKLET_PROCESSOR_NAME,
  type VoiceWorkletConfigMessage,
  type VoiceWorkletFrameMessage,
} from './voiceWorklet';

export type VoiceMode = 'ptt' | 'radio';

export interface VoiceDeviceOption {
  deviceId: string;
  label: string;
}

interface RemoteSpeakerChain {
  panner: PannerNode;
  occlusionFilter: BiquadFilterNode;
  dryGain: GainNode;
  reverbSend: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  echoFilter: BiquadFilterNode;
  echoSend: GainNode;
  radioBandpass: BiquadFilterNode;
  radioGain: GainNode;
  nextPlayTime: number;
  lastPacketAt: number;
  currentLevel: number;
  headPos: THREE.Vector3;
  isRadioPacket: boolean;
  lastAcousticsAt: number;
  lastAcousticsListenerPos: THREE.Vector3;
  lastAcousticsSpeakerPos: THREE.Vector3;
  lastRadioPacket: boolean;
  wasIsolated: boolean;
}

const VOICE_SAMPLE_RATE = 16000;
const FROZEN_VOICE_FLAG = 0x80;
const FROZEN_PLAYBACK_RATE = 0.75;
const MAX_VOICE_BACKLOG_SECONDS = 0.20;
const ACOUSTICS_ACTIVE_INTERVAL_MS = 50; // 20 Hz while speaking (faster than 70-120ms filter smoothing)
const ACOUSTICS_IDLE_INTERVAL_MS = 200;  // 5 Hz background keep-warm while silent
const ACOUSTICS_SPEECH_HOLD_MS = 600;
const ACOUSTICS_MOVE_THRESHOLD_SQ = 0.35 * 0.35;

/** Decides whether expensive wall-occlusion / room-environment sampling needs to run this frame.
 * 3D HRTF panner positions always update at full frame rate regardless of this check. */
export function shouldRefreshVoiceAcoustics(
  nowMs: number,
  lastAcousticsAt: number,
  lastPacketAt: number,
  listenerMovedSq: number,
  speakerMovedSq: number,
  radioChanged: boolean,
  wasIsolated: boolean
): boolean {
  if (!Number.isFinite(lastAcousticsAt) || lastAcousticsAt < 0 || wasIsolated || radioChanged) {
    return true;
  }
  if (listenerMovedSq >= ACOUSTICS_MOVE_THRESHOLD_SQ || speakerMovedSq >= ACOUSTICS_MOVE_THRESHOLD_SQ) {
    return true;
  }
  const isSpeaking = nowMs - lastPacketAt <= ACOUSTICS_SPEECH_HOLD_MS;
  const intervalMs = isSpeaking ? ACOUSTICS_ACTIVE_INTERVAL_MS : ACOUSTICS_IDLE_INTERVAL_MS;
  return nowMs - lastAcousticsAt >= intervalMs;
}

/** Bound latency instead of letting slowed speech drift indefinitely. */
export function planVoicePlayback(now: number, next: number, duration: number, frozen: boolean): { start: number; next: number; rate: number } | null {
  const rate = frozen ? FROZEN_PLAYBACK_RATE : 1;
  if (next > now + MAX_VOICE_BACKLOG_SECONDS) return null;
  const start = next < now + 0.008 ? now + 0.038 : next;
  return { start, next: start + duration / rate, rate };
}

// Fast G.711 mu-law encode/decode for crisp 16kHz voice at only 16 KB/s over Porthole TCP/WS
function encodeMuLawSample(sample: number): number {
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

const MULAW_DECODE_TABLE = (() => {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const ulaw = ~i & 0xff;
    const sign = ulaw & 0x80;
    const exponent = (ulaw >> 4) & 0x07;
    const mantissa = ulaw & 0x0f;
    let sample = (((mantissa << 3) + 0x84) << exponent) - 0x84;
    if (sign !== 0) sample = -sample;
    table[i] = Math.max(-1, Math.min(1, sample / 32768));
  }
  return table;
})();

export class VoiceChat {
  private audioEngine: AudioEngine;
  private world: WorldGenerator;

  private mode: VoiceMode = 'ptt';
  private pttHeld = false;
  private muted = false;
  private selectedDeviceId = 'default';
  private micGainValue = 1.15;
  private incomingVolumeValue = 1.15;
  private radioGainValue = 1.15; // отдельный регулятор громкости режима «Рация»

  private mediaStream: MediaStream | null = null;
  private microphoneGeneration = 0;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private silentZeroGain: GainNode | null = null;

  private incomingMasterGain: GainNode | null = null;
  private remoteChains = new Map<string, RemoteSpeakerChain>();

  private localMicLevel = 0;
  private localTransmitting = false;
  private voiceGateHoldTimer = 0;
  private resampleCarry = 0;
  private frozenTime = false;

  private postWorkletConfig(): void {
    if (!this.workletNode) return;
    const msg: VoiceWorkletConfigMessage = {
      type: 'config',
      mode: this.mode,
      pttHeld: this.pttHeld,
      muted: this.muted,
      micGain: this.micGainValue,
      frozenTime: this.frozenTime,
    };
    this.workletNode.port.postMessage(msg);
  }

  public isUsingAudioWorklet(): boolean {
    return this.workletNode !== null;
  }

  /** Attached to each outgoing packet so every listener hears the affected speaker. */
  public setFrozenTime(active: boolean): void {
    this.frozenTime = active;
    this.postWorkletConfig();
  }

  public onSendVoicePacket?: (packet: Uint8Array) => void;
  public onDevicesUpdated?: (devices: VoiceDeviceOption[]) => void;
  public onLocalSpeechState?: (transmitting: boolean, level: number) => void;
  private readonly textDecoder = new TextDecoder();

  constructor(audioEngine: AudioEngine, world: WorldGenerator) {
    this.audioEngine = audioEngine;
    this.world = world;
    this.bindPttKeys();

    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        void this.refreshInputDevices();
      });
    }
  }

  private bindPttKeys(): void {
    window.addEventListener('keydown', (e) => {
      if (
        document.activeElement &&
        (document.activeElement.tagName === 'INPUT' ||
          document.activeElement.tagName === 'SELECT' ||
          document.activeElement.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'KeyV') {
        if (!this.pttHeld) {
          this.pttHeld = true;
          this.postWorkletConfig();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyV') {
        if (this.pttHeld) {
          this.pttHeld = false;
          this.postWorkletConfig();
        }
      }
    });

    window.addEventListener('blur', () => {
      if (this.pttHeld) {
        this.pttHeld = false;
        this.postWorkletConfig();
      }
    });
  }

  public getMode(): VoiceMode {
    return this.mode;
  }

  public setMode(mode: VoiceMode): void {
    this.mode = mode;
    this.postWorkletConfig();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.postWorkletConfig();
  }

  public setMicGain(val: number): void {
    this.micGainValue = Math.max(0, Math.min(2.5, val));
    this.postWorkletConfig();
  }

  public setIncomingVolume(val: number): void {
    this.incomingVolumeValue = Math.max(0, Math.min(2.5, val));
    const ctx = this.audioEngine.getAudioContext();
    if (this.incomingMasterGain && ctx) {
      this.incomingMasterGain.gain.setTargetAtTime(this.incomingVolumeValue, ctx.currentTime, 0.04);
    }
  }

  /** Регулятор громкости только для режима «Рация» — действует на всех удалённых собеседников. */
  public setRadioGain(val: number): void {
    this.radioGainValue = Math.max(0, Math.min(2.5, val));
  }

  public isTransmittingNow(): boolean {
    return this.localTransmitting;
  }

  public getLocalMicLevel(): number {
    return this.localMicLevel;
  }

  public async refreshInputDevices(): Promise<VoiceDeviceOption[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      const fallback = [{ deviceId: 'default', label: 'Микрофон по умолчанию' }];
      this.onDevicesUpdated?.(fallback);
      return fallback;
    }

    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId || 'default',
          label: d.label || `Микрофон ${idx + 1}`,
        }));

      const list =
        inputs.length > 0 ? inputs : [{ deviceId: 'default', label: 'Микрофон по умолчанию' }];
      this.onDevicesUpdated?.(list);
      return list;
    } catch {
      const fallback = [{ deviceId: 'default', label: 'Микрофон по умолчанию' }];
      this.onDevicesUpdated?.(fallback);
      return fallback;
    }
  }

  public async startMicrophone(deviceId?: string): Promise<boolean> {
    if (deviceId !== undefined) {
      this.selectedDeviceId = deviceId;
    }
    this.stopMicrophone();
    const generation = this.microphoneGeneration;
    await this.audioEngine.init();
    if (generation !== this.microphoneGeneration) return false;
    const ctx = this.audioEngine.getAudioContext();
    if (!ctx || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }

    try {
      const audioConstraint: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (this.selectedDeviceId && this.selectedDeviceId !== 'default') {
        audioConstraint.deviceId = { exact: this.selectedDeviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: false,
      });
      if (generation !== this.microphoneGeneration) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      this.mediaStream = stream;

      // Refresh labels once browser grants microphone permission
      void this.refreshInputDevices();

      this.micSource = ctx.createMediaStreamSource(this.mediaStream);
      this.silentZeroGain = ctx.createGain();
      this.silentZeroGain.gain.value = 0;

      // Prefer dedicated audio-thread AudioWorkletNode (zero main-thread audio callback jitter)
      const workletReady = await ensureVoiceWorkletLoaded(ctx);
      if (generation !== this.microphoneGeneration) {
        this.stopMicrophone();
        return false;
      }

      if (workletReady) {
        try {
          const worklet = new AudioWorkletNode(ctx, VOICE_WORKLET_PROCESSOR_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          });
          this.workletNode = worklet;
          this.postWorkletConfig();
          worklet.port.onmessage = (event: MessageEvent<VoiceWorkletFrameMessage>) => {
            const msg = event.data;
            if (!msg || msg.type !== 'frame') return;
            this.localMicLevel = msg.level;
            this.localTransmitting = msg.transmitting;
            this.onLocalSpeechState?.(msg.transmitting, msg.level);
            if (msg.transmitting && msg.packetBuffer && this.onSendVoicePacket) {
              this.onSendVoicePacket(new Uint8Array(msg.packetBuffer));
            }
          };

          this.micSource.connect(worklet);
          worklet.connect(this.silentZeroGain);
          this.silentZeroGain.connect(ctx.destination);
          return true;
        } catch {
          if (this.workletNode) {
            this.workletNode.disconnect();
            this.workletNode = null;
          }
          // Fall through cleanly to ScriptProcessorNode fallback below
        }
      }

      // Fallback for older runtimes or test environments without AudioWorklet
      this.scriptProcessor = ctx.createScriptProcessor(1024, 1, 1);

      const inputRate = ctx.sampleRate;
      const ratio = inputRate / VOICE_SAMPLE_RATE;

      this.scriptProcessor.onaudioprocess = (ev: AudioProcessingEvent) => {
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          const s = input[i] * this.micGainValue;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, input.length));
        this.localMicLevel = this.localMicLevel * 0.65 + Math.min(1, rms * 4.5) * 0.35;

        const blockSec = input.length / inputRate;
        let shouldSend = false;
        if (!this.muted) {
          if (this.mode === 'ptt') {
            shouldSend = this.pttHeld;
          } else {
            // "Рация" continuous mode with smooth voice-activity hold tail
            if (rms > 0.0095) {
              this.voiceGateHoldTimer = 0.32;
            } else {
              this.voiceGateHoldTimer = Math.max(0, this.voiceGateHoldTimer - blockSec);
            }
            shouldSend = this.voiceGateHoldTimer > 0;
          }
        }

        this.localTransmitting = shouldSend;
        this.onLocalSpeechState?.(shouldSend, this.localMicLevel);

        if (!shouldSend || !this.onSendVoicePacket) {
          return;
        }

        // Downsample to 16kHz and encode to G.711 mu-law
        const estSamples = Math.floor((input.length - this.resampleCarry) / ratio) + 1;
        if (estSamples <= 0) return;

        // Byte 1 keeps the 16kHz marker in its low bits and carries the
        // sender's frozen-time effect in its high bit; relays pass it through.
        const packet = new Uint8Array(2 + estSamples);
        packet[0] = this.mode === 'radio' ? 1 : 0;
        packet[1] = 16 | (this.frozenTime ? FROZEN_VOICE_FLAG : 0);

        let outIdx = 2;
        let pos = this.resampleCarry;
        while (pos < input.length && outIdx < packet.length) {
          const i0 = Math.floor(pos);
          const i1 = Math.min(input.length - 1, i0 + 1);
          const frac = pos - i0;
          const sample = (input[i0] + (input[i1] - input[i0]) * frac) * this.micGainValue;
          packet[outIdx++] = encodeMuLawSample(sample);
          pos += ratio;
        }
        this.resampleCarry = pos - input.length;

        this.onSendVoicePacket(packet.subarray(0, outIdx));
      };

      this.micSource.connect(this.scriptProcessor);
      this.scriptProcessor.connect(this.silentZeroGain);
      this.silentZeroGain.connect(ctx.destination);
      return true;
    } catch {
      if (generation === this.microphoneGeneration) this.stopMicrophone();
      return false;
    }
  }

  public stopMicrophone(): void {
    this.microphoneGeneration++;
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.port.close();
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptProcessor) {
      this.scriptProcessor.disconnect();
      this.scriptProcessor.onaudioprocess = null;
      this.scriptProcessor = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.silentZeroGain) {
      this.silentZeroGain.disconnect();
      this.silentZeroGain = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    this.localTransmitting = false;
    this.localMicLevel = 0;
  }

  private ensureIncomingMaster(ctx: AudioContext): GainNode | null {
    if (this.incomingMasterGain) return this.incomingMasterGain;
    const dryBus = this.audioEngine.getDryBus();
    if (!dryBus) return null;

    this.incomingMasterGain = ctx.createGain();
    this.incomingMasterGain.gain.value = this.incomingVolumeValue;
    this.incomingMasterGain.connect(dryBus);
    return this.incomingMasterGain;
  }

  private getOrCreateSpeakerChain(peerId: string, ctx: AudioContext): RemoteSpeakerChain | null {
    const existing = this.remoteChains.get(peerId);
    if (existing) return existing;

    const master = this.ensureIncomingMaster(ctx);
    const wetBus = this.audioEngine.getWetBus();
    if (!master || !wetBus) return null;

    // 1. 3D HRTF Panner anchored at speaker's head
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 2.4;
    panner.maxDistance = 78.0;
    panner.rolloffFactor = 1.12;
    panner.coneInnerAngle = 360;
    panner.coneOuterAngle = 360;

    // 2. Wall / Bookcase / Concrete Obstacle Occlusion Lowpass Filter
    const occlusionFilter = ctx.createBiquadFilter();
    occlusionFilter.type = 'lowpass';
    occlusionFilter.frequency.value = 6500;
    occlusionFilter.Q.value = 0.55;

    // 3. Direct spatial dry voice
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1.0;

    // 4. Location-aware room reverb send (feeds AudioEngine's hall/concrete Convolver!)
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.28;

    // 5. Chasm & Concrete Desolation slapback multi-tap Echo loop!
    const echoDelay = ctx.createDelay(1.0);
    echoDelay.delayTime.value = 0.165; // ~165ms architectural hall/chasm reflection
    const echoFeedback = ctx.createGain();
    echoFeedback.gain.value = 0.24;
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'bandpass';
    echoFilter.frequency.value = 1050;
    echoFilter.Q.value = 0.85;
    const echoSend = ctx.createGain();
    echoSend.gain.value = 0.08;

    // 6. Subtle "Рация" walkie-talkie presence layer for long-range hands-free link
    const radioBandpass = ctx.createBiquadFilter();
    radioBandpass.type = 'bandpass';
    radioBandpass.frequency.value = 1480;
    radioBandpass.Q.value = 2.1;
    const radioGain = ctx.createGain();
    radioGain.gain.value = 0.0;

    // Connect 3D spatial acoustic graph
    occlusionFilter.connect(panner);
    panner.connect(dryGain);
    dryGain.connect(master);

    // Reverb send (spatialized + occluded -> room reverb!)
    panner.connect(reverbSend);
    reverbSend.connect(wetBus);

    // Slapback chasm/concrete echo loop
    panner.connect(echoSend);
    echoSend.connect(echoDelay);
    echoDelay.connect(echoFilter);
    echoFilter.connect(echoFeedback);
    echoFeedback.connect(echoDelay);
    echoFilter.connect(master);
    echoFilter.connect(wetBus);

    // Radio transceiver subtle fallback link
    radioBandpass.connect(radioGain);
    radioGain.connect(master);

    const chain: RemoteSpeakerChain = {
      panner,
      occlusionFilter,
      dryGain,
      reverbSend,
      echoDelay,
      echoFeedback,
      echoFilter,
      echoSend,
      radioBandpass,
      radioGain,
      nextPlayTime: 0,
      lastPacketAt: 0,
      currentLevel: 0,
      headPos: new THREE.Vector3(0, 1.6, 2.35),
      isRadioPacket: false,
      lastAcousticsAt: -Infinity,
      lastAcousticsListenerPos: new THREE.Vector3(),
      lastAcousticsSpeakerPos: new THREE.Vector3(),
      lastRadioPacket: false,
      wasIsolated: false,
    };

    this.remoteChains.set(peerId, chain);
    return chain;
  }

  public receiveBinaryVoicePacket(raw: ArrayBuffer): { peerId: string; level: number } | null {
    const ctx = this.audioEngine.getAudioContext();
    if (!ctx) return null;

    const bytes = new Uint8Array(raw);
    if (bytes.length <= 18 || bytes[0] !== 0x56) return null;

    // Extract 14-byte null-padded ASCII sender ID
    let idEnd = 2;
    while (idEnd < 16 && bytes[idEnd] !== 0) idEnd++;
    const peerId = this.textDecoder.decode(bytes.subarray(2, idEnd));
    if (!peerId) return null;

    const isRadioMode = bytes[16] === 1;
    const frozen = (bytes[17] & FROZEN_VOICE_FLAG) !== 0;
    const ulawPayload = bytes.subarray(18);
    const sampleCount = ulawPayload.length;
    if (sampleCount <= 0) return null;

    const chain = this.getOrCreateSpeakerChain(peerId, ctx);
    if (!chain) return null;

    const audioBuf = ctx.createBuffer(1, sampleCount, VOICE_SAMPLE_RATE);
    const ch = audioBuf.getChannelData(0);
    let sumSq = 0;
    for (let i = 0; i < sampleCount; i++) {
      const s = MULAW_DECODE_TABLE[ulawPayload[i]];
      ch[i] = s;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / sampleCount);
    chain.currentLevel = Math.min(1, rms * 4.2);
    const nowMs = performance.now();
    // Force an immediate acoustics update on the very first packet after silence
    if (nowMs - chain.lastPacketAt > 250) {
      chain.lastAcousticsAt = -Infinity;
    }
    chain.lastPacketAt = nowMs;
    chain.isRadioPacket = isRadioMode;

    // Slowed buffers take longer to play. Drop an occasional packet when the
    // queue is full instead of letting delay grow for as long as someone talks.
    const playback = planVoicePlayback(ctx.currentTime, chain.nextPlayTime, audioBuf.duration, frozen);
    if (playback) {
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.playbackRate.value = playback.rate;
      src.connect(chain.occlusionFilter);
      if (isRadioMode) src.connect(chain.radioBandpass);
      src.start(playback.start);
      chain.nextPlayTime = playback.next;
    }

    return { peerId, level: chain.currentLevel };
  }

  /**
   * Updates 3D speaker positions, raycasted wall/shelf occlusion, concrete/chasm reverb,
   * and slapback echo for every teammate every frame!
   */
  public updateAcoustics(
    listenerPos: THREE.Vector3,
    peerHeadPositions: ReadonlyMap<string, THREE.Vector3>,
    isolatedPeers: ReadonlySet<string> = new Set()
  ): void {
    const ctx = this.audioEngine.getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const nowMs = performance.now();

    for (const [peerId, chain] of this.remoteChains) {
      if (isolatedPeers.has(peerId)) {
        chain.wasIsolated = true;
        chain.dryGain.gain.setTargetAtTime(0, now, 0.03);
        chain.reverbSend.gain.setTargetAtTime(0, now, 0.03);
        chain.echoSend.gain.setTargetAtTime(0, now, 0.03);
        chain.radioGain.gain.setTargetAtTime(0, now, 0.03);
        continue;
      }
      const head = peerHeadPositions.get(peerId);
      if (head) {
        chain.headPos.copy(head);
      }

      // Decay voice level if packets stopped
      if (nowMs - chain.lastPacketAt > 140) {
        chain.currentLevel *= 0.82;
      }

      // 1. Update 3D HRTF Panner position EVERY frame (full 60 Hz spatial tracking)
      const p = chain.panner;
      if (p.positionX) {
        p.positionX.setTargetAtTime(chain.headPos.x, now, 0.03);
        p.positionY.setTargetAtTime(chain.headPos.y, now, 0.03);
        p.positionZ.setTargetAtTime(chain.headPos.z, now, 0.03);
      } else {
        p.setPosition(chain.headPos.x, chain.headPos.y, chain.headPos.z);
      }

      // Adaptive cadence for raycasted occlusion & room acoustics:
      // instant on first packet / >=0.35m movement / radio switch, 20 Hz while speaking, 5 Hz while silent.
      const listenerMovedSq = listenerPos.distanceToSquared(chain.lastAcousticsListenerPos);
      const speakerMovedSq = chain.headPos.distanceToSquared(chain.lastAcousticsSpeakerPos);
      if (
        !shouldRefreshVoiceAcoustics(
          nowMs,
          chain.lastAcousticsAt,
          chain.lastPacketAt,
          listenerMovedSq,
          speakerMovedSq,
          chain.isRadioPacket !== chain.lastRadioPacket,
          chain.wasIsolated
        )
      ) {
        continue;
      }
      chain.lastAcousticsAt = nowMs;
      chain.lastAcousticsListenerPos.copy(listenerPos);
      chain.lastAcousticsSpeakerPos.copy(chain.headPos);
      chain.lastRadioPacket = chain.isRadioPacket;
      chain.wasIsolated = false;

      // 2. Raycast obstacles (wooden bookcases, concrete monoliths, ceilings) between listener & speaker!
      const dist = listenerPos.distanceTo(chain.headPos);
      const occlusion = this.world.computeAcousticOcclusion(
        listenerPos.x,
        listenerPos.y,
        listenerPos.z,
        chain.headPos.x,
        chain.headPos.y,
        chain.headPos.z
      );

      // Muffle high frequencies when behind shelves/concrete walls + air absorption over distance
      const airCutoff = Math.max(1600, 7200 - dist * 78);
      const occludedCutoff = THREE.MathUtils.lerp(airCutoff, 470, occlusion);
      chain.occlusionFilter.frequency.setTargetAtTime(occludedCutoff, now, 0.07);

      const dryAttenuation = THREE.MathUtils.lerp(1.0, 0.34, occlusion);
      chain.dryGain.gain.setTargetAtTime(dryAttenuation, now, 0.07);

      // 3. Sample surrounding biome & architecture (Wooden Archive vs Concrete Desolation vs Chasm!)
      const env = this.world.sampleAcousticEnvironment(
        chain.headPos.x,
        chain.headPos.y - 1.5,
        chain.headPos.z
      );

      // Compute reverb & slapback echo from concrete reflectivity (0..1) and enclosure (0=open chasm/gallery, 1=tight corridor)
      const openness = 1.0 - env.enclosure;
      const baseReverb = 0.22 + env.concreteReflectivity * 0.38 + openness * 0.20;
      const echoDelaySec = 0.11 + openness * 0.14 + env.concreteReflectivity * 0.04;
      const echoFeedback = Math.min(
        0.42,
        0.10 + openness * 0.20 + env.concreteReflectivity * 0.16
      );

      // Reverb swells inside Concrete Desolation, tall vaults, chasms, and behind walls
      const targetReverb = THREE.MathUtils.clamp(
        baseReverb + occlusion * 0.24 + Math.min(0.22, dist * 0.005),
        0.18,
        0.95
      );
      chain.reverbSend.gain.setTargetAtTime(targetReverb, now, 0.10);

      // Echo delay & feedback respond to room openness (chasm / concrete gallery vs narrow aisle)
      chain.echoDelay.delayTime.setTargetAtTime(echoDelaySec, now, 0.12);
      chain.echoFeedback.gain.setTargetAtTime(echoFeedback, now, 0.12);
      const targetEchoSend =
        echoFeedback * (0.45 + Math.min(0.55, dist / 28)) * (1.0 - occlusion * 0.35);
      chain.echoSend.gain.setTargetAtTime(targetEchoSend, now, 0.10);

      // The direct radio path bypasses distance attenuation and occlusion so
      // distant speech remains intelligible. The user's volume control still applies.
      const baseRadioGain = chain.isRadioPacket
        ? THREE.MathUtils.clamp((dist - 10) / 24, 0.15, 1.10) + occlusion * 0.20
        : 0.0;
      chain.radioGain.gain.setTargetAtTime(baseRadioGain * this.radioGainValue, now, 0.08);
    }
  }

  public getPeerVoiceLevel(peerId: string): number {
    return this.remoteChains.get(peerId)?.currentLevel ?? 0;
  }

  public removePeer(peerId: string): void {
    const chain = this.remoteChains.get(peerId);
    if (!chain) return;
    chain.occlusionFilter.disconnect();
    chain.panner.disconnect();
    chain.dryGain.disconnect();
    chain.reverbSend.disconnect();
    chain.echoSend.disconnect();
    chain.echoDelay.disconnect();
    chain.echoFilter.disconnect();
    chain.echoFeedback.disconnect();
    chain.radioBandpass.disconnect();
    chain.radioGain.disconnect();
    this.remoteChains.delete(peerId);
  }

  public clearAllPeers(): void {
    for (const pid of Array.from(this.remoteChains.keys())) {
      this.removePeer(pid);
    }
  }
}
