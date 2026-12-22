import './styles.css';
import {
  FEATURED_DRIVERS,
  formatShortDate,
  loadContributionProfile,
  parseCustomContributionJson,
} from './game/contributions';
import { HudTelemetrySnapshot, T1RaceEngine } from './game/engine';
import {
  decodeReplayFromHash,
  encodeReplayToHash,
  formatDelta,
  formatLapTime,
  loadBestRecord,
  saveBestRecord,
} from './game/replay';
import { generateTrackFromProfile, sampleTrackAt } from './game/trackGenerator';
import {
  CarState,
  ContributionProfile,
  GamePhase,
  GameSettings,
  ReplayPayload,
  TrackData,
} from './types';
import {
  drawContributionRadar,
  initHudMinimap,
  MinimapController,
  renderBlueprintSvg,
  renderContributionMatrix,
} from './ui/renderers';

const SETTINGS_KEY = 't1_settings_v1';

function loadSettings(): GameSettings {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: GameSettings = {
    sfxVolume: 0.65,
    musicEnabled: false,
    nightMode: false,
    reducedMotion: prefersReduced,
    autoThrottle: false,
    graphicsQuality: 'auto',
    mirrorEnabled: false,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

function saveSettings(s: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

class T1App {
  private engine: T1RaceEngine;
  private currentTrack: TrackData | null = null;
  private minimap: MinimapController | null = null;
  private challengeGhost: ReplayPayload | null = null;
  private lastFinishedReplay: ReplayPayload | null = null;
  private toastTimer: number | null = null;
  private rpmSegments: HTMLSpanElement[] = [];

  constructor() {
    const settings = loadSettings();
    this.applyDomTheme(settings.nightMode);

    this.engine = new T1RaceEngine($('canvas-host'), settings, {
      onHudUpdate: (snap) => this.updateHud(snap),
      onCountdownStep: (step) => this.updateCountdownUi(step),
      onLapFinished: (payload, car) => this.handleLapFinished(payload, car),
      onPhaseChange: (phase) => this.syncPhaseVisibility(phase),
    });

    this.buildRpmSegments();
    this.buildPresetChips();
    this.bindUiEvents();
    this.syncSettingsInputs(settings);

    // Subtle temr.dev tactile click sound on all buttons & links
    document.addEventListener(
      'pointerdown',
      (e) => {
        const el = (e.target as HTMLElement | null)?.closest?.('button, a');
        if (el && !el.classList.contains('touch-pad')) {
          this.engine.audio.playUiClick();
        }
      },
      { capture: true, passive: true }
    );

    this.bootstrapFromUrl();
  }

  private applyDomTheme(night: boolean): void {
    document.documentElement.setAttribute('data-theme', night ? 'night' : 'day');
    const navNight = $('btn-nav-night');
    if (navNight) navNight.textContent = night ? '☀' : '☾';
  }

  private showToast(msg: string): void {
    const toast = $('toast');
    toast.textContent = msg;
    toast.classList.add('is-shown');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-shown');
    }, 2400);
  }

  private buildRpmSegments(): void {
    const bar = $('hud-rpm-bar');
    bar.innerHTML = '';
    this.rpmSegments = [];
    for (let i = 0; i < 16; i++) {
      const seg = document.createElement('span');
      seg.className = 'rpm-seg';
      bar.appendChild(seg);
      this.rpmSegments.push(seg);
    }
  }

  private buildPresetChips(): void {
    const row = $('preset-row');
    row.innerHTML = '';
    for (const handle of FEATURED_DRIVERS.slice(0, 6)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-chip';
      btn.textContent = `@${handle}`;
      btn.dataset.handle = handle;
      btn.addEventListener('click', () => {
        $<HTMLInputElement>('username-input').value = handle;
        this.highlightPresetChip(handle);
        this.loadDriverAndOpenPrerace(handle);
      });
      row.appendChild(btn);
    }
  }

  private highlightPresetChip(handle: string): void {
    const lower = handle.toLowerCase();
    document.querySelectorAll<HTMLButtonElement>('.preset-chip').forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.handle?.toLowerCase() === lower);
    });
  }

  private async bootstrapFromUrl(): Promise<void> {
    const url = new URL(window.location.href);
    const hash = window.location.hash || '';
    let initialUser = url.searchParams.get('user') || 'temirlankalm';
    let autoOpenPrerace = !!url.searchParams.get('user');

    // Parse shared ghost replay URL hash (#r=...)
    if (hash.startsWith('#r=')) {
      const token = hash.slice(3);
      const decoded = decodeReplayFromHash(token);
      if (decoded) {
        this.challengeGhost = decoded;
        initialUser = decoded.u;
        autoOpenPrerace = false;
        $('challenge-banner').classList.remove('hidden');
        $('challenge-text').textContent = `ghost challenge · @${decoded.u} (${formatLapTime(decoded.ms)})`;
      }
    }

    $<HTMLInputElement>('username-input').value = initialUser;
    this.highlightPresetChip(initialUser);

    // Always pre-load the 3D circuit live in the landing background!
    try {
      const profile = await loadContributionProfile(initialUser);
      this.activateProfile(profile);
      if (autoOpenPrerace) {
        this.engine.setPhase('prerace');
      }
    } catch {
      // Fallback to temirlankalm if invalid query user
      const fallback = await loadContributionProfile('temirlankalm');
      this.activateProfile(fallback);
    }
  }

  private activateProfile(profile: ContributionProfile): void {
    const track = generateTrackFromProfile(profile);
    this.currentTrack = track;

    // Pick ghost: shared challenge ghost for this user takes priority, otherwise personal best
    const best = loadBestRecord(profile.username);
    const ghost =
      this.challengeGhost && this.challengeGhost.u.toLowerCase() === profile.username.toLowerCase()
        ? this.challengeGhost
        : best?.replay ?? null;

    this.engine.loadTrack(track, ghost);

    // Populate Pre-Race Overview card
    $('prerace-driver').textContent = `@${profile.username}`;
    $('prerace-source').textContent =
      profile.source === 'github'
        ? 'live github 365-day circuit'
        : profile.source === 'custom'
          ? 'custom json circuit'
          : 'demo 365-day circuit';

    const firstDate = profile.days[0]?.date;
    const lastDate = profile.days[profile.days.length - 1]?.date;
    $('prerace-range').textContent =
      firstDate && lastDate ? `${formatShortDate(firstDate)} — ${formatShortDate(lastDate)}` : '365 days';
    $('prerace-turns-meta').textContent = `${track.turns.length} turns`;

    $('stat-commits').textContent = profile.totalContributions.toLocaleString();
    $('stat-length').textContent = `${(track.totalLength / 1000).toFixed(2)} km`;
    $('stat-towers').textContent = String(track.towers.length);
    $('stat-bridges').textContent = String(track.bridges.length);

    if (this.challengeGhost && this.challengeGhost.u.toLowerCase() === profile.username.toLowerCase()) {
      $('stat-record-label').textContent = 'ghost target';
      $('stat-record').textContent = formatLapTime(this.challengeGhost.ms);
    } else if (best) {
      $('stat-record-label').textContent = 'best lap';
      $('stat-record').textContent = formatLapTime(best.timeMs);
    } else {
      $('stat-record-label').textContent = 'par lap';
      $('stat-record').textContent = formatLapTime(track.parTimeMs);
    }

    renderContributionMatrix($('contrib-matrix'), track);
    renderBlueprintSvg($<SVGSVGElement>('prerace-blueprint'), track);
    this.minimap = initHudMinimap($<SVGSVGElement>('hud-minimap'), track);

    $('hud-driver-tag').textContent = `@${profile.username}`;
    $('hud-best').textContent =
      ghost
        ? `ghost ${formatLapTime(ghost.ms)}`
        : best
          ? `best ${formatLapTime(best.timeMs)}`
          : `par ${formatLapTime(track.parTimeMs)}`;

    $('map-driver-label').textContent = `@${profile.username}`;
    $('map-stats-label').textContent = `${profile.totalContributions.toLocaleString()} commits · ${(track.totalLength / 1000).toFixed(2)} km · ${track.bridges.length} bridges`;
  }

  private async loadDriverAndOpenPrerace(rawUsername: string): Promise<void> {
    const clean = rawUsername.trim().replace(/^@/, '') || 'temirlankalm';
    const errEl = $('landing-error');
    const btn = $<HTMLButtonElement>('btn-load-circuit');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'building...';

    try {
      const profile = await loadContributionProfile(clean);
      this.activateProfile(profile);
      this.engine.setPhase('prerace');
    } catch (err: any) {
      errEl.textContent = err?.message || `Could not find GitHub user "@${clean}"`;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'race →';
    }
  }

  private syncPhaseVisibility(phase: GamePhase): void {
    const landing = $('screen-landing');
    const prerace = $('screen-prerace');
    const hud = $('hud');
    const topbar = $('topbar');
    const watermark = $('temir-watermark');
    const pauseModal = $('modal-pause');
    const finishModal = $('screen-finish');
    const countdown = $('countdown-overlay');

    landing.classList.toggle('hidden', phase !== 'landing');
    prerace.classList.toggle('hidden', phase !== 'prerace');
    hud.classList.toggle('hidden', !(phase === 'racing' || phase === 'countdown' || phase === 'paused' || phase === 'replay'));
    topbar.classList.toggle('hidden', !(phase === 'landing' || phase === 'prerace'));
    watermark.classList.toggle('is-hidden', !(phase === 'landing' || phase === 'prerace'));
    pauseModal.classList.toggle('hidden', phase !== 'paused');
    finishModal.classList.toggle('hidden', phase !== 'finished');
    if (phase !== 'countdown') {
      countdown.classList.add('hidden');
    }
    $('hud-replay-alert').classList.toggle('hidden', phase !== 'replay');
    if (phase === 'paused' && this.currentTrack) {
      $('pause-subtitle').textContent = `@${this.currentTrack.profile.username} · lap in progress`;
    }
  }

  private updateCountdownUi(step: number): void {
    const overlay = $('countdown-overlay');
    const label = $('countdown-label');
    const lights = Array.from($('lights-row').querySelectorAll<HTMLSpanElement>('.f1-light'));

    overlay.classList.remove('hidden');
    lights.forEach((l) => {
      l.classList.remove('is-lit', 'is-go');
    });

    if (step === 3) {
      lights.slice(0, 2).forEach((l) => l.classList.add('is-lit'));
      label.textContent = '3';
    } else if (step === 2) {
      lights.slice(0, 4).forEach((l) => l.classList.add('is-lit'));
      label.textContent = '2';
    } else if (step === 1) {
      lights.forEach((l) => l.classList.add('is-lit'));
      label.textContent = '1';
    } else if (step === 0) {
      lights.forEach((l) => l.classList.add('is-go'));
      label.textContent = 'go!';
      window.setTimeout(() => {
        if (this.engine.getPhase() === 'racing') {
          overlay.classList.add('hidden');
        }
      }, 680);
    }
  }

  private updateHud(snap: HudTelemetrySnapshot): void {
    // Map overlay sync
    $('map-overlay').classList.toggle('hidden', !snap.yearMapOpen);
    $('btn-hud-map').classList.toggle('is-on', snap.yearMapOpen);
    $('btn-hud-night').classList.toggle('is-on', snap.nightMode);
    $('btn-hud-mirror').classList.toggle('is-on', snap.mirrorEnabled);
    $('btn-hud-cam').textContent = snap.cameraMode;

    const showMirror =
      snap.mirrorEnabled &&
      !snap.yearMapOpen &&
      (snap.phase === 'racing' || snap.phase === 'countdown') &&
      window.innerWidth >= 640;
    $('mirror-frame').classList.toggle('hidden', !showMirror);
    document.querySelector('.hud-tc')?.classList.toggle('has-mirror', showMirror);

    if (!this.currentTrack) return;

    // Timer & Progress
    $('hud-timer').textContent = formatLapTime(snap.lapTimeMs);
    $('hud-progress-fill').style.width = `${(snap.lapProgress * 100).toFixed(1)}%`;
    $('hud-pct').textContent = `${Math.round(snap.lapProgress * 100)}%`;

    // Ghost delta split
    const deltaEl = $('hud-delta');
    if (snap.deltaMs !== null && snap.phase === 'racing') {
      deltaEl.classList.remove('hidden');
      deltaEl.textContent = formatDelta(snap.deltaMs);
      deltaEl.classList.toggle('is-ahead', snap.deltaMs <= 0);
      deltaEl.classList.toggle('is-behind', snap.deltaMs > 0);
    } else {
      deltaEl.classList.add('hidden');
    }

    // Speedometer, Gear, RPM
    $('hud-speed').textContent = String(snap.speedKmh).padStart(3, '0');
    $('hud-gear').textContent = snap.gear === 0 ? 'R' : String(snap.gear);
    $('hud-drs').classList.toggle('is-active', snap.drsActive);
    $('hud-drift').classList.toggle('is-active', snap.drifting);

    const litCount = Math.round(snap.rpm * this.rpmSegments.length);
    for (let i = 0; i < this.rpmSegments.length; i++) {
      const seg = this.rpmSegments[i];
      const on = i < litCount;
      seg.classList.toggle('is-lit', on && i < 12);
      seg.classList.toggle('is-redline', on && i >= 12);
    }

    // Turn navigation pill
    const turnPill = $('hud-turn-pill');
    if (snap.nextTurn && (snap.phase === 'racing' || snap.phase === 'replay')) {
      turnPill.classList.remove('hidden');
      turnPill.classList.toggle('is-sharp', snap.nextTurn.severity >= 3);
      $('hud-turn-num').textContent = `turn ${String(snap.nextTurn.number).padStart(2, '0')}`;
      $('hud-turn-dist').textContent = `${snap.nextTurn.distanceM} m`;
      $('hud-turn-arrow').textContent =
        snap.nextTurn.direction === 'right'
          ? snap.nextTurn.severity === 3
            ? '⤵'
            : '↱'
          : snap.nextTurn.severity === 3
            ? '⤴'
            : '↰';
    } else {
      turnPill.classList.add('hidden');
    }

    // Active Contribution Radar
    const day = this.currentTrack.profile.days[snap.currentDayIndex];
    if (day) {
      $('hud-radar-date').textContent = formatShortDate(day.date);
      $('hud-radar-count').textContent = `${day.count} ${day.count === 1 ? 'commit' : 'commits'}`;
      drawContributionRadar(
        $<HTMLCanvasElement>('hud-radar-canvas'),
        this.currentTrack,
        snap.currentDayIndex,
        snap.nightMode
      );
    }

    // Bridge & Rail alerts
    const bridgeAlert = $('hud-bridge-alert');
    if (snap.activeBridgeIndex >= 0 && this.currentTrack.bridges[snap.activeBridgeIndex]) {
      const br = this.currentTrack.bridges[snap.activeBridgeIndex];
      bridgeAlert.classList.remove('hidden');
      $('hud-bridge-text').textContent = `${br.daysOff} days off · ${br.lengthM} m bridge · ${formatShortDate(br.startDate)} — ${formatShortDate(br.endDate)}`;
    } else {
      bridgeAlert.classList.add('hidden');
    }

    $('hud-rail-alert').classList.toggle('hidden', !snap.railContact);

    // Update Minimap Dot
    if (this.minimap) {
      const sp = sampleTrackAt(this.currentTrack, snap.lapProgress * this.currentTrack.totalLength);
      this.minimap.updateCar(sp.pos.x, sp.pos.z);
    }
  }

  private handleLapFinished(payload: ReplayPayload, car: CarState): void {
    if (!this.currentTrack) return;
    this.lastFinishedReplay = payload;

    const username = this.currentTrack.profile.username;
    const prevBest = loadBestRecord(username);
    const isNewRecord = saveBestRecord({
      username,
      timeMs: payload.ms,
      dateIso: new Date().toISOString(),
      topKmh: payload.topKmh,
      hits: payload.hits,
      sectors: payload.q,
      replay: payload,
    });

    this.engine.audio.playFinishFanfare(isNewRecord);

    // Refresh ghost for next lap immediately!
    const refreshedBest = loadBestRecord(username);
    if (refreshedBest?.replay && !this.challengeGhost) {
      this.engine.setGhost(refreshedBest.replay);
      $('hud-best').textContent = `best ${formatLapTime(refreshedBest.timeMs)}`;
      $('stat-record').textContent = formatLapTime(refreshedBest.timeMs);
    }

    $('finish-kicker').textContent = isNewRecord ? 'new personal best' : 'official lap time';
    $('finish-title').textContent = isNewRecord ? 'new track record.' : 'lap complete.';
    $('finish-time').textContent = formatLapTime(payload.ms);

    const compareMs =
      this.challengeGhost && this.challengeGhost.u.toLowerCase() === username.toLowerCase()
        ? this.challengeGhost.ms
        : prevBest?.timeMs ?? this.currentTrack.parTimeMs;

    const delta = payload.ms - compareMs;
    const deltaEl = $('finish-delta');
    deltaEl.classList.remove('hidden');
    deltaEl.textContent = formatDelta(delta);
    deltaEl.classList.toggle('is-ahead', delta <= 0);
    deltaEl.classList.toggle('is-behind', delta > 0);

    $('sec-q1').textContent = formatLapTime(car.sectors[0]);
    $('sec-q2').textContent = formatLapTime(car.sectors[1]);
    $('sec-q3').textContent = formatLapTime(car.sectors[2]);
    $('sec-q4').textContent = formatLapTime(car.sectors[3]);
    $('finish-top-speed').textContent = `${Math.round(car.topSpeedKmh)} km/h`;
    $('finish-rail-hits').textContent = String(car.railHits);
    $('finish-driver').textContent = `@${username}`;
  }

  private buildShareUrl(): { url: string; hasGhost: boolean } {
    const base = `${window.location.origin}${window.location.pathname}`;
    const user = this.currentTrack?.profile.username || 'temirlankalm';
    const replay =
      this.lastFinishedReplay && this.lastFinishedReplay.u.toLowerCase() === user.toLowerCase()
        ? this.lastFinishedReplay
        : loadBestRecord(user)?.replay ?? null;

    if (replay && replay.frames.length > 4) {
      const encoded = encodeReplayToHash(replay);
      return { url: `${base}?user=${encodeURIComponent(user)}#r=${encoded}`, hasGhost: true };
    }
    return { url: `${base}?user=${encodeURIComponent(user)}`, hasGhost: false };
  }

  private openFriendModal(): void {
    const { url, hasGhost } = this.buildShareUrl();
    $<HTMLInputElement>('friend-url-input').value = url;
    $('friend-link-label').textContent = hasGhost ? 'ghost challenge link (3d ghost embedded)' : 'circuit invite link';
    $('friend-ghost-note').textContent = hasGhost
      ? 'anyone opening this url will race directly against your 3d crimson ghost car with live split deltas.'
      : 'complete a lap on this circuit to embed your 3d ghost car into this share link.';
    $('modal-friend').classList.remove('hidden');
  }

  private async copyShareLink(): Promise<void> {
    const { url, hasGhost } = this.buildShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      this.showToast(hasGhost ? 'ghost challenge link copied' : 'circuit link copied');
    } catch {
      this.openFriendModal();
      this.showToast('select & copy the url');
    }
  }

  private exportReplayJson(): void {
    if (!this.lastFinishedReplay) return;
    const blob = new Blob([JSON.stringify(this.lastFinishedReplay, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `t1-replay-${this.lastFinishedReplay.u}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    this.showToast('replay .json downloaded');
  }

  private captureMapPhoto(): void {
    const dataUrl = this.engine.capturePhotoDataUrl();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `t1-${this.currentTrack?.profile.username || 'circuit'}.png`;
    a.click();
    this.showToast('circuit postcard saved');
  }

  private syncSettingsInputs(s: GameSettings): void {
    $<HTMLInputElement>('set-volume').value = String(Math.round(s.sfxVolume * 100));
    $<HTMLInputElement>('set-music').checked = s.musicEnabled;
    $<HTMLInputElement>('set-night').checked = s.nightMode;
    $<HTMLInputElement>('set-auto-throttle').checked = s.autoThrottle;
    $<HTMLInputElement>('set-reduced-motion').checked = s.reducedMotion;
    document.querySelectorAll<HTMLButtonElement>('#set-quality .seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.q === s.graphicsQuality);
    });
  }

  private persistSetting(partial: Partial<GameSettings>): void {
    this.engine.updateSettings(partial);
    const updated = this.engine.getSettings();
    saveSettings(updated);
    this.applyDomTheme(updated.nightMode);
    this.syncSettingsInputs(updated);
  }

  private bindUiEvents(): void {
    // Landing Form
    $('driver-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const handle = $<HTMLInputElement>('username-input').value;
      this.highlightPresetChip(handle);
      this.loadDriverAndOpenPrerace(handle);
    });

    $('btn-random').addEventListener('click', () => {
      const current = $<HTMLInputElement>('username-input').value.trim().toLowerCase();
      const pool = FEATURED_DRIVERS.filter((d) => d.toLowerCase() !== current);
      const pick = pool[Math.floor(Math.random() * pool.length)] || 'temirlankalm';
      $<HTMLInputElement>('username-input').value = pick;
      this.highlightPresetChip(pick);
      this.loadDriverAndOpenPrerace(pick);
    });

    // Topbar buttons
    $('btn-nav-friend').addEventListener('click', () => this.openFriendModal());
    $('btn-nav-help').addEventListener('click', () => $('modal-help').classList.remove('hidden'));
    $('btn-nav-settings').addEventListener('click', () => $('modal-settings').classList.remove('hidden'));
    $('btn-nav-night').addEventListener('click', () => {
      const night = this.engine.toggleNightMode();
      saveSettings(this.engine.getSettings());
      this.applyDomTheme(night);
      this.syncSettingsInputs(this.engine.getSettings());
    });

    // Pre-race buttons
    $('btn-prerace-back').addEventListener('click', () => this.engine.setPhase('landing'));
    $('btn-start-race').addEventListener('click', () => this.engine.startCountdown());
    $('btn-prerace-map').addEventListener('click', () => this.engine.toggleYearMap(true));
    $('btn-prerace-friend').addEventListener('click', () => this.openFriendModal());

    // HUD buttons
    $('btn-hud-cam').addEventListener('click', () => {
      const mode = this.engine.cycleCamera();
      this.showToast(`camera: ${mode}`);
    });
    $('btn-hud-mirror').addEventListener('click', () => {
      const on = this.engine.toggleMirror();
      saveSettings(this.engine.getSettings());
      this.showToast(on ? 'rear-view mirror on' : 'rear-view mirror off');
    });
    $('btn-hud-night').addEventListener('click', () => {
      const night = this.engine.toggleNightMode();
      saveSettings(this.engine.getSettings());
      this.applyDomTheme(night);
      this.syncSettingsInputs(this.engine.getSettings());
    });
    $('btn-hud-map').addEventListener('click', () => this.engine.toggleYearMap());
    $('btn-hud-pause').addEventListener('click', () => this.engine.togglePause());
    $('btn-exit-replay').addEventListener('click', () => this.engine.setPhase('finished'));

    // Map Overlay buttons
    $('btn-map-close').addEventListener('click', () => this.engine.toggleYearMap(false));
    $('btn-map-photo').addEventListener('click', () => this.captureMapPhoto());

    // Pause Modal
    $('btn-pause-resume').addEventListener('click', () => this.engine.togglePause());
    $('btn-pause-restart').addEventListener('click', () => this.engine.startCountdown());
    $('btn-pause-map').addEventListener('click', () => {
      this.engine.togglePause();
      this.engine.toggleYearMap(true);
    });
    $('btn-pause-settings').addEventListener('click', () => $('modal-settings').classList.remove('hidden'));
    $('btn-pause-home').addEventListener('click', () => {
      this.engine.toggleYearMap(false);
      this.engine.setPhase('landing');
    });

    // Finish Modal
    $('btn-finish-again').addEventListener('click', () => this.engine.startCountdown());
    $('btn-finish-replay').addEventListener('click', () => {
      if (this.lastFinishedReplay) {
        this.engine.startReplayPlayback(this.lastFinishedReplay);
      }
    });
    $('btn-finish-share').addEventListener('click', () => this.copyShareLink());
    $('btn-finish-export').addEventListener('click', () => this.exportReplayJson());
    $('btn-finish-map').addEventListener('click', () => {
      $('screen-finish').classList.add('hidden');
      this.engine.toggleYearMap(true);
    });
    $('btn-finish-home').addEventListener('click', () => this.engine.setPhase('landing'));

    // Friend modal copy
    $('btn-copy-friend-url').addEventListener('click', async () => {
      const val = $<HTMLInputElement>('friend-url-input').value;
      try {
        await navigator.clipboard.writeText(val);
        this.showToast('copied to clipboard');
      } catch {
        $<HTMLInputElement>('friend-url-input').select();
      }
    });

    // Generic modal close triggers + backdrop clicks
    document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.closeModal!;
        $(id).classList.add('hidden');
      });
    });

    for (const modalId of ['modal-help', 'modal-settings', 'modal-friend']) {
      $(modalId).addEventListener('click', (e) => {
        if (e.target === $(modalId)) {
          $(modalId).classList.add('hidden');
        }
      });
    }

    // Settings controls
    $<HTMLInputElement>('set-volume').addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value) / 100;
      this.persistSetting({ sfxVolume: v });
    });
    $<HTMLInputElement>('set-music').addEventListener('change', (e) => {
      this.persistSetting({ musicEnabled: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-night').addEventListener('change', (e) => {
      this.persistSetting({ nightMode: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-auto-throttle').addEventListener('change', (e) => {
      this.persistSetting({ autoThrottle: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-reduced-motion').addEventListener('change', (e) => {
      this.persistSetting({ reducedMotion: (e.target as HTMLInputElement).checked });
    });
    document.querySelectorAll<HTMLButtonElement>('#set-quality .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.q as 'low' | 'auto' | 'high';
        this.persistSetting({ graphicsQuality: q });
      });
    });

    // Import JSON commits & Open Replay JSON
    $('btn-import-json').addEventListener('click', () => $<HTMLInputElement>('file-import-json').click());
    $<HTMLInputElement>('file-import-json').addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const profile = parseCustomContributionJson(text, file.name.replace(/\.json$/i, ''));
        this.activateProfile(profile);
        $('modal-settings').classList.add('hidden');
        this.engine.setPhase('prerace');
        this.showToast(`loaded custom circuit @${profile.username}`);
      } catch (err: any) {
        this.showToast(err?.message || 'invalid commit json');
      }
      (e.target as HTMLInputElement).value = '';
    });

    $('btn-open-replay').addEventListener('click', () => $<HTMLInputElement>('file-open-replay').click());
    $<HTMLInputElement>('file-open-replay').addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as ReplayPayload;
        if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.frames) || !parsed.u) {
          throw new Error('Invalid T1 replay file');
        }
        const profile = await loadContributionProfile(parsed.u);
        this.activateProfile(profile);
        this.lastFinishedReplay = parsed;
        $('modal-settings').classList.add('hidden');
        this.engine.startReplayPlayback(parsed);
        this.showToast(`playing replay @${parsed.u}`);
      } catch (err: any) {
        this.showToast(err?.message || 'invalid replay json');
      }
      (e.target as HTMLInputElement).value = '';
    });

    // Global Keyboard Shortcuts (never animated per Emil Kowalski's rules!)
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const code = e.code;
      const phase = this.engine.getPhase();

      if (code === 'Escape' || code === 'KeyP') {
        const openModal = ['modal-help', 'modal-settings', 'modal-friend'].find(
          (id) => !$(id).classList.contains('hidden')
        );
        if (openModal) {
          $(openModal).classList.add('hidden');
          return;
        }
        if (phase === 'racing' || phase === 'paused') {
          this.engine.togglePause();
        } else if (phase === 'replay') {
          this.engine.setPhase('finished');
        }
        return;
      }

      if (code === 'KeyM') {
        if (phase !== 'landing') {
          this.engine.toggleYearMap();
        }
        return;
      }

      if (code === 'KeyN') {
        const night = this.engine.toggleNightMode();
        saveSettings(this.engine.getSettings());
        this.applyDomTheme(night);
        this.syncSettingsInputs(this.engine.getSettings());
        return;
      }

      if (code === 'KeyV' || code === 'KeyC') {
        if (phase === 'racing' || phase === 'countdown' || phase === 'replay') {
          const mode = this.engine.cycleCamera();
          this.showToast(`camera: ${mode}`);
        }
        return;
      }

      if (code === 'KeyB') {
        if (phase === 'racing' || phase === 'countdown') {
          const on = this.engine.toggleMirror();
          saveSettings(this.engine.getSettings());
          this.showToast(on ? 'rear-view mirror on' : 'rear-view mirror off');
        }
        return;
      }

      if (code === 'KeyR') {
        if (phase === 'racing') {
          this.engine.resetCarToCenterline();
          this.showToast('reset to centerline');
        }
        return;
      }

      if ((code === 'Enter' || code === 'Space') && phase === 'prerace') {
        e.preventDefault();
        this.engine.startCountdown();
      }
    });

    // Touch Pedals Binding
    const bindHold = (id: string, onChange: (down: boolean) => void) => {
      const btn = $(id);
      const down = (e: Event) => {
        e.preventDefault();
        btn.classList.add('is-pressed');
        onChange(true);
      };
      const up = (e: Event) => {
        e.preventDefault();
        btn.classList.remove('is-pressed');
        onChange(false);
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    };

    let steerL = false;
    let steerR = false;
    const syncSteer = () => this.engine.setTouchControl({ steer: (steerR ? 1 : 0) - (steerL ? 1 : 0) });

    bindHold('touch-left-btn', (d) => {
      steerL = d;
      syncSteer();
    });
    bindHold('touch-right-btn', (d) => {
      steerR = d;
      syncSteer();
    });
    bindHold('touch-gas-btn', (d) => this.engine.setTouchControl({ throttle: d ? 1 : 0 }));
    bindHold('touch-brake-btn', (d) => this.engine.setTouchControl({ brake: d ? 1 : 0 }));
    bindHold('touch-drift-btn', (d) => this.engine.setTouchControl({ handbrake: d }));
  }
}

new T1App();
