import { TrackData } from '../types';

/**
 * Renders the 52x7 GitHub contribution matrix in pure temr.dev palette.
 */
export function renderContributionMatrix(container: HTMLElement, track: TrackData): void {
  const days = track.profile.days;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const cell = document.createElement('div');
    cell.className = d.level > 0 ? `matrix-cell l${Math.min(4, d.level)}` : 'matrix-cell';
    cell.title = `${d.date}: ${d.count} ${d.count === 1 ? 'commit' : 'commits'}`;
    frag.appendChild(cell);
  }
  container.innerHTML = '';
  container.appendChild(frag);
}

/**
 * Projects 3D circuit XZ samples into an SVG viewport (used for both Pre-Race Blueprint and Live HUD Minimap).
 */
export function buildCircuitSvgPaths(
  track: TrackData,
  viewW: number,
  viewH: number,
  pad = 12
): {
  trackPath: string;
  bridgePaths: string[];
  project: (x: number, z: number) => [number, number];
} {
  const { minX, maxX, minZ, maxZ } = track.bounds;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = Math.min((viewW - pad * 2) / spanX, (viewH - pad * 2) / spanZ);
  const offX = (viewW - spanX * scale) * 0.5;
  const offY = (viewH - spanZ * scale) * 0.5;

  const project = (x: number, z: number): [number, number] => [
    offX + (x - minX) * scale,
    offY + (z - minZ) * scale,
  ];

  const step = 6;
  const pts: string[] = [];
  for (let i = 0; i < track.samples.length; i += step) {
    const p = track.samples[i].pos;
    const [sx, sy] = project(p.x, p.z);
    pts.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
  }
  pts.push('Z');

  const bridgePaths: string[] = [];
  for (const br of track.bridges) {
    const bPts: string[] = [];
    for (let i = br.startSample; i <= br.endSample; i += 3) {
      const p = track.samples[i].pos;
      const [sx, sy] = project(p.x, p.z);
      bPts.push(`${bPts.length === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
    }
    if (bPts.length > 1) bridgePaths.push(bPts.join(' '));
  }

  return { trackPath: pts.join(' '), bridgePaths, project };
}

export function renderBlueprintSvg(svg: SVGSVGElement, track: TrackData): void {
  const { trackPath, bridgePaths, project } = buildCircuitSvgPaths(track, 240, 160, 14);
  const start = track.samples[0].pos;
  const [sx, sy] = project(start.x, start.z);

  svg.innerHTML = `
    <path d="${trackPath}" fill="none" stroke="var(--ink-soft)" stroke-width="2.5" stroke-linejoin="round" opacity="0.45" />
    ${bridgePaths
      .map(
        (d) =>
          `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round" />`
      )
      .join('')}
    <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.5" fill="var(--accent)" stroke="var(--card-solid)" stroke-width="2" />
  `;
}

export interface MinimapController {
  updateCar: (x: number, z: number) => void;
}

export function initHudMinimap(svg: SVGSVGElement, track: TrackData): MinimapController {
  const { trackPath, bridgePaths, project } = buildCircuitSvgPaths(track, 140, 100, 10);
  const start = track.samples[0].pos;
  const [sx, sy] = project(start.x, start.z);

  svg.innerHTML = `
    <path d="${trackPath}" fill="none" stroke="var(--ink-muted)" stroke-width="2.2" stroke-linejoin="round" opacity="0.45" />
    ${bridgePaths
      .map(
        (d) =>
          `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.8" stroke-linecap="round" opacity="0.75" />`
      )
      .join('')}
    <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.6" fill="var(--ink)" />
    <circle id="mm-dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.2" fill="var(--accent)" stroke="var(--card-solid)" stroke-width="1.6" />
  `;

  const dot = svg.querySelector('#mm-dot') as SVGCircleElement | null;

  return {
    updateCar: (x: number, z: number) => {
      if (!dot) return;
      const [px, py] = project(x, z);
      dot.setAttribute('cx', px.toFixed(1));
      dot.setAttribute('cy', py.toFixed(1));
    },
  };
}

/**
 * Draws the live scrolling Active Contribution Radar centered on the driver's current calendar day.
 */
export function drawContributionRadar(
  canvas: HTMLCanvasElement,
  track: TrackData,
  currentDayIndex: number,
  nightMode: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const days = track.profile.days;
  const total = days.length;
  if (!total) return;

  const windowHalf = 22; // 45 days visible centered on current day
  const barCount = windowHalf * 2 + 1;
  const slotW = w / barCount;
  const maxC = Math.max(4, track.profile.maxDayCount);

  const barBase = nightMode ? 'rgba(239,238,238,0.16)' : 'rgba(46,51,56,0.14)';
  const barMid = nightMode ? 'rgba(239,238,238,0.48)' : 'rgba(46,51,56,0.46)';
  const accent = nightMode ? '#c94a4e' : '#873033';

  for (let i = -windowHalf; i <= windowHalf; i++) {
    const idx = (currentDayIndex + i + total) % total;
    const d = days[idx];
    const x = (i + windowHalf) * slotW + 1;
    const bw = Math.max(2, slotW - 2);
    const norm = d.count > 0 ? Math.max(0.18, Math.log1p(d.count) / Math.log1p(maxC)) : 0.08;
    const bh = Math.max(2, norm * (h - 5));
    const y = h - bh;

    if (i === 0) {
      ctx.fillStyle = accent;
    } else if (d.count === 0) {
      ctx.fillStyle = barBase;
    } else if (d.level >= 4) {
      ctx.fillStyle = accent;
    } else {
      ctx.fillStyle = barMid;
    }
    ctx.fillRect(x, y, bw, bh);
  }

  // Center playhead hairline
  const cx = windowHalf * slotW + slotW * 0.5;
  ctx.fillStyle = accent;
  ctx.fillRect(cx - 0.75, 0, 1.5, h);
}
