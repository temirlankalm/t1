/**
 * T1 Synthesized Web Audio Engine
 * - Tactile temr.dev UI click sounds
 * - Multi-oscillator Formula 1 engine synth driven by live RPM & throttle
 * - Filtered noise tire drift screech & kerb rumble
 * - Guardrail thud impact, F1 countdown tones, lap finish chord
 * - Optional minimalist ambient race pulse
 */
export class RaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private noiseGain: GainNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;

  private musicTimer: number | null = null;
  private musicStep = 0;

  private volume = 0.65;
  private musicEnabled = false;
  private engineRunning = false;
  private mutedByVisibility = false;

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

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.mutedByVisibility ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.85;
      this.sfxGain.connect(this.masterGain);

      this.setupEngineNodes();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  private setupEngineNodes(): void {
    if (!this.ctx || !this.sfxGain) return;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 320;
    this.engineFilter.Q.value = 2.6;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0001;

    this.oscMain = this.ctx.createOscillator();
    this.oscMain.type = 'sawtooth';
    this.oscMain.frequency.value = 85;

    this.oscHarm = this.ctx.createOscillator();
    this.oscHarm.type = 'triangle';
    this.oscHarm.frequency.value = 170;

    this.oscSub = this.ctx.createOscillator();
    this.oscSub.type = 'sine';
    this.oscSub.frequency.value = 42.5;

    const harmGain = this.ctx.createGain();
    harmGain.gain.value = 0.42;
    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.55;

    this.oscMain.connect(this.engineFilter);
    this.oscHarm.connect(harmGain);
    harmGain.connect(this.engineFilter);
    this.oscSub.connect(subGain);
    subGain.connect(this.engineFilter);

    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.oscMain.start();
    this.oscHarm.start();
    this.oscSub.start();

    // Filtered white noise for tire drift / kerb rumble
    const bufLen = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.noiseFilter = this.ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.value = 1150;
    this.noiseFilter.Q.value = 2.2;

    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.value = 0.0001;

    noiseSrc.connect(this.noiseFilter);
    this.noiseFilter.connect(this.noiseGain);
    this.noiseGain.connect(this.sfxGain);
    noiseSrc.start();
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx && !this.mutedByVisibility) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (enabled) {
      this.startMusicLoop();
    } else {
      this.stopMusicLoop();
    }
  }

  private startMusicLoop(): void {
    if (this.musicTimer !== null) return;
    // Minimalist architectural pulse (D minor 9th / A minor editorial vibe)
    const notes = [146.83, 220.0, 261.63, 329.63, 174.61, 220.0, 293.66, 329.63];
    this.musicTimer = window.setInterval(() => {
      if (!this.musicEnabled || !this.ctx || !this.masterGain || this.mutedByVisibility || this.volume <= 0.01) {
        return;
      }
      if (this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const freq = notes[this.musicStep % notes.length];
      this.musicStep++;

      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(620, now);
      filt.frequency.exponentialRampToValueAtTime(180, now + 0.32);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.055, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      osc.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);

      osc.start(now);
      osc.stop(now + 0.36);
    }, 260);
  }

  private stopMusicLoop(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public setEngineActive(active: boolean): void {
    this.engineRunning = active;
    if (!active && this.ctx && this.engineGain && this.noiseGain) {
      const now = this.ctx.currentTime;
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.noiseGain.gain.setTargetAtTime(0.0001, now, 0.06);
    }
  }

  public updateTelemetry(
    rpm: number,
    throttle: number,
    speedKmh: number,
    driftIntensity: number,
    onKerb: boolean
  ): void {
    if (!this.engineRunning || !this.ctx || !this.engineGain || !this.oscMain || !this.oscHarm || !this.oscSub || !this.engineFilter || !this.noiseGain || !this.noiseFilter) {
      return;
    }
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const clampedRpm = Math.max(0.08, Math.min(1.05, rpm));
    // Crisp F1 frequency band (78 Hz idle -> 285 Hz redline)
    const baseFreq = 78 + clampedRpm * 208;

    this.oscMain.frequency.setTargetAtTime(baseFreq, now, 0.03);
    this.oscHarm.frequency.setTargetAtTime(baseFreq * 1.995, now, 0.03);
    this.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.03);

    const cutoff = 280 + clampedRpm * 1650 + throttle * 520;
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.04);

    const targetGain = 0.055 + throttle * 0.055 + clampedRpm * 0.045;
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.05);

    // Tire drift screech + kerb rumble
    if (driftIntensity > 0.12 && speedKmh > 35) {
      this.noiseFilter.frequency.setTargetAtTime(1250 + driftIntensity * 550, now, 0.04);
      this.noiseFilter.Q.setTargetAtTime(4.2, now, 0.05);
      this.noiseGain.gain.setTargetAtTime(Math.min(0.14, driftIntensity * 0.13), now, 0.04);
    } else if (onKerb && speedKmh > 30) {
      this.noiseFilter.frequency.setTargetAtTime(140 + (speedKmh % 35) * 4, now, 0.02);
      this.noiseFilter.Q.setTargetAtTime(1.5, now, 0.03);
      this.noiseGain.gain.setTargetAtTime(0.085, now, 0.03);
    } else {
      // Gentle aero wind rush at high speed (>150 km/h)
      const wind = Math.max(0, (speedKmh - 140) / 140) * 0.035;
      this.noiseFilter.frequency.setTargetAtTime(520 + speedKmh * 2.2, now, 0.08);
      this.noiseFilter.Q.setTargetAtTime(0.8, now, 0.08);
      this.noiseGain.gain.setTargetAtTime(Math.max(0.0001, wind), now, 0.08);
    }
  }

  /**
   * Subtle tactile micro-click echoing temr.dev's signature button feel.
   */
  public playUiClick(): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const jitter = (Math.random() - 0.5) * 30;
    osc.frequency.setValueAtTime(520 + jitter, now);
    osc.frequency.exponentialRampToValueAtTime(175, now + 0.028);

    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);

    const dur = isGo ? 0.34 : 0.14;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isGo ? 0.22 : 0.15, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playRailHit(intensity = 0.7): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.25, Math.min(1, intensity));

    // Low matte impact thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145 * clamped + 55, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);

    gain.gain.setValueAtTime(0.28 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playFinishFanfare(isRecord: boolean): void {
    if (!this.unlock() || !this.ctx || !this.sfxGain || this.mutedByVisibility) return;
    const now = this.ctx.currentTime;
    const freqs = isRecord ? [440, 554.37, 659.25, 880] : [392, 493.88, 587.33];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const start = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }
}
