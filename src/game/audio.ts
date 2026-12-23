/**
 * T1 Audio Engine — Real Formula 1 Recordings (Default) + Custom T1 Voice + V10 Synth
 * - Default ('real'): Authentic phase-locked Formula 1 engine recordings (CC BY-SA 3.0 Wikimedia Commons):
 *     * Idle / Low RPM: 2008 McLaren-Mercedes MP4-23 V8 (/audio/f1-real-idle.mp3)
 *     * Mid-RPM Full Throttle Roar: 2009 Scuderia Ferrari F60 V8 (/audio/f1-real-mid.mp3)
 *     * High-RPM 19,000 RPM Scream: 2005 Red Bull-Cosworth RB1 V10 (/audio/f1-real-high.mp3)
 *     * Upshift / Launch Snap: 2009 Scuderia Ferrari F60 (/audio/f1-real-shift.mp3)
 *   Smooth 3-band equal-power RPM crossfade + gear-synced pitch tracking + throttle load EQ + overrun exhaust pops!
 * - Optional ('voice'): Custom recorded user vocal F1 loops (/audio/t1-voice-*.mp3)
 * - Optional ('synth'): Procedural V10/Hybrid synth backup
 * - Plus realistic tire screech, serrated kerb bass thumps, high-speed aerodynamic wind & metallic Armco impact
 */
export type EngineAudioMode = 'real' | 'voice' | 'synth';

