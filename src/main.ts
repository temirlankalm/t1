import './styles.css';
import {
  formatShortDate,
  loadContributionProfile,
  parseCustomContributionJson,
} from './game/contributions';
import { HudTelemetrySnapshot, T1RaceEngine } from './game/engine';
import {
  fetchLeaderboard,
  loadSavedDriverName,
  saveDriverName,
  submitLeaderboardRecord,
} from './game/leaderboard';
import {
  decodeReplayFromHash,
  encodeReplayToHash,
  formatDelta,
  formatLapTime,
  loadBestRecord,
  saveBestRecord,
} from './game/replay';
import { generateTrackFromProfile } from './game/trackGenerator';
import {
  CarState,
  ContributionProfile,
  GamePhase,
  GameSettings,
  LeaderboardEntry,
  LeaderboardResponse,
  ReplayPayload,
  TrackData,
} from './types';
import {
  drawContributionSplineRadar,
  renderBlueprintSvg,
  renderContributionMatrix,
} from './ui/renderers';

const SETTINGS_KEY = 't1_settings_v4';

function loadSettings(): GameSettings {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: GameSettings = {
    sfxVolume: 0.78,
    engineMode: 'real',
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTurnArrowSvg(direction: 'left' | 'right', severity: 1 | 2 | 3): string {
  if (direction === 'left') {
    if (severity >= 3) {
      return `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 24V11a6 6 0 0 0-12 0v5"/><path d="M4 12l4 5 4-5"/></svg>`;
    }
    return `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 24V13a5 5 0 0 0-5-5H7"/><path d="M11 4L6 8l5 4"/></svg>`;
  }
  if (severity >= 3) {
    return `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 24V11a6 6 0 0 1 12 0v5"/><path d="M24 12l-4 5-4-5"/></svg>`;
  }
  return `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 24V13a5 5 0 0 1 5-5h7"/><path d="M17 4l5 4-5 4"/></svg>`;
}

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

class T1App {
  private engine: T1RaceEngine;
  private currentTrack: TrackData | null = null;
  private challengeGhost: ReplayPayload | null = null;
  private lastFinishedReplay: ReplayPayload | null = null;
  private lastFinishedCar: CarState | null = null;
  private leaderboardData: LeaderboardResponse | null = null;
  private activeLbTab: 'circuit' | 'global' | 'popular' = 'circuit';
  private recordSubmittedForRun = false;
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
    this.bindUiEvents();
    this.syncSettingsInputs(settings);

    document.addEventListener(
      'pointerdown',
      (e) => {
        const el = (e.target as HTMLElement | null)?.closest?.('button, a');
        if (el && !el.classList.contains('touch-pad')) {
          this.engine.audio.playUiClick();
        }
        const menuWrap = document.querySelector('.menu-wrap');
        if (menuWrap && !menuWrap.contains(e.target as Node)) {
          $('nav-drawer').classList.add('hidden');
          $('btn-nav-menu').setAttribute('aria-expanded', 'false');
        }
      },
      { capture: true, passive: true }
    );

    this.bootstrapFromUrl();
  }

  private applyDomTheme(night: boolean): void {
    document.documentElement.setAttribute('data-theme', night ? 'night' : 'day');
    const badge = $('drawer-night-state');
    if (badge) {
      badge.textContent = night ? 'ON' : 'OFF';
      badge.classList.toggle('is-on', night);
    }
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
    for (let i = 0; i < 18; i++) {
      const seg = document.createElement('span');
      seg.className = 'rpm-seg';
      bar.appendChild(seg);
      this.rpmSegments.push(seg);
    }
  }

  private async bootstrapFromUrl(): Promise<void> {
    const url = new URL(window.location.href);
    const hash = window.location.hash || '';
    let initialUser = url.searchParams.get('user') || 'temirlankalm';
    let autoOpenPrerace = !!url.searchParams.get('user');

    if (hash.startsWith('#r=')) {
      const token = hash.slice(3);
      const decoded = decodeReplayFromHash(token);
      if (decoded) {
        this.challengeGhost = decoded;
        initialUser = decoded.u;
        autoOpenPrerace = false;
        $('challenge-banner').classList.remove('hidden');
        $('challenge-text').textContent = `Ghost · @${decoded.u} (${formatLapTime(decoded.ms)})`;
      }
    }

    $<HTMLInputElement>('username-input').value = initialUser;

    try {
      const profile = await loadContributionProfile(initialUser);
      this.activateProfile(profile);
      if (autoOpenPrerace) {
        this.engine.setPhase('prerace');
      }
    } catch {
      const fallback = await loadContributionProfile('temirlankalm');
      this.activateProfile(fallback);
    }
  }

  private async refreshLeaderboard(circuit: string): Promise<void> {
    const data = await fetchLeaderboard(circuit);
    if (!data) return;
    this.leaderboardData = data;
    this.applyLeaderboardToUi(data);
  }

  private applyLeaderboardToUi(data: LeaderboardResponse): void {
    const track = this.currentTrack;
    const isSameCircuit =
      track && track.profile.username.toLowerCase() === data.circuit.toLowerCase();

    if (isSameCircuit && track) {
      const bestGlobal = data.todayRecord || data.bestRecord;
      const localBest = loadBestRecord(track.profile.username);

      if (this.challengeGhost && this.challengeGhost.u.toLowerCase() === track.profile.username.toLowerCase()) {
        $('hud-record-label').textContent = 'GHOST';
        $('hud-best').textContent = formatLapTime(this.challengeGhost.ms);
        $('stat-record-label').textContent = 'GHOST';
        $('stat-record').textContent = formatLapTime(this.challengeGhost.ms);
      } else if (data.todayRecord) {
        $('hud-record-label').textContent = 'RECORD';
        $('hud-best').textContent = formatLapTime(data.todayRecord.timeMs);
        $('stat-record-label').textContent = 'RECORD';
        $('stat-record').textContent = formatLapTime((data.bestRecord || data.todayRecord).timeMs);
      } else if (bestGlobal) {
        $('hud-record-label').textContent = 'RECORD';
        $('hud-best').textContent = formatLapTime(bestGlobal.timeMs);
        $('stat-record-label').textContent = 'RECORD';
        $('stat-record').textContent = formatLapTime(bestGlobal.timeMs);
      } else if (localBest) {
        $('hud-record-label').textContent = 'BEST';
        $('hud-best').textContent = formatLapTime(localBest.timeMs);
        $('stat-record-label').textContent = 'BEST';
        $('stat-record').textContent = formatLapTime(localBest.timeMs);
      } else {
        $('hud-record-label').textContent = 'PAR';
        $('hud-best').textContent = formatLapTime(track.parTimeMs);
        $('stat-record-label').textContent = 'PAR';
        $('stat-record').textContent = formatLapTime(track.parTimeMs);
      }

      if (!this.challengeGhost && !localBest?.replay && data.bestRecord?.ghostHash) {
        const decoded = decodeReplayFromHash(data.bestRecord.ghostHash);
        if (decoded) {
          this.engine.setGhost(decoded);
        }
      }

      const preLbBox = $('prerace-lb-box');
      if (data.circuitRecords.length > 0) {
        preLbBox.classList.remove('hidden');
        this.renderMiniLeaderboard($('prerace-lb-list'), data.circuitRecords.slice(0, 3));
      } else {
        preLbBox.classList.add('hidden');
      }
      this.renderMiniLeaderboard($('finish-lb-table'), data.circuitRecords.slice(0, 5));
    }

    $('lb-tab-circuit').textContent = `@${data.circuit}`;
    if (!$('modal-leaderboard').classList.contains('hidden')) {
      this.renderLeaderboardModalBody();
    }
  }

  private renderMiniLeaderboard(container: HTMLElement, rows: LeaderboardEntry[]): void {
    if (!rows.length) {
      container.innerHTML = `<span class="mono-dim">No records yet</span>`;
      return;
    }
    container.innerHTML = rows
      .map(
        (r, i) => `
          <div class="mini-lb-row">
            <div class="mini-lb-left">
              <span class="lb-rank-badge ${i < 3 ? `lb-rank-${i + 1}` : ''}">#${i + 1}</span>
              <strong>${escapeHtml(r.driverName)}</strong>
            </div>
            <div class="mini-lb-right">
              <span class="lb-time-cell">${formatLapTime(r.timeMs)}</span>
              ${
                r.ghostHash
                  ? `<button type="button" class="lb-action-btn" data-race-ghost-id="${escapeHtml(r.id)}">Ghost</button>`
                  : ''
              }
            </div>
          </div>
        `
      )
      .join('');
    this.bindGhostRowButtons(container, rows);
  }

  private bindGhostRowButtons(container: HTMLElement, rows: LeaderboardEntry[]): void {
    container.querySelectorAll<HTMLButtonElement>('[data-race-ghost-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.raceGhostId;
        const entry = rows.find((r) => r.id === id);
        if (!entry || !entry.ghostHash) return;
        const ghost = decodeReplayFromHash(entry.ghostHash);
        if (!ghost) {
          this.showToast('Invalid ghost');
          return;
        }
        this.challengeGhost = ghost;
        $('modal-leaderboard').classList.add('hidden');
        if (
          !this.currentTrack ||
          this.currentTrack.profile.username.toLowerCase() !== entry.circuit.toLowerCase()
        ) {
          const profile = await loadContributionProfile(entry.circuit);
          this.activateProfile(profile);
        } else {
          this.engine.setGhost(ghost);
        }
        this.showToast(`Ghost: ${entry.driverName} (${formatLapTime(entry.timeMs)})`);
        this.engine.startCountdown();
      });
    });
  }

  private renderLeaderboardModalBody(): void {
    const content = $('lb-content');
    const data = this.leaderboardData;
    if (!data) {
      content.innerHTML = `<div class="lb-loading">Loading…</div>`;
      return;
    }

    if (this.activeLbTab === 'popular') {
      if (!data.popularCircuits.length) {
        content.innerHTML = `<div class="lb-empty">No runs yet</div>`;
        return;
      }
      content.innerHTML = `
        <table class="lb-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Circuit</th>
              <th>Runs</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${data.popularCircuits
              .map(
                (c, i) => `
                  <tr>
                    <td><span class="lb-rank-badge ${i < 3 ? `lb-rank-${i + 1}` : ''}">#${i + 1}</span></td>
                    <td><strong>@${escapeHtml(c.circuit)}</strong></td>
                    <td class="mono-dim">${c.runs}</td>
                    <td><button type="button" class="lb-action-btn" data-open-circuit="${escapeHtml(c.circuit)}">Drive</button></td>
                  </tr>
                `
              )
              .join('')}
          </tbody>
        </table>
      `;
      content.querySelectorAll<HTMLButtonElement>('[data-open-circuit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const handle = btn.dataset.openCircuit || 'temirlankalm';
          $('modal-leaderboard').classList.add('hidden');
          $<HTMLInputElement>('username-input').value = handle;
          this.loadDriverAndOpenPrerace(handle);
        });
      });
      return;
    }

    const rows = this.activeLbTab === 'circuit' ? data.circuitRecords : data.globalTop;
    if (!rows.length) {
      content.innerHTML = `<div class="lb-empty">No records yet</div>`;
      return;
    }

    const showCircuitCol = this.activeLbTab === 'global';
    content.innerHTML = `
      <table class="lb-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Driver</th>
            ${showCircuitCol ? '<th>Circuit</th>' : ''}
            <th>Time</th>
            <th>Peak</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r, i) => `
                <tr>
                  <td><span class="lb-rank-badge ${i < 3 ? `lb-rank-${i + 1}` : ''}">#${i + 1}</span></td>
                  <td><strong>${escapeHtml(r.driverName)}</strong></td>
                  ${
                    showCircuitCol
                      ? `<td><button type="button" class="lb-circuit-btn" data-open-circuit="${escapeHtml(r.circuit)}">@${escapeHtml(r.circuit)}</button></td>`
                      : ''
                  }
                  <td class="lb-time-cell">${formatLapTime(r.timeMs)}</td>
                  <td class="mono-dim">${r.topKmh}</td>
                  <td>
                    ${
                      r.ghostHash
                        ? `<button type="button" class="lb-action-btn" data-race-ghost-id="${escapeHtml(r.id)}">Ghost</button>`
                        : ''
                    }
                  </td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>
    `;

    this.bindGhostRowButtons(content, rows);
    content.querySelectorAll<HTMLButtonElement>('[data-open-circuit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const handle = btn.dataset.openCircuit || 'temirlankalm';
        $('modal-leaderboard').classList.add('hidden');
        $<HTMLInputElement>('username-input').value = handle;
        this.loadDriverAndOpenPrerace(handle);
      });
    });
  }

  private openLeaderboardModal(tab: 'circuit' | 'global' | 'popular' = 'circuit'): void {
    this.activeLbTab = tab;
    document.querySelectorAll<HTMLButtonElement>('.lb-tab').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.lbTab === tab);
    });
    $('modal-leaderboard').classList.remove('hidden');
    this.renderLeaderboardModalBody();
    const circuit = this.currentTrack?.profile.username || 'temirlankalm';
    this.refreshLeaderboard(circuit);
  }

  private activateProfile(profile: ContributionProfile): void {
    const track = generateTrackFromProfile(profile);
    this.currentTrack = track;

    const best = loadBestRecord(profile.username);
    const ghost =
      this.challengeGhost && this.challengeGhost.u.toLowerCase() === profile.username.toLowerCase()
        ? this.challengeGhost
        : best?.replay ?? null;

    this.engine.loadTrack(track, ghost);

    const avatar = $<HTMLImageElement>('prerace-avatar');
    avatar.src = `https://github.com/${encodeURIComponent(profile.username)}.png?size=96`;
    avatar.onerror = () => {
      avatar.src = '/reinhard.jpg';
    };

    $('prerace-driver').textContent = `@${profile.username}`;
    const firstDate = profile.days[0]?.date;
    const lastDate = profile.days[profile.days.length - 1]?.date;
    $('prerace-range').textContent =
      firstDate && lastDate
        ? `${formatShortDate(firstDate).toUpperCase()} — ${formatShortDate(lastDate).toUpperCase()}`
        : '365 DAYS';
    $('prerace-turns-meta').textContent = `${track.turns.length} TURNS`;

    $('stat-commits').textContent = profile.totalContributions.toLocaleString();
    $('stat-length').textContent = `${(track.totalLength / 1000).toFixed(2)} km`;
    $('stat-bridges').textContent = String(track.bridges.length);

    if (this.challengeGhost && this.challengeGhost.u.toLowerCase() === profile.username.toLowerCase()) {
      $('stat-record-label').textContent = 'GHOST';
      $('stat-record').textContent = formatLapTime(this.challengeGhost.ms);
      $('hud-record-label').textContent = 'GHOST';
      $('hud-best').textContent = formatLapTime(this.challengeGhost.ms);
    } else if (best) {
      $('stat-record-label').textContent = 'BEST';
      $('stat-record').textContent = formatLapTime(best.timeMs);
      $('hud-record-label').textContent = 'BEST';
      $('hud-best').textContent = formatLapTime(best.timeMs);
    } else {
      $('stat-record-label').textContent = 'PAR';
      $('stat-record').textContent = formatLapTime(track.parTimeMs);
      $('hud-record-label').textContent = 'PAR';
      $('hud-best').textContent = formatLapTime(track.parTimeMs);
    }

    $('prerace-lb-box').classList.add('hidden');
    renderContributionMatrix($('contrib-matrix'), track);
    renderBlueprintSvg($<SVGSVGElement>('prerace-blueprint'), track);

    $('hud-driver-tag').textContent = `@${profile.username}`;
    $('map-driver-label').textContent = `@${profile.username}`;

    this.refreshLeaderboard(profile.username);
  }

  private async loadDriverAndOpenPrerace(rawUsername: string): Promise<void> {
    const clean = rawUsername.trim().replace(/^@/, '') || 'temirlankalm';
    const errEl = $('landing-error');
    const btn = $<HTMLButtonElement>('btn-load-circuit');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = '…';

    try {
      const profile = await loadContributionProfile(clean);
      this.activateProfile(profile);
      this.engine.setPhase('prerace');
    } catch (err: any) {
      errEl.textContent = err?.message || `@${clean} not found`;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'RACE';
    }
  }

  private syncPhaseVisibility(phase: GamePhase): void {
    $('screen-landing').classList.toggle('hidden', phase !== 'landing');
    $('screen-prerace').classList.toggle('hidden', phase !== 'prerace');
    $('hud').classList.toggle(
      'hidden',
      !(phase === 'racing' || phase === 'countdown' || phase === 'paused' || phase === 'replay')
    );
    $('topbar').classList.toggle('hidden', !(phase === 'landing' || phase === 'prerace'));
    $('modal-pause').classList.toggle('hidden', phase !== 'paused');
    $('screen-finish').classList.toggle('hidden', phase !== 'finished');
    if (phase !== 'countdown') {
      $('countdown-overlay').classList.add('hidden');
    }
    $('hud-replay-alert').classList.toggle('hidden', phase !== 'replay');
    if (phase === 'paused' && this.currentTrack) {
      $('pause-subtitle').textContent = `@${this.currentTrack.profile.username}`;
    }
  }

  private updateCountdownUi(step: number): void {
    const overlay = $('countdown-overlay');
    const label = $('countdown-label');
    const lights = Array.from($('lights-row').querySelectorAll<HTMLSpanElement>('.f1-light'));

    overlay.classList.remove('hidden');
    lights.forEach((l) => l.classList.remove('is-lit', 'is-go'));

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
      label.textContent = 'GO';
      window.setTimeout(() => {
        if (this.engine.getPhase() === 'racing') {
          overlay.classList.add('hidden');
        }
      }, 620);
    }
  }

  private updateHud(snap: HudTelemetrySnapshot): void {
    $('map-overlay').classList.toggle('hidden', !snap.yearMapOpen);

    // Sync Pause quick-toggle chips
    const camLabel = snap.cameraMode.charAt(0).toUpperCase() + snap.cameraMode.slice(1);
    $('btn-pause-cam').textContent = `Cam: ${camLabel}`;
    $('btn-pause-mirror').classList.toggle('is-on', snap.mirrorEnabled);
    $('btn-pause-night').classList.toggle('is-on', snap.nightMode);
    $('btn-pause-map').classList.toggle('is-on', snap.yearMapOpen);

    const showMirror =
      snap.mirrorEnabled &&
      !snap.yearMapOpen &&
      (snap.phase === 'racing' || snap.phase === 'countdown') &&
      window.innerWidth >= 640;
    $('mirror-frame').classList.toggle('hidden', !showMirror);
    document.querySelector('.hud-tc')?.classList.toggle('has-mirror', showMirror);

    if (!this.currentTrack) return;

    $('hud-timer').textContent = formatLapTime(snap.lapTimeMs);

    const deltaEl = $('hud-delta');
    if (snap.deltaMs !== null && snap.phase === 'racing') {
      deltaEl.classList.remove('hidden');
      deltaEl.textContent = formatDelta(snap.deltaMs);
      deltaEl.classList.toggle('is-ahead', snap.deltaMs <= 0);
      deltaEl.classList.toggle('is-behind', snap.deltaMs > 0);
    } else if (snap.phase === 'racing') {
      const targetMs =
        this.leaderboardData?.todayRecord?.timeMs ??
        this.leaderboardData?.bestRecord?.timeMs ??
        this.currentTrack.parTimeMs;
      const expectedAtProgress = targetMs * snap.lapProgress;
      const estDelta = snap.lapTimeMs - expectedAtProgress;
      if (snap.lapProgress > 0.015) {
        deltaEl.classList.remove('hidden');
        deltaEl.textContent = formatDelta(estDelta);
        deltaEl.classList.toggle('is-ahead', estDelta <= 0);
        deltaEl.classList.toggle('is-behind', estDelta > 0);
      } else {
        deltaEl.classList.add('hidden');
      }
    } else {
      deltaEl.classList.add('hidden');
    }

    $('hud-speed').textContent = String(snap.speedKmh);
    $('hud-gear').textContent = snap.gear === 0 ? 'R' : String(snap.gear);
    $('hud-drs').classList.toggle('is-active', snap.drsActive);
    $('hud-drift').classList.toggle('is-active', snap.drifting);

    const litCount = Math.round(snap.rpm * this.rpmSegments.length);
    for (let i = 0; i < this.rpmSegments.length; i++) {
      const seg = this.rpmSegments[i];
      const on = i < litCount;
      seg.classList.toggle('is-lit', on && i < 13);
      seg.classList.toggle('is-redline', on && i >= 13);
    }

    const turnPill = $('hud-turn-pill');
    if (snap.nextTurn && (snap.phase === 'racing' || snap.phase === 'replay')) {
      turnPill.classList.remove('hidden');
      turnPill.classList.toggle('is-sharp', snap.nextTurn.severity >= 3);
      $('hud-turn-num').textContent = `TURN ${String(snap.nextTurn.number).padStart(2, '0')}`;
      $('hud-turn-dist').textContent = `${snap.nextTurn.distanceM} M`;
      $('hud-turn-arrow').innerHTML = buildTurnArrowSvg(snap.nextTurn.direction, snap.nextTurn.severity);
    } else {
      turnPill.classList.add('hidden');
    }

    const day = this.currentTrack.profile.days[snap.currentDayIndex];
    if (day) {
      $('hud-radar-date').textContent = formatShortDate(day.date).toUpperCase();
      $('hud-radar-zone').textContent = snap.zoneLabel;
      drawContributionSplineRadar(
        $<HTMLCanvasElement>('hud-radar-canvas'),
        this.currentTrack,
        snap.lapProgress
      );
    }

    const bridgeAlert = $('hud-bridge-alert');
    if (snap.activeBridgeIndex >= 0 && this.currentTrack.bridges[snap.activeBridgeIndex]) {
      const br = this.currentTrack.bridges[snap.activeBridgeIndex];
      bridgeAlert.classList.remove('hidden');
      $('hud-bridge-text').textContent = `${br.daysOff}D BRIDGE · ${br.lengthM} M`;
    } else {
      bridgeAlert.classList.add('hidden');
    }

    $('hud-rail-alert').classList.toggle('hidden', !snap.railContact);
  }

  private handleLapFinished(payload: ReplayPayload, car: CarState): void {
    if (!this.currentTrack) return;
    this.lastFinishedReplay = payload;
    this.lastFinishedCar = car;
    this.recordSubmittedForRun = false;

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

    const refreshedBest = loadBestRecord(username);
    if (refreshedBest?.replay && !this.challengeGhost) {
      this.engine.setGhost(refreshedBest.replay);
    }

    $('finish-title').textContent = isNewRecord ? 'NEW RECORD' : 'LAP COMPLETE';
    $('finish-time').textContent = formatLapTime(payload.ms);

    const compareMs =
      this.challengeGhost && this.challengeGhost.u.toLowerCase() === username.toLowerCase()
        ? this.challengeGhost.ms
        : this.leaderboardData?.bestRecord?.timeMs ?? prevBest?.timeMs ?? this.currentTrack.parTimeMs;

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

    const savedName = loadSavedDriverName();
    $<HTMLInputElement>('driver-name-input').value = savedName || '';
    const submitBtn = $<HTMLButtonElement>('btn-submit-record');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Save';
    $('submit-record-status').textContent = '';

    this.refreshLeaderboard(username);
  }

  private async handleSubmitLeaderboardRecord(): Promise<void> {
    if (!this.currentTrack || !this.lastFinishedReplay || !this.lastFinishedCar) return;
    if (this.recordSubmittedForRun) return;

    const input = $<HTMLInputElement>('driver-name-input');
    const driverName = input.value.trim();
    if (!driverName) {
      input.focus();
      this.showToast('Enter driver name');
      return;
    }

    saveDriverName(driverName);
    const btn = $<HTMLButtonElement>('btn-submit-record');
    const status = $('submit-record-status');
    btn.disabled = true;
    btn.textContent = '…';

    try {
      const ghostHash =
        this.lastFinishedReplay.frames.length > 4
          ? encodeReplayToHash(this.lastFinishedReplay)
          : null;

      const result = await submitLeaderboardRecord({
        circuit: this.currentTrack.profile.username,
        driverName,
        timeMs: this.lastFinishedReplay.ms,
        topKmh: this.lastFinishedReplay.topKmh,
        hits: this.lastFinishedReplay.hits,
        sectors: this.lastFinishedReplay.q,
        trackLengthM: Math.round(this.currentTrack.totalLength),
        ghostHash: ghostHash && ghostHash.length <= 24000 ? ghostHash : null,
      });

      this.recordSubmittedForRun = true;
      this.leaderboardData = result.leaderboard;
      this.applyLeaderboardToUi(result.leaderboard);

      btn.textContent = `#${result.rank}`;
      status.textContent = `Saved · Rank #${result.rank}`;
      this.showToast(`Rank #${result.rank}`);
    } catch (err: any) {
      btn.disabled = false;
      btn.textContent = 'Save';
      status.textContent = err?.message || 'Save failed';
      this.showToast(err?.message || 'Save failed');
    }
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
    $('friend-ghost-note').textContent = hasGhost
      ? '3D ghost replay embedded in link'
      : 'Finish a lap to include your 3D ghost';
    $('modal-friend').classList.remove('hidden');
  }

  private async copyShareLink(): Promise<void> {
    const { url, hasGhost } = this.buildShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      this.showToast(hasGhost ? 'Ghost link copied' : 'Link copied');
    } catch {
      this.openFriendModal();
    }
  }

  private exportReplayJson(): void {
    if (!this.lastFinishedReplay) return;
    const blob = new Blob([JSON.stringify(this.lastFinishedReplay, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `t1-${this.lastFinishedReplay.u}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    this.showToast('Replay exported');
  }

  private captureMapPhoto(): void {
    const dataUrl = this.engine.capturePhotoDataUrl();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `t1-${this.currentTrack?.profile.username || 'circuit'}.png`;
    a.click();
    this.showToast('Photo saved');
  }

  private syncSettingsInputs(s: GameSettings): void {
    $<HTMLInputElement>('set-volume').value = String(Math.round(s.sfxVolume * 100));
    $<HTMLInputElement>('set-music').checked = s.musicEnabled;
    $<HTMLInputElement>('set-night').checked = s.nightMode;
    $<HTMLInputElement>('set-mirror').checked = s.mirrorEnabled;
    $<HTMLInputElement>('set-auto-throttle').checked = s.autoThrottle;
    $<HTMLInputElement>('set-reduced-motion').checked = s.reducedMotion;
    document.querySelectorAll<HTMLButtonElement>('#set-engine-mode .seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.engine === s.engineMode);
    });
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
      this.loadDriverAndOpenPrerace($<HTMLInputElement>('username-input').value);
    });

    $('btn-demo-track').addEventListener('click', () => {
      $<HTMLInputElement>('username-input').value = 'temirlankalm';
      this.loadDriverAndOpenPrerace('temirlankalm');
    });

    $('btn-landing-friend').addEventListener('click', () => this.openFriendModal());
    $('btn-landing-lb').addEventListener('click', () => this.openLeaderboardModal('global'));

    // Minimal Topbar Drawer
    $('btn-nav-menu').addEventListener('click', (e) => {
      e.stopPropagation();
      const drawer = $('nav-drawer');
      const willOpen = drawer.classList.contains('hidden');
      drawer.classList.toggle('hidden', !willOpen);
      $('btn-nav-menu').setAttribute('aria-expanded', String(willOpen));
    });

    const closeDrawer = () => {
      $('nav-drawer').classList.add('hidden');
      $('btn-nav-menu').setAttribute('aria-expanded', 'false');
    };

    $('btn-menu-leaderboard').addEventListener('click', () => {
      closeDrawer();
      this.openLeaderboardModal('circuit');
    });
    $('btn-menu-night').addEventListener('click', () => {
      const night = this.engine.toggleNightMode();
      saveSettings(this.engine.getSettings());
      this.applyDomTheme(night);
      this.syncSettingsInputs(this.engine.getSettings());
    });
    $('btn-menu-friend').addEventListener('click', () => {
      closeDrawer();
      this.openFriendModal();
    });
    $('btn-menu-help').addEventListener('click', () => {
      closeDrawer();
      $('modal-help').classList.remove('hidden');
    });
    $('btn-menu-settings').addEventListener('click', () => {
      closeDrawer();
      $('modal-settings').classList.remove('hidden');
    });

    // Pre-race
    $('btn-prerace-back').addEventListener('click', () => this.engine.setPhase('landing'));
    $('btn-start-race').addEventListener('click', () => this.engine.startCountdown());
    $('btn-prerace-map').addEventListener('click', () => this.engine.toggleYearMap(true));
    $('btn-prerace-friend').addEventListener('click', () => this.openFriendModal());
    $('btn-prerace-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));

    // HUD
    $('btn-hud-pause').addEventListener('click', () => this.engine.togglePause());
    $('btn-exit-replay').addEventListener('click', () => this.engine.setPhase('finished'));

    // Map
    $('btn-map-overview').addEventListener('click', () => this.engine.focusMapOverview());
    $('btn-map-car').addEventListener('click', () => this.engine.focusMapOnCar());
    $('btn-map-peak').addEventListener('click', () => this.engine.focusMapOnPeak());
    $('btn-map-photo').addEventListener('click', () => this.captureMapPhoto());
    $('btn-map-close').addEventListener('click', () => this.engine.toggleYearMap(false));

    // Pause Modal + Quick Toggles
    $('btn-pause-cam').addEventListener('click', () => {
      const mode = this.engine.cycleCamera();
      this.showToast(`Camera: ${mode}`);
    });
    $('btn-pause-mirror').addEventListener('click', () => {
      const on = this.engine.toggleMirror();
      saveSettings(this.engine.getSettings());
      this.syncSettingsInputs(this.engine.getSettings());
      this.showToast(on ? 'Mirror on' : 'Mirror off');
    });
    $('btn-pause-night').addEventListener('click', () => {
      const night = this.engine.toggleNightMode();
      saveSettings(this.engine.getSettings());
      this.applyDomTheme(night);
      this.syncSettingsInputs(this.engine.getSettings());
    });
    $('btn-pause-map').addEventListener('click', () => {
      this.engine.togglePause();
      this.engine.toggleYearMap(true);
    });
    $('btn-pause-resume').addEventListener('click', () => this.engine.togglePause());
    $('btn-pause-restart').addEventListener('click', () => this.engine.startCountdown());
    $('btn-pause-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));
    $('btn-pause-settings').addEventListener('click', () => $('modal-settings').classList.remove('hidden'));
    $('btn-pause-home').addEventListener('click', () => {
      this.engine.toggleYearMap(false);
      this.engine.setPhase('landing');
    });

    // Finish Screen
    $('submit-record-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSubmitLeaderboardRecord();
    });
    $('btn-finish-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));
    $('btn-finish-again').addEventListener('click', () => this.engine.startCountdown());
    $('btn-finish-replay').addEventListener('click', () => {
      if (this.lastFinishedReplay) this.engine.startReplayPlayback(this.lastFinishedReplay);
    });
    $('btn-finish-share').addEventListener('click', () => this.copyShareLink());
    $('btn-finish-export').addEventListener('click', () => this.exportReplayJson());
    $('btn-finish-map').addEventListener('click', () => {
      $('screen-finish').classList.add('hidden');
      this.engine.toggleYearMap(true);
    });
    $('btn-finish-home').addEventListener('click', () => this.engine.setPhase('landing'));

    // Leaderboard tabs
    document.querySelectorAll<HTMLButtonElement>('.lb-tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const next = tabBtn.dataset.lbTab as 'circuit' | 'global' | 'popular';
        this.activeLbTab = next;
        document.querySelectorAll<HTMLButtonElement>('.lb-tab').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.lbTab === next);
        });
        this.renderLeaderboardModalBody();
      });
    });

    // Share modal copy
    $('btn-copy-friend-url').addEventListener('click', async () => {
      const val = $<HTMLInputElement>('friend-url-input').value;
      try {
        await navigator.clipboard.writeText(val);
        this.showToast('Copied');
      } catch {
        $<HTMLInputElement>('friend-url-input').select();
      }
    });

    // Generic modal close triggers
    document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $(btn.dataset.closeModal!).classList.add('hidden');
      });
    });

    for (const modalId of ['modal-help', 'modal-settings', 'modal-friend', 'modal-leaderboard']) {
      $(modalId).addEventListener('click', (e) => {
        if (e.target === $(modalId)) $(modalId).classList.add('hidden');
      });
    }

    // Settings
    document.querySelectorAll<HTMLButtonElement>('#set-engine-mode .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.engine as 'real' | 'voice' | 'synth';
        this.persistSetting({ engineMode: mode });
        const label = mode === 'real' ? 'Real F1' : mode === 'voice' ? 'T1 Voice' : 'V10 Synth';
        this.showToast(`Engine: ${label}`);
      });
    });

    $<HTMLInputElement>('set-volume').addEventListener('input', (e) => {
      this.persistSetting({ sfxVolume: Number((e.target as HTMLInputElement).value) / 100 });
    });
    $<HTMLInputElement>('set-music').addEventListener('change', (e) => {
      this.persistSetting({ musicEnabled: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-night').addEventListener('change', (e) => {
      this.persistSetting({ nightMode: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-mirror').addEventListener('change', (e) => {
      this.persistSetting({ mirrorEnabled: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-auto-throttle').addEventListener('change', (e) => {
      this.persistSetting({ autoThrottle: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('set-reduced-motion').addEventListener('change', (e) => {
      this.persistSetting({ reducedMotion: (e.target as HTMLInputElement).checked });
    });
    document.querySelectorAll<HTMLButtonElement>('#set-quality .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.persistSetting({ graphicsQuality: btn.dataset.q as 'low' | 'auto' | 'high' });
      });
    });

    // Custom JSON & Replay import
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
        this.showToast(`Loaded @${profile.username}`);
      } catch (err: any) {
        this.showToast(err?.message || 'Invalid JSON');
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
          throw new Error('Invalid replay');
        }
        const profile = await loadContributionProfile(parsed.u);
        this.activateProfile(profile);
        this.lastFinishedReplay = parsed;
        $('modal-settings').classList.add('hidden');
        this.engine.startReplayPlayback(parsed);
      } catch (err: any) {
        this.showToast(err?.message || 'Invalid replay');
      }
      (e.target as HTMLInputElement).value = '';
    });

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const code = e.code;
      const phase = this.engine.getPhase();

      if (code === 'Escape' || code === 'KeyP') {
        const openModal = ['modal-help', 'modal-settings', 'modal-friend', 'modal-leaderboard'].find(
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

      if (code === 'KeyM' && phase !== 'landing') {
        this.engine.toggleYearMap();
        return;
      }

      if (code === 'KeyL' && (phase === 'landing' || phase === 'prerace' || phase === 'paused' || phase === 'finished')) {
        this.openLeaderboardModal('circuit');
        return;
      }

      if (code === 'KeyN') {
        const night = this.engine.toggleNightMode();
        saveSettings(this.engine.getSettings());
        this.applyDomTheme(night);
        this.syncSettingsInputs(this.engine.getSettings());
        return;
      }

      if ((code === 'KeyV' || code === 'KeyC') && (phase === 'racing' || phase === 'countdown' || phase === 'replay')) {
        const mode = this.engine.cycleCamera();
        this.showToast(`Camera: ${mode}`);
        return;
      }

      if (code === 'KeyB' && (phase === 'racing' || phase === 'countdown')) {
        const on = this.engine.toggleMirror();
        saveSettings(this.engine.getSettings());
        this.syncSettingsInputs(this.engine.getSettings());
        this.showToast(on ? 'Mirror on' : 'Mirror off');
        return;
      }

      if (code === 'KeyR' && phase === 'racing') {
        this.engine.resetCarToCenterline();
        this.showToast('Reset');
        return;
      }

      if ((code === 'Enter' || code === 'Space') && phase === 'prerace') {
        e.preventDefault();
        this.engine.startCountdown();
      }
    });

    // Touch Pedals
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
