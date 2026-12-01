import { SOUND_CATALOG, SoundCategoryId } from './SoundCatalog';
import type { WorldBiomeTheme } from '../world/WorldThemes';

export type SurfaceMaterial = 'stone' | 'wood' | 'concrete' | 'sand' | 'water';

export type PresenceSoundKind =
  | 'corner_whisper'
  | 'behind_breath'
  | 'stalker_step'
  | 'corner_rustle'
  | 'corner_retreat';

export type RemotePlayerSoundKind =
  | 'step_walk'
  | 'step_sprint'
  | 'jump'
  | 'springboard'
  | 'springboard_forward'
  | 'land'
  | 'roll'
  | 'slide'
  | 'wallrun'
  | 'mantle'
  | 'flashlight';

export interface SpatialCueHandle {
  stopFast: () => void;
  setOccluded: (occluded: boolean) => void;
}

const STORAGE_KEY = 'liminal_library_sound_choices_v9';

const EXTRA_PRESENCE_FILES = [
  'audio/lamp_buzz_real.ogg',
  'audio/env_door_creak.mp3',
  'audio/env_note_rustle.wav',
  'audio/amb_house_room.ogg',
  'audio/amb_dread.ogg',
  'audio/fall_house_woosh.ogg',
  'audio/presence_breath_close.wav',
  'audio/presence_breather_far.wav',
  'audio/presence_floor_creak1.wav',
  'audio/presence_floor_creak2.wav',
  'audio/presence_step_wood1.ogg',
  'audio/presence_step_wood2.ogg',
  'audio/presence_step_wood3.ogg',
  'audio/presence_heartbeat.wav',
  'audio/pres_heart_scp.ogg',
  'audio/pw_clean_reverb_1.ogg',
  'audio/pw_clean_dry_1.ogg',
  'audio/pw_clean_soft_2.ogg',
  'audio/pw_scpcb_short_0.ogg',
  'audio/pw_scpcb_short_3.ogg',
  'audio/pb_studio_female.ogg',
  'audio/pb_studio_male.ogg',
  'audio/pres_breath_d1.ogg',
  'audio/pres_breath_d2.ogg',
  'audio/page_turn_real.wav',
  'audio/paper_rustle_real.mp3',
  'audio/conc_walk_1.ogg',
  'audio/conc_walk_2.ogg',
  'audio/conc_walk_3.ogg',
  'audio/conc_walk_4.ogg',
  'audio/sand_walk_1.ogg',
  'audio/sand_walk_2.ogg',
  'audio/sand_walk_3.ogg',
  'audio/sand_walk_4.ogg',
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private underwaterFilter: BiquadFilterNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;

  // Ambient & real-recorded tension/lamp loop nodes (ZERO WebAudio oscillators!)
  private ambientBus: GainNode | null = null;
  private ambientSampleSource: AudioBufferSourceNode | null = null;
  private wakeupRoomBus: GainNode | null = null;
  private wakeupRoomSource: AudioBufferSourceNode | null = null;
  private wakeupRoomMixGain = 0.0;
  private worldAmbientMixGain = 1.0;
  private desolationAmbientBus: GainNode | null = null;
  private desolationAmbientSource: AudioBufferSourceNode | null = null;
  private dreadLoopGain: GainNode | null = null;
  private dreadLoopSource: AudioBufferSourceNode | null = null;
  private activeDreadVariant = '';
  private duckUntilTime = 0;

  // Proximity lamp buzz (real recorded file), freefall wind & v1.2 waterfall / water buffers
  private lampHumGain: GainNode | null = null;
  private lampHumSource: AudioBufferSourceNode | null = null;
  private windBusGain: GainNode | null = null;
  private windSampleSource: AudioBufferSourceNode | null = null;
  private activeWindVariant = '';
  private waterfallBusGain: GainNode | null = null;
  private waterNoiseBuffer: AudioBuffer | null = null;
  private isUnderwater = false;

  // Decoded real audio buffers
  private buffers = new Map<string, AudioBuffer>();
  private woodSurviveSlices: AudioBuffer[] = [];
  private loadingPromise: Promise<void> | null = null;
  private loadedCount = 0;
  private totalToLoad = 0;
  public onLoadProgress?: (loaded: number, total: number) => void;

  // Tracked world-space 3D listener pose for environmental spatialization
  private listenerX = 0;
  private listenerY = 1.7;
  private listenerZ = 2.35;
  private listenerFwdX = 0;
  private listenerFwdZ = -1;

  // Active preview tracking for Menu Sound Studio
  private previewTimers: number[] = [];
  private previewNodes: AudioScheduledSourceNode[] = [];
  private previewLoopId: string | null = null;

  // Selected variant per category
  private selections: Record<SoundCategoryId, string>;

  private volume = 0.78;
  private initialized = false;
  private footLeft = false;
  private stepCursor = 0;
  private slideCursor = 0;
  private envCreakTimer = 5.5;
  private envWhisperTimer = 9.0;
  private presenceTension = 0;
  private heartbeatTimer = 0;

  constructor() {
    this.selections = this.loadSavedSelections();
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  public getDryBus(): GainNode | null {
    return this.dryBus;
  }

  public getWetBus(): GainNode | null {
    return this.wetBus;
  }

  private loadSavedSelections(): Record<SoundCategoryId, string> {
    const defaults = {} as Record<SoundCategoryId, string>;
    for (const cat of SOUND_CATALOG) {
      defaults[cat.id] = cat.defaultVariant;
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<SoundCategoryId, string>>;
        for (const cat of SOUND_CATALOG) {
          const v = parsed[cat.id];
          if (v && cat.variants.some((opt) => opt.id === v)) {
            defaults[cat.id] = v;
          }
        }
      }
    } catch {
      // Ignore localStorage restrictions
    }
    return defaults;
  }

  private saveSelections(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.selections));
    } catch {
      // Ignore
    }
  }

  private activeWorldTheme: WorldBiomeTheme = 'archive';
  private wakeupRoomAudio = false;

  private isAmbientCategory(catId: SoundCategoryId): boolean {
    return (
      catId === 'ambient' ||
      catId === 'ambient_desolation' ||
      catId === 'ambient_atrium' ||
      catId === 'ambient_sluice' ||
      catId === 'ambient_stairwell'
    );
  }

  public getAmbientCategoryForTheme(theme: WorldBiomeTheme = this.activeWorldTheme): SoundCategoryId {
    if (theme === 'atrium') return 'ambient_atrium';
    if (theme === 'sluice') return 'ambient_sluice';
    if (theme === 'stairwell') return 'ambient_stairwell';
    return 'ambient';
  }

  public setWorldTheme(theme: WorldBiomeTheme): void {
    if (this.activeWorldTheme === theme) return;
    this.activeWorldTheme = theme;
    if (this.initialized) {
      this.applyActiveAmbient();
    }
  }

  public setWakeupRoomAudio(active: boolean): void {
    this.wakeupRoomAudio = active;
    this.setWakeupAudioMix(active ? 1.0 : 0.0, active ? 0.0 : 1.0);
  }

  /**
   * Continuous physical acoustic isolation between the attached Soviet Wakeup Room
   * and the live world beyond its doorway!
   * When the bedroom door is closed, `worldGain = 0` so ZERO outside ambience/waterfalls/lamps bleed in.
   */
  public setWakeupAudioMix(roomGain: number, worldGain: number): void {
    const r = Math.max(0, Math.min(1, roomGain));
    const w = Math.max(0, Math.min(1, worldGain));
    this.wakeupRoomMixGain = r;
    this.worldAmbientMixGain = w;
    this.wakeupRoomAudio = r > 0.5 && w < 0.08;
    if (this.ctx && this.wakeupRoomBus) {
      const now = this.ctx.currentTime;
      this.wakeupRoomBus.gain.setTargetAtTime(r * 0.44, now, 0.09);
      if (w < 0.02) {
        if (this.ambientBus) this.ambientBus.gain.setTargetAtTime(0.0, now, 0.06);
        if (this.desolationAmbientBus) this.desolationAmbientBus.gain.setTargetAtTime(0.0, now, 0.06);
        if (this.waterfallBusGain) this.waterfallBusGain.gain.setTargetAtTime(0.0, now, 0.06);
        if (this.lampHumGain) this.lampHumGain.gain.setTargetAtTime(0.0, now, 0.06);
      }
    }
  }

  public playDoorClose(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;
    // Short heavy wooden latch thud
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playElevatorBell(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;
    // Classic Soviet panel-block metallic chime (2 soft partials)
    [880, 1320].forEach((freq, i) => {
      if (!this.ctx || !this.dryBus) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.04);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + i * 0.04);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.16 : 0.09, now + i * 0.04 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
      osc.connect(g);
      g.connect(this.dryBus);
      osc.start(now + i * 0.04);
      osc.stop(now + 1.0);
    });
  }

  public playElevatorRideHum(durationSec = 2.75): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(44, now);
    osc.frequency.linearRampToValueAtTime(62, now + 0.45);
    osc.frequency.setValueAtTime(62, now + Math.max(0.6, durationSec - 0.55));
    osc.frequency.linearRampToValueAtTime(38, now + durationSec);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.35);
    g.gain.setValueAtTime(0.16, now + Math.max(0.5, durationSec - 0.45));
    g.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + durationSec + 0.04);
  }

  public playPortalStepWhoosh(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.42);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  public playDoorCreak(): void {
    if (!this.ctx || !this.dryBus) return;
    const buf = this.buffers.get('audio/env_door_creak.mp3');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.1;
    const g = this.ctx.createGain();
    g.gain.value = 0.58;
    src.connect(g);
    g.connect(this.dryBus);
    src.start(0);
  }

  /**
   * Sharp panicked male gasp + 1–2 ragged frightened exhales + rustling bedsheets + fading heartbeat
   * when jolting awake in bed after death. Routes directly to dryBus (never muted by bedroom walls!).
   */
  public playPanicWakeupBreath(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;

    // 1. Sharp bedsheet / blanket rustle on the jolt upward
    const clothBuf = this.buffers.get('audio/cloth_1.ogg');
    if (clothBuf) {
      const cloth = this.ctx.createBufferSource();
      cloth.buffer = clothBuf;
      cloth.playbackRate.value = 1.16 + Math.random() * 0.08;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.62, now + 0.02);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      cloth.connect(cg);
      cg.connect(this.dryBus);
      cloth.start(now + 0.02);
    }

    // Helper: formant-shaped low male panicked exhale layer (reinforces breath samples & works even offline)
    const triggerFormantExhale = (startAt: number, dur: number, peakGain: number, pitchScale: number) => {
      if (!this.ctx || !this.dryBus) return;
      const sampleRate = this.ctx.sampleRate;
      const frameCount = Math.max(256, Math.floor(sampleRate * dur));
      const nBuf = this.ctx.createBuffer(1, frameCount, sampleRate);
      const data = nBuf.getChannelData(0);
      for (let i = 0; i < frameCount; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.85;
      }
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = nBuf;

      // Male chest / glottal formant pair (~460 Hz & ~1180 Hz) for unmistakable masculine exhale timbre
      const f1 = this.ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(460 * pitchScale, startAt);
      f1.frequency.exponentialRampToValueAtTime(340 * pitchScale, startAt + dur);
      f1.Q.value = 3.6;

      const f2 = this.ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(1180 * pitchScale, startAt);
      f2.frequency.exponentialRampToValueAtTime(860 * pitchScale, startAt + dur);
      f2.Q.value = 4.2;

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, startAt);
      env.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.065, dur * 0.22));
      env.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);

      nSrc.connect(f1);
      nSrc.connect(f2);
      f1.connect(env);
      f2.connect(env);
      env.connect(this.dryBus);
      nSrc.start(startAt);
      nSrc.stop(startAt + dur + 0.02);
    };

    // 2. Primary panicked male gasp/exhale #1 (t + 0.05s) & heavy frightened exhale #2 (t + 0.62s)
    const d1 = this.buffers.get('audio/pres_breath_d1.ogg') ?? this.buffers.get('audio/pb_studio_male.ogg');
    const d2 = this.buffers.get('audio/pres_breath_d2.ogg') ?? this.buffers.get('audio/pb_studio_male.ogg');
    if (d1) {
      const b1 = this.ctx.createBufferSource();
      b1.buffer = d1;
      b1.playbackRate.value = 0.88 + Math.random() * 0.06;
      const lp1 = this.ctx.createBiquadFilter();
      lp1.type = 'lowpass';
      lp1.frequency.value = 2600;
      const g1 = this.ctx.createGain();
      g1.gain.setValueAtTime(0.001, now + 0.04);
      g1.gain.linearRampToValueAtTime(0.82, now + 0.09);
      g1.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      b1.connect(lp1);
      lp1.connect(g1);
      g1.connect(this.dryBus);
      b1.start(now + 0.04);
      b1.stop(now + 0.60);
    }
    triggerFormantExhale(now + 0.05, 0.42, 0.30, 0.96);

    if (d2) {
      const b2 = this.ctx.createBufferSource();
      b2.buffer = d2;
      b2.playbackRate.value = 0.84 + Math.random() * 0.06;
      const lp2 = this.ctx.createBiquadFilter();
      lp2.type = 'lowpass';
      lp2.frequency.value = 2300;
      const g2 = this.ctx.createGain();
      g2.gain.setValueAtTime(0.001, now + 0.62);
      g2.gain.linearRampToValueAtTime(0.70, now + 0.68);
      g2.gain.exponentialRampToValueAtTime(0.001, now + 1.24);
      b2.connect(lp2);
      lp2.connect(g2);
      g2.connect(this.dryBus);
      b2.start(now + 0.62);
      b2.stop(now + 1.28);
    }
    triggerFormantExhale(now + 0.63, 0.50, 0.24, 0.88);

    // 3. Soft settling 3rd exhale as the panic eases (t + 1.28s)
    triggerFormantExhale(now + 1.28, 0.46, 0.13, 0.82);

    // 4. Three rapid pounding heartbeats fading as adrenaline settles
    const heartBuf = this.buffers.get('audio/pres_heart_scp.ogg') ?? this.buffers.get('audio/presence_heartbeat.wav');
    if (heartBuf) {
      const beats: Array<[number, number]> = [
        [0.06, 0.50],
        [0.54, 0.36],
        [1.08, 0.22],
      ];
      for (const [offset, vol] of beats) {
        const hb = this.ctx.createBufferSource();
        hb.buffer = heartBuf;
        hb.playbackRate.value = 1.08;
        const hg = this.ctx.createGain();
        hg.gain.value = vol;
        hb.connect(hg);
        hg.connect(this.dryBus);
        hb.start(now + offset);
      }
    }
  }

  public playPencilWindowSecret(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;
    const rustle = this.buffers.get('audio/env_note_rustle.wav');
    if (rustle) {
      const src = this.ctx.createBufferSource();
      src.buffer = rustle;
      src.playbackRate.value = 0.82;
      const g = this.ctx.createGain();
      g.gain.value = 0.65;
      src.connect(g);
      g.connect(this.dryBus);
      src.start(now);
    }
    // Subtle eerie sub-tone pulse behind the pencil sketch shift
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.85);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, now);
    og.gain.linearRampToValueAtTime(0.18, now + 0.08);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    osc.connect(og);
    og.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.92);
  }

  public getSelectedVariant(catId: SoundCategoryId): string {
    return this.selections[catId];
  }

  public setSelectedVariant(catId: SoundCategoryId, variantId: string): void {
    this.selections[catId] = variantId;
    this.saveSelections();
    if (this.isAmbientCategory(catId) && this.initialized) {
      this.applyActiveAmbient();
    }
    if (catId === 'freefall' && this.initialized) {
      this.refreshFreefallWindSource();
    }
    if (catId === 'presence_dread' && this.initialized) {
      this.refreshDreadLoopSource();
    }
  }

  public getSelectionsReportText(): string {
    const lines: string[] = ['Одобренные звуки для «Библиотеки сна»:'];
    for (const cat of SOUND_CATALOG) {
      const selId = this.selections[cat.id];
      const v = cat.variants.find((x) => x.id === selId);
      lines.push(`• ${cat.title}: ${v ? v.label : selId} [${selId}]`);
    }
    return lines.join('\n');
  }

  public async ensureInitialized(): Promise<void> {
    this.init();
    this.resume();
    if (this.loadingPromise) {
      await this.loadingPromise;
    }
  }

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.ratio.value = 3.5;

    const master = ctx.createGain();
    master.gain.value = this.volume;

    const uwFilter = ctx.createBiquadFilter();
    uwFilter.type = 'lowpass';
    uwFilter.frequency.value = 22000;
    uwFilter.Q.value = 0.7;
    this.underwaterFilter = uwFilter;

    master.connect(uwFilter);
    uwFilter.connect(compressor);
    compressor.connect(ctx.destination);
    this.masterGain = master;

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.96;
    this.dryBus.connect(master);

    // Subtle hall reverb level so 3D HRTF left/right/center localization stays razor-clear!
    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.24;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createDarkCathedralIR(ctx, 3.2, 2.5);
    this.wetBus.connect(convolver);
    convolver.connect(master);

    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.42 * this.worldAmbientMixGain;
    this.ambientBus.connect(master);

    this.wakeupRoomBus = ctx.createGain();
    this.wakeupRoomBus.gain.value = 0.44 * this.wakeupRoomMixGain;
    this.wakeupRoomBus.connect(master);

    this.desolationAmbientBus = ctx.createGain();
    this.desolationAmbientBus.gain.value = 0.0;
    this.desolationAmbientBus.connect(master);

    this.setupDreadLoopBus(ctx);
    this.setupLampHumBus(ctx);
    this.setupWindBus(ctx);
    this.setupWaterBus(ctx);

    this.initialized = true;
    this.loadingPromise = this.loadAllCatalogFiles(ctx);
  }

  private setupWaterBus(ctx: AudioContext): void {
    // Pre-generate a smooth pink-ish water noise loop buffer once (zero per-frame allocations)
    const length = Math.floor(ctx.sampleRate * 2.4);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.08) * 1.4));
      }
    }
    this.waterNoiseBuffer = buf;

    if (!this.masterGain) return;
    const wfFilter = ctx.createBiquadFilter();
    wfFilter.type = 'bandpass';
    wfFilter.frequency.value = 780;
    wfFilter.Q.value = 0.45;
    const wfGain = ctx.createGain();
    wfGain.gain.value = 0.0;
    wfFilter.connect(wfGain);
    wfGain.connect(this.masterGain);
    this.waterfallBusGain = wfGain;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(wfFilter);
    src.start();
  }

  private setupDreadLoopBus(ctx: AudioContext): void {
    const g = ctx.createGain();
    g.gain.value = 0.0;
    if (this.masterGain) {
      g.connect(this.masterGain);
    }
    this.dreadLoopGain = g;
  }

  private setupLampHumBus(ctx: AudioContext): void {
    const g = ctx.createGain();
    g.gain.value = 0.0;
    if (this.dryBus) {
      g.connect(this.dryBus);
    }
    this.lampHumGain = g;
  }

  private async loadAllCatalogFiles(ctx: AudioContext): Promise<void> {
    const uniqueFiles = new Set<string>(EXTRA_PRESENCE_FILES);
    for (const cat of SOUND_CATALOG) {
      for (const v of cat.variants) {
        for (const f of v.files) {
          uniqueFiles.add(f);
        }
      }
    }

    const list = Array.from(uniqueFiles);
    this.totalToLoad = list.length;
    this.loadedCount = 0;
    this.onLoadProgress?.(0, this.totalToLoad);

    await Promise.all(
      list.map(async (relUrl) => {
        try {
          const resp = await fetch(relUrl);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr);

          const isLongLoop =
            relUrl.includes('amb_') ||
            relUrl.includes('fall_') ||
            relUrl.includes('pres_dread_') ||
            relUrl.includes('lamp_buzz') ||
            relUrl.includes('pw_clean_') ||
            relUrl.includes('pb_studio_') ||
            relUrl.includes('tree_creak') ||
            relUrl.includes('breather_far') ||
            relUrl.includes('step_wood_survive');

          const finalBuf = isLongLoop ? decoded : this.trimLeadingSilence(ctx, decoded);
          this.buffers.set(relUrl, finalBuf);

          if (relUrl.includes('step_wood_survive')) {
            this.woodSurviveSlices = this.sliceMultiStepTrack(ctx, decoded, 0.34, 5);
          }
        } catch {
          // Keep graceful fallback if any single decode fails
        } finally {
          this.loadedCount++;
          this.onLoadProgress?.(this.loadedCount, this.totalToLoad);
        }
      })
    );

    this.applyActiveAmbient();
    this.refreshFreefallWindSource();
    this.refreshLampHumSource();
    this.refreshDreadLoopSource();
  }

  private trimLeadingSilence(ctx: AudioContext, buf: AudioBuffer): AudioBuffer {
    const ch0 = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < ch0.length; i++) {
      const a = Math.abs(ch0[i]);
      if (a > peak) peak = a;
    }
    const thresh = Math.max(0.004, peak * 0.045);
    let startIdx = 0;
    for (let i = 0; i < ch0.length; i++) {
      if (Math.abs(ch0[i]) >= thresh) {
        startIdx = Math.max(0, i - Math.floor(buf.sampleRate * 0.002));
        break;
      }
    }
    if (startIdx < Math.floor(buf.sampleRate * 0.012)) {
      return buf;
    }
    const newLen = Math.max(1, buf.length - startIdx);
    const out = ctx.createBuffer(buf.numberOfChannels, newLen, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      out.getChannelData(c).set(buf.getChannelData(c).subarray(startIdx, startIdx + newLen));
    }
    return out;
  }

  private sliceMultiStepTrack(
    ctx: AudioContext,
    buf: AudioBuffer,
    sliceSec: number,
    maxCount: number
  ): AudioBuffer[] {
    const sr = buf.sampleRate;
    const data = buf.getChannelData(0);
    const win = Math.floor(sr * 0.02);
    const minSpacing = Math.floor(sr * 0.42);
    const sliceLen = Math.floor(sr * sliceSec);

    let maxEnv = 0.001;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > maxEnv) maxEnv = a;
    }

    const slices: AudioBuffer[] = [];
    let i = 0;
    while (i + sliceLen < data.length && slices.length < maxCount) {
      if (Math.abs(data[i]) > maxEnv * 0.28) {
        const start = Math.max(0, i - Math.floor(sr * 0.006));
        const sub = ctx.createBuffer(1, sliceLen, sr);
        const dst = sub.getChannelData(0);
        const fadeLen = Math.floor(sr * 0.035);
        for (let k = 0; k < sliceLen && start + k < data.length; k++) {
          let env = 1.0;
          if (k > sliceLen - fadeLen) {
            env = (sliceLen - k) / fadeLen;
          }
          dst[k] = data[start + k] * env;
        }
        slices.push(sub);
        i += minSpacing;
      } else {
        i += Math.max(1, Math.floor(win * 0.25));
      }
    }
    return slices;
  }

  private createDarkCathedralIR(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.84 + white * 0.16;
        d[i] = lp * env * 0.5;
      }
    }
    return buf;
  }

  private applyActiveAmbient(): void {
    if (!this.ctx || !this.ambientBus) return;
    if (this.ambientSampleSource) {
      try {
        this.ambientSampleSource.stop();
        this.ambientSampleSource.disconnect();
      } catch {
        // Ignore
      }
      this.ambientSampleSource = null;
    }

    // Always keep the bedroom ambient loop ready on its own isolated bus (scaled by wakeupRoomMixGain)
    if (this.wakeupRoomBus && !this.wakeupRoomSource) {
      const roomBuf = this.buffers.get('audio/amb_house_room.ogg');
      if (roomBuf) {
        const rSrc = this.ctx.createBufferSource();
        rSrc.buffer = roomBuf;
        rSrc.loop = true;
        rSrc.connect(this.wakeupRoomBus);
        rSrc.start(0);
        this.wakeupRoomSource = rSrc;
      }
    }

    const activeCatId = this.getAmbientCategoryForTheme(this.activeWorldTheme);
    const sel = this.selections[activeCatId];
    const cat = SOUND_CATALOG.find((c) => c.id === activeCatId) ?? SOUND_CATALOG.find((c) => c.id === 'ambient');
    const variant = cat?.variants.find((v) => v.id === sel) ?? cat?.variants[0];
    const file = variant?.files[0];
    const buf = file ? this.buffers.get(file) : undefined;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.ambientBus);
      src.start(0);
      this.ambientSampleSource = src;
    }

    // Also start/refresh Concrete Desolation zone ambient loop
    if (this.desolationAmbientBus) {
      if (this.desolationAmbientSource) {
        try {
          this.desolationAmbientSource.stop();
          this.desolationAmbientSource.disconnect();
        } catch {
          // Ignore
        }
        this.desolationAmbientSource = null;
      }
      const dSel = this.selections.ambient_desolation;
      const dCat = SOUND_CATALOG.find((c) => c.id === 'ambient_desolation');
      const dVar = dCat?.variants.find((v) => v.id === dSel) ?? dCat?.variants[0];
      const dFile = dVar?.files[0];
      const dBuf = dFile ? this.buffers.get(dFile) : undefined;
      if (dBuf) {
        const dSrc = this.ctx.createBufferSource();
        dSrc.buffer = dBuf;
        dSrc.loop = true;
        dSrc.connect(this.desolationAmbientBus);
        dSrc.start(0);
        this.desolationAmbientSource = dSrc;
      }
    }
  }

  private refreshLampHumSource(): void {
    if (!this.ctx || !this.lampHumGain || this.lampHumSource) return;
    const buf = this.buffers.get('audio/lamp_buzz_real.ogg');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = 0.88;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 640;
    src.connect(lp);
    lp.connect(this.lampHumGain);
    src.start(0);
    this.lampHumSource = src;
  }

  private refreshDreadLoopSource(): void {
    if (!this.ctx || !this.dreadLoopGain) return;
    const sel = this.selections.presence_dread;
    if (this.activeDreadVariant === sel && this.dreadLoopSource) return;

    if (this.dreadLoopSource) {
      try {
        this.dreadLoopSource.stop();
        this.dreadLoopSource.disconnect();
      } catch {
        // Ignore
      }
      this.dreadLoopSource = null;
    }
    this.activeDreadVariant = sel;

    if (sel === 'pd_silent' || sel === 'pd_real_heartbeat') {
      this.dreadLoopGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.1);
      return;
    }

    const cat = SOUND_CATALOG.find((c) => c.id === 'presence_dread');
    const variant = cat?.variants.find((v) => v.id === sel);
    const file = variant?.files[0];
    const buf = file ? this.buffers.get(file) : undefined;
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.dreadLoopGain);
    src.start(0);
    this.dreadLoopSource = src;
  }

  private setupWindBus(ctx: AudioContext): void {
    const g = ctx.createGain();
    g.gain.value = 0.0;
    if (this.dryBus) g.connect(this.dryBus);
    this.windBusGain = g;
  }

  private refreshFreefallWindSource(): void {
    if (!this.ctx || !this.windBusGain) return;
    const sel = this.selections.freefall;
    if (this.activeWindVariant === sel && this.windSampleSource) return;

    if (this.windSampleSource) {
      try {
        this.windSampleSource.stop();
        this.windSampleSource.disconnect();
      } catch {
        // Ignore
      }
      this.windSampleSource = null;
    }

    const cat = SOUND_CATALOG.find((c) => c.id === 'freefall');
    const v = cat?.variants.find((x) => x.id === sel);
    const windFile = v?.files[0];
    const buf = windFile ? this.buffers.get(windFile) : undefined;
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.windBusGain);
    src.start(0);
    this.windSampleSource = src;
    this.activeWindVariant = sel;
  }

  public setVolume(v: number): void {
    this.volume = v;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /**
   * Updates 3D Web Audio HRTF listener pose every frame so ALL world-anchored 3D sounds
   * (page rustles, creaks, whispers, breaths, steps, Co-op players & voices) rotate
   * immediately and center naturally when you turn your head toward them!
   */
  public updateListener(
    px: number,
    py: number,
    pz: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number
  ): void {
    this.listenerX = px;
    this.listenerY = py;
    this.listenerZ = pz;
    this.listenerFwdX = fx;
    this.listenerFwdZ = fz;

    if (!this.ctx) return;
    const l = this.ctx.listener;
    const t = this.ctx.currentTime;
    if ('positionX' in l && l.positionX) {
      l.positionX.setTargetAtTime(px, t, 0.008);
      l.positionY.setTargetAtTime(py, t, 0.008);
      l.positionZ.setTargetAtTime(pz, t, 0.008);
      l.forwardX.setTargetAtTime(fx, t, 0.008);
      l.forwardY.setTargetAtTime(fy, t, 0.008);
      l.forwardZ.setTargetAtTime(fz, t, 0.008);
      l.upX.setTargetAtTime(ux, t, 0.008);
      l.upY.setTargetAtTime(uy, t, 0.008);
      l.upZ.setTargetAtTime(uz, t, 0.008);
    } else {
      l.setPosition(px, py, pz);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  public setPresenceTension(amount: number): void {
    this.presenceTension = Math.max(0, Math.min(1, amount));
  }

  /**
   * Picks a random real 3D world point around the listener (`minDist .. maxDist` meters away)
   * so environmental creaks & page rustles live at genuine 3D world coordinates!
   */
  private sampleRandomWorld3DPoint(minDist: number, maxDist: number): [number, number, number] {
    const baseYaw = Math.atan2(-this.listenerFwdX, -this.listenerFwdZ);
    const side = Math.random() < 0.5 ? -1 : 1;
    // Place off to the left/right or diagonally so turning toward it clearly centers it!
    const angle = baseYaw + side * (0.55 + Math.random() * 1.85);
    const dist = minDist + Math.random() * (maxDist - minDist);
    const wx = this.listenerX - Math.sin(angle) * dist;
    const wy = this.listenerY + (Math.random() - 0.45) * 2.2;
    const wz = this.listenerZ - Math.cos(angle) * dist;
    return [wx, wy, wz];
  }

  /**
   * Plays a buffer anchored at an exact 3D world coordinate `(wx, wy, wz)` using HRTF PannerNode!
   * Turning the player's camera toward `(wx, wy, wz)` smoothly centers the sound in both ears.
   */
  public playWorld3DBuffer(
    buf: AudioBuffer | undefined,
    wx: number,
    wy: number,
    wz: number,
    opts: {
      gain?: number;
      wet?: number;
      rate?: number;
      offset?: number;
      duration?: number;
      delay?: number;
      lowpassHz?: number;
      refDistance?: number;
      maxDistance?: number;
      rolloff?: number;
      trackPreview?: boolean;
    } = {}
  ): SpatialCueHandle | null {
    if (!this.ctx || !this.dryBus || !this.wetBus || !buf) return null;
    const now = this.ctx.currentTime + (opts.delay ?? 0);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1.0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.lowpassHz ?? 4800, now);

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = opts.refDistance ?? 3.8;
    panner.maxDistance = opts.maxDistance ?? 42.0;
    panner.rolloffFactor = opts.rolloff ?? 1.25;
    panner.positionX.setValueAtTime(wx, now);
    panner.positionY.setValueAtTime(wy, now);
    panner.positionZ.setValueAtTime(wz, now);

    const envGain = this.ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(1.0, now + 0.035);

    const drySend = this.ctx.createGain();
    const wetSend = this.ctx.createGain();
    drySend.gain.value = opts.gain ?? 0.44;
    wetSend.gain.value = opts.wet ?? 0.16;

    if (opts.duration !== undefined) {
      const endAt = now + opts.duration;
      const fadeStart = Math.max(now + 0.04, endAt - 0.14);
      envGain.gain.setValueAtTime(1.0, fadeStart);
      envGain.gain.linearRampToValueAtTime(0.0001, endAt);
    }

    src.connect(filter);
    filter.connect(panner);
    panner.connect(envGain);
    envGain.connect(drySend);
    envGain.connect(wetSend);
    drySend.connect(this.dryBus);
    wetSend.connect(this.wetBus);

    if (opts.duration !== undefined) {
      src.start(now, opts.offset ?? 0, opts.duration);
    } else if (opts.offset !== undefined) {
      src.start(now, opts.offset);
    } else {
      src.start(now);
    }

    if (opts.trackPreview) {
      this.previewNodes.push(src);
    }

    let stopped = false;
    const ctxRef = this.ctx;
    return {
      stopFast: () => {
        if (stopped) return;
        stopped = true;
        try {
          const tNow = ctxRef.currentTime;
          envGain.gain.cancelScheduledValues(tNow);
          envGain.gain.setValueAtTime(Math.max(0.0001, envGain.gain.value), tNow);
          envGain.gain.linearRampToValueAtTime(0.0001, tNow + 0.10);
          src.stop(tNow + 0.12);
        } catch {
          // Ignore
        }
      },
      setOccluded: (occluded: boolean) => {
        if (stopped) return;
        const targetHz = occluded ? 1450 : 4800;
        filter.frequency.setTargetAtTime(targetHz, ctxRef.currentTime, 0.08);
      },
    };
  }

  private pickPresenceCueSpec(
    kind: PresenceSoundKind,
    overrideVariant?: string
  ): {
    buf: AudioBuffer | undefined;
    gain: number;
    wet: number;
    rate: number;
    offset: number;
    duration?: number;
  } {
    const pickRandomFile = (catId: SoundCategoryId, varId: string): AudioBuffer | undefined => {
      const cat = SOUND_CATALOG.find((c) => c.id === catId);
      const v = cat?.variants.find((x) => x.id === varId) ?? cat?.variants[0];
      if (!v || v.files.length === 0) return undefined;
      const f = v.files[Math.floor(Math.random() * v.files.length)];
      return this.buffers.get(f);
    };

    if (kind === 'corner_whisper') {
      const vId = overrideVariant ?? this.selections.presence_whisper;
      const buf = pickRandomFile('presence_whisper', vId);
      const longClip = buf && buf.duration > 4.6;
      // Clean whisper only: natural pitch (~0.98..1.02) & gentle hall reverb max, zero distortion!
      const alreadyHasReverb = vId === 'pw_clean_reverb';
      return {
        buf,
        gain: 0.52,
        wet: alreadyHasReverb ? 0.10 : 0.24,
        rate: 0.98 + Math.random() * 0.04,
        offset: longClip ? Math.random() * Math.max(0, buf.duration - 3.6) : 0,
        duration: longClip ? 2.9 : undefined,
      };
    }

    if (kind === 'behind_breath') {
      const vId = overrideVariant ?? this.selections.presence_breath;
      const buf = pickRandomFile('presence_breath', vId);
      const longClip = buf && buf.duration > 3.6;
      return {
        buf,
        gain: 0.44,
        wet: 0.16,
        rate: 0.97 + Math.random() * 0.05,
        offset: longClip ? Math.random() * Math.max(0, buf.duration - 2.4) : 0,
        duration: longClip ? 2.1 : undefined,
      };
    }

    if (kind === 'stalker_step') {
      const vId = overrideVariant ?? this.selections.presence_steps;
      const buf = pickRandomFile('presence_steps', vId);
      return {
        buf,
        gain: 0.44,
        wet: 0.20,
        rate: 0.90 + Math.random() * 0.12,
        offset: 0,
      };
    }

    if (kind === 'corner_rustle') {
      const picks = [
        'audio/page_turn_real.wav',
        'audio/paper_rustle_real.mp3',
        'audio/book_open.ogg',
        'audio/presence_floor_creak1.wav',
      ];
      const buf = this.buffers.get(picks[Math.floor(Math.random() * picks.length)]);
      return {
        buf,
        gain: 0.42,
        wet: 0.18,
        rate: 0.94 + Math.random() * 0.10,
        offset: 0,
        duration: 1.55,
      };
    }

    // 'corner_retreat'
    const vId = overrideVariant ?? this.selections.presence_retreat;
    const buf = pickRandomFile('presence_retreat', vId);
    return {
      buf,
      gain: 0.44,
      wet: 0.18,
      rate: 0.96 + Math.random() * 0.08,
      offset: 0,
      duration: buf && buf.duration > 1.7 ? 1.4 : undefined,
    };
  }

  /** Load a rare record on demand rather than decoding minutes of music on every
   * startup. Each client starts at the room event's elapsed time. */
  public async playRecordPlayer(track: string, wx: number, wy: number, wz: number, age: number): Promise<SpatialCueHandle | null> {
    if (!this.ctx || !this.dryBus || !this.wetBus || !/^audio\/record-player\/[a-z0-9-]+\.mp3$/.test(track)) return null;
    const ctx = this.ctx;
    const started = performance.now();
    try {
      const response = await fetch(track);
      if (!response.ok) return null;
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (!Number.isFinite(buffer.duration) || buffer.duration <= 0) return null;
      const now = ctx.currentTime;
      const source = ctx.createBufferSource(); source.buffer = buffer; source.loop = true;
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 3200;
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF'; panner.distanceModel = 'inverse';
      panner.refDistance = 5; panner.maxDistance = 75; panner.rolloffFactor = 0.8;
      panner.positionX.setValueAtTime(wx, now); panner.positionY.setValueAtTime(wy, now); panner.positionZ.setValueAtTime(wz, now);
      const gain = ctx.createGain(); gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.72, now + 0.4);
      source.connect(filter); filter.connect(panner); panner.connect(gain); gain.connect(this.dryBus);
      source.start(now, (Math.max(0, age) + (performance.now() - started) / 1000) % buffer.duration);
      let stopped = false;
      return {
        stopFast: () => {
          if (stopped) return;
          stopped = true;
          try {
            const t = ctx.currentTime;
            gain.gain.cancelScheduledValues(t);
            gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), t);
            gain.gain.linearRampToValueAtTime(0.0001, t + 0.2);
            source.stop(t + 0.22);
          } catch { /* It may already have stopped. */ }
        },
        setOccluded: blocked => {
          if (!stopped) filter.frequency.setTargetAtTime(blocked ? 900 : 3200, ctx.currentTime, 0.1);
        },
      };
    } catch { return null; }
  }

  /**
   * Plays an eerie spatialized 3D sound anchored at exact world coordinates `(wx, wy, wz)`.
   */
  public playSpatialPresenceCue(
    kind: PresenceSoundKind,
    wx: number,
    wy: number,
    wz: number,
    occluded = true
  ): SpatialCueHandle | null {
    const { buf, gain, wet, rate, offset, duration } = this.pickPresenceCueSpec(kind);
    return this.playWorld3DBuffer(buf, wx, wy, wz, {
      gain,
      wet,
      rate,
      offset,
      duration,
      lowpassHz: occluded ? 1750 : 4600,
      refDistance: 3.4,
      maxDistance: 34.0,
      rolloff: 1.25,
    });
  }

  /**
   * Plays 3D-positioned footsteps & parkour sounds for remote Co-op teammates!
   */
  public playRemotePlayerAction3D(
    kind: RemotePlayerSoundKind,
    surface: SurfaceMaterial,
    wx: number,
    wy: number,
    wz: number,
    occluded = false
  ): void {
    this.stepCursor++;
    const lpHz = occluded ? 1350 : 4600;

    if (kind === 'step_walk' || kind === 'step_sprint') {
      const buf = this.pickSurfaceStepBuffer(surface);
      this.playWorld3DBuffer(buf, wx, wy, wz, {
        gain: kind === 'step_sprint' ? 0.46 : 0.30,
        wet: surface === 'concrete' || surface === 'stone' ? 0.22 : 0.14,
        rate: (kind === 'step_sprint' ? 1.07 : 0.98) + (Math.random() - 0.5) * 0.06,
        lowpassHz: lpHz,
        refDistance: 2.8,
        maxDistance: 36.0,
      });
      return;
    }

    if (kind === 'springboard') {
      const spec = this.springboardSoundSpec(surface, this.selections.springboard);
      this.playWorld3DBuffer(this.buffers.get(spec.step), wx, wy, wz, {
        gain: 0.33, wet: 0.12, rate: 1.06, duration: 0.5, lowpassHz: lpHz,
      });
      this.playWorld3DBuffer(this.buffers.get(spec.accent), wx, wy, wz, {
        gain: spec.gain, wet: 0.08, rate: spec.rate, duration: spec.duration,
        delay: spec.delay, lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'springboard_forward') {
      const spec = this.springboardForwardSoundSpec(surface, this.selections.springboard_forward);
      this.playWorld3DBuffer(this.buffers.get(spec.step), wx, wy, wz, {
        gain: 0.36, wet: 0.12, rate: 1.08, duration: 0.45, lowpassHz: lpHz,
      });
      this.playWorld3DBuffer(this.buffers.get(spec.push), wx, wy, wz, {
        gain: spec.pushGain, wet: 0.08, rate: spec.pushRate, duration: spec.pushDuration,
        delay: 0.012, lowpassHz: lpHz,
      });
      this.playWorld3DBuffer(this.buffers.get(spec.rush), wx, wy, wz, {
        gain: spec.rushGain, wet: 0.10, rate: spec.rushRate, duration: spec.rushDuration,
        delay: spec.rushDelay, lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'jump') {
      this.playWorld3DBuffer(this.buffers.get('audio/soft_med_0.ogg'), wx, wy, wz, {
        gain: 0.36,
        wet: 0.14,
        rate: 1.04,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'land') {
      const buf = this.pickSurfaceStepBuffer(surface);
      this.playWorld3DBuffer(buf, wx, wy, wz, {
        gain: 0.48,
        wet: 0.20,
        rate: 0.92,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'roll') {
      const spec = this.rollSoundSpec(surface, this.selections.roll);
      this.playWorld3DBuffer(this.buffers.get(spec.impact), wx, wy, wz, {
        gain: spec.impactGain,
        wet: 0.16,
        rate: spec.impactRate,
        duration: 0.42,
        lowpassHz: lpHz,
      });
      this.playWorld3DBuffer(this.buffers.get(spec.tuck), wx, wy, wz, {
        gain: spec.tuckGain,
        wet: 0.10,
        rate: spec.tuckRate,
        duration: spec.tuckDuration,
        delay: 0.04,
        lowpassHz: lpHz,
      });
      this.playWorld3DBuffer(this.buffers.get(spec.cloth), wx, wy, wz, {
        gain: spec.clothGain,
        wet: 0.08,
        rate: spec.clothRate,
        duration: spec.clothDuration,
        delay: 0.11,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'slide') {
      this.playWorld3DBuffer(this.buffers.get('audio/slide_sole_drag1.wav'), wx, wy, wz, {
        gain: 0.42,
        wet: 0.14,
        duration: 0.68,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'wallrun') {
      this.playWorld3DBuffer(this.buffers.get('audio/wood_med_0.ogg'), wx, wy, wz, {
        gain: 0.38,
        wet: 0.16,
        rate: 1.02 + Math.random() * 0.08,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'mantle') {
      this.playWorld3DBuffer(this.buffers.get('audio/cloth_2.ogg'), wx, wy, wz, {
        gain: 0.34,
        wet: 0.12,
        lowpassHz: lpHz,
      });
      return;
    }

    if (kind === 'flashlight') {
      this.playWorld3DBuffer(this.buffers.get('audio/flash_glair.wav'), wx, wy, wz, {
        gain: 0.42,
        wet: 0.08,
        lowpassHz: lpHz,
      });
    }
  }

  private playBufferOneShot(
    buf: AudioBuffer | undefined,
    opts: {
      gain?: number;
      wet?: number;
      rate?: number;
      offset?: number;
      duration?: number;
      delay?: number;
      pan?: number;
      lowpassHz?: number;
      trackPreview?: boolean;
    } = {}
  ): void {
    if (!this.ctx || !this.dryBus || !this.wetBus || !buf) return;
    const now = this.ctx.currentTime + (opts.delay ?? 0);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1.0;

    let lastNode: AudioNode = src;
    if (opts.lowpassHz !== undefined) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpassHz;
      lastNode.connect(lp);
      lastNode = lp;
    }

    if (opts.pan !== undefined && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, opts.pan));
      lastNode.connect(panner);
      lastNode = panner;
    }

    const drySend = this.ctx.createGain();
    const wetSend = this.ctx.createGain();
    drySend.gain.value = opts.gain ?? 0.45;
    wetSend.gain.value = opts.wet ?? 0.14;

    if (opts.duration !== undefined) {
      const endAt = now + opts.duration;
      const fadeStart = Math.max(now, endAt - 0.06);
      drySend.gain.setValueAtTime(drySend.gain.value, fadeStart);
      drySend.gain.linearRampToValueAtTime(0.0001, endAt);
      wetSend.gain.setValueAtTime(wetSend.gain.value, fadeStart);
      wetSend.gain.linearRampToValueAtTime(0.0001, endAt);
    }

    lastNode.connect(drySend);
    lastNode.connect(wetSend);
    drySend.connect(this.dryBus);
    wetSend.connect(this.wetBus);

    if (opts.duration !== undefined) {
      src.start(now, opts.offset ?? 0, opts.duration);
    } else if (opts.offset !== undefined) {
      src.start(now, opts.offset);
    } else {
      src.start(now);
    }

    if (opts.trackPreview) {
      this.previewNodes.push(src);
    }
  }

  public update(
    dt: number,
    nearestLampDist: number,
    freefallSpeed: number,
    desolationBlend = 0
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const db = Math.max(0, Math.min(1, desolationBlend));

    const worldMix = this.worldAmbientMixGain;
    if (!this.previewLoopId) {
      if (this.ambientBus) {
        const targetAmb = (now < this.duckUntilTime ? 0.03 : 0.42 * (1.0 - db * 0.92)) * worldMix;
        this.ambientBus.gain.setTargetAtTime(targetAmb, now, 0.14);
      }
      if (this.desolationAmbientBus) {
        const targetDesol = (now < this.duckUntilTime ? 0.02 : 0.45 * db) * worldMix;
        this.desolationAmbientBus.gain.setTargetAtTime(targetDesol, now, 0.14);
      }
      if (this.wakeupRoomBus) {
        this.wakeupRoomBus.gain.setTargetAtTime(this.wakeupRoomMixGain * 0.44, now, 0.12);
      }
    }

    const dreadSel = this.selections.presence_dread;
    if (dreadSel === 'pd_silent' || now < this.duckUntilTime || worldMix < 0.06) {
      if (this.dreadLoopGain) {
        this.dreadLoopGain.gain.setTargetAtTime(0.0, now, 0.08);
      }
    } else if (dreadSel === 'pd_real_heartbeat') {
      if (this.dreadLoopGain) {
        this.dreadLoopGain.gain.setTargetAtTime(0.0, now, 0.12);
      }
      if (this.presenceTension > 0.42) {
        this.heartbeatTimer -= dt;
        if (this.heartbeatTimer <= 0) {
          this.heartbeatTimer = 1.02 - this.presenceTension * 0.22;
          const hbBuf =
            this.buffers.get('audio/pres_heart_scp.ogg') ??
            this.buffers.get('audio/presence_heartbeat.wav');
          this.playBufferOneShot(hbBuf, {
            gain: (this.presenceTension - 0.36) * 0.36 * worldMix,
            wet: 0.05,
            rate: 0.92,
            lowpassHz: 320,
          });
        }
      }
    } else {
      if (!this.dreadLoopSource) {
        this.refreshDreadLoopSource();
      }
      if (this.dreadLoopGain) {
        const targetDread = Math.max(0, this.presenceTension - 0.18) * 0.45 * worldMix;
        this.dreadLoopGain.gain.setTargetAtTime(targetDread, now, 0.18);
      }
    }

    if (this.lampHumGain) {
      if (!this.lampHumSource) {
        this.refreshLampHumSource();
      }
      const proximity = Math.max(0, 1 - nearestLampDist / 6.5);
      this.lampHumGain.gain.setTargetAtTime(proximity * proximity * 0.045 * worldMix, now, 0.12);
    }

    if (this.windBusGain) {
      const windFactor = Math.min(1, Math.max(0, (freefallSpeed - 8.5) / 15.0));
      this.windBusGain.gain.setTargetAtTime(windFactor * 0.72 * worldMix, now, 0.1);
    }

    // Completely suppress extraneous world creaks & whispers while inside the closed Soviet Wakeup Room!
    if (now >= this.duckUntilTime && worldMix > 0.12) {
      this.envCreakTimer -= dt;
      if (this.envCreakTimer <= 0) {
        this.envCreakTimer = 8.5 + Math.random() * 12.5;
        this.triggerEnvironmentCreak(this.selections.env_creak, false);
      }

      this.envWhisperTimer -= dt;
      if (this.envWhisperTimer <= 0) {
        this.envWhisperTimer = 12.0 + Math.random() * 16.0;
        this.triggerEnvironmentWhisper(this.selections.env_whisper, false);
      }
    }
  }

  /**
   * Triggers a shelf creak anchored in real 3D world coordinates around the player!
   */
  private triggerEnvironmentCreak(variantId: string, isPreview: boolean): void {
    const [wx, wy, wz] = isPreview
      ? [this.listenerX - this.listenerFwdZ * 3.0, this.listenerY, this.listenerZ + this.listenerFwdX * 3.0]
      : this.sampleRandomWorld3DPoint(6.0, 14.5);

    const gain = isPreview ? 0.58 : 0.34;
    const wet = 0.20;

    if (variantId === 'creak_heavy_tree') {
      const buf = this.buffers.get('audio/env_tree_creak.ogg');
      const offset = buf ? Math.random() * Math.max(0, buf.duration - 3.2) : 0;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain, wet, offset, duration: 2.6, rate: 0.92, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain, wet, offset, duration: 2.6, rate: 0.92 });
      }
    } else if (variantId === 'creak_archive_door') {
      const pool = ['audio/presence_floor_creak1.wav', 'audio/presence_floor_creak2.wav'];
      const buf = this.buffers.get(pool[Math.floor(Math.random() * pool.length)]);
      const rate = 0.9 + Math.random() * 0.14;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain: gain * 0.92, wet, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain: gain * 0.92, wet, rate });
      }
    } else {
      const pool = ['audio/env_creak_1.ogg', 'audio/env_creak_2.ogg', 'audio/env_creak_3.ogg'];
      const buf = this.buffers.get(pool[Math.floor(Math.random() * pool.length)]);
      const rate = 0.84 + Math.random() * 0.2;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain, wet, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain, wet, rate });
      }
    }
  }

  /**
   * Triggers a page rustle / book movement anchored in real 3D world coordinates around the player!
   * Turning the player's head toward the rustle centers it naturally in 3D HRTF space.
   */
  private triggerEnvironmentWhisper(variantId: string, isPreview: boolean): void {
    const [wx, wy, wz] = this.sampleRandomWorld3DPoint(5.2, 12.5);
    const gain = isPreview ? 0.62 : 0.36;
    const wet = 0.18;

    if (variantId === 'books_tactile') {
      const pool = [
        'audio/book_open.ogg',
        'audio/book_close.ogg',
        'audio/book_place_1.ogg',
        'audio/book_place_2.ogg',
      ];
      const buf = this.buffers.get(pool[Math.floor(Math.random() * pool.length)]);
      const rate = 0.92 + Math.random() * 0.14;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain, wet, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain, wet, rate });
      }
    } else if (variantId === 'paper_soft') {
      const pool = ['audio/paper_rustle_real.mp3', 'audio/page_turn_real.wav', 'audio/env_note_rustle.wav'];
      const buf = this.buffers.get(pool[isPreview ? 0 : Math.floor(Math.random() * pool.length)]);
      const rate = 0.95 + Math.random() * 0.1;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain, wet, duration: 1.5, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain, wet, duration: 1.5, rate });
      }
    } else if (variantId === 'whisper_organic') {
      const buf = this.buffers.get('audio/pw_clean_reverb_1.ogg');
      const rate = 0.98 + Math.random() * 0.04;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain: gain * 0.9, wet: 0.12, duration: 2.6, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, {
          gain: gain * 0.9,
          wet: 0.12,
          duration: 2.6,
          rate,
          lowpassHz: 2600,
        });
      }
    } else {
      // 'pages_clean'
      const pool = [
        'audio/page_turn_real.wav',
        'audio/env_book_flip1.ogg',
        'audio/env_book_flip2.ogg',
        'audio/env_book_flip3.ogg',
        'audio/env_note_rustle.wav',
      ];
      const buf = this.buffers.get(pool[isPreview ? 0 : Math.floor(Math.random() * pool.length)]);
      const rate = 0.94 + Math.random() * 0.12;
      if (isPreview) {
        this.playBufferOneShot(buf, { gain, wet, rate, trackPreview: true });
      } else {
        this.playWorld3DBuffer(buf, wx, wy, wz, { gain, wet, rate });
      }
    }
  }

  private pickSurfaceStepBuffer(surface: SurfaceMaterial, overrideVariant?: string): AudioBuffer | undefined {
    if (surface === 'sand') {
      const files = [
        'audio/sand_walk_1.ogg',
        'audio/sand_walk_2.ogg',
        'audio/sand_walk_3.ogg',
        'audio/sand_walk_4.ogg',
      ];
      return (
        this.buffers.get(files[this.stepCursor % files.length]) ??
        this.buffers.get('audio/step_conc_k0.ogg')
      );
    }

    if (surface === 'concrete') {
      const files = [
        'audio/conc_walk_1.ogg',
        'audio/conc_walk_2.ogg',
        'audio/conc_walk_3.ogg',
        'audio/conc_walk_4.ogg',
      ];
      return (
        this.buffers.get(files[this.stepCursor % files.length]) ??
        this.buffers.get('audio/step_conc_k0.ogg')
      );
    }

    if (surface === 'stone') {
      const v = overrideVariant ?? this.selections.walk_stone;
      let files: string[];
      if (v === 'stone_heavy_wav') {
        files = [
          'audio/step_conc_w1.wav',
          'audio/step_conc_w2.wav',
          'audio/step_conc_w3.wav',
          'audio/step_conc_w4.wav',
        ];
      } else if (v === 'stone_kenney') {
        files = [
          'audio/step_conc_k0.ogg',
          'audio/step_conc_k1.ogg',
          'audio/step_conc_k2.ogg',
          'audio/step_conc_k3.ogg',
        ];
      } else {
        files = [
          'audio/step_stone_fL1.ogg',
          'audio/step_stone_fR1.ogg',
          'audio/step_stone_fL2.ogg',
          'audio/step_stone_fR2.ogg',
        ];
      }
      return this.buffers.get(files[this.stepCursor % files.length]);
    }

    // 'wood'
    const v = overrideVariant ?? this.selections.walk_wood;
    if (v === 'wood_survive' && this.woodSurviveSlices.length > 0) {
      return this.woodSurviveSlices[this.stepCursor % this.woodSurviveSlices.length];
    }
    const files =
      v === 'wood_rpg'
        ? [
            'audio/step_rpg_0.ogg',
            'audio/step_rpg_1.ogg',
            'audio/step_rpg_2.ogg',
            'audio/step_rpg_3.ogg',
          ]
        : [
            'audio/step_wood_k0.ogg',
            'audio/step_wood_k1.ogg',
            'audio/step_wood_k2.ogg',
            'audio/step_wood_k3.ogg',
            'audio/step_wood_k4.ogg',
          ];
    return this.buffers.get(files[this.stepCursor % files.length]);
  }

  public playFootstep(
    surface: SurfaceMaterial,
    sprinting: boolean,
    overrideVariant?: string,
    isPreview = false
  ): void {
    this.footLeft = !this.footLeft;
    this.stepCursor++;
    if (surface === 'water') {
      this.playWaterSplash(sprinting ? 0.56 : 0.34, true);
      return;
    }
    const rate =
      (this.footLeft ? 0.96 : 1.03) * (sprinting ? 1.08 : 0.98) + (Math.random() - 0.5) * 0.04;
    const gain = (sprinting ? 0.44 : 0.28) * (isPreview ? 1.35 : 1.0);
    const wet = surface === 'stone' || surface === 'concrete' ? 0.20 : surface === 'sand' ? 0.15 : 0.12;

    const buf = this.pickSurfaceStepBuffer(surface, overrideVariant);
    const boost = surface === 'wood' && (overrideVariant ?? this.selections.walk_wood) === 'wood_survive' ? 1.15 : 1.0;
    this.playBufferOneShot(buf, { gain: gain * boost, wet, rate, trackPreview: isPreview });
  }

  /** Plays a short water splash (shallow wading footstep or full dive/exit plunge). */
  public playWaterSplash(intensity = 0.85, shallowStep = false): void {
    if (!this.ctx || !this.dryBus || !this.waterNoiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = shallowStep ? 0.22 : 0.58;
    const src = this.ctx.createBufferSource();
    src.buffer = this.waterNoiseBuffer;
    src.playbackRate.value = (shallowStep ? 1.35 : 0.85) + Math.random() * 0.28;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(shallowStep ? 1450 : 920, now);
    bp.frequency.exponentialRampToValueAtTime(shallowStep ? 540 : 280, now + dur);
    bp.Q.value = shallowStep ? 1.1 : 0.65;

    const env = this.ctx.createGain();
    const peak = Math.min(0.65, 0.36 * intensity);
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(peak, now + (shallowStep ? 0.015 : 0.035));
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bp);
    bp.connect(env);
    env.connect(this.dryBus);
    if (this.wetBus) {
      const wetSend = this.ctx.createGain();
      wetSend.gain.value = 0.38;
      env.connect(wetSend);
      wetSend.connect(this.wetBus);
    }
    src.start(now, Math.random() * 1.4, dur + 0.04);
  }

  /** Soft breaststroke / treading water audio cue while swimming. */
  public playSwimStroke(): void {
    if (!this.ctx || !this.dryBus || !this.waterNoiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = 0.42;
    const src = this.ctx.createBufferSource();
    src.buffer = this.waterNoiseBuffer;
    src.playbackRate.value = 0.72 + Math.random() * 0.16;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(680, now + 0.16);
    lp.frequency.exponentialRampToValueAtTime(240, now + dur);
    lp.Q.value = 1.2;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.10);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(lp);
    lp.connect(env);
    env.connect(this.dryBus);
    src.start(now, Math.random() * 1.4, dur + 0.04);
  }

  /** Smoothly engages muffled underwater low-pass filtering when player head is submerged. */
  public setUnderwaterState(underwater: boolean): void {
    if (this.isUnderwater === underwater) return;
    this.isUnderwater = underwater;
    if (!this.ctx || !this.underwaterFilter) return;
    const now = this.ctx.currentTime;
    this.underwaterFilter.frequency.cancelScheduledValues(now);
    this.underwaterFilter.frequency.setTargetAtTime(underwater ? 480 : 22000, now, 0.07);
  }

  /** Sets continuous waterfall ambient rumble based on proximity (0 = silent, 1 = right beside falls). */
  public setWaterfallProximity(proximity01: number): void {
    if (!this.ctx || !this.waterfallBusGain) return;
    const target = Math.max(0, Math.min(1, proximity01)) * 0.28 * this.worldAmbientMixGain;
    this.waterfallBusGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.14);
  }

  /**
   * Characteristic vacuum pop + CRT television collapse snap for the "Recursion" anomaly:
   * rapid vacuum implosion sub-thump + falling CRT horizontal-scanline whine + crisp air snap!
   */
  public playRecursionCollapse(): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;

    // 1. Vacuum implosion pop ("chpok" - tight descending pressure thump 195Hz -> 36Hz)
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(195, now);
    subOsc.frequency.exponentialRampToValueAtTime(52, now + 0.055);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.24);
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.68, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    subOsc.connect(subGain);
    subGain.connect(this.dryBus);
    if (this.wetBus) {
      const wetSub = this.ctx.createGain();
      wetSub.gain.value = 0.42;
      subGain.connect(wetSub);
      wetSub.connect(this.wetBus);
    }
    subOsc.start(now);
    subOsc.stop(now + 0.28);

    // 2. CRT flyback / horizontal collapse whistle (5.4kHz -> 240Hz rapid downward zip)
    const crtOsc = this.ctx.createOscillator();
    crtOsc.type = 'triangle';
    crtOsc.frequency.setValueAtTime(5400, now);
    crtOsc.frequency.exponentialRampToValueAtTime(820, now + 0.09);
    crtOsc.frequency.exponentialRampToValueAtTime(210, now + 0.22);
    const crtGain = this.ctx.createGain();
    crtGain.gain.setValueAtTime(0.001, now);
    crtGain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    crtGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    crtOsc.connect(crtGain);
    crtGain.connect(this.dryBus);
    crtOsc.start(now);
    crtOsc.stop(now + 0.26);

    // 3. Crisp vacuum air-snap transient
    if (this.waterNoiseBuffer) {
      const snapSrc = this.ctx.createBufferSource();
      snapSrc.buffer = this.waterNoiseBuffer;
      snapSrc.playbackRate.value = 2.4;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2600, now);
      hp.frequency.exponentialRampToValueAtTime(420, now + 0.09);
      hp.Q.value = 1.6;
      const snapGain = this.ctx.createGain();
      snapGain.gain.setValueAtTime(0.45, now);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
      snapSrc.connect(hp);
      hp.connect(snapGain);
      snapGain.connect(this.dryBus);
      snapSrc.start(now, 0.2, 0.12);
    }
  }

  public playWallStep(verticalPush: boolean, overrideVariant?: string, isPreview = false): void {
    this.footLeft = !this.footLeft;
    this.stepCursor++;
    const mult = isPreview ? 1.25 : 1.0;

    if (verticalPush) {
      const v = overrideVariant ?? this.selections.wallrun_vert;
      if (v === 'vwall_med') {
        const files = ['audio/wood_med_0.ogg', 'audio/wood_med_1.ogg', 'audio/wood_med_2.ogg'];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.42 * mult,
          wet: 0.14,
          rate: 0.94 + Math.random() * 0.08,
          trackPreview: isPreview,
        });
      } else if (v === 'vwall_heavy') {
        const files = ['audio/wood_heavy_0.ogg', 'audio/wood_heavy_1.ogg'];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.44 * mult,
          wet: 0.15,
          rate: 0.92 + Math.random() * 0.08,
          trackPreview: isPreview,
        });
      } else {
        const files = ['audio/wood_plank_0.ogg', 'audio/wood_plank_1.ogg', 'audio/wood_plank_2.ogg'];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.4 * mult,
          wet: 0.14,
          rate: 1.04 + Math.random() * 0.08,
          duration: 0.28,
          trackPreview: isPreview,
        });
        this.playBufferOneShot(this.buffers.get('audio/cloth_2.ogg'), {
          gain: 0.14 * mult,
          wet: 0.04,
          rate: 1.15,
          trackPreview: isPreview,
        });
      }
    } else {
      const v = overrideVariant ?? this.selections.wallrun_horiz;
      if (v === 'hwall_muffled') {
        const files = ['audio/step_carpet_0.ogg', 'audio/step_carpet_1.ogg', 'audio/step_wood_k2.ogg'];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.42 * mult,
          wet: 0.11,
          rate: 1.05 + Math.random() * 0.08,
          trackPreview: isPreview,
        });
      } else if (v === 'hwall_rpg') {
        const files = ['audio/step_rpg_0.ogg', 'audio/step_rpg_2.ogg'];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.38 * mult,
          wet: 0.12,
          rate: 1.08 + Math.random() * 0.08,
          trackPreview: isPreview,
        });
        this.playBufferOneShot(this.buffers.get('audio/cloth_2.ogg'), {
          gain: 0.11 * mult,
          wet: 0.04,
          rate: 1.25,
          trackPreview: isPreview,
        });
      } else {
        const files = [
          'audio/wood_light_0.ogg',
          'audio/wood_light_1.ogg',
          'audio/wood_light_2.ogg',
          'audio/step_wood_k0.ogg',
        ];
        this.playBufferOneShot(this.buffers.get(files[this.stepCursor % files.length]), {
          gain: 0.36 * mult,
          wet: 0.12,
          rate: 1.06 + Math.random() * 0.08,
          trackPreview: isPreview,
        });
      }
    }
  }

  private springboardSoundSpec(surface: SurfaceMaterial, variant: string): {
    step: string; accent: string; gain: number; rate: number; duration: number; delay: number;
  } {
    const step = surface === 'wood' ? 'audio/wood_light_0.ogg'
      : surface === 'concrete' ? 'audio/step_conc_k0.ogg'
      : surface === 'sand' ? 'audio/sand_walk_1.ogg' : 'audio/step_stone_fL1.ogg';
    if (variant === 'spring_cloth') return { step, accent: 'audio/cloth_2.ogg', gain: 0.28, rate: 1.08, duration: 0.45, delay: 0.015 };
    if (variant === 'spring_air') return { step, accent: 'audio/swing_air.ogg', gain: 0.28, rate: 1.15, duration: 0.38, delay: 0.025 };
    return { step, accent: 'audio/soft_med_0.ogg', gain: 0.36, rate: 1.05, duration: 0.38, delay: 0.015 };
  }

  /** Matches the three audition mixes; the initial step changes with material. */
  public playSpringboard(surface: SurfaceMaterial, overrideVariant?: string, isPreview = false): void {
    const spec = this.springboardSoundSpec(surface, overrideVariant ?? this.selections.springboard);
    this.playBufferOneShot(this.buffers.get(spec.step), {
      gain: 0.33, wet: 0.12, rate: 1.06, duration: 0.5, trackPreview: isPreview,
    });
    this.playBufferOneShot(this.buffers.get(spec.accent), {
      gain: spec.gain, wet: 0.08, rate: spec.rate, duration: spec.duration,
      delay: spec.delay, trackPreview: isPreview,
    });
  }

  private springboardForwardSoundSpec(surface: SurfaceMaterial, variant: string): {
    step: string;
    push: string;
    pushGain: number;
    pushRate: number;
    pushDuration: number;
    rush: string;
    rushGain: number;
    rushRate: number;
    rushDuration: number;
    rushDelay: number;
  } {
    const step = surface === 'wood' ? 'audio/wood_light_0.ogg'
      : surface === 'concrete' ? 'audio/step_conc_k0.ogg'
      : surface === 'sand' ? 'audio/sand_walk_1.ogg' : 'audio/step_stone_fL1.ogg';
    if (variant === 'fwd_cloth_dash') {
      return {
        step,
        push: 'audio/soft_med_1.ogg',
        pushGain: 0.34,
        pushRate: 1.12,
        pushDuration: 0.35,
        rush: 'audio/cloth_long.ogg',
        rushGain: 0.30,
        rushRate: 1.16,
        rushDuration: 0.48,
        rushDelay: 0.025,
      };
    }
    if (variant === 'fwd_heavy_lunge') {
      return {
        step,
        push: 'audio/soft_heavy_0.ogg',
        pushGain: 0.38,
        pushRate: 1.04,
        pushDuration: 0.36,
        rush: 'audio/slide_air_whoosh.wav',
        rushGain: 0.30,
        rushRate: 1.22,
        rushDuration: 0.52,
        rushDelay: 0.03,
      };
    }
    return {
      step,
      push: 'audio/mantle_grip_leather1.ogg',
      pushGain: 0.34,
      pushRate: 1.08,
      pushDuration: 0.36,
      rush: 'audio/swing_air.ogg',
      rushGain: 0.36,
      rushRate: 1.06,
      rushDuration: 0.44,
      rushDelay: 0.02,
    };
  }

  public playSpringboardForward(surface: SurfaceMaterial, overrideVariant?: string, isPreview = false): void {
    const spec = this.springboardForwardSoundSpec(surface, overrideVariant ?? this.selections.springboard_forward);
    const mult = isPreview ? 1.18 : 1.0;
    this.playBufferOneShot(this.buffers.get(spec.step), {
      gain: 0.36 * mult, wet: 0.12, rate: 1.08, duration: 0.45, trackPreview: isPreview,
    });
    this.playBufferOneShot(this.buffers.get(spec.push), {
      gain: spec.pushGain * mult, wet: 0.08, rate: spec.pushRate, duration: spec.pushDuration,
      delay: 0.012, trackPreview: isPreview,
    });
    this.playBufferOneShot(this.buffers.get(spec.rush), {
      gain: spec.rushGain * mult, wet: 0.10, rate: spec.rushRate, duration: spec.rushDuration,
      delay: spec.rushDelay, trackPreview: isPreview,
    });
  }

  private rollSoundSpec(surface: SurfaceMaterial, variant: string): {
    impact: string;
    impactGain: number;
    impactRate: number;
    tuck: string;
    tuckGain: number;
    tuckRate: number;
    tuckDuration: number;
    cloth: string;
    clothGain: number;
    clothRate: number;
    clothDuration: number;
  } {
    const surfaceHit = surface === 'wood' ? 'audio/wood_med_0.ogg'
      : surface === 'concrete' ? 'audio/step_conc_k0.ogg'
      : surface === 'sand' ? 'audio/sand_walk_1.ogg' : 'audio/step_stone_fL1.ogg';
    if (variant === 'roll_soft_tumble') {
      return {
        impact: 'audio/soft_med_0.ogg',
        impactGain: 0.42,
        impactRate: 0.94,
        tuck: 'audio/cloth_2.ogg',
        tuckGain: 0.36,
        tuckRate: 0.98,
        tuckDuration: 0.45,
        cloth: 'audio/slide_rush_cloth.wav',
        clothGain: 0.32,
        clothRate: 1.05,
        clothDuration: 0.56,
      };
    }
    if (variant === 'roll_heavy_shoulder') {
      return {
        impact: 'audio/imp_body.ogg',
        impactGain: 0.44,
        impactRate: 0.96,
        tuck: 'audio/cloth_belt.ogg',
        tuckGain: 0.38,
        tuckRate: 0.95,
        tuckDuration: 0.48,
        cloth: 'audio/cloth_1.ogg',
        clothGain: 0.34,
        clothRate: 0.92,
        clothDuration: 0.54,
      };
    }
    return {
      impact: surfaceHit,
      impactGain: 0.38,
      impactRate: 0.92,
      tuck: 'audio/mantle_drop_leather.ogg',
      tuckGain: 0.36,
      tuckRate: 0.96,
      tuckDuration: 0.42,
      cloth: 'audio/cloth_long.ogg',
      clothGain: 0.36,
      clothRate: 1.04,
      clothDuration: 0.58,
    };
  }

  public playRoll(surface: SurfaceMaterial, overrideVariant?: string, isPreview = false): void {
    const spec = this.rollSoundSpec(surface, overrideVariant ?? this.selections.roll);
    const mult = isPreview ? 1.15 : 1.0;
    this.playBufferOneShot(this.buffers.get(spec.impact), {
      gain: spec.impactGain * mult, wet: 0.16, rate: spec.impactRate, duration: 0.42, trackPreview: isPreview,
    });
    this.playBufferOneShot(this.buffers.get(spec.tuck), {
      gain: spec.tuckGain * mult, wet: 0.10, rate: spec.tuckRate, duration: spec.tuckDuration,
      delay: 0.04, trackPreview: isPreview,
    });
    this.playBufferOneShot(this.buffers.get(spec.cloth), {
      gain: spec.clothGain * mult, wet: 0.08, rate: spec.clothRate, duration: spec.clothDuration,
      delay: 0.11, trackPreview: isPreview,
    });
  }

  /** Crisp coat/air whip for the Mirror's Edge 180-degree quickturn (Q) on walls. */
  public playQuickturn(): void {
    this.playBufferOneShot(this.buffers.get('audio/swing_air.ogg'), {
      gain: 0.24, wet: 0.06, rate: 1.24, duration: 0.26,
    });
    this.playBufferOneShot(this.buffers.get('audio/cloth_1.ogg'), {
      gain: 0.22, wet: 0.05, rate: 1.18, duration: 0.28, delay: 0.015,
    });
  }

  public playJump(surface: SurfaceMaterial, overrideVariant?: string, isPreview = false): void {
    const v = overrideVariant ?? this.selections.jump;
    const mult = isPreview ? 1.25 : 1.0;
    this.playFootstep(surface, true, undefined, isPreview);

    if (v === 'jump_soft') {
      this.playBufferOneShot(this.buffers.get('audio/soft_med_0.ogg'), {
        gain: 0.36 * mult,
        wet: 0.1,
        rate: 1.05,
        trackPreview: isPreview,
      });
    } else if (v === 'jump_air') {
      this.playBufferOneShot(this.buffers.get('audio/swing_air.ogg'), {
        gain: 0.28 * mult,
        wet: 0.08,
        rate: 1.15,
        duration: 0.38,
        trackPreview: isPreview,
      });
    } else {
      this.playBufferOneShot(this.buffers.get('audio/cloth_2.ogg'), {
        gain: 0.28 * mult,
        wet: 0.06,
        rate: 1.08,
        trackPreview: isPreview,
      });
    }
  }

  public playLand(
    surface: SurfaceMaterial,
    impactSpeed: number,
    dropMeters = 1.0,
    overrideVariant?: string,
    isPreview = false
  ): void {
    const v = overrideVariant ?? this.selections.land;
    const mult = isPreview ? 1.25 : 1.0;
    const heavy = dropMeters >= 1.75 || impactSpeed > 7.5;
    const dropNorm = Math.min(1, Math.max(0.25, (dropMeters - 1.2) / 7.5));

    this.playFootstep(surface, heavy, undefined, isPreview);
    if (heavy) {
      window.setTimeout(() => this.playFootstep(surface, false, undefined, isPreview), 42);
    }

    if (v === 'land_body') {
      this.playBufferOneShot(this.buffers.get('audio/imp_body.ogg'), {
        gain: (0.25 + dropNorm * 0.32) * mult,
        wet: 0.16,
        duration: 0.52,
        rate: 0.98,
        trackPreview: isPreview,
      });
      if (heavy) {
        this.playBufferOneShot(this.buffers.get('audio/cloth_belt.ogg'), {
          gain: 0.24 * mult,
          wet: 0.06,
          delay: 0.04,
          trackPreview: isPreview,
        });
      }
    } else if (v === 'land_wood_firm') {
      const firmFile =
        surface === 'concrete' || surface === 'sand'
          ? 'audio/slide_stone_grind.wav'
          : 'audio/wood_heavy_0.ogg';
      this.playBufferOneShot(this.buffers.get(firmFile), {
        gain: (0.24 + dropNorm * 0.28) * mult,
        wet: surface === 'concrete' || surface === 'sand' ? 0.20 : 0.15,
        duration: surface === 'concrete' || surface === 'sand' ? 0.24 : undefined,
        rate: 0.95,
        trackPreview: isPreview,
      });
      if (heavy) {
        this.playBufferOneShot(this.buffers.get('audio/cloth_2.ogg'), {
          gain: 0.22 * mult,
          wet: 0.06,
          delay: 0.05,
          trackPreview: isPreview,
        });
      }
    } else {
      const softFile = heavy ? 'audio/soft_heavy_0.ogg' : 'audio/soft_med_1.ogg';
      this.playBufferOneShot(this.buffers.get(softFile), {
        gain: (0.28 + dropNorm * 0.3) * mult,
        wet: 0.12,
        rate: 0.96,
        trackPreview: isPreview,
      });
      if (heavy) {
        this.playBufferOneShot(this.buffers.get('audio/cloth_1.ogg'), {
          gain: (0.2 + dropNorm * 0.16) * mult,
          wet: 0.06,
          delay: 0.03,
          trackPreview: isPreview,
        });
      }
    }
  }

  public playSlide(surface: SurfaceMaterial, overrideVariant?: string, isPreview = false): void {
    const v =
      surface === 'concrete' || surface === 'sand'
        ? 'slide_grit_brake'
        : overrideVariant ?? this.selections.slide;
    const mult = isPreview ? 1.25 : 1.0;
    this.slideCursor++;

    if (v === 'slide_wood_glide') {
      const wf =
        this.slideCursor % 2 === 0
          ? 'audio/slide_wood_friction1.wav'
          : 'audio/slide_wood_friction2.wav';
      this.playBufferOneShot(this.buffers.get(wf), {
        gain: 0.44 * mult,
        wet: 0.12,
        duration: 0.68,
        rate: 1.02,
        lowpassHz: 2600,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/slide_sole_drag2.wav'), {
        gain: 0.26 * mult,
        wet: 0.08,
        delay: 0.04,
        duration: 0.66,
        rate: 1.08,
        trackPreview: isPreview,
      });
    } else if (v === 'slide_kinetic_rush') {
      this.playBufferOneShot(this.buffers.get('audio/slide_air_whoosh.wav'), {
        gain: 0.32 * mult,
        wet: 0.1,
        duration: 0.58,
        rate: 1.18,
        lowpassHz: 2800,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/slide_rush_cloth.wav'), {
        gain: 0.36 * mult,
        wet: 0.08,
        delay: 0.03,
        duration: 0.68,
        rate: 1.08,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/slide_sole_drag1.wav'), {
        gain: 0.28 * mult,
        wet: 0.08,
        delay: 0.05,
        duration: 0.62,
        rate: 1.1,
        trackPreview: isPreview,
      });
    } else if (v === 'slide_grit_brake') {
      this.playBufferOneShot(this.buffers.get('audio/slide_stone_grind.wav'), {
        gain: 0.34 * mult,
        wet: 0.14,
        duration: 0.72,
        rate: 1.12,
        lowpassHz: 2300,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/slide_sole_drag3.wav'), {
        gain: 0.34 * mult,
        wet: 0.08,
        delay: 0.02,
        duration: 0.68,
        rate: 1.0,
        trackPreview: isPreview,
      });
    } else {
      const drags = [
        'audio/slide_sole_drag1.wav',
        'audio/slide_sole_drag2.wav',
        'audio/slide_sole_drag3.wav',
      ];
      const pick = drags[this.slideCursor % drags.length];
      this.playBufferOneShot(this.buffers.get('audio/wood_light_1.ogg'), {
        gain: 0.24 * mult,
        wet: 0.08,
        rate: 0.92,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get(pick), {
        gain: 0.48 * mult,
        wet: 0.11,
        delay: 0.015,
        duration: 0.72,
        rate: 1.02 + (Math.random() - 0.5) * 0.06,
        lowpassHz: 3200,
        trackPreview: isPreview,
      });
    }
  }

  public playMantle(overrideVariant?: string, isPreview = false): void {
    const v = overrideVariant ?? this.selections.mantle;
    const mult = isPreview ? 1.3 : 1.0;

    if (v === 'mantle_plank_belt') {
      this.playBufferOneShot(this.buffers.get('audio/wood_med_1.ogg'), {
        gain: 0.32 * mult,
        wet: 0.1,
        rate: 0.96,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/cloth_belt.ogg'), {
        gain: 0.28 * mult,
        wet: 0.06,
        delay: 0.07,
        rate: 1.02,
        trackPreview: isPreview,
      });
    } else if (v === 'mantle_wood_cloth') {
      this.playBufferOneShot(this.buffers.get('audio/wood_light_0.ogg'), {
        gain: 0.26 * mult,
        wet: 0.09,
        rate: 0.98,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/wood_light_2.ogg'), {
        gain: 0.22 * mult,
        wet: 0.08,
        delay: 0.06,
        rate: 1.06,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/cloth_1.ogg'), {
        gain: 0.26 * mult,
        wet: 0.05,
        delay: 0.09,
        rate: 1.04,
        trackPreview: isPreview,
      });
    } else if (v === 'mantle_leather_grip') {
      this.playBufferOneShot(this.buffers.get('audio/mantle_grip_leather1.ogg'), {
        gain: 0.38 * mult,
        wet: 0.08,
        rate: 0.98,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/mantle_drop_leather.ogg'), {
        gain: 0.32 * mult,
        wet: 0.08,
        delay: 0.07,
        rate: 1.05,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/mantle_stairs_1.ogg'), {
        gain: 0.24 * mult,
        wet: 0.09,
        delay: 0.14,
        rate: 1.08,
        trackPreview: isPreview,
      });
    } else if (v === 'mantle_fast_vault') {
      this.playBufferOneShot(this.buffers.get('audio/mantle_wood_step.wav'), {
        gain: 0.34 * mult,
        wet: 0.09,
        rate: 1.06,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/slide_rush_cloth.wav'), {
        gain: 0.28 * mult,
        wet: 0.06,
        delay: 0.05,
        duration: 0.36,
        rate: 1.18,
        trackPreview: isPreview,
      });
    } else if (v === 'mantle_oak_stairs') {
      this.playBufferOneShot(this.buffers.get('audio/mantle_stairs_1.ogg'), {
        gain: 0.32 * mult,
        wet: 0.09,
        rate: 0.96,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/mantle_stairs_2.ogg'), {
        gain: 0.26 * mult,
        wet: 0.08,
        delay: 0.11,
        rate: 1.06,
        trackPreview: isPreview,
      });
    } else {
      this.playBufferOneShot(this.buffers.get('audio/step_carpet_0.ogg'), {
        gain: 0.34 * mult,
        wet: 0.08,
        rate: 0.92,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/cloth_2.ogg'), {
        gain: 0.24 * mult,
        wet: 0.05,
        delay: 0.08,
        rate: 1.02,
        trackPreview: isPreview,
      });
    }
  }

  public playFlashlightToggle(on: boolean, overrideVariant?: string, isPreview = false): void {
    const v = overrideVariant ?? this.selections.flashlight;
    const mult = isPreview ? 1.25 : 1.0;

    if (v === 'flash_tactical') {
      const f = on ? 'audio/flash_tactical_on.ogg' : 'audio/flash_tactical_off.ogg';
      this.playBufferOneShot(this.buffers.get(f), {
        gain: 0.48 * mult,
        wet: 0.06,
        duration: 0.25,
        rate: on ? 1.05 : 0.95,
        trackPreview: isPreview,
      });
    } else if (v === 'flash_kenney_switch') {
      const f = on ? 'audio/flash_switch_on.wav' : 'audio/flash_switch_off.wav';
      this.playBufferOneShot(this.buffers.get(f), {
        gain: 0.45 * mult,
        wet: 0.05,
        rate: on ? 1.04 : 0.92,
        trackPreview: isPreview,
      });
    } else {
      this.playBufferOneShot(this.buffers.get('audio/flash_glair.wav'), {
        gain: 0.5 * mult,
        wet: 0.06,
        rate: on ? 1.04 : 0.89,
        trackPreview: isPreview,
      });
    }
  }

  public playCeilingTransitionWhoosh(): void {
    const buf =
      this.buffers.get('audio/fall_house_woosh.ogg') ??
      this.buffers.get('audio/swing_air.ogg');
    this.playBufferOneShot(buf, {
      gain: 0.28,
      wet: 0.22,
      rate: 0.84,
      duration: 0.72,
    });
  }

  public playNotePickup(): void {
    const rustle =
      this.buffers.get('audio/env_note_rustle.wav') ??
      this.buffers.get('audio/page_turn_real.wav');
    this.playBufferOneShot(rustle, {
      gain: 0.52,
      wet: 0.12,
      rate: 0.98 + Math.random() * 0.06,
    });
  }

  public playShelfTipStart3D(isConcrete: boolean, wx: number, wy: number, wz: number): void {
    if (isConcrete) {
      const rumble =
        this.buffers.get('audio/imp_pd_rumble.ogg') ??
        this.buffers.get('audio/slide_stone_grind.wav');
      this.playWorld3DBuffer(rumble, wx, wy, wz, {
        gain: 0.64,
        wet: 0.34,
        rate: 0.88,
        duration: 1.85,
        refDistance: 3.5,
        maxDistance: 32.0,
      });
      this.playWorld3DBuffer(this.buffers.get('audio/slide_sand1.ogg'), wx, wy + 1.0, wz, {
        gain: 0.46,
        wet: 0.22,
        delay: 0.22,
        duration: 1.4,
        rate: 0.92,
      });
    } else {
      const groan =
        this.buffers.get('audio/env_tree_creak.ogg') ??
        this.buffers.get('audio/env_door_creak.mp3');
      this.playWorld3DBuffer(groan, wx, wy, wz, {
        gain: 0.66,
        wet: 0.26,
        rate: 0.84,
        duration: 1.8,
        refDistance: 3.5,
        maxDistance: 32.0,
      });
      this.playWorld3DBuffer(this.buffers.get('audio/imp_wood_break.ogg'), wx, wy - 0.5, wz, {
        gain: 0.45,
        wet: 0.22,
        delay: 0.88,
        rate: 0.86,
      });
    }
  }

  public playFatalImpact(overrideVariant?: string, isPreview = false): void {
    const v = overrideVariant ?? this.selections.freefall;
    const mult = isPreview ? 1.15 : 1.0;

    if (v === 'fall_sinkhole_plunge') {
      this.playBufferOneShot(this.buffers.get('audio/fall_sinkhole_impact.ogg'), {
        gain: 0.66 * mult,
        wet: 0.28,
        duration: 1.55,
        rate: 0.96,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_scp_bodyfall.ogg'), {
        gain: 0.54 * mult,
        wet: 0.22,
        delay: 0.05,
        rate: 0.92,
        trackPreview: isPreview,
      });
    } else if (v === 'fall_void_bone') {
      this.playBufferOneShot(this.buffers.get('audio/imp_scp_bodyfall.ogg'), {
        gain: 0.64 * mult,
        wet: 0.24,
        rate: 0.90,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_scp_damage5.ogg'), {
        gain: 0.56 * mult,
        wet: 0.22,
        delay: 0.02,
        rate: 0.94,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_bone_snap.ogg'), {
        gain: 0.44 * mult,
        wet: 0.18,
        delay: 0.04,
        rate: 0.88,
        trackPreview: isPreview,
      });
    } else if (v === 'fall_trench_slam') {
      this.playBufferOneShot(this.buffers.get('audio/imp_pd_slam.ogg'), {
        gain: 0.68 * mult,
        wet: 0.26,
        rate: 0.92,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_living_drop.wav'), {
        gain: 0.54 * mult,
        wet: 0.22,
        delay: 0.03,
        rate: 0.95,
        trackPreview: isPreview,
      });
    } else if (v === 'fall_dark_echo') {
      this.playBufferOneShot(this.buffers.get('audio/imp_wood_echo_bang.mp3'), {
        gain: 0.62 * mult,
        wet: 0.32,
        duration: 1.7,
        rate: 0.92,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_scp_damage1.ogg'), {
        gain: 0.52 * mult,
        wet: 0.22,
        delay: 0.02,
        rate: 0.90,
        trackPreview: isPreview,
      });
    } else if (v === 'fall_abrupt_cut') {
      this.playBufferOneShot(this.buffers.get('audio/imp_bodydrop1.wav'), {
        gain: 0.64 * mult,
        wet: 0.18,
        rate: 0.94,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_bodydrop3.wav'), {
        gain: 0.52 * mult,
        wet: 0.20,
        delay: 0.04,
        rate: 0.88,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/imp_pd_rumble.ogg'), {
        gain: 0.42 * mult,
        wet: 0.28,
        delay: 0.05,
        duration: 1.35,
        rate: 0.86,
        trackPreview: isPreview,
      });
    } else {
      this.playBufferOneShot(this.buffers.get('audio/imp_body.ogg'), {
        gain: 0.68 * mult,
        wet: 0.26,
        duration: 0.75,
        rate: 0.88,
        trackPreview: isPreview,
      });
      this.playBufferOneShot(this.buffers.get('audio/wood_heavy_1.ogg'), {
        gain: 0.55 * mult,
        wet: 0.24,
        rate: 0.84,
        trackPreview: isPreview,
      });
    }
  }

  public stopPreview(): void {
    for (const id of this.previewTimers) {
      window.clearTimeout(id);
    }
    this.previewTimers = [];

    for (const node of this.previewNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.previewNodes = [];
    this.previewLoopId = null;
    this.duckUntilTime = 0;

    if (this.initialized) {
      this.applyActiveAmbient();
    }
  }

  public getActivePreviewId(): string | null {
    return this.previewLoopId;
  }

  public async previewVariant(catId: SoundCategoryId, variantId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.ctx) return;

    const wasSameAmbientPreview =
      this.isAmbientCategory(catId) && this.previewLoopId === variantId;
    this.stopPreview();
    if (wasSameAmbientPreview) return;

    if (this.isAmbientCategory(catId)) {
      this.previewLoopId = variantId;
      if (this.ambientSampleSource) {
        try {
          this.ambientSampleSource.stop();
          this.ambientSampleSource.disconnect();
        } catch {
          // Ignore
        }
        this.ambientSampleSource = null;
      }
      if (this.desolationAmbientBus) {
        this.desolationAmbientBus.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.05);
      }
      const cat = SOUND_CATALOG.find((c) => c.id === catId);
      const v = cat?.variants.find((x) => x.id === variantId);
      const buf = v?.files[0] ? this.buffers.get(v.files[0]) : undefined;
      if (buf && this.ambientBus) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(this.ambientBus);
        src.start(0);
        this.ambientSampleSource = src;
      }
      if (this.ambientBus) {
        this.ambientBus.gain.setTargetAtTime(0.62, this.ctx.currentTime, 0.08);
      }
      return;
    }

    this.duckUntilTime = this.ctx.currentTime + 2.8;
    if (this.ambientBus) {
      this.ambientBus.gain.setTargetAtTime(0.03, this.ctx.currentTime, 0.05);
    }
    if (this.desolationAmbientBus) {
      this.desolationAmbientBus.gain.setTargetAtTime(0.02, this.ctx.currentTime, 0.05);
    }

    switch (catId) {
      case 'env_creak':
        this.triggerEnvironmentCreak(variantId, true);
        break;
      case 'env_whisper':
        this.triggerEnvironmentWhisper(variantId, true);
        break;
      case 'walk_wood':
        [0, 380, 740, 990].forEach((ms, idx) => {
          this.previewTimers.push(
            window.setTimeout(() => this.playFootstep('wood', idx >= 2, variantId, true), ms)
          );
        });
        break;
      case 'walk_stone':
        [0, 380, 740, 990].forEach((ms, idx) => {
          this.previewTimers.push(
            window.setTimeout(() => this.playFootstep('stone', idx >= 2, variantId, true), ms)
          );
        });
        break;
      case 'wallrun_vert':
        [0, 215, 430].forEach((ms) => {
          this.previewTimers.push(
            window.setTimeout(() => this.playWallStep(true, variantId, true), ms)
          );
        });
        break;
      case 'wallrun_horiz':
        [0, 195, 390, 585].forEach((ms) => {
          this.previewTimers.push(
            window.setTimeout(() => this.playWallStep(false, variantId, true), ms)
          );
        });
        break;
      case 'jump':
        this.playJump('wood', variantId, true);
        break;
      case 'springboard':
        this.playSpringboard('wood', variantId, true);
        break;
      case 'springboard_forward':
        this.playSpringboardForward('wood', variantId, true);
        break;
      case 'land':
        this.playLand('wood', 9.5, 4.5, variantId, true);
        break;
      case 'roll':
        this.playRoll('wood', variantId, true);
        break;
      case 'slide':
        this.playSlide('wood', variantId, true);
        break;
      case 'mantle':
        this.playMantle(variantId, true);
        break;
      case 'flashlight':
        this.playFlashlightToggle(true, variantId, true);
        this.previewTimers.push(
          window.setTimeout(() => this.playFlashlightToggle(false, variantId, true), 520)
        );
        break;
      case 'freefall': {
        this.duckUntilTime = this.ctx.currentTime + 3.4;
        const cat = SOUND_CATALOG.find((c) => c.id === 'freefall');
        const v = cat?.variants.find((x) => x.id === variantId);
        const windBuf = v?.files[0] ? this.buffers.get(v.files[0]) : undefined;
        this.playBufferOneShot(windBuf, {
          gain: 0.56,
          wet: 0.14,
          duration: 1.35,
          trackPreview: true,
        });
        this.previewTimers.push(
          window.setTimeout(() => this.playFatalImpact(variantId, true), 1220)
        );
        break;
      }
      case 'presence_whisper': {
        this.duckUntilTime = this.ctx.currentTime + 3.2;
        const spec = this.pickPresenceCueSpec('corner_whisper', variantId);
        this.playBufferOneShot(spec.buf, {
          gain: 0.64,
          wet: spec.wet,
          rate: 1.0,
          offset: spec.offset,
          duration: spec.duration ?? 2.8,
          trackPreview: true,
        });
        break;
      }
      case 'presence_breath': {
        this.duckUntilTime = this.ctx.currentTime + 2.8;
        const spec = this.pickPresenceCueSpec('behind_breath', variantId);
        this.playBufferOneShot(spec.buf, {
          gain: 0.60,
          wet: spec.wet,
          rate: 1.0,
          offset: spec.offset,
          duration: spec.duration ?? 2.3,
          trackPreview: true,
        });
        break;
      }
      case 'presence_steps': {
        this.duckUntilTime = this.ctx.currentTime + 2.6;
        [0, 510, 1040].forEach((ms) => {
          this.previewTimers.push(
            window.setTimeout(() => {
              const spec = this.pickPresenceCueSpec('stalker_step', variantId);
              this.playBufferOneShot(spec.buf, {
                gain: 0.56,
                wet: 0.24,
                rate: spec.rate,
                lowpassHz: 1850,
                trackPreview: true,
              });
            }, ms)
          );
        });
        break;
      }
      case 'presence_retreat': {
        this.duckUntilTime = this.ctx.currentTime + 2.2;
        const spec = this.pickPresenceCueSpec('corner_retreat', variantId);
        this.playBufferOneShot(spec.buf, {
          gain: 0.60,
          wet: 0.22,
          rate: spec.rate,
          duration: spec.duration,
          trackPreview: true,
        });
        break;
      }
      case 'presence_dread': {
        if (variantId === 'pd_silent') break;
        this.duckUntilTime = this.ctx.currentTime + 3.2;
        if (variantId === 'pd_real_heartbeat') {
          [0, 860, 1700].forEach((ms) => {
            this.previewTimers.push(
              window.setTimeout(() => {
                const hb =
                  this.buffers.get('audio/pres_heart_scp.ogg') ??
                  this.buffers.get('audio/presence_heartbeat.wav');
                this.playBufferOneShot(hb, {
                  gain: 0.56,
                  wet: 0.06,
                  rate: 0.92,
                  lowpassHz: 340,
                  trackPreview: true,
                });
              }, ms)
            );
          });
        } else {
          const cat = SOUND_CATALOG.find((c) => c.id === 'presence_dread');
          const v = cat?.variants.find((x) => x.id === variantId);
          const buf = v?.files[0] ? this.buffers.get(v.files[0]) : undefined;
          this.playBufferOneShot(buf, {
            gain: 0.62,
            wet: 0.18,
            duration: 2.8,
            trackPreview: true,
          });
        }
        break;
      }
    }
  }
}
