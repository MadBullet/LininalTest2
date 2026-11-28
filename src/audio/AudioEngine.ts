// Dark, eerie procedural Web Audio engine for the Liminal Library

export type SurfaceMaterial = 'stone' | 'wood';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;

  private lampHumGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private fallSubOsc: OscillatorNode | null = null;
  private fallSubGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private mantleFoleyBuffers: AudioBuffer[] = [];
  private woodStepBuffers: AudioBuffer[] = [];
  private stoneStepBuffers: AudioBuffer[] = [];
  private wallPushBuffers: AudioBuffer[] = [];
  private woodSlideBuffer: AudioBuffer | null = null;
  private stoneSlideBuffer: AudioBuffer | null = null;
  private volume = 0.78;
  private started = false;
  private eerieEventTimer = 6.5;
  private footLeft = false;

  public init(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.started = true;

    const master = ctx.createGain();
    master.gain.value = this.volume;
    master.connect(ctx.destination);
    this.masterGain = master;

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.74;
    this.dryBus.connect(master);

    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.68;

    this.reverbNode = ctx.createConvolver();
    this.reverbNode.buffer = this.createDarkCavernImpulse(ctx, 5.2, 2.3);
    this.wetBus.connect(this.reverbNode);
    this.reverbNode.connect(master);

    this.noiseBuffer = this.createPinkishNoiseBuffer(ctx, 5.0);
    this.mantleFoleyBuffers = this.createWoodMantleFoleyBuffers(ctx, 4);
    this.woodStepBuffers = this.createWoodFootstepBuffers(ctx, 4);
    this.stoneStepBuffers = this.createStoneFootstepBuffers(ctx, 4);
    this.wallPushBuffers = this.createWallPushBuffers(ctx, 4);
    this.woodSlideBuffer = this.createSlideBuffer(ctx, 'wood');
    this.stoneSlideBuffer = this.createSlideBuffer(ctx, 'stone');

    this.setupOminousDrone(ctx);
    this.setupLampHum(ctx);
    this.setupFreefallWind(ctx);
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  private createDarkCavernImpulse(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp1 = 0;
      let lp2 = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Early slap-back reflections off parallel 1m-spaced bookshelves + deep abyss tail
        const earlyBoost = i > 1400 && i < 3800 && i % 600 < 80 ? 1.45 : 1.0;
        const env = Math.pow(1 - t, decay) * (i < 600 ? i / 600 : 1) * earlyBoost;
        const white = Math.random() * 2 - 1;
        lp1 = lp1 * 0.84 + white * 0.16;
        lp2 = lp2 * 0.65 + lp1 * 0.35;
        data[i] = lp2 * env * 0.68;
      }
    }
    return impulse;
  }

  private createPinkishNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const out = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
      b6 = white * 0.115926;
    }
    return buf;
  }

  /**
   * Unsettling dissonant dark-ambient drone:
   * Infrasound beating D1 (36.71Hz + 37.55Hz) + Tritone Ab1 (51.91Hz) + Minor 9th Eb2 (77.78Hz)
   */
  private setupOminousDrone(ctx: AudioContext): void {
    const droneBus = ctx.createGain();
    droneBus.gain.value = 0.27;
    droneBus.connect(this.dryBus!);
    droneBus.connect(this.wetBus!);

    const voices: Array<{ freq: number; type: OscillatorType; gain: number; cutoff: number; lfoHz: number }> = [
      { freq: 36.71, type: 'sine',     gain: 0.34, cutoff: 110, lfoHz: 0.031 }, // Deep sub D1
      { freq: 37.58, type: 'sine',     gain: 0.28, cutoff: 110, lfoHz: 0.023 }, // Slow ominous ~0.87Hz beating
      { freq: 51.91, type: 'sawtooth', gain: 0.11, cutoff: 145, lfoHz: 0.047 }, // Tritone Ab1 tension
      { freq: 55.10, type: 'triangle', gain: 0.14, cutoff: 175, lfoHz: 0.039 }, // Semitone rub against Ab1!
      { freq: 77.78, type: 'sawtooth', gain: 0.06, cutoff: 215, lfoHz: 0.061 }, // Dark bowed Eb2 harmonic
      { freq: 110.6, type: 'sine',     gain: 0.04, cutoff: 260, lfoHz: 0.019 }, // Ghostly hollow upper partial
    ];

    voices.forEach((v, idx) => {
      const osc = ctx.createOscillator();
      osc.type = v.type;
      osc.frequency.value = v.freq;

      // Subtle slow pitch drift (tape/dream instability!)
      const pitchLfo = ctx.createOscillator();
      pitchLfo.type = 'sine';
      pitchLfo.frequency.value = 0.021 + idx * 0.009;
      const pitchDepth = ctx.createGain();
      pitchDepth.gain.value = v.freq * 0.0065;
      pitchLfo.connect(pitchDepth);
      pitchDepth.connect(osc.frequency);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = v.cutoff;
      filter.Q.value = 2.4;

      const filterLfo = ctx.createOscillator();
      filterLfo.type = 'sine';
      filterLfo.frequency.value = v.lfoHz;
      const filterMod = ctx.createGain();
      filterMod.gain.value = v.cutoff * 0.36;
      filterLfo.connect(filterMod);
      filterMod.connect(filter.frequency);

      const g = ctx.createGain();
      g.gain.value = v.gain;

      osc.connect(filter);
      filter.connect(g);
      g.connect(droneBus);

      osc.start();
      pitchLfo.start();
      filterLfo.start();
    });

    // Cold abyssal draft moaning softly between the 1m chasms
    if (this.noiseBuffer) {
      const draft = ctx.createBufferSource();
      draft.buffer = this.noiseBuffer;
      draft.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 168;
      bp.Q.value = 3.6;

      const draftLfo = ctx.createOscillator();
      draftLfo.frequency.value = 0.055;
      const draftMod = ctx.createGain();
      draftMod.gain.value = 62;
      draftLfo.connect(draftMod);
      draftMod.connect(bp.frequency);

      const dg = ctx.createGain();
      dg.gain.value = 0.22;

      draft.connect(bp);
      bp.connect(dg);
      dg.connect(droneBus);
      draft.start();
      draftLfo.start();
    }
  }

  private setupLampHum(ctx: AudioContext): void {
    const humGain = ctx.createGain();
    humGain.gain.value = 0.0;
    humGain.connect(this.dryBus!);
    this.lampHumGain = humGain;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 100;

    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.value = 200.5;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;

    const g1 = ctx.createGain();
    g1.gain.value = 0.35;
    const g2 = ctx.createGain();
    g2.gain.value = 0.08;

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(lp);
    g2.connect(lp);
    lp.connect(humGain);

    osc1.start();
    osc2.start();
  }

  private setupFreefallWind(ctx: AudioContext): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 300;
    filter.Q.value = 0.9;
    this.windFilter = filter;

    const gain = ctx.createGain();
    gain.gain.value = 0.0;
    this.windGain = gain;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.dryBus!);
    gain.connect(this.wetBus!);
    src.start();

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sawtooth';
    subOsc.frequency.value = 62;
    const subLp = ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 130;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.0;
    subOsc.connect(subLp);
    subLp.connect(subGain);
    subGain.connect(this.dryBus!);
    subOsc.start();
    this.fallSubOsc = subOsc;
    this.fallSubGain = subGain;
  }

  public update(dt: number, nearestLampDist: number, downwardSpeed: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // 1. Aging ballast hum + occasional electrical sputter near lamps
    if (this.lampHumGain) {
      const prox = Math.max(0, 1 - nearestLampDist / 6.0);
      const sputter = Math.random() < 0.02 ? 1.55 : 1.0;
      const targetHum = prox * prox * 0.06 * sputter;
      this.lampHumGain.gain.setTargetAtTime(targetHum, now, 0.09);
    }

    // 2. Abyssal freefall wind & sub-bass descent
    if (this.windGain && this.windFilter && this.fallSubGain && this.fallSubOsc) {
      const fallFactor = Math.max(0, Math.min(1, (downwardSpeed - 5.5) / 22.0));
      this.windGain.gain.setTargetAtTime(fallFactor * 1.0, now, 0.08);
      this.windFilter.frequency.setTargetAtTime(240 + fallFactor * 1050, now, 0.08);

      this.fallSubGain.gain.setTargetAtTime(fallFactor * 0.34, now, 0.1);
      this.fallSubOsc.frequency.setTargetAtTime(66 - fallFactor * 34, now, 0.12);
    }

    // 3. Unsettling spatialized liminal archive phenomena every 7..16s!
    this.eerieEventTimer -= dt;
    if (this.eerieEventTimer <= 0) {
      this.eerieEventTimer = 7.0 + Math.random() * 11.0;
      this.playEerieArchiveEvent();
    }
  }

  private makePanner(panVal: number): StereoPannerNode | GainNode {
    if (!this.ctx) throw new Error('No ctx');
    if (typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-0.92, Math.min(0.92, panVal));
      p.connect(this.wetBus!);
      // Slight dry bleed for realism
      const bleed = this.ctx.createGain();
      bleed.gain.value = 0.22;
      p.connect(bleed);
      bleed.connect(this.dryBus!);
      return p;
    }
    return this.wetBus!;
  }

  /**
   * Triggers one of 5 creepy spatialized phenomena in the surrounding dark aisles.
   */
  private playEerieArchiveEvent(): void {
    if (!this.ctx || !this.noiseBuffer || !this.wetBus) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() < 0.5 ? -1 : 1) * (0.38 + Math.random() * 0.52);
    const dest = this.makePanner(pan);
    const kind = Math.floor(Math.random() * 5);

    if (kind === 0) {
      // PHANTOM DISTANT FOOTSTEPS: 3..5 slow hollow steps on wood far away that stop abruptly!
      const steps = 3 + Math.floor(Math.random() * 3);
      const pace = 0.58 + Math.random() * 0.18;
      for (let s = 0; s < steps; s++) {
        const t = now + s * pace;
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(84 + (s % 2) * 8, t);
        osc.frequency.exponentialRampToValueAtTime(36, t + 0.12);

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.055 * (1 - s * 0.12), t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);

        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.17);
      }
    } else if (kind === 1) {
      // UNSEEN PAGE FLUTTER / WHISPERING PAPER IN DARK STACKS
      const bursts = 2 + Math.floor(Math.random() * 3);
      for (let b = 0; b < bursts; b++) {
        const t = now + b * (0.11 + Math.random() * 0.09);
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.playbackRate.value = 1.4 + Math.random() * 0.5;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2300 + Math.random() * 900;
        bp.Q.value = 2.8;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.042, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);

        src.connect(bp);
        bp.connect(g);
        g.connect(dest);
        src.start(t, Math.random() * 2, 0.14);
      }
    } else if (kind === 2) {
      // COLOSSAL STRUCTURAL TIMBER GROAN (100m bookshelf settling over the abyss)
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const f0 = 46 + Math.random() * 18;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.linearRampToValueAtTime(f0 * 0.71, now + 1.35);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 165;
      bp.Q.value = 5.5;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.075, now + 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);

      osc.connect(bp);
      bp.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 1.5);
    } else if (kind === 3) {
      // BOOK SLIDING OFF A SHELF & TUMBLING INTO THE ABYSS
      const scrape = this.ctx.createBufferSource();
      scrape.buffer = this.noiseBuffer;
      const sbp = this.ctx.createBiquadFilter();
      sbp.type = 'bandpass';
      sbp.frequency.value = 950;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.linearRampToValueAtTime(0.05, now + 0.06);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      scrape.connect(sbp);
      sbp.connect(sg);
      sg.connect(dest);
      scrape.start(now, 0.4, 0.26);

      // Distant muffled thud 0.9s later far below
      const tHit = now + 0.92;
      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(72, tHit);
      thud.frequency.exponentialRampToValueAtTime(28, tHit + 0.22);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.07, tHit);
      tg.gain.exponentialRampToValueAtTime(0.0001, tHit + 0.28);
      thud.connect(tg);
      tg.connect(this.wetBus);
      thud.start(tHit);
      thud.stop(tHit + 0.30);
    } else {
      // GHOSTLY METALLIC TRITONE RESONANCE IN DEEP HALLS
      [138.59, 196.0].forEach((freq, idx) => {
        const osc = this.ctx!.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq + (Math.random() - 0.5) * 1.5;

        const g = this.ctx!.createGain();
        g.gain.setValueAtTime(0.0001, now + idx * 0.08);
        g.gain.linearRampToValueAtTime(0.022, now + 0.35);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.08);
        osc.stop(now + 2.7);
      });
    }
  }

  public playFootstep(surface: SurfaceMaterial, sprinting: boolean): void {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const bank = surface === 'stone' ? this.stoneStepBuffers : this.woodStepBuffers;
    if (bank.length === 0) return;

    const now = this.ctx.currentTime;
    this.footLeft = !this.footLeft;
    const buf = bank[Math.floor(Math.random() * bank.length)];

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (this.footLeft ? 0.96 : 1.04) * (0.97 + Math.random() * 0.06);

    const dryGain = this.ctx.createGain();
    dryGain.gain.value = sprinting ? 0.24 : 0.15;

    const wetGain = this.ctx.createGain();
    wetGain.gain.value = sprinting ? 0.14 : 0.08;

    src.connect(dryGain);
    src.connect(wetGain);
    dryGain.connect(this.dryBus);
    wetGain.connect(this.wetBus);
    src.start(now);
  }

  public playJump(surface: SurfaceMaterial): void {
    this.playFootstep(surface, true);
  }

  /**
   * Quiet, crisp, sample-accurate dry-wood hand grab & sleeve scrape foley
   * (zero synth oscillators, zero bass boom — pure high-mid wood plank modal tap + wood-grain friction!).
   */
  public playMantle(): void {
    if (!this.ctx || !this.dryBus || !this.wetBus || this.mantleFoleyBuffers.length === 0) return;
    const now = this.ctx.currentTime;

    const buf = this.mantleFoleyBuffers[Math.floor(Math.random() * this.mantleFoleyBuffers.length)];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    // Subtle, natural foley level (never loud or boomy!)
    const drySend = this.ctx.createGain();
    drySend.gain.value = 0.28;

    const wetSend = this.ctx.createGain();
    wetSend.gain.value = 0.07;

    src.connect(drySend);
    src.connect(wetSend);
    drySend.connect(this.dryBus);
    wetSend.connect(this.wetBus);
    src.start(now);
  }

  /**
   * Synthesizes 4 organic variations of hands/palms & sleeves catching a dry oak shelf edge:
   *  - Two staggered dry skin-on-plank modal taps (650Hz..3300Hz damped hardwood modes, zero sub-bass!)
   *  - Sparse velvet-noise wood-grain & cloth friction slide (900Hz..3600Hz)
   *  - Subtle dry wood-fiber micro-ticks as the cornice takes weight
   */
  private createWoodMantleFoleyBuffers(ctx: AudioContext, count: number): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const dur = 0.30;
    const N = Math.floor(sr * dur);
    const result: AudioBuffer[] = [];

    for (let v = 0; v < count; v++) {
      const buf = ctx.createBuffer(1, N, sr);
      const out = buf.getChannelData(0);

      const addWoodHandPat = (t0Sec: number, amp: number, pitchScale: number) => {
        const start = Math.floor(t0Sec * sr);
        const modes = [
          { f: 670 * pitchScale,  tau: 0.0085, w: 0.38 },
          { f: 1240 * pitchScale, tau: 0.0068, w: 0.56 },
          { f: 2120 * pitchScale, tau: 0.0050, w: 0.44 },
          { f: 3320 * pitchScale, tau: 0.0034, w: 0.28 },
        ];
        const exciteLen = Math.floor(0.0024 * sr);
        const excite = new Float32Array(exciteLen);
        for (let i = 0; i < exciteLen; i++) {
          const env = Math.sin((i / exciteLen) * Math.PI);
          excite[i] = (Math.random() * 2 - 1) * env;
        }

        for (const m of modes) {
          const omega = (2 * Math.PI * m.f) / sr;
          const r = Math.exp(-1 / (m.tau * sr));
          const a1 = -2 * r * Math.cos(omega);
          const a2 = r * r;
          const b0 = (1 - r) * m.w;
          let y1 = 0;
          let y2 = 0;
          const runLen = Math.min(N - start, Math.floor(0.048 * sr));
          for (let i = 0; i < runLen; i++) {
            const x = i < exciteLen ? excite[i] : 0;
            const y = b0 * x - a1 * y1 - a2 * y2;
            y2 = y1;
            y1 = y;
            out[start + i] += y * amp;
          }
        }
      };

      const pitchBase = 0.95 + v * 0.04;
      // First palm/fingers catching wooden cornice edge
      addWoodHandPat(0.003, 0.90, pitchBase);
      // Second hand gripping ~48-62ms later
      addWoodHandPat(0.046 + v * 0.005, 0.58, pitchBase * 1.11);

      // Dry wood-grain + cloth sleeve friction slide (sparse velvet micro-impulses filtered 950..3400Hz)
      const slideStart = Math.floor(0.025 * sr);
      const slideEnd = Math.floor(0.265 * sr);
      let bpY1 = 0;
      let bpY2 = 0;
      const fSlide = 1750 + v * 120;
      const rSlide = Math.exp(-1 / (0.00045 * sr));
      const a1S = -2 * rSlide * Math.cos((2 * Math.PI * fSlide) / sr);
      const a2S = rSlide * rSlide;

      for (let i = slideStart; i < slideEnd; i++) {
        const u = (i - slideStart) / (slideEnd - slideStart);
        const env = Math.sin(Math.pow(u, 0.75) * Math.PI) * (1 - u * 0.35);
        // Velvet micro-grain (sparse stick-slip wood roughness)
        const grain = Math.random() < 0.085 ? (Math.random() * 2 - 1) : 0;
        const y = (1 - rSlide) * grain - a1S * bpY1 - a2S * bpY2;
        bpY2 = bpY1;
        bpY1 = y;
        out[i] += y * env * 0.26;
      }

      // 3 subtle dry wood-fiber micro-ticks as shelf cornice bears weight (high-mid, zero bass)
      for (let k = 0; k < 3; k++) {
        const tickT = 0.095 + k * (0.032 + v * 0.004) + Math.random() * 0.012;
        addWoodHandPat(tickT, 0.20 * (1 - k * 0.22), 1.45 + k * 0.15);
      }

      // Normalize softly to 0.38 peak so playback at 0.28 gain is delicate & natural (~0.10 final peak)
      let peak = 0.001;
      for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
      const norm = 0.38 / peak;
      for (let i = 0; i < N; i++) out[i] *= norm;

      result.push(buf);
    }
    return result;
  }

  private createWoodFootstepBuffers(ctx: AudioContext, count: number): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const N = Math.floor(sr * 0.16);
    const result: AudioBuffer[] = [];

    for (let v = 0; v < count; v++) {
      const buf = ctx.createBuffer(1, N, sr);
      const out = buf.getChannelData(0);
      const p = 0.94 + v * 0.04;

      // Damped wooden plank + cabinet modes (145Hz..1650Hz) excited by 3.5ms shoe sole contact
      const modes = [
        { f: 148 * p,  tau: 0.016, w: 0.45 },
        { f: 315 * p,  tau: 0.012, w: 0.48 },
        { f: 690 * p,  tau: 0.008, w: 0.40 },
        { f: 1480 * p, tau: 0.005, w: 0.26 },
      ];
      const exLen = Math.floor(0.0035 * sr);
      const ex = new Float32Array(exLen);
      for (let i = 0; i < exLen; i++) {
        ex[i] = (Math.random() * 2 - 1) * Math.sin((i / exLen) * Math.PI);
      }
      for (const m of modes) {
        const omega = (2 * Math.PI * m.f) / sr;
        const r = Math.exp(-1 / (m.tau * sr));
        const a1 = -2 * r * Math.cos(omega);
        const a2 = r * r;
        let y1 = 0, y2 = 0;
        for (let i = 0; i < N; i++) {
          const x = i < exLen ? ex[i] : 0;
          const y = (1 - r) * m.w * x - a1 * y1 - a2 * y2;
          y2 = y1;
          y1 = y;
          out[i] += y;
        }
      }

      // Subtle dusty wood sole brush
      for (let i = 0; i < Math.floor(0.055 * sr); i++) {
        const env = Math.exp(-i / (0.014 * sr));
        if (Math.random() < 0.18) {
          out[i] += (Math.random() * 2 - 1) * env * 0.04;
        }
      }

      let peak = 0.001;
      for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
      const norm = 0.65 / peak;
      for (let i = 0; i < N; i++) out[i] *= norm;
      result.push(buf);
    }
    return result;
  }

  private createStoneFootstepBuffers(ctx: AudioContext, count: number): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const N = Math.floor(sr * 0.12);
    const result: AudioBuffer[] = [];

    for (let v = 0; v < count; v++) {
      const buf = ctx.createBuffer(1, N, sr);
      const out = buf.getChannelData(0);
      const p = 0.95 + v * 0.035;

      const modes = [
        { f: 240 * p,  tau: 0.008, w: 0.30 },
        { f: 1150 * p, tau: 0.005, w: 0.50 },
        { f: 2450 * p, tau: 0.004, w: 0.45 },
      ];
      const exLen = Math.floor(0.0022 * sr);
      const ex = new Float32Array(exLen);
      for (let i = 0; i < exLen; i++) {
        ex[i] = (Math.random() * 2 - 1) * Math.sin((i / exLen) * Math.PI);
      }
      for (const m of modes) {
        const omega = (2 * Math.PI * m.f) / sr;
        const r = Math.exp(-1 / (m.tau * sr));
        const a1 = -2 * r * Math.cos(omega);
        const a2 = r * r;
        let y1 = 0, y2 = 0;
        for (let i = 0; i < N; i++) {
          const x = i < exLen ? ex[i] : 0;
          const y = (1 - r) * m.w * x - a1 * y1 - a2 * y2;
          y2 = y1;
          y1 = y;
          out[i] += y;
        }
      }

      // Fine stone dust grit under sole
      for (let i = 0; i < Math.floor(0.045 * sr); i++) {
        const env = Math.exp(-i / (0.011 * sr));
        if (Math.random() < 0.24) {
          out[i] += (Math.random() * 2 - 1) * env * 0.055;
        }
      }

      let peak = 0.001;
      for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
      const norm = 0.65 / peak;
      for (let i = 0; i < N; i++) out[i] *= norm;
      result.push(buf);
    }
    return result;
  }

  public playLand(surface: SurfaceMaterial, impactSpeed: number, dropMeters = 1.0): void {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const strength = Math.min(1.6, Math.max(0.5, impactSpeed / 8.0));
    this.playFootstep(surface, strength > 0.9);

    if (dropMeters >= 1.65) {
      // Staggered second foot + subtle clothing knee-bend rustle proportional to drop height
      const dropNorm = Math.min(1, (dropMeters - 1.65) / 5.85);
      setTimeout(() => this.playFootstep(surface, dropNorm > 0.45), 38);

      if (this.noiseBuffer) {
        const now = this.ctx.currentTime;
        const cloth = this.ctx.createBufferSource();
        cloth.buffer = this.noiseBuffer;
        cloth.playbackRate.value = 1.15;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1350;
        bp.Q.value = 1.3;

        const cg = this.ctx.createGain();
        const peak = 0.035 + dropNorm * 0.065;
        cg.gain.setValueAtTime(0.001, now + 0.02);
        cg.gain.linearRampToValueAtTime(peak, now + 0.08);
        cg.gain.exponentialRampToValueAtTime(0.0008, now + 0.28 + dropNorm * 0.14);

        cloth.connect(bp);
        bp.connect(cg);
        cg.connect(this.dryBus);
        cloth.start(now + 0.02, 0.7, 0.45);
      }
    } else if (strength > 1.05) {
      setTimeout(() => this.playFootstep(surface, false), 48);
    }
  }

  /**
   * Realistic shoe-sole push against dry wooden bookcase during Vertical or Horizontal Wallrun.
   */
  public playWallStep(verticalPush: boolean): void {
    if (!this.ctx || !this.dryBus || !this.wetBus || this.wallPushBuffers.length === 0) return;
    const now = this.ctx.currentTime;
    this.footLeft = !this.footLeft;

    const buf = this.wallPushBuffers[Math.floor(Math.random() * this.wallPushBuffers.length)];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (this.footLeft ? 0.96 : 1.05) * (verticalPush ? 0.95 : 1.06);

    const drySend = this.ctx.createGain();
    drySend.gain.value = verticalPush ? 0.26 : 0.19;

    const wetSend = this.ctx.createGain();
    wetSend.gain.value = verticalPush ? 0.11 : 0.08;

    src.connect(drySend);
    src.connect(wetSend);
    drySend.connect(this.dryBus);
    wetSend.connect(this.wetBus);
    src.start(now);
  }

  /**
   * Sprint power-slide foley across dusty wood planks or stone slab.
   */
  public playSlide(surface: SurfaceMaterial): void {
    if (!this.ctx || !this.dryBus || !this.wetBus) return;
    const buf = surface === 'stone' ? this.stoneSlideBuffer : this.woodSlideBuffer;
    if (!buf) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const drySend = this.ctx.createGain();
    drySend.gain.value = 0.28;

    const wetSend = this.ctx.createGain();
    wetSend.gain.value = 0.10;

    src.connect(drySend);
    src.connect(wetSend);
    drySend.connect(this.dryBus);
    wetSend.connect(this.wetBus);
    src.start(now);
  }

  private createWallPushBuffers(ctx: AudioContext, count: number): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const N = Math.floor(sr * 0.15);
    const result: AudioBuffer[] = [];

    for (let v = 0; v < count; v++) {
      const buf = ctx.createBuffer(1, N, sr);
      const out = buf.getChannelData(0);
      const p = 0.95 + v * 0.04;

      // Firm rubber-sole push on solid vertical oak stile + dry sole scuff
      const modes = [
        { f: 185 * p,  tau: 0.013, w: 0.36 },
        { f: 420 * p,  tau: 0.010, w: 0.50 },
        { f: 940 * p,  tau: 0.007, w: 0.46 },
        { f: 1880 * p, tau: 0.0045, w: 0.32 },
      ];
      const exLen = Math.floor(0.0032 * sr);
      const ex = new Float32Array(exLen);
      for (let i = 0; i < exLen; i++) {
        ex[i] = (Math.random() * 2 - 1) * Math.sin((i / exLen) * Math.PI);
      }
      for (const m of modes) {
        const omega = (2 * Math.PI * m.f) / sr;
        const r = Math.exp(-1 / (m.tau * sr));
        const a1 = -2 * r * Math.cos(omega);
        const a2 = r * r;
        let y1 = 0, y2 = 0;
        for (let i = 0; i < N; i++) {
          const x = i < exLen ? ex[i] : 0;
          const y = (1 - r) * m.w * x - a1 * y1 - a2 * y2;
          y2 = y1;
          y1 = y;
          out[i] += y;
        }
      }

      // Upward sole push friction across wood grain (15ms..85ms)
      let bp1 = 0, bp2 = 0;
      const fScuff = 1450 + v * 110;
      const rS = Math.exp(-1 / (0.0005 * sr));
      const a1S = -2 * rS * Math.cos((2 * Math.PI * fScuff) / sr);
      const a2S = rS * rS;
      const scuffEnd = Math.floor(0.085 * sr);
      for (let i = Math.floor(0.008 * sr); i < scuffEnd; i++) {
        const u = i / scuffEnd;
        const env = Math.sin(u * Math.PI) * (1 - u * 0.4);
        const g = Math.random() < 0.14 ? Math.random() * 2 - 1 : 0;
        const y = (1 - rS) * g - a1S * bp1 - a2S * bp2;
        bp2 = bp1;
        bp1 = y;
        out[i] += y * env * 0.25;
      }

      let peak = 0.001;
      for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
      const norm = 0.58 / peak;
      for (let i = 0; i < N; i++) out[i] *= norm;
      result.push(buf);
    }
    return result;
  }

  private createSlideBuffer(ctx: AudioContext, surface: SurfaceMaterial): AudioBuffer {
    const sr = ctx.sampleRate;
    const dur = 0.68;
    const N = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, N, sr);
    const out = buf.getChannelData(0);

    let y1 = 0, y2 = 0;
    const fCenter = surface === 'stone' ? 2150 : 1280;
    const r = Math.exp(-1 / (0.00055 * sr));
    const a1 = -2 * r * Math.cos((2 * Math.PI * fCenter) / sr);
    const a2 = r * r;

    for (let i = 0; i < N; i++) {
      const t = i / N;
      const attack = Math.min(1, t / 0.08);
      const decay = Math.pow(1 - t, 1.45);
      const env = attack * decay;
      const density = surface === 'stone' ? 0.28 : 0.14;
      const grain = Math.random() < density ? (Math.random() * 2 - 1) : 0;
      const y = (1 - r) * grain - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y;
      out[i] = y * env;
    }

    let peak = 0.001;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
    const norm = 0.52 / peak;
    for (let i = 0; i < N; i++) out[i] *= norm;
    return buf;
  }

  public playFlashlightToggle(on: boolean): void {
    if (!this.ctx || !this.dryBus) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 2100 : 1620, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 2900 : 920, now + 0.022);

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1000;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.030);

    osc.connect(hp);
    hp.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playCeilingTransitionWhoosh(): void {
    if (!this.ctx || !this.noiseBuffer || !this.wetBus || !this.dryBus) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(180, now);
    bp.frequency.exponentialRampToValueAtTime(1250, now + 0.25);
    bp.frequency.exponentialRampToValueAtTime(240, now + 0.95);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.58, now + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.0);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryBus);
    g.connect(this.wetBus);
    src.start(now, 0.2, 1.05);
  }

  public playFatalImpact(): void {
    if (!this.ctx || !this.noiseBuffer || !this.dryBus || !this.wetBus) return;
    const now = this.ctx.currentTime;

    if (this.windGain) this.windGain.gain.setTargetAtTime(0, now, 0.02);
    if (this.fallSubGain) this.fallSubGain.gain.setTargetAtTime(0, now, 0.02);

    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(105, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.6);

    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.95, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.8);

    sub.connect(sg);
    sg.connect(this.dryBus);
    sg.connect(this.wetBus);
    sub.start(now);
    sub.stop(now + 0.85);

    const crash = this.ctx.createBufferSource();
    crash.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(150, now + 0.65);

    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.82, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    crash.connect(lp);
    lp.connect(cg);
    cg.connect(this.dryBus);
    cg.connect(this.wetBus);
    crash.start(now, 0, 0.75);

    // Dark dissonant ringing fading in blackout
    const ring = this.ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.value = 1975.5;
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(0.0001, now + 0.08);
    rg.gain.linearRampToValueAtTime(0.018, now + 0.35);
    rg.gain.exponentialRampToValueAtTime(0.0001, now + 2.5);
    ring.connect(rg);
    rg.connect(this.wetBus);
    ring.start(now + 0.08);
    ring.stop(now + 2.6);
  }
}
