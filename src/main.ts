import './styles.css';
import {
  FEATURED_DRIVERS,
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

const SETTINGS_KEY = 't1_settings_v2';

function loadSettings(): GameSettings {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: GameSettings = {
    sfxVolume: 0.72,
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
      return `<svg viewBox="0 0 28 28" width="26" height="26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 24V11a6 6 0 0 0-12 0v5"/><path d="M4 12l4 5 4-5"/></svg>`;
    }
    return `<svg viewBox="0 0 28 28" width="26" height="26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M19 24V13a5 5 0 0 0-5-5H7"/><path d="M11 4L6 8l5 4"/></svg>`;
  }
  if (severity >= 3) {
    return `<svg viewBox="0 0 28 28" width="26" height="26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 24V11a6 6 0 0 1 12 0v5"/><path d="M24 12l-4 5-4-5"/></svg>`;
  }
  return `<svg viewBox="0 0 28 28" width="26" height="26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 24V13a5 5 0 0 1 5-5h7"/><path d="M17 4l5 4-5 4"/></svg>`;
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
    this.buildPresetChips();
    this.bindUiEvents();
    this.syncSettingsInputs(settings);

    document.addEventListener(
      'pointerdown',
      (e) => {
        const el = (e.target as HTMLElement | null)?.closest?.('button, a');
        if (el && !el.classList.contains('touch-pad')) {
          this.engine.audio.playUiClick();
        }
        // Close top-right dropdown if clicked outside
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
    }, 2600);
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

    if (hash.startsWith('#r=')) {
      const token = hash.slice(3);
      const decoded = decodeReplayFromHash(token);
      if (decoded) {
        this.challengeGhost = decoded;
        initialUser = decoded.u;
        autoOpenPrerace = false;
        $('challenge-banner').classList.remove('hidden');
        $('challenge-text').textContent = `Ghost Challenge · @${decoded.u} (${formatLapTime(decoded.ms)})`;
      }
    }

    $<HTMLInputElement>('username-input').value = initialUser;
    this.highlightPresetChip(initialUser);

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

    // Update Landing live top records strip
    const stripRows = $('landing-lb-rows');
    const showcase = data.globalTop.slice(0, 3);
    if (showcase.length === 0) {
      stripRows.innerHTML = `<span class="lb-strip-empty">No global records yet — complete a lap to set the first #1 time!</span>`;
    } else {
      stripRows.innerHTML = showcase
        .map(
          (r, i) => `
            <button type="button" class="lb-strip-item" data-drive-circuit="${escapeHtml(r.circuit)}">
              <div class="lb-strip-top">
                <span class="lb-strip-rank">#${i + 1}</span>
                <span class="lb-strip-time">${formatLapTime(r.timeMs)}</span>
              </div>
              <span class="lb-strip-driver">${escapeHtml(r.driverName)}</span>
              <span class="lb-strip-circuit">@${escapeHtml(r.circuit)}</span>
            </button>
          `
        )
        .join('');
      stripRows.querySelectorAll<HTMLButtonElement>('[data-drive-circuit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const handle = btn.dataset.driveCircuit || 'temirlankalm';
          $<HTMLInputElement>('username-input').value = handle;
          this.loadDriverAndOpenPrerace(handle);
        });
      });
    }

    if (isSameCircuit && track) {
      // Update HUD TODAY'S RECORD / TRACK RECORD
      const bestGlobal = data.todayRecord || data.bestRecord;
      const localBest = loadBestRecord(track.profile.username);
      if (this.challengeGhost && this.challengeGhost.u.toLowerCase() === track.profile.username.toLowerCase()) {
        $('hud-record-label').textContent = 'GHOST TARGET';
        $('hud-best').textContent = formatLapTime(this.challengeGhost.ms);
        $('stat-record-label').textContent = 'GHOST TARGET';
        $('stat-record').textContent = formatLapTime(this.challengeGhost.ms);
      } else if (data.todayRecord) {
        $('hud-record-label').textContent = "TODAY'S RECORD";
        $('hud-best').textContent = formatLapTime(data.todayRecord.timeMs);
        $('stat-record-label').textContent = 'TRACK RECORD';
        $('stat-record').textContent = formatLapTime((data.bestRecord || data.todayRecord).timeMs);
      } else if (bestGlobal) {
        $('hud-record-label').textContent = 'TRACK RECORD';
        $('hud-best').textContent = formatLapTime(bestGlobal.timeMs);
        $('stat-record-label').textContent = 'TRACK RECORD';
        $('stat-record').textContent = formatLapTime(bestGlobal.timeMs);
      } else if (localBest) {
        $('hud-record-label').textContent = 'PERSONAL BEST';
        $('hud-best').textContent = formatLapTime(localBest.timeMs);
        $('stat-record-label').textContent = 'PERSONAL BEST';
        $('stat-record').textContent = formatLapTime(localBest.timeMs);
      } else {
        $('hud-record-label').textContent = 'PAR LAP';
        $('hud-best').textContent = formatLapTime(track.parTimeMs);
        $('stat-record-label').textContent = 'PAR LAP';
        $('stat-record').textContent = formatLapTime(track.parTimeMs);
      }

      // If no local/challenge ghost is loaded yet, auto-load #1 leaderboard ghost if available!
      if (!this.challengeGhost && !localBest?.replay && data.bestRecord?.ghostHash) {
        const decoded = decodeReplayFromHash(data.bestRecord.ghostHash);
        if (decoded) {
          this.engine.setGhost(decoded);
        }
      }

      // Render Pre-Race & Finish compact circuit standings
      this.renderMiniLeaderboard($('prerace-lb-list'), data.circuitRecords.slice(0, 3));
      this.renderMiniLeaderboard($('finish-lb-table'), data.circuitRecords.slice(0, 5));
    }

    // Update Leaderboard modal if currently open
    $('lb-storage-label').textContent =
      data.storage === 'vercel-blob'
        ? 'PERSISTENT CLOUD STANDINGS · LIVE'
        : 'PERSISTENT STANDINGS · LOCAL DEV';
    $('lb-tab-circuit').textContent = `This Circuit (@${data.circuit})`;
    if (!$('modal-leaderboard').classList.contains('hidden')) {
      this.renderLeaderboardModalBody();
    }
  }

  private renderMiniLeaderboard(container: HTMLElement, rows: LeaderboardEntry[]): void {
    if (!rows.length) {
      container.innerHTML = `<span class="mono-dim">No records set on this circuit yet — set the benchmark!</span>`;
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
                  ? `<button type="button" class="lb-action-btn" data-race-ghost-id="${escapeHtml(r.id)}">Race Ghost</button>`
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
          this.showToast('Could not decode ghost replay');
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
        this.showToast(`Racing ${entry.driverName}'s ghost (${formatLapTime(entry.timeMs)})`);
        this.engine.startCountdown();
      });
    });
  }

  private renderLeaderboardModalBody(): void {
    const content = $('lb-content');
    const data = this.leaderboardData;
    if (!data) {
      content.innerHTML = `<div class="lb-loading">Loading live standings…</div>`;
      return;
    }

    if (this.activeLbTab === 'popular') {
      if (!data.popularCircuits.length) {
        content.innerHTML = `<div class="lb-empty">No circuits raced yet. Start a lap to put a GitHub handle on the board!</div>`;
        return;
      }
      content.innerHTML = `
        <table class="lb-table">
          <thead>
            <tr>
              <th>#</th>
              <th>GitHub Circuit</th>
              <th>Logged Runs</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${data.popularCircuits
              .map(
                (c, i) => `
                  <tr>
                    <td><span class="lb-rank-badge ${i < 3 ? `lb-rank-${i + 1}` : ''}">#${i + 1}</span></td>
                    <td><strong>@${escapeHtml(c.circuit)}</strong></td>
                    <td class="mono-dim">${c.runs} ${c.runs === 1 ? 'run' : 'runs'}</td>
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
      content.innerHTML = `<div class="lb-empty">No records saved here yet. Finish a lap and save your driver tag!</div>`;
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
            <th>Lap Time</th>
            <th>Top Speed</th>
            <th>Hits</th>
            <th>Ghost</th>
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
                  <td class="mono-dim">${r.topKmh} km/h</td>
                  <td class="mono-dim">${r.hits}</td>
                  <td>
                    ${
                      r.ghostHash
                        ? `<button type="button" class="lb-action-btn" data-race-ghost-id="${escapeHtml(r.id)}">Race Ghost</button>`
                        : `<span class="mono-dim">—</span>`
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

    // Pre-race metadata & GitHub avatar
    const avatar = $<HTMLImageElement>('prerace-avatar');
    avatar.src = `https://github.com/${encodeURIComponent(profile.username)}.png?size=96`;
    avatar.onerror = () => {
      avatar.src = '/reinhard.jpg';
    };

    $('prerace-driver').textContent = `@${profile.username}`;
    $('prerace-source').textContent =
      profile.source === 'github'
        ? 'LIVE GITHUB · 365-DAY CIRCUIT'
        : profile.source === 'custom'
          ? 'CUSTOM JSON · 365-DAY CIRCUIT'
          : 'DEMO · 365-DAY CIRCUIT';

    const firstDate = profile.days[0]?.date;
    const lastDate = profile.days[profile.days.length - 1]?.date;
    $('prerace-range').textContent =
      firstDate && lastDate
        ? `${formatShortDate(firstDate).toUpperCase()} — ${formatShortDate(lastDate).toUpperCase()}`
        : '365 DAYS';
    $('prerace-turns-meta').textContent = `${track.turns.length} TURNS`;

    $('stat-commits').textContent = profile.totalContributions.toLocaleString();
    $('stat-length').textContent = `${(track.totalLength / 1000).toFixed(2)} km`;
    $('stat-towers').textContent = String(track.towers.length);
    $('stat-bridges').textContent = String(track.bridges.length);

    if (this.challengeGhost && this.challengeGhost.u.toLowerCase() === profile.username.toLowerCase()) {
      $('stat-record-label').textContent = 'GHOST TARGET';
      $('stat-record').textContent = formatLapTime(this.challengeGhost.ms);
      $('hud-record-label').textContent = 'GHOST TARGET';
      $('hud-best').textContent = formatLapTime(this.challengeGhost.ms);
    } else if (best) {
      $('stat-record-label').textContent = 'PERSONAL BEST';
      $('stat-record').textContent = formatLapTime(best.timeMs);
      $('hud-record-label').textContent = 'PERSONAL BEST';
      $('hud-best').textContent = formatLapTime(best.timeMs);
    } else {
      $('stat-record-label').textContent = 'PAR LAP';
      $('stat-record').textContent = formatLapTime(track.parTimeMs);
      $('hud-record-label').textContent = 'PAR LAP';
      $('hud-best').textContent = formatLapTime(track.parTimeMs);
    }

    renderContributionMatrix($('contrib-matrix'), track);
    renderBlueprintSvg($<SVGSVGElement>('prerace-blueprint'), track);

    $('hud-driver-tag').textContent = `@${profile.username}`;
    $('map-driver-label').textContent = `@${profile.username}`;
    $('map-stats-label').textContent = `${profile.totalContributions.toLocaleString()} commits · ${(track.totalLength / 1000).toFixed(2)} km · ${track.bridges.length} bridges`;

    // Fetch live persistent leaderboard for this circuit
    this.refreshLeaderboard(profile.username);
  }

  private async loadDriverAndOpenPrerace(rawUsername: string): Promise<void> {
    const clean = rawUsername.trim().replace(/^@/, '') || 'temirlankalm';
    const errEl = $('landing-error');
    const btn = $<HTMLButtonElement>('btn-load-circuit');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'LOADING…';

    try {
      const profile = await loadContributionProfile(clean);
      this.activateProfile(profile);
      this.engine.setPhase('prerace');
    } catch (err: any) {
      errEl.textContent = err?.message || `Could not find GitHub user "@${clean}"`;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'RACE';
    }
  }

  private syncPhaseVisibility(phase: GamePhase): void {
    const landing = $('screen-landing');
    const prerace = $('screen-prerace');
    const hud = $('hud');
    const topbar = $('topbar');
    const pauseModal = $('modal-pause');
    const finishModal = $('screen-finish');
    const countdown = $('countdown-overlay');

    landing.classList.toggle('hidden', phase !== 'landing');
    prerace.classList.toggle('hidden', phase !== 'prerace');
    hud.classList.toggle(
      'hidden',
      !(phase === 'racing' || phase === 'countdown' || phase === 'paused' || phase === 'replay')
    );
    topbar.classList.toggle('hidden', !(phase === 'landing' || phase === 'prerace'));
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
      label.textContent = 'GO!';
      window.setTimeout(() => {
        if (this.engine.getPhase() === 'racing') {
          overlay.classList.add('hidden');
        }
      }, 640);
    }
  }

  private updateHud(snap: HudTelemetrySnapshot): void {
    $('map-overlay').classList.toggle('hidden', !snap.yearMapOpen);
    $('btn-hud-map').classList.toggle('is-on', snap.yearMapOpen);
    $('btn-hud-night').classList.toggle('is-on', snap.nightMode);
    $('btn-hud-mirror').classList.toggle('is-on', snap.mirrorEnabled);
    $('btn-hud-cam').textContent = snap.cameraMode.toUpperCase();

    const showMirror =
      snap.mirrorEnabled &&
      !snap.yearMapOpen &&
      (snap.phase === 'racing' || snap.phase === 'countdown') &&
      window.innerWidth >= 640;
    $('mirror-frame').classList.toggle('hidden', !showMirror);
    document.querySelector('.hud-tc')?.classList.toggle('has-mirror', showMirror);

    if (!this.currentTrack) return;

    // Timer
    $('hud-timer').textContent = formatLapTime(snap.lapTimeMs);

    // Live Delta vs Ghost / Record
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

    // Speed, Gear, RPM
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

    // Turn Guidance Badge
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

    // Bottom-Left Contribution Heatmap + Elevation Spline Radar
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

    // Bridge & Rail Alerts
    const bridgeAlert = $('hud-bridge-alert');
    if (snap.activeBridgeIndex >= 0 && this.currentTrack.bridges[snap.activeBridgeIndex]) {
      const br = this.currentTrack.bridges[snap.activeBridgeIndex];
      bridgeAlert.classList.remove('hidden');
      $('hud-bridge-text').textContent = `${br.daysOff} DAYS OFF · ${br.lengthM} M BRIDGE`;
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

    $('finish-kicker').textContent = isNewRecord ? 'NEW PERSONAL BEST' : 'OFFICIAL LAP TIME';
    $('finish-title').textContent = isNewRecord ? 'NEW TRACK RECORD' : 'LAP COMPLETE';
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

    // Reset leaderboard submit form with saved driver name
    const savedName = loadSavedDriverName();
    $<HTMLInputElement>('driver-name-input').value = savedName || '';
    const submitBtn = $<HTMLButtonElement>('btn-submit-record');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Save Record';
    $('submit-record-status').textContent = 'Includes your 3D ghost replay';

    this.refreshLeaderboard(username);
  }

  private async handleSubmitLeaderboardRecord(): Promise<void> {
    if (!this.currentTrack || !this.lastFinishedReplay || !this.lastFinishedCar) return;
    if (this.recordSubmittedForRun) return;

    const input = $<HTMLInputElement>('driver-name-input');
    const driverName = input.value.trim();
    if (!driverName) {
      input.focus();
      this.showToast('Enter your driver name first');
      return;
    }

    saveDriverName(driverName);
    const btn = $<HTMLButtonElement>('btn-submit-record');
    const status = $('submit-record-status');
    btn.disabled = true;
    btn.textContent = 'Saving…';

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

      btn.textContent = `Saved #${result.rank}`;
      status.textContent = result.improved
        ? `Locked in at Rank #${result.rank} on @${this.currentTrack.profile.username}!`
        : `Personal best remains Rank #${result.rank}`;
      this.showToast(`Record saved — Rank #${result.rank}`);
    } catch (err: any) {
      btn.disabled = false;
      btn.textContent = 'Save Record';
      status.textContent = err?.message || 'Could not save record';
      this.showToast(err?.message || 'Failed to save record');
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
    $('friend-link-label').textContent = hasGhost
      ? 'GHOST CHALLENGE LINK (3D GHOST EMBEDDED)'
      : 'CIRCUIT INVITE LINK';
    $('friend-ghost-note').textContent = hasGhost
      ? 'Anyone opening this URL will race directly against your 3D cyan ghost car with live split deltas.'
      : 'Complete a lap on this circuit to embed your 3D ghost car into this share link.';
    $('modal-friend').classList.remove('hidden');
  }

  private async copyShareLink(): Promise<void> {
    const { url, hasGhost } = this.buildShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      this.showToast(hasGhost ? 'Ghost challenge link copied' : 'Circuit link copied');
    } catch {
      this.openFriendModal();
      this.showToast('Select & copy the URL');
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
    this.showToast('Replay .JSON downloaded');
  }

  private captureMapPhoto(): void {
    const dataUrl = this.engine.capturePhotoDataUrl();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `t1-${this.currentTrack?.profile.username || 'circuit'}.png`;
    a.click();
    this.showToast('Circuit postcard saved');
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

    $('btn-demo-track').addEventListener('click', () => {
      $<HTMLInputElement>('username-input').value = 'temirlankalm';
      this.highlightPresetChip('temirlankalm');
      this.loadDriverAndOpenPrerace('temirlankalm');
    });

    $('btn-random').addEventListener('click', () => {
      const current = $<HTMLInputElement>('username-input').value.trim().toLowerCase();
      const pool = FEATURED_DRIVERS.filter((d) => d.toLowerCase() !== current);
      const pick = pool[Math.floor(Math.random() * pool.length)] || 'temirlankalm';
      $<HTMLInputElement>('username-input').value = pick;
      this.highlightPresetChip(pick);
      this.loadDriverAndOpenPrerace(pick);
    });

    $('btn-landing-lb').addEventListener('click', () => this.openLeaderboardModal('global'));
    $('btn-strip-open-lb').addEventListener('click', () => this.openLeaderboardModal('global'));

    // Topbar + Dropdown Drawer
    $('btn-nav-leaderboard').addEventListener('click', () => this.openLeaderboardModal('circuit'));
    $('btn-nav-night').addEventListener('click', () => {
      const night = this.engine.toggleNightMode();
      saveSettings(this.engine.getSettings());
      this.applyDomTheme(night);
      this.syncSettingsInputs(this.engine.getSettings());
    });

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

    // Pre-race buttons
    $('btn-prerace-back').addEventListener('click', () => this.engine.setPhase('landing'));
    $('btn-start-race').addEventListener('click', () => this.engine.startCountdown());
    $('btn-prerace-map').addEventListener('click', () => this.engine.toggleYearMap(true));
    $('btn-prerace-friend').addEventListener('click', () => this.openFriendModal());
    $('btn-prerace-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));

    // HUD buttons
    $('btn-hud-cam').addEventListener('click', () => {
      const mode = this.engine.cycleCamera();
      this.showToast(`Camera: ${mode}`);
    });
    $('btn-hud-mirror').addEventListener('click', () => {
      const on = this.engine.toggleMirror();
      saveSettings(this.engine.getSettings());
      this.showToast(on ? 'Rear-view mirror on' : 'Rear-view mirror off');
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

    // Year Map buttons
    $('btn-map-overview').addEventListener('click', () => this.engine.focusMapOverview());
    $('btn-map-car').addEventListener('click', () => this.engine.focusMapOnCar());
    $('btn-map-peak').addEventListener('click', () => this.engine.focusMapOnPeak());
    $('btn-map-photo').addEventListener('click', () => this.captureMapPhoto());
    $('btn-map-close').addEventListener('click', () => this.engine.toggleYearMap(false));

    // Pause Modal
    $('btn-pause-resume').addEventListener('click', () => this.engine.togglePause());
    $('btn-pause-restart').addEventListener('click', () => this.engine.startCountdown());
    $('btn-pause-map').addEventListener('click', () => {
      this.engine.togglePause();
      this.engine.toggleYearMap(true);
    });
    $('btn-pause-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));
    $('btn-pause-settings').addEventListener('click', () => $('modal-settings').classList.remove('hidden'));
    $('btn-pause-home').addEventListener('click', () => {
      this.engine.toggleYearMap(false);
      this.engine.setPhase('landing');
    });

    // Finish Screen + Leaderboard Submission
    $('submit-record-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSubmitLeaderboardRecord();
    });
    $('btn-finish-lb').addEventListener('click', () => this.openLeaderboardModal('circuit'));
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

    // Friend modal copy
    $('btn-copy-friend-url').addEventListener('click', async () => {
      const val = $<HTMLInputElement>('friend-url-input').value;
      try {
        await navigator.clipboard.writeText(val);
        this.showToast('Copied to clipboard');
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

    for (const modalId of ['modal-help', 'modal-settings', 'modal-friend', 'modal-leaderboard']) {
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
        this.showToast(`Loaded custom circuit @${profile.username}`);
      } catch (err: any) {
        this.showToast(err?.message || 'Invalid commit JSON');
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
        this.showToast(`Playing replay @${parsed.u}`);
      } catch (err: any) {
        this.showToast(err?.message || 'Invalid replay JSON');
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

      if (code === 'KeyM') {
        if (phase !== 'landing') {
          this.engine.toggleYearMap();
        }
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

      if (code === 'KeyV' || code === 'KeyC') {
        if (phase === 'racing' || phase === 'countdown' || phase === 'replay') {
          const mode = this.engine.cycleCamera();
          this.showToast(`Camera: ${mode}`);
        }
        return;
      }

      if (code === 'KeyB') {
        if (phase === 'racing' || phase === 'countdown') {
          const on = this.engine.toggleMirror();
          saveSettings(this.engine.getSettings());
          this.showToast(on ? 'Rear-view mirror on' : 'Rear-view mirror off');
        }
        return;
      }

      if (code === 'KeyR') {
        if (phase === 'racing') {
          this.engine.resetCarToCenterline();
          this.showToast('Reset to centerline');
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
