/**
 * T1 Realistic Multi-Layered Formula 1 V10 / Turbo-Hybrid Audio Engine
 * - Warm WaveShaper exhaust saturation + dual resonant exhaust formants
 * - Turbocharger spool whistle + wastegate flutter on throttle lift-off
 * - Crisp gear upshift ignition-cut pop & downshift exhaust crackle/blip
 * - Layered aerodynamic wind rush, rubber tire drift howl, kerb bass rumble, metallic rail impact
 */
export class RaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Engine synth chain
  private engineGain: GainNode | null = null;
  private oscFund: OscillatorNode | null = null;
  private oscFifth: OscillatorNode | null = null;
  private oscOct: OscillatorNode | null = null;
  private oscScream: OscillatorNode | null = null;
  private formantLow: BiquadFilterNode | null = null;
  private formantHigh: BiquadFilterNode | null = null;
  private engineBodyLp: BiquadFilterNode | null = null;

  // Turbocharger spool layer
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // Tire screech / kerb / wind noise layers
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private musicTimer: number | null = null;
  private musicStep = 0;

  private volume = 0.72;
  private musicEnabled = false;
  private engineRunning = false;
  private mutedByVisibility = false;

  private lastGear = 1;
  private prevThrottle = 0;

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

  private makeExhaustSaturationCurve(drive = 3.2): Float32Array<ArrayBuffer> {
    const n = 1024;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) * 0.85;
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

      // Subtle master bus dynamics compressor so engine + tire + impacts punch cleanly without clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;

      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.92;
      this.sfxGain.connect(this.masterGain);

      this.setupEngineChain();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  private setupEngineChain(): void {
    if (!this.ctx || !this.sfxGain) return;

    const preMix = this.ctx.createGain();
    preMix.gain.value = 0.52;

    // 4-harmonic F1 V10 firing-order oscillator stack
    this.oscFund = this.ctx.createOscillator();
    this.oscFund.type = 'sawtooth';
    this.oscFund.frequency.value = 88;

    this.oscFifth = this.ctx.createOscillator();
    this.oscFifth.type = 'sawtooth';
    this.oscFifth.frequency.value = 132;

    this.oscOct = this.ctx.createOscillator();
    this.oscOct.type = 'triangle';
    this.oscOct.frequency.value = 176;

    this.oscScream = this.ctx.createOscillator();
    this.oscScream.type = 'sawtooth';
    this.oscScream.frequency.value = 264;

    const gFund = this.ctx.createGain();
    gFund.gain.value = 0.5;
    const gFifth = this.ctx.createGain();
    gFifth.gain.value = 0.34;
    const gOct = this.ctx.createGain();
    gOct.gain.value = 0.38;
    const gScream = this.ctx.createGain();
    gScream.gain.value = 0.22;

    this.oscFund.connect(gFund).connect(preMix);
    this.oscFifth.connect(gFifth).connect(preMix);
    this.oscOct.connect(gOct).connect(preMix);
    this.oscScream.connect(gScream).connect(preMix);

    // Exhaust saturation WaveShaper
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.makeExhaustSaturationCurve(2.8);
    shaper.oversample = '2x';
    preMix.connect(shaper);

    // Parallel resonant exhaust formants (gives authentic F1 intake/exhaust throat character!)
    this.formantLow = this.ctx.createBiquadFilter();
    this.formantLow.type = 'bandpass';
    this.formantLow.frequency.value = 460;
    this.formantLow.Q.value = 2.4;

    this.formantHigh = this.ctx.createBiquadFilter();
    this.formantHigh.type = 'bandpass';
    this.formantHigh.frequency.value = 1350;
    this.formantHigh.Q.value = 3.1;

    this.engineBodyLp = this.ctx.createBiquadFilter();
    this.engineBodyLp.type = 'lowpass';
    this.engineBodyLp.frequency.value = 1800;
    this.engineBodyLp.Q.value = 1.2;

    const fLowGain = this.ctx.createGain();
    fLowGain.gain.value = 0.95;
    const fHighGain = this.ctx.createGain();
    fHighGain.gain.value = 0.65;
    const bodyGain = this.ctx.createGain();
    bodyGain.gain.value = 0.45;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0001;

    shaper.connect(this.formantLow).connect(fLowGain).connect(this.engineGain);
    shaper.connect(this.formantHigh).connect(fHighGain).connect(this.engineGain);
    shaper.connect(this.engineBodyLp).connect(bodyGain).connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.oscFund.start();
    this.oscFifth.start();
    this.oscOct.start();
    this.oscScream.start();

    // High-RPM Turbocharger spool whistle
    this.turboOsc = this.ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 2600;
    this.turboGain = this.ctx.createGain();
    this.turboGain.gain.value = 0.0001;
    this.turboOsc.connect(this.turboGain).connect(this.sfxGain);
    this.turboOsc.start();

    // Shared white-noise buffer for tire screech, kerb thump, and aerodynamic wind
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
    this.tireFilter.frequency.value = 1350;
    this.tireFilter.Q.value = 4.8;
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

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (enabled) this.startMusicLoop();
    else this.stopMusicLoop();
  }

  private startMusicLoop(): void {
    if (this.musicTimer !== null) return;
    // Sleek coastal synthwave arpeggio bassline (A minor / F / C / G)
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
      filt.frequency.setValueAtTime(980, now);
      filt.frequency.exponentialRampToValueAtTime(220, now + 0.17);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.052, now + 0.012);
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
    if (!active && this.ctx && this.engineGain && this.turboGain && this.tireGain && this.windGain) {
      const now = this.ctx.currentTime;
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.turboGain.gain.setTargetAtTime(0.0001, now, 0.06);
      this.tireGain.gain.setTargetAtTime(0.0001, now, 0.06);
      this.windGain.gain.setTargetAtTime(0.0001, now, 0.08);
    }
  }

  private playShiftPop(upshift: boolean): void {
    if (!this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    // Short ignition-cut exhaust bark
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(upshift ? 185 : 240, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.055);
    g.gain.setValueAtTime(upshift ? 0.16 : 0.11, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public updateTelemetry(
    rpm: number,
    throttle: number,
    speedKmh: number,
    driftIntensity: number,
    onKerb: boolean,
    gear = 1
  ): void {
    if (
      !this.engineRunning ||
      !this.ctx ||
      !this.engineGain ||
      !this.oscFund ||
      !this.oscFifth ||
      !this.oscOct ||
      !this.oscScream ||
      !this.formantLow ||
      !this.formantHigh ||
      !this.engineBodyLp ||
      !this.turboOsc ||
      !this.turboGain ||
      !this.tireFilter ||
      !this.tireGain ||
      !this.windFilter ||
      !this.windGain
    ) {
      return;
    }
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const r = Math.max(0.08, Math.min(1.06, rpm));

    // Detect crisp upshift / downshift bark
    if (gear !== this.lastGear && speedKmh > 35 && gear > 0 && this.lastGear > 0) {
      this.playShiftPop(gear > this.lastGear);
      // Brief 35ms torque-cut dip on upshift
      if (gear > this.lastGear) {
        this.engineGain.gain.setValueAtTime(0.03, now);
      }
    }
    this.lastGear = gear;

    // Authentic F1 V10/Hybrid firing frequency sweep (76 Hz idle -> 340 Hz 15,000 RPM scream!)
    const baseFreq = 76 + Math.pow(r, 1.15) * 268;
    this.oscFund.frequency.setTargetAtTime(baseFreq, now, 0.024);
    this.oscFifth.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.024);
    this.oscOct.frequency.setTargetAtTime(baseFreq * 2.004, now, 0.024);
    this.oscScream.frequency.setTargetAtTime(baseFreq * 3.0, now, 0.024);

    // Exhaust formant sweep opens dynamically with RPM and throttle load
    this.formantLow.frequency.setTargetAtTime(340 + r * 680 + throttle * 160, now, 0.03);
    this.formantHigh.frequency.setTargetAtTime(1050 + r * 2150 + throttle * 450, now, 0.03);
    this.engineBodyLp.frequency.setTargetAtTime(650 + r * 2400 + throttle * 900, now, 0.035);

    const targetGain = 0.065 + throttle * 0.085 + r * 0.075;
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.045);

    // Turbocharger spool whistle under high load
    const turboFreq = 2200 + r * 3600 + throttle * 700;
    const turboLevel = throttle > 0.35 && r > 0.38 ? (r - 0.35) * 0.032 * throttle : 0.0001;
    this.turboOsc.frequency.setTargetAtTime(turboFreq, now, 0.07);
    this.turboGain.gain.setTargetAtTime(turboLevel, now, 0.08);

    // Subtle lift-off crackle when snapping off throttle at high RPM
    if (this.prevThrottle > 0.7 && throttle < 0.15 && r > 0.65 && speedKmh > 90) {
      this.playShiftPop(false);
    }
    this.prevThrottle = throttle;

    // Tire scrub / drift howl vs kerb rumble
    if (driftIntensity > 0.12 && speedKmh > 35) {
      this.tireFilter.frequency.setTargetAtTime(1280 + driftIntensity * 680, now, 0.035);
      this.tireFilter.Q.setTargetAtTime(5.2, now, 0.04);
      this.tireGain.gain.setTargetAtTime(Math.min(0.18, driftIntensity * 0.16), now, 0.04);
    } else if (onKerb && speedKmh > 25) {
      // Rhythmic serrated kerb rumble
      const pulse = 0.5 + 0.5 * Math.sin(now * (38 + speedKmh * 0.45));
      this.tireFilter.frequency.setTargetAtTime(150 + pulse * 95, now, 0.015);
      this.tireFilter.Q.setTargetAtTime(1.6, now, 0.02);
      this.tireGain.gain.setTargetAtTime(0.12, now, 0.02);
    } else {
      this.tireGain.gain.setTargetAtTime(0.0001, now, 0.06);
    }

    // High-speed aerodynamic wind rush
    const windAmt = Math.pow(Math.max(0, (speedKmh - 85) / 200), 1.5) * 0.085;
    this.windFilter.frequency.setTargetAtTime(360 + speedKmh * 4.2, now, 0.08);
    this.windGain.gain.setTargetAtTime(Math.max(0.0001, windAmt), now, 0.08);
  }

  public playUiClick(): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.026);
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isGo ? 987.77 : 493.88, now);
    const dur = isGo ? 0.36 : 0.13;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.24 : 0.16, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playRailHit(intensity = 0.7): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const c = Math.max(0.3, Math.min(1, intensity));

    // Deep barrier impact thud + crisp metallic crunch
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140 * c + 55, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.19);
    g.gain.setValueAtTime(0.32 * c, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // Metallic ring transient
    const clang = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clang.type = 'sawtooth';
    clang.frequency.setValueAtTime(640, now);
    clang.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    cg.gain.setValueAtTime(0.09 * c, now);
    cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    clang.connect(cg).connect(this.sfxGain);
    clang.start(now);
    clang.stop(now + 0.12);
  }

  public playFinishFanfare(isRecord: boolean): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const freqs = isRecord ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.15, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      osc.connect(g).connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }
}
