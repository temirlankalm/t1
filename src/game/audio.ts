/**
 * T1 Audio Engine — Custom User Voice F1 Engine + Realistic V10/Hybrid Synth Backup
 * - Loads the custom recorded T1 voice loops (/audio/t1-voice-low.mp3, t1-voice-high.mp3, t1-voice-shift.mp3)
 * - Seamlessly crossfades low/high vocal loops with RPM-tracked playbackRate + throttle load + warm sub-bass
 * - Fires vocal shift/launch bark + exhaust pops on gear shifts
 * - Also includes a full procedural V10/Hybrid synth selectable in Settings
 * - Realistic tire screech, serrated kerb bass rumble, high-speed aerodynamic wind, metallic sparks/rail impact
 */
export class RaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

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

  // Turbo spool layer
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // Tire screech / kerb / wind noise layers
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private musicTimer: number | null = null;
  private musicStep = 0;

  private volume = 0.78;
  private engineMode: 'voice' | 'synth' = 'voice';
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
      comp.threshold.value = -12;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.94;
      this.sfxGain.connect(this.masterGain);

      this.setupEngineChain();
      this.loadVoiceSamples();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  private async loadVoiceSamples(): Promise<void> {
    if (!this.ctx || this.voiceLoading || this.voiceLoaded) return;
    this.voiceLoading = true;
    try {
      const loadOne = async (url: string): Promise<AudioBuffer | null> => {
        const res = await fetch(url);
        if (!res.ok || !this.ctx) return null;
        const arr = await res.arrayBuffer();
        return await this.ctx.decodeAudioData(arr);
      };
      const [low, high, shift] = await Promise.all([
        loadOne('/audio/t1-voice-low.mp3'),
        loadOne('/audio/t1-voice-high.mp3'),
        loadOne('/audio/t1-voice-shift.mp3'),
      ]);
      this.voiceLowBuf = low;
      this.voiceHighBuf = high;
      this.voiceShiftBuf = shift;
      if (low && high) {
        this.voiceLoaded = true;
        this.startVoiceLoopNodes();
      }
    } catch {
      // gracefully fall back to V10 synth if offline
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

    // Gentle motorsport warmth saturation on the voice bus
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

    // Subtle deep mechanical sub-bass body underneath the vocal engine so it feels powerful
    this.subOsc = this.ctx.createOscillator();
    this.subOsc.type = 'triangle';
    this.subOsc.frequency.value = 58;
    this.subGain = this.ctx.createGain();
    this.subGain.gain.value = 0.0001;
    this.subOsc.connect(this.subGain).connect(this.sfxGain);
    this.subOsc.start();
  }

  private setupEngineChain(): void {
    if (!this.ctx || !this.sfxGain) return;

    // Procedural V10/Hybrid Synth Chain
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

    // High-RPM Turbocharger whistle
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

  public setEngineMode(mode: 'voice' | 'synth'): void {
    this.engineMode = mode;
    if (mode === 'voice' && this.ctx && !this.voiceLoaded) {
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
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.voiceBusGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.subGain?.gain.setTargetAtTime(0.0001, now, 0.07);
      this.turboGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.tireGain?.gain.setTargetAtTime(0.0001, now, 0.06);
      this.windGain?.gain.setTargetAtTime(0.0001, now, 0.08);
    }
  }

  private playShiftPop(upshift: boolean, gear: number): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;

    // Trigger custom vocal shift bark in Voice mode!
    if (this.engineMode === 'voice' && this.voiceShiftBuf) {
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

    // Crisp mechanical exhaust bark
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(upshift ? 185 : 240, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.055);
    g.gain.setValueAtTime(upshift ? 0.14 : 0.1, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.065);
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

    // Gear upshift / downshift detection
    if (gear !== this.lastGear && speedKmh > 32 && gear > 0 && this.lastGear > 0) {
      this.playShiftPop(gear > this.lastGear, gear);
      if (gear > this.lastGear) {
        this.engineGain?.gain.setValueAtTime(0.02, now);
        this.voiceBusGain?.gain.setValueAtTime(0.08, now);
      }
    }
    this.lastGear = gear;

    const useVoice = this.engineMode === 'voice' && this.voiceLoaded && this.voiceLowSrc && this.voiceHighSrc;

    if (useVoice) {
      // Mute synth oscillators cleanly while Voice Engine is active
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.04);

      // Pitch-track low & high vocal recordings smoothly across the entire rev band!
      const gearOffset = Math.max(0, gear - 1) * 0.055;
      const lowRate = 0.66 + Math.pow(r, 1.05) * 0.88 + gearOffset * 0.45;
      const highRate = 0.80 + Math.pow(r, 1.12) * 1.12 + gearOffset * 0.6;

      this.voiceLowSrc!.playbackRate.setTargetAtTime(lowRate, now, 0.032);
      this.voiceHighSrc!.playbackRate.setTargetAtTime(highRate, now, 0.032);

      // Smooth equal-power crossfade from low growl -> high scream as RPM rises
      const blend = Math.max(0, Math.min(1, (r - 0.34) / 0.44));
      this.voiceLowGain!.gain.setTargetAtTime(Math.cos(blend * Math.PI * 0.5) * 0.95, now, 0.04);
      this.voiceHighGain!.gain.setTargetAtTime(Math.sin(blend * Math.PI * 0.5) * 1.0, now, 0.04);

      const load = 0.36 + throttle * 0.56 + r * 0.14;
      this.voiceBusGain!.gain.setTargetAtTime(Math.min(0.88, load * 0.62), now, 0.045);
      this.voiceFilter!.frequency.setTargetAtTime(1600 + r * 3800 + throttle * 1600, now, 0.05);

      // Subtle low mechanical rumble underneath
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

    // Subtle turbo whistle at high speed/RPM
    if (this.turboOsc && this.turboGain) {
      const turboFreq = 2100 + r * 3300 + (speedKmh / 315) * 900;
      this.turboOsc.frequency.setTargetAtTime(turboFreq, now, 0.05);
      const liftOffFlutter = this.prevThrottle > 0.6 && throttle < 0.2 ? 0.024 : 0;
      const turboLevel = (r > 0.58 ? (r - 0.58) * (useVoice ? 0.025 : 0.05) * (0.4 + throttle * 0.6) : 0.0001) + liftOffFlutter;
      this.turboGain.gain.setTargetAtTime(turboLevel, now, 0.05);
    }
    this.prevThrottle = throttle;

    // Tire screech in high-load drift / slip
    if (this.tireFilter && this.tireGain) {
      const screech = Math.max(0, Math.min(1, driftIntensity)) * (speedKmh > 35 ? 1 : 0);
      this.tireFilter.frequency.setTargetAtTime(1180 + screech * 760, now, 0.04);
      this.tireGain.gain.setTargetAtTime(screech * 0.14, now, 0.04);
    }

    // Rhythmic serrated apex kerb rumble pulses
    if (onKerb && speedKmh > 45) {
      const interval = Math.max(0.032, 0.11 - (speedKmh / 300) * 0.075);
      if (now - this.lastKerbPulse > interval) {
        this.lastKerbPulse = now;
        this.playKerbThump(speedKmh);
      }
    }

    // Aerodynamic wind rush above 100 km/h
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

    if (isGo && this.engineMode === 'voice' && this.voiceShiftBuf) {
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
