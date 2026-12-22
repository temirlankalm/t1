import { TrackData } from '../types';

const GH_GREEN_LEVELS = ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'];

/**
 * Renders the 52x7 GitHub contribution calendar in classic GitHub dark-mode emerald palette.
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
 * Projects 3D circuit XZ samples into an SVG viewport (Pre-Race Blueprint).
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
  const { trackPath, bridgePaths, project } = buildCircuitSvgPaths(track, 240, 150, 14);
  const start = track.samples[0].pos;
  const [sx, sy] = project(start.x, start.z);

  svg.innerHTML = `
    <path d="${trackPath}" fill="none" stroke="rgba(226, 232, 240, 0.34)" stroke-width="3" stroke-linejoin="round" />
    ${bridgePaths
      .map(
        (d) =>
          `<path d="${d}" fill="none" stroke="#38bdf8" stroke-width="3.4" stroke-linecap="round" />`
      )
      .join('')}
    <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.6" fill="#ea3829" stroke="#ffffff" stroke-width="1.8" />
  `;
}

/**
 * Draws the iconic git.gp-style Bottom-Left Contribution Heatmap + Live Elevation Spline Radar.
 * - Full 52x7 GitHub emerald contribution grid in the background
 * - Smooth circuit elevation trajectory spline across all 365 days
 * - Completed section behind the car glows coral-red (#ea3829), remaining section crisp white
 * - Pulsing white-ringed red car dot + finish beacon dot
 */
export function drawContributionSplineRadar(
  canvas: HTMLCanvasElement,
  track: TrackData,
  lapProgress: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const days = track.profile.days;
  const totalDays = days.length;
  if (!totalDays) return;

  // 1. Draw 52x7 GitHub contribution heatmap grid
  const cols = Math.ceil(totalDays / 7);
  const rows = 7;
  const padX = 4;
  const padY = 4;
  const gridW = w - padX * 2;
  const gridH = h - padY * 2;
  const cellPitchX = gridW / cols;
  const cellPitchY = gridH / rows;
  const cellW = Math.max(2, cellPitchX - 2.4);
  const cellH = Math.max(2, cellPitchY - 2.4);

  for (let i = 0; i < totalDays; i++) {
    const col = Math.floor(i / 7);
    const row = i % 7;
    const x = padX + col * cellPitchX;
    const y = padY + row * cellPitchY;
    const lv = Math.min(4, Math.max(0, days[i].level));
    ctx.fillStyle = GH_GREEN_LEVELS[lv];
    ctx.globalAlpha = lv === 0 ? 0.55 : 0.78;
    ctx.fillRect(x, y, cellW, cellH);
  }
  ctx.globalAlpha = 1;

  // 2. Sample circuit elevation trajectory across 72 smooth points
  const samples = track.samples;
  if (!samples.length) return;

  let minE = Infinity;
  let maxE = -Infinity;
  for (let i = 0; i < samples.length; i += 6) {
    const e = samples[i].elevation;
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
  }
  const spanE = Math.max(3, maxE - minE);

  const curvePts = 84;
  const pts: Array<{ x: number; y: number; prog: number }> = [];
  for (let i = 0; i <= curvePts; i++) {
    const prog = i / curvePts;
    const sIdx = Math.min(samples.length - 1, Math.floor(prog * (samples.length - 1)));
    const eNorm = (samples[sIdx].elevation - minE) / spanE;
    const x = padX + prog * gridW;
    const y = padY + gridH - 6 - eNorm * (gridH - 14);
    pts.push({ x, y, prog });
  }

  const clampedProg = Math.max(0, Math.min(1, lapProgress));
  const exactIdx = clampedProg * curvePts;
  const idx0 = Math.min(curvePts - 1, Math.floor(exactIdx));
  const frac = exactIdx - idx0;
  const carX = pts[idx0].x + (pts[idx0 + 1].x - pts[idx0].x) * frac;
  const carY = pts[idx0].y + (pts[idx0 + 1].y - pts[idx0].y) * frac;

  // 3. Draw remaining spline ahead of car (crisp translucent white)
  ctx.beginPath();
  ctx.moveTo(carX, carY);
  for (let i = idx0 + 1; i <= curvePts; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.88)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 4. Draw completed spline behind car (glowing crimson-orange #ea3829)
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i <= idx0; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.lineTo(carX, carY);
  ctx.strokeStyle = '#ea3829';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 5. Finish marker dot on far right
  const endPt = pts[curvePts];
  ctx.beginPath();
  ctx.arc(endPt.x, endPt.y, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = '#e0f2fe';
  ctx.fill();

  // 6. Active car dot (red center + crisp white outer ring)
  ctx.beginPath();
  ctx.arc(carX, carY, 6.4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(carX, carY, 4.0, 0, Math.PI * 2);
  ctx.fillStyle = '#ea3829';
  ctx.fill();
}