export class RaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Real Formula 1 3-Band Engine buffers & live nodes
  private realIdleBuf: AudioBuffer | null = null;
  private realMidBuf: AudioBuffer | null = null;
  private realHighBuf: AudioBuffer | null = null;
  private realShiftBuf: AudioBuffer | null = null;
  private realLoading = false;
  private realLoaded = false;

  private realIdleSrc: AudioBufferSourceNode | null = null;
  private realMidSrc: AudioBufferSourceNode | null = null;
  private realHighSrc: AudioBufferSourceNode | null = null;
  private realIdleGain: GainNode | null = null;
  private realMidGain: GainNode | null = null;
  private realHighGain: GainNode | null = null;
  private realBusGain: GainNode | null = null;
  private realFilter: BiquadFilterNode | null = null;

  // Custom T1 Voice Engine buffers & live nodes
  private voiceLowBuf: AudioBuffer | null = null;
  private voiceHighBuf: AudioBuffer | null = null;
  private voiceShiftBuf: AudioBuffer | null = null;
  private voiceLoading = false;
  private voiceLoaded = false;

  private voiceLowSrc: AudioBufferSourceNode | null = null;
  private voiceHighSrc: AudioBufferSourceNode | null = null;
  private voiceLowGain: GainNode | null = null;
  private voiceHighGain: GainNode | null = null;
  private voiceBusGain: GainNode | null = null;
  private voiceFilter: BiquadFilterNode | null = null;

  // Shared subtle mechanical sub-bass body underneath sampled engines
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;

  // Procedural F1 V10/Hybrid synth chain
  private engineGain: GainNode | null = null;
  private oscFund: OscillatorNode | null = null;
  private oscFifth: OscillatorNode | null = null;
  private oscOct: OscillatorNode | null = null;
  private oscScream: OscillatorNode | null = null;
  private formantLow: BiquadFilterNode | null = null;
  private formantHigh: BiquadFilterNode | null = null;
  private engineBodyLp: BiquadFilterNode | null = null;

  // High-RPM sequential transmission / turbo whine layer
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // Tire screech / wind noise layers
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private musicTimer: number | null = null;
  private musicStep = 0;

  private volume = 0.78;
  private engineMode: EngineAudioMode = 'real';
  private musicEnabled = false;
  private engineRunning = false;
  private mutedByVisibility = false;

  private lastGear = 1;
  private prevThrottle = 0;
  private lastKerbPulse = 0;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      this.mutedByVisibility = document.hidden;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(
          this.mutedByVisibility ? 0 : this.volume,
          this.ctx.currentTime,
          0.04
        );
      }
    });
  }

  private makeExhaustSaturationCurve(drive = 2.8): Float32Array<ArrayBuffer> {
    const n = 1024;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) * 0.88;
    }
    return curve;
  }

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.mutedByVisibility ? 0 : this.volume;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -11;
      comp.knee.value = 16;
      comp.ratio.value = 4.2;
      comp.attack.value = 0.003;
      comp.release.value = 0.11;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.95;
      this.sfxGain.connect(this.masterGain);

      this.setupEngineChain();
      if (this.engineMode === 'real') this.loadRealF1Samples();
      else if (this.engineMode === 'voice') this.loadVoiceSamples();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  private async decodeAudioUrl(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok || !this.ctx) return null;
      const arr = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private async loadRealF1Samples(): Promise<void> {
    if (!this.ctx || this.realLoading || this.realLoaded) return;
    this.realLoading = true;
    try {
      const [idle, mid, high, shift] = await Promise.all([
        this.decodeAudioUrl('/audio/f1-real-idle.mp3'),
        this.decodeAudioUrl('/audio/f1-real-mid.mp3'),
        this.decodeAudioUrl('/audio/f1-real-high.mp3'),
        this.decodeAudioUrl('/audio/f1-real-shift.mp3'),
      ]);
      this.realIdleBuf = idle;
      this.realMidBuf = mid;
      this.realHighBuf = high;
      this.realShiftBuf = shift;
      if (idle && mid && high) {
        this.realLoaded = true;
        this.startRealF1LoopNodes();
      }
    } finally {
      this.realLoading = false;
    }
  }

  private startRealF1LoopNodes(): void {
    if (!this.ctx || !this.sfxGain || !this.realIdleBuf || !this.realMidBuf || !this.realHighBuf) return;
    if (this.realIdleSrc) return;

    this.realBusGain = this.ctx.createGain();
    this.realBusGain.gain.value = 0.0001;

    // Warm motorsport cabinet EQ + throttle-responsive lowpass
    const presence = this.ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 950;
    presence.Q.value = 1.2;
    presence.gain.value = 2.8;

    this.realFilter = this.ctx.createBiquadFilter();
    this.realFilter.type = 'lowpass';
    this.realFilter.frequency.value = 4600;
    this.realFilter.Q.value = 0.85;

    const sat = this.ctx.createWaveShaper();
    sat.curve = this.makeExhaustSaturationCurve(1.32);
    sat.oversample = '2x';

    this.realIdleGain = this.ctx.createGain();
    this.realIdleGain.gain.value = 0.85;
    this.realMidGain = this.ctx.createGain();
    this.realMidGain.gain.value = 0.0;
    this.realHighGain = this.ctx.createGain();
    this.realHighGain.gain.value = 0.0;

    this.realIdleSrc = this.ctx.createBufferSource();
    this.realIdleSrc.buffer = this.realIdleBuf;
    this.realIdleSrc.loop = true;
    this.realIdleSrc.playbackRate.value = 0.92;

    this.realMidSrc = this.ctx.createBufferSource();
    this.realMidSrc.buffer = this.realMidBuf;
    this.realMidSrc.loop = true;
    this.realMidSrc.playbackRate.value = 0.82;

    this.realHighSrc = this.ctx.createBufferSource();
    this.realHighSrc.buffer = this.realHighBuf;
    this.realHighSrc.loop = true;
    this.realHighSrc.playbackRate.value = 0.86;

    this.realIdleSrc.connect(this.realIdleGain).connect(sat);
    this.realMidSrc.connect(this.realMidGain).connect(sat);
    this.realHighSrc.connect(this.realHighGain).connect(sat);
    sat.connect(presence).connect(this.realFilter).connect(this.realBusGain).connect(this.sfxGain);

    this.realIdleSrc.start();
    this.realMidSrc.start();
    this.realHighSrc.start();
  }

  private async loadVoiceSamples(): Promise<void> {
    if (!this.ctx || this.voiceLoading || this.voiceLoaded) return;
    this.voiceLoading = true;
    try {
      const [low, high, shift] = await Promise.all([
        this.decodeAudioUrl('/audio/t1-voice-low.mp3'),
        this.decodeAudioUrl('/audio/t1-voice-high.mp3'),
        this.decodeAudioUrl('/audio/t1-voice-shift.mp3'),
      ]);
      this.voiceLowBuf = low;
      this.voiceHighBuf = high;
      this.voiceShiftBuf = shift;
      if (low && high) {
        this.voiceLoaded = true;
        this.startVoiceLoopNodes();
      }
    } finally {
      this.voiceLoading = false;
    }
  }

  private startVoiceLoopNodes(): void {
    if (!this.ctx || !this.sfxGain || !this.voiceLowBuf || !this.voiceHighBuf) return;
    if (this.voiceLowSrc) return;

    this.voiceBusGain = this.ctx.createGain();
    this.voiceBusGain.gain.value = 0.0001;

    this.voiceFilter = this.ctx.createBiquadFilter();
    this.voiceFilter.type = 'lowpass';
    this.voiceFilter.frequency.value = 3200;
    this.voiceFilter.Q.value = 0.9;

    const sat = this.ctx.createWaveShaper();
    sat.curve = this.makeExhaustSaturationCurve(1.45);
    sat.oversample = '2x';

    this.voiceLowGain = this.ctx.createGain();
    this.voiceLowGain.gain.value = 0.85;
    this.voiceHighGain = this.ctx.createGain();
    this.voiceHighGain.gain.value = 0.0;

    this.voiceLowSrc = this.ctx.createBufferSource();
    this.voiceLowSrc.buffer = this.voiceLowBuf;
    this.voiceLowSrc.loop = true;
    this.voiceLowSrc.playbackRate.value = 0.85;

    this.voiceHighSrc = this.ctx.createBufferSource();
    this.voiceHighSrc.buffer = this.voiceHighBuf;
    this.voiceHighSrc.loop = true;
    this.voiceHighSrc.playbackRate.value = 1.0;

    this.voiceLowSrc.connect(this.voiceLowGain).connect(sat);
    this.voiceHighSrc.connect(this.voiceHighGain).connect(sat);
    sat.connect(this.voiceFilter).connect(this.voiceBusGain).connect(this.sfxGain);

    this.voiceLowSrc.start();
    this.voiceHighSrc.start();
  }

  private setupEngineChain(): void {
    if (!this.ctx || !this.sfxGain) return;

    // Shared deep mechanical sub-bass body for sampled engines
    this.subOsc = this.ctx.createOscillator();
    this.subOsc.type = 'triangle';
    this.subOsc.frequency.value = 62;
    this.subGain = this.ctx.createGain();
    this.subGain.gain.value = 0.0001;
    this.subOsc.connect(this.subGain).connect(this.sfxGain);
    this.subOsc.start();

    // Procedural V10/Hybrid Synth Chain (backup + selectable in Settings)
    const sum = this.ctx.createGain();
    sum.gain.value = 0.42;

    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.makeExhaustSaturationCurve(3.4);
    shaper.oversample = '2x';

    this.formantLow = this.ctx.createBiquadFilter();
    this.formantLow.type = 'peaking';
    this.formantLow.frequency.value = 280;
    this.formantLow.Q.value = 2.2;
    this.formantLow.gain.value = 6.5;

    this.formantHigh = this.ctx.createBiquadFilter();
    this.formantHigh.type = 'peaking';
    this.formantHigh.frequency.value = 1150;
    this.formantHigh.Q.value = 2.6;
    this.formantHigh.gain.value = 5.0;

    this.engineBodyLp = this.ctx.createBiquadFilter();
    this.engineBodyLp.type = 'lowpass';
    this.engineBodyLp.frequency.value = 1900;
    this.engineBodyLp.Q.value = 1.1;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0001;

    sum
      .connect(shaper)
      .connect(this.formantLow)
      .connect(this.formantHigh)
      .connect(this.engineBodyLp)
      .connect(this.engineGain)
      .connect(this.sfxGain);

    const g1 = this.ctx.createGain();
    g1.gain.value = 0.52;
    const g2 = this.ctx.createGain();
    g2.gain.value = 0.36;
    const g3 = this.ctx.createGain();
    g3.gain.value = 0.28;
    const g4 = this.ctx.createGain();
    g4.gain.value = 0.16;

    this.oscFund = this.ctx.createOscillator();
    this.oscFund.type = 'sawtooth';
    this.oscFund.frequency.value = 84;
    this.oscFund.connect(g1).connect(sum);

    this.oscFifth = this.ctx.createOscillator();
    this.oscFifth.type = 'sawtooth';
    this.oscFifth.frequency.value = 126;
    this.oscFifth.connect(g2).connect(sum);

    this.oscOct = this.ctx.createOscillator();
    this.oscOct.type = 'triangle';
    this.oscOct.frequency.value = 168;
    this.oscOct.connect(g3).connect(sum);

    this.oscScream = this.ctx.createOscillator();
    this.oscScream.type = 'square';
    this.oscScream.frequency.value = 252;
    this.oscScream.connect(g4).connect(sum);

    this.oscFund.start();
    this.oscFifth.start();
    this.oscOct.start();
    this.oscScream.start();

    // High-RPM Turbo / Gearbox whine
    this.turboOsc = this.ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2600;
    this.turboGain = this.ctx.createGain();
    this.turboGain.gain.value = 0.0001;
    this.turboOsc.connect(this.turboGain).connect(this.sfxGain);
    this.turboOsc.start();

    // Shared white-noise buffer for tire screech & aerodynamic wind
    const bufLen = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const tireSrc = this.ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;
    this.tireFilter = this.ctx.createBiquadFilter();
    this.tireFilter.type = 'bandpass';
    this.tireFilter.frequency.value = 1420;
    this.tireFilter.Q.value = 5.2;
    this.tireGain = this.ctx.createGain();
    this.tireGain.gain.value = 0.0001;
    tireSrc.connect(this.tireFilter).connect(this.tireGain).connect(this.sfxGain);
    tireSrc.start();

    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 520;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0001;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.sfxGain);
    windSrc.start();
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx && !this.mutedByVisibility) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setEngineMode(mode: EngineAudioMode): void {
    this.engineMode = mode;
    if (mode === 'real' && this.ctx && !this.realLoaded) {
      this.loadRealF1Samples();
    } else if (mode === 'voice' && this.ctx && !this.voiceLoaded) {
      this.loadVoiceSamples();
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (enabled) this.startMusicLoop();
    else this.stopMusicLoop();
  }

  private startMusicLoop(): void {
    if (this.musicTimer !== null) return;
    const bass = [110, 110, 164.81, 130.81, 87.31, 87.31, 130.81, 146.83, 130.81, 130.81, 196, 164.81, 98, 98, 146.83, 123.47];
    this.musicTimer = window.setInterval(() => {
      if (!this.musicEnabled || !this.ctx || !this.masterGain || this.mutedByVisibility || this.volume <= 0.01) return;
      if (this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const freq = bass[this.musicStep % bass.length];
      this.musicStep++;

      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(920, now);
      filt.frequency.exponentialRampToValueAtTime(210, now + 0.17);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      osc.connect(filt).connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.2);
    }, 185);
  }

  private stopMusicLoop(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public setEngineActive(active: boolean): void {
    this.engineRunning = active;
    if (!active && this.ctx) {
      const now = this.ctx.currentTime;
      this.realBusGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.voiceBusGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.subGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.turboGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.tireGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.windGain?.gain.setTargetAtTime(0.0001, now, 0.08);
    }
  }

  private playShiftPop(upshift: boolean, gear: number): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;

    if (this.engineMode === 'real' && this.realShiftBuf) {
      // Crisp real Ferrari F60 seamless gearbox shift / downshift blip
      const src = this.ctx.createBufferSource();
      src.buffer = this.realShiftBuf;
      src.playbackRate.value = upshift ? 0.96 + gear * 0.08 : 1.15 + gear * 0.06;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(upshift ? 0.28 : 0.34, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (upshift ? 0.18 : 0.28));
      src.connect(g).connect(this.sfxGain);
      src.start(now);
      src.stop(now + 0.32);
    } else if (this.engineMode === 'voice' && this.voiceShiftBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.voiceShiftBuf;
      src.playbackRate.value = upshift ? 0.92 + gear * 0.11 : 0.78 + gear * 0.08;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(upshift ? 0.34 : 0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(g).connect(this.sfxGain);
      src.start(now);
      src.stop(now + 0.3);
    }

    // Crisp mechanical exhaust ignition-cut pop
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(upshift ? 195 : 265, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.05);
    g.gain.setValueAtTime(upshift ? 0.16 : 0.12, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  private playKerbThump(speedKmh: number): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(72 + Math.min(45, speedKmh * 0.22), now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.045);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public updateTelemetry(
    rpm: number,
    throttle: number,
    speedKmh: number,
    driftIntensity: number,
    onKerb: boolean,
    gear = 1
  ): void {
    if (!this.engineRunning || !this.ctx || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const r = Math.max(0.08, Math.min(1.06, rpm));

    // Gear upshift / downshift detection with realistic F1 ignition-cut ducking!
    if (gear !== this.lastGear && speedKmh > 30 && gear > 0 && this.lastGear > 0) {
      this.playShiftPop(gear > this.lastGear, gear);
      if (gear > this.lastGear) {
        this.realBusGain?.gain.setValueAtTime(0.05, now);
        this.voiceBusGain?.gain.setValueAtTime(0.08, now);
        this.engineGain?.gain.setValueAtTime(0.02, now);
      }
    }
    this.lastGear = gear;

    const useReal =
      this.engineMode === 'real' &&
      this.realLoaded &&
      this.realIdleSrc &&
      this.realMidSrc &&
      this.realHighSrc;
    const useVoice =
      this.engineMode === 'voice' &&
      this.voiceLoaded &&
      this.voiceLowSrc &&
      this.voiceHighSrc;

    if (useReal) {
      // Mute other engine engines cleanly
      this.voiceBusGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.04);

      // Authentic 3-band F1 V8/V10 pitch tracking & smooth equal-power RPM crossfade!
      const gearPitchBoost = Math.max(0, gear - 1) * 0.032;
      const idleRate = 0.84 + r * 0.95 + gearPitchBoost * 0.4;
      const midRate = 0.56 + Math.pow(r, 1.04) * 0.72 + gearPitchBoost * 0.55;
      const highRate = 0.62 + Math.pow(r, 1.08) * 0.74 + gearPitchBoost * 0.65;

      this.realIdleSrc!.playbackRate.setTargetAtTime(idleRate, now, 0.026);
      this.realMidSrc!.playbackRate.setTargetAtTime(midRate, now, 0.026);
      this.realHighSrc!.playbackRate.setTargetAtTime(highRate, now, 0.026);

      // Smooth 3-zone weights: Idle (0.08..0.42) -> Mid Ferrari F60 V8 (0.28..0.78) -> High Cosworth V10 Scream (0.58..1.05)
      const wIdle = Math.max(0, Math.min(1, 1 - (r - 0.16) / 0.34));
      const wHigh = Math.max(0, Math.min(1, (r - 0.54) / 0.36));
      const wMid = Math.max(0, 1 - wIdle * 0.85 - wHigh * 0.62);

      // Equal-power sqrt weighting so total loudness never dips between bands
      this.realIdleGain!.gain.setTargetAtTime(Math.sqrt(wIdle) * 0.78, now, 0.035);
      this.realMidGain!.gain.setTargetAtTime(Math.sqrt(wMid) * 0.94, now, 0.035);
      this.realHighGain!.gain.setTargetAtTime(Math.sqrt(wHigh) * 1.0, now, 0.035);

      const load = 0.34 + throttle * 0.56 + r * 0.16;
      this.realBusGain!.gain.setTargetAtTime(Math.min(0.82, load * 0.54), now, 0.038);
      // Off-throttle deepens/muffles exhaust; full throttle opens screaming upper harmonics!
      this.realFilter!.frequency.setTargetAtTime(1450 + r * 5800 + throttle * 4200, now, 0.045);

      if (this.subOsc && this.subGain) {
        this.subOsc.frequency.setTargetAtTime(52 + r * 128, now, 0.028);
        this.subGain.gain.setTargetAtTime(0.04 + throttle * 0.065, now, 0.045);
      }
    } else if (useVoice) {
      this.realBusGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.04);

      const gearOffset = Math.max(0, gear - 1) * 0.055;
      const lowRate = 0.66 + Math.pow(r, 1.05) * 0.88 + gearOffset * 0.45;
      const highRate = 0.80 + Math.pow(r, 1.12) * 1.12 + gearOffset * 0.6;

      this.voiceLowSrc!.playbackRate.setTargetAtTime(lowRate, now, 0.032);
      this.voiceHighSrc!.playbackRate.setTargetAtTime(highRate, now, 0.032);

      const blend = Math.max(0, Math.min(1, (r - 0.34) / 0.44));
      this.voiceLowGain!.gain.setTargetAtTime(Math.cos(blend * Math.PI * 0.5) * 0.95, now, 0.04);
      this.voiceHighGain!.gain.setTargetAtTime(Math.sin(blend * Math.PI * 0.5) * 1.0, now, 0.04);

      const load = 0.36 + throttle * 0.56 + r * 0.14;
      this.voiceBusGain!.gain.setTargetAtTime(Math.min(0.88, load * 0.62), now, 0.045);
      this.voiceFilter!.frequency.setTargetAtTime(1600 + r * 3800 + throttle * 1600, now, 0.05);

      if (this.subOsc && this.subGain) {
        this.subOsc.frequency.setTargetAtTime(48 + r * 115, now, 0.03);
        this.subGain.gain.setTargetAtTime(0.05 + throttle * 0.075, now, 0.05);
      }
    } else if (
      this.engineGain &&
      this.oscFund &&
      this.oscFifth &&
      this.oscOct &&
      this.oscScream &&
      this.formantLow &&
      this.formantHigh &&
      this.engineBodyLp
    ) {
      this.realBusGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.voiceBusGain?.gain.setTargetAtTime(0.0001, now, 0.04);
      this.subGain?.gain.setTargetAtTime(0.0001, now, 0.04);

      const baseFreq = 76 + Math.pow(r, 1.15) * 276;
      this.oscFund.frequency.setTargetAtTime(baseFreq, now, 0.024);
      this.oscFifth.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.024);
      this.oscOct.frequency.setTargetAtTime(baseFreq * 2.004, now, 0.024);
      this.oscScream.frequency.setTargetAtTime(baseFreq * 3.0, now, 0.024);

      this.formantLow.frequency.setTargetAtTime(220 + r * 380, now, 0.04);
      this.formantHigh.frequency.setTargetAtTime(920 + r * 1750, now, 0.04);
      this.engineBodyLp.frequency.setTargetAtTime(1200 + r * 3900 + throttle * 1300, now, 0.045);

      const loadGain = 0.085 + throttle * 0.145 + r * 0.055;
      this.engineGain.gain.setTargetAtTime(loadGain, now, 0.04);
    }

    // Subtle straight-cut F1 gearbox / turbo whine at high speed
    if (this.turboOsc && this.turboGain) {
      const turboFreq = 2200 + r * 3400 + (speedKmh / 315) * 950;
      this.turboOsc.frequency.setTargetAtTime(turboFreq, now, 0.05);
      const liftOffFlutter = this.prevThrottle > 0.6 && throttle < 0.2 ? 0.02 : 0;
      const turboScale = useReal ? 0.022 : useVoice ? 0.025 : 0.05;
      const turboLevel = (r > 0.56 ? (r - 0.56) * turboScale * (0.4 + throttle * 0.6) : 0.0001) + liftOffFlutter;
      this.turboGain.gain.setTargetAtTime(turboLevel, now, 0.05);
    }
    this.prevThrottle = throttle;

    // Tire screech in high-load drift / slip
    if (this.tireFilter && this.tireGain) {
      const screech = Math.max(0, Math.min(1, driftIntensity)) * (speedKmh > 30 ? 1 : 0);
      this.tireFilter.frequency.setTargetAtTime(1180 + screech * 760, now, 0.04);
      this.tireGain.gain.setTargetAtTime(screech * 0.15, now, 0.04);
    }

    // Rhythmic serrated apex kerb rumble pulses
    if (onKerb && speedKmh > 45) {
      const interval = Math.max(0.032, 0.11 - (speedKmh / 300) * 0.075);
      if (now - this.lastKerbPulse > interval) {
        this.lastKerbPulse = now;
        this.playKerbThump(speedKmh);
      }
    }

    // Aerodynamic wind rush above 95 km/h
    if (this.windFilter && this.windGain) {
      const windNorm = Math.max(0, Math.min(1, (speedKmh - 85) / 230));
      this.windFilter.frequency.setTargetAtTime(340 + windNorm * 1350, now, 0.08);
      this.windGain.gain.setTargetAtTime(windNorm * windNorm * 0.12, now, 0.08);
    }
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    if (isGo) osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.18);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.24 : 0.17, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (isGo ? 0.42 : 0.2));
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.45 : 0.22));

    if (isGo && this.engineMode === 'real' && this.realShiftBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.realShiftBuf;
      src.playbackRate.value = 1.04;
      const vg = this.ctx.createGain();
      vg.gain.setValueAtTime(0.45, now);
      vg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      src.connect(vg).connect(this.sfxGain);
      src.start(now);
      src.stop(now + 0.45);
    } else if (isGo && this.engineMode === 'voice' && this.voiceShiftBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.voiceShiftBuf;
      src.playbackRate.value = 1.05;
      const vg = this.ctx.createGain();
      vg.gain.setValueAtTime(0.42, now);
      vg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      src.connect(vg).connect(this.sfxGain);
      src.start(now);
      src.stop(now + 0.5);
    }
  }

  public playRailHit(intensity = 0.7): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1, intensity));

    // Metallic Armco thud
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    g.gain.setValueAtTime(0.28 * clamped, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // Carbon/metal scrape transient
    const bufLen = Math.floor(this.ctx.sampleRate * 0.14);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.28));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1850;
    bp.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.22 * clamped;
    src.connect(bp).connect(ng).connect(this.sfxGain);
    src.start(now);
  }

  public playFinishFanfare(isNewRecord: boolean): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const notes = isNewRecord ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = now + idx * 0.085;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(g).connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  public playUiClick(): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.032);
    g.gain.setValueAtTime(0.04, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.042);
  }
}
