import * as THREE from 'three';
import {
  BridgeSpan,
  ContributionProfile,
  GantryData,
  TowerData,
  TrackData,
  TrackSample,
  TurnCallout,
} from '../types';
import { formatFullDate, formatShortDate } from './contributions';

function hashProfile(profile: ContributionProfile): number {
  let h = 2166136261 >>> 0;
  const str = `${profile.username.toLowerCase()}:${profile.totalContributions}:${profile.activeDays}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let i = 0; i < profile.days.length; i += 7) {
    h ^= (profile.days[i].count + 1) * (i + 3);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makePrng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RawGap {
  startDay: number;
  endDay: number;
  daysOff: number;
}

/**
 * Generates a closed, non-self-intersecting 3D Grand Prix circuit directly from a 365-day commit history.
 * - Active days -> elevation energy, corner character, and flanking skyscraper towers scaled to commit count
 * - Extended days off (>= 5 consecutive zero-commit days) -> sweeping cable-stayed suspension bridges over water
 * - Weekly cadence shifts -> chicanes, hairpins, sweeping banked corners
 */
export function generateTrackFromProfile(profile: ContributionProfile): TrackData {
  const days = profile.days;
  const nDays = Math.max(1, days.length);
  const rand = makePrng(hashProfile(profile));
  const roadWidth = 15.5; // wide, confident F1 circuit width

  // 1. Identify extended days-off spans (>= 5 zero-commit days) for bridges
  const rawGaps: RawGap[] = [];
  let gStart = -1;
  for (let i = 0; i < nDays; i++) {
    if (days[i].count === 0) {
      if (gStart === -1) gStart = i;
    } else if (gStart !== -1) {
      const len = i - gStart;
      if (len >= 5) {
        rawGaps.push({ startDay: gStart, endDay: i - 1, daysOff: len });
      }
      gStart = -1;
    }
  }
  if (gStart !== -1 && nDays - gStart >= 5) {
    rawGaps.push({ startDay: gStart, endDay: nDays - 1, daysOff: nDays - gStart });
  }

  // Keep up to 7 most significant bridges so the track feels iconic rather than fragmented
  const selectedGaps = [...rawGaps]
    .sort((a, b) => b.daysOff - a.daysOff)
    .slice(0, 7)
    .sort((a, b) => a.startDay - b.startDay);

  const dayToBridgeIdx = new Int16Array(nDays).fill(-1);
  selectedGaps.forEach((gap, bIdx) => {
    for (let d = gap.startDay; d <= gap.endDay; d++) {
      dayToBridgeIdx[d] = bIdx;
    }
  });

  // 2. Compute smooth weekly activity & variance signals around the year
  const CONTROL_COUNT = 56;
  const weekActivity = new Float32Array(CONTROL_COUNT);
  const weekVariance = new Float32Array(CONTROL_COUNT);
  const weekIsBridge = new Float32Array(CONTROL_COUNT);
  const maxDay = Math.max(1, profile.maxDayCount);

  for (let k = 0; k < CONTROL_COUNT; k++) {
    const d0 = Math.floor((k / CONTROL_COUNT) * nDays);
    const d1 = Math.max(d0 + 1, Math.floor(((k + 1) / CONTROL_COUNT) * nDays));
    let sum = 0;
    let sumSq = 0;
    let bridgeDays = 0;
    const span = d1 - d0;
    for (let d = d0; d < d1; d++) {
      const idx = d % nDays;
      const v = Math.log1p(days[idx].count) / Math.log1p(maxDay);
      sum += v;
      sumSq += v * v;
      if (dayToBridgeIdx[idx] >= 0) bridgeDays++;
    }
    const mean = sum / span;
    weekActivity[k] = mean;
    weekVariance[k] = Math.sqrt(Math.max(0, sumSq / span - mean * mean));
    weekIsBridge[k] = bridgeDays / span;
  }

  // 3. Build closed, guaranteed-non-self-intersecting F1 silhouette in XZ via polar harmonics + commit sculpting
  // Base radius tuned so total circuit length is ~4.4 km to 6.1 km
  const baseRadius = 560 + Math.min(130, Math.sqrt(profile.totalContributions) * 2.2);

  // Harmonic phases seeded deterministically from the user's commit graph
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const p4 = rand() * Math.PI * 2;
  const p5 = rand() * Math.PI * 2;
  const p7 = rand() * Math.PI * 2;

  const a2 = 0.16 + rand() * 0.12;
  const a3 = 0.12 + rand() * 0.11;
  const a4 = 0.08 + rand() * 0.08;
  const a5 = 0.05 + rand() * 0.06;
  const a7 = 0.03 + rand() * 0.04;

  const rawRadius = new Float32Array(CONTROL_COUNT);
  const rawElev = new Float32Array(CONTROL_COUNT);

  for (let k = 0; k < CONTROL_COUNT; k++) {
    const theta = (k / CONTROL_COUNT) * Math.PI * 2;

    // Straighten slightly near start/finish (k around 0 / CONTROL_COUNT-1) for a crisp starting grid
    const distFromStart = Math.min(k, CONTROL_COUNT - k);
    const startFactor = Math.min(1, Math.max(0, (distFromStart - 1.5) / 4.5));

    // Macro F1 circuit lobes
    let rNorm =
      1.0 +
      startFactor *
        (a2 * Math.cos(2 * theta + p2) +
          a3 * Math.cos(3 * theta + p3) +
          a4 * Math.cos(4 * theta + p4) +
          a5 * Math.cos(5 * theta + p5) +
          a7 * Math.cos(7 * theta + p7));

    // Commit bursts sculpt exciting technical chicanes & sweeping bends
    const commitDelta = (weekActivity[k] - 0.35) * 0.28 + weekVariance[k] * 0.24 * Math.sin(k * 1.85 + p3);
    rNorm += startFactor * commitDelta * (1 - weekIsBridge[k] * 0.85);

    // Clamp strictly so the loop stays sweeping, dramatic, and NEVER self-intersects
    rNorm = Math.max(0.52, Math.min(1.48, rNorm));
    rawRadius[k] = baseRadius * rNorm;

    // Elevation: bridges arc smoothly high over water (~15-20m), active streaks climb gentle rolling hills (~6-26m)
    const bridgeLift = weekIsBridge[k] * 14.0;
    const hillLift =
      6.0 +
      startFactor *
        (weekActivity[k] * 16.0 +
          Math.sin(theta * 2 + p2) * 5.0 +
          Math.cos(theta * 3 + p4) * 3.5);
    rawElev[k] = Math.max(4.5, hillLift * (1 - weekIsBridge[k] * 0.45) + bridgeLift);
  }

  // Smooth control points circularly (2 passes) so transitions into corners & bridges flow like real asphalt
  const smoothCircular = (arr: Float32Array, passes: number, weight = 0.22) => {
    let cur = new Float32Array(arr);
    const next = new Float32Array(arr.length);
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < cur.length; i++) {
        const prev = cur[(i - 1 + cur.length) % cur.length];
        const nxt = cur[(i + 1) % cur.length];
        next[i] = cur[i] * (1 - 2 * weight) + (prev + nxt) * weight;
      }
      cur.set(next);
    }
    return cur;
  };

  const smoothR = smoothCircular(rawRadius, 2, 0.2);
  const smoothY = smoothCircular(rawElev, 3, 0.24);

  // Enforce flat start/finish grid elevation around k=0
  const startY = 8.0;
  for (let k = 0; k < CONTROL_COUNT; k++) {
    const dist = Math.min(k, CONTROL_COUNT - k);
    if (dist <= 3) {
      const blend = dist / 3;
      smoothY[k] = startY * (1 - blend) + smoothY[k] * blend;
    }
  }

  // Build 3D control points (clockwise in XZ so forward is intuitive)
  const controlPts: THREE.Vector3[] = [];
  for (let k = 0; k < CONTROL_COUNT; k++) {
    const theta = (k / CONTROL_COUNT) * Math.PI * 2;
    // Slight aspect elongation makes circuits look like Monza / Spa / Suzuka rather than circles
    const x = Math.cos(theta) * smoothR[k] * 1.18;
    const z = Math.sin(theta) * smoothR[k] * 0.86;
    controlPts.push(new THREE.Vector3(x, smoothY[k], z));
  }

  const curve = new THREE.CatmullRomCurve3(controlPts, true, 'centripetal', 0.5);

  // 4. Resample at high uniform resolution (1800 samples ≈ ~3m spacing)
  const SAMPLE_COUNT = 1800;
  const rawPositions = curve.getSpacedPoints(SAMPLE_COUNT);
  // getSpacedPoints(N) returns N+1 points where last == first for closed curve
  const positions = rawPositions.slice(0, SAMPLE_COUNT);

  // Compute exact arc lengths & bounds
  const arcS = new Float64Array(SAMPLE_COUNT);
  let totalLength = 0;
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const p = positions[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    arcS[i] = totalLength;
    const nextP = positions[(i + 1) % SAMPLE_COUNT];
    totalLength += p.distanceTo(nextP);
  }

  // Compute smooth tangents, signed curvatures, banking, and frames
  const worldUp = new THREE.Vector3(0, 1, 0);
  const tangents: THREE.Vector3[] = [];
  const rawCurvature = new Float32Array(SAMPLE_COUNT);

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const prev = positions[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next = positions[(i + 1) % SAMPLE_COUNT];
    const tan = new THREE.Vector3().subVectors(next, prev).normalize();
    tangents.push(tan);
  }

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const tPrev = tangents[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const tNext = tangents[(i + 2) % SAMPLE_COUNT];
    const ds = Math.max(0.1, (4 * totalLength) / SAMPLE_COUNT);
    // Horizontal signed angle change: + means turning RIGHT (toward tangent x up), - means turning LEFT
    const crossY = tPrev.x * tNext.z - tPrev.z * tNext.x;
    const dotXZ = tPrev.x * tNext.x + tPrev.z * tNext.z;
    const dAngle = Math.atan2(crossY, dotXZ);
    rawCurvature[i] = dAngle / ds;
  }

  const smoothCurvature = smoothCircular(rawCurvature, 4, 0.25);

  const samples: TrackSample[] = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const t = i / SAMPLE_COUNT;
    const dayIndex = Math.min(nDays - 1, Math.floor(t * nDays));
    const bridgeIdx = dayToBridgeIdx[dayIndex];
    const isBridge = bridgeIdx >= 0;

    // Gentle, realistic corner banking (up to ~7 deg), flat on bridges & start/finish
    const curvature = smoothCurvature[i];
    const bankRaw = THREE.MathUtils.clamp(-curvature * 8.5, -0.12, 0.12);
    const banking = isBridge ? bankRaw * 0.2 : bankRaw;

    const tangent = tangents[i];
    const baseRight = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
    const baseUp = new THREE.Vector3().crossVectors(baseRight, tangent).normalize();

    // Rotate baseRight / baseUp around tangent by banking angle
    const cosB = Math.cos(banking);
    const sinB = Math.sin(banking);
    const right = new THREE.Vector3()
      .addScaledVector(baseRight, cosB)
      .addScaledVector(baseUp, sinB)
      .normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    samples.push({
      index: i,
      s: arcS[i],
      t,
      pos: positions[i],
      tangent,
      right,
      up,
      curvature,
      banking,
      dayIndex,
      isBridge,
      bridgeIndex: bridgeIdx,
      elevation: positions[i].y,
    });
  }

  // 5. Compile BridgeSpan metadata in meters
  const bridges: BridgeSpan[] = [];
  selectedGaps.forEach((gap, bIdx) => {
    let startSample = -1;
    let endSample = -1;
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      if (samples[i].bridgeIndex === bIdx) {
        if (startSample === -1) startSample = i;
        endSample = i;
      }
    }
    if (startSample !== -1 && endSample > startSample + 4) {
      const startS = samples[startSample].s;
      const endS = samples[endSample].s;
      bridges.push({
        index: bIdx,
        startS,
        endS,
        lengthM: Math.round(endS - startS),
        daysOff: gap.daysOff,
        startDate: days[gap.startDay].date,
        endDate: days[gap.endDay].date,
        startSample,
        endSample,
      });
    }
  });

  // 6. Detect numbered Turns for HUD navigation ("TURN 02 · 55 M")
  const turns: TurnCallout[] = [];
  const TURN_THRESH = 0.0036;
  let inTurn = false;
  let turnStart = 0;
  let peakVal = 0;
  let peakIdx = 0;
  let turnSign = 0;

  for (let i = 10; i < SAMPLE_COUNT - 10; i++) {
    const c = smoothCurvature[i];
    const absC = Math.abs(c);
    const sign = c >= 0 ? 1 : -1;

    if (!inTurn && absC > TURN_THRESH) {
      inTurn = true;
      turnStart = i;
      peakVal = absC;
      peakIdx = i;
      turnSign = sign;
    } else if (inTurn) {
      if (sign === turnSign && absC > TURN_THRESH * 0.65) {
        if (absC > peakVal) {
          peakVal = absC;
          peakIdx = i;
        }
      } else {
        // Close turn if long enough and distinct from previous
        const apexS = samples[peakIdx].s;
        const entryS = samples[turnStart].s;
        const prevTurn = turns[turns.length - 1];
        if (peakVal > TURN_THRESH * 1.1 && (!prevTurn || apexS - prevTurn.s > 95)) {
          const severity: 1 | 2 | 3 = peakVal > 0.0095 ? 3 : peakVal > 0.006 ? 2 : 1;
          turns.push({
            number: turns.length + 1,
            s: apexS,
            entryS,
            direction: turnSign > 0 ? 'right' : 'left',
            severity,
            maxCurvature: peakVal,
          });
        }
        inTurn = false;
      }
    }
  }

  // 7. Generate Commit Towers flanking active commit days
  const towers: TowerData[] = [];
  const peakDayIndex = days.findIndex((d) => d.date === profile.maxDayDate && d.count === profile.maxDayCount);

  for (let d = 0; d < nDays; d++) {
    const day = days[d];
    if (day.count <= 0) continue;
    const sampleIdx = Math.min(SAMPLE_COUNT - 1, Math.floor(((d + 0.5) / nDays) * SAMPLE_COUNT));
    const sp = samples[sampleIdx];
    if (sp.isBridge) continue;

    // Height proportional to commits (14m up to 148m)
    const norm = Math.log1p(day.count) / Math.log1p(Math.max(4, profile.maxDayCount));
    const height = 14 + Math.pow(norm, 1.25) * 126 + (d === peakDayIndex ? 14 : 0);
    const width = 7 + (day.level >= 3 ? 4.5 : day.level >= 2 ? 2.5 : 0) + rand() * 3.5;
    const depth = 7 + rand() * 5.0;

    // Place primary tower on alternating side, and a companion tower on the opposite side for high-commit days!
    const primarySide: -1 | 1 = d % 2 === 0 ? 1 : -1;
    const sides: Array<-1 | 1> = day.level >= 3 ? [primarySide, (primarySide * -1) as -1 | 1] : [primarySide];

    for (let sIdx = 0; sIdx < sides.length; sIdx++) {
      const side = sides[sIdx];
      const lateralDist = roadWidth * 0.5 + 8.5 + depth * 0.5 + rand() * 5.5;
      const pos = sp.pos.clone().addScaledVector(sp.right, side * lateralDist);
      pos.y = sp.pos.y - 3; // ground plinth anchors into terrain
      const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
      const scaleH = sIdx === 0 ? height : height * (0.52 + rand() * 0.28);

      towers.push({
        dayIndex: d,
        date: day.date,
        count: day.count,
        level: day.level,
        side,
        pos,
        yaw,
        width: sIdx === 0 ? width : width * 0.82,
        depth: sIdx === 0 ? depth : depth * 0.82,
        height: scaleH,
        isPeak: d === peakDayIndex && sIdx === 0,
      });
    }
  }

  // 8. Generate Overhead Highway Gantries (Start/Finish, Monthly Calendar Dates, Bridges, Peak Day)
  const gantries: GantryData[] = [];
  gantries.push({
    s: 0,
    sampleIndex: 0,
    kind: 'start',
    title: `T1 · @${profile.username.toUpperCase()}`,
    subtitle: `${profile.totalContributions.toLocaleString()} COMMITS · ${(totalLength / 1000).toFixed(2)} KM`,
  });

  // Bridge gantries
  for (const br of bridges) {
    gantries.push({
      s: br.startS,
      sampleIndex: br.startSample,
      kind: 'bridge',
      title: `${br.daysOff} DAYS OFF · ${br.lengthM} M BRIDGE`,
      subtitle: `${formatShortDate(br.startDate).toUpperCase()} — ${formatShortDate(br.endDate).toUpperCase()}`,
    });
  }

  // Monthly milestone gantries (skipping if very close to start or a bridge gantry)
  let lastMonth = days[0]?.date.slice(0, 7) ?? '';
  for (let d = 1; d < nDays; d++) {
    const m = days[d].date.slice(0, 7);
    if (m !== lastMonth) {
      lastMonth = m;
      const sampleIndex = Math.min(SAMPLE_COUNT - 1, Math.floor((d / nDays) * SAMPLE_COUNT));
      const s = samples[sampleIndex].s;
      const tooClose = gantries.some((g) => Math.abs(g.s - s) < 170 || totalLength - Math.abs(g.s - s) < 170);
      if (!tooClose) {
        gantries.push({
          s,
          sampleIndex,
          kind: 'month',
          title: formatFullDate(days[d].date),
          subtitle: `${days[d].count} ${days[d].count === 1 ? 'COMMIT' : 'COMMITS'}`,
        });
      }
    }
  }

  // Peak day gantry
  if (peakDayIndex > 0 && profile.maxDayCount >= 4) {
    const sampleIndex = Math.min(SAMPLE_COUNT - 1, Math.floor((peakDayIndex / nDays) * SAMPLE_COUNT));
    const s = samples[sampleIndex].s;
    const tooClose = gantries.some((g) => Math.abs(g.s - s) < 140);
    if (!tooClose) {
      gantries.push({
        s,
        sampleIndex,
        kind: 'peak',
        title: `PEAK DAY · ${profile.maxDayCount} COMMITS`,
        subtitle: formatFullDate(profile.maxDayDate),
      });
    }
  }

  const center = new THREE.Vector3((minX + maxX) * 0.5, 10, (minZ + maxZ) * 0.5);
  const radius = Math.hypot(maxX - minX, maxZ - minZ) * 0.5;

  // Par lap time assuming ~195 km/h (~54.2 m/s) average racing pace
  const parTimeMs = Math.round((totalLength / 54.2) * 1000);

  return {
    profile,
    samples,
    totalLength,
    roadWidth,
    bridges,
    turns,
    towers,
    gantries,
    bounds: { minX, maxX, minZ, maxZ, center, radius },
    parTimeMs,
  };
}

/**
 * Fast O(1) interpolated lookup along the closed circuit by arc-length `s` (meters).
 */
export function sampleTrackAt(track: TrackData, sRaw: number): {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  banking: number;
  dayIndex: number;
  isBridge: boolean;
  bridgeIndex: number;
  sWrapped: number;
} {
  const L = track.totalLength;
  const sWrapped = ((sRaw % L) + L) % L;
  const N = track.samples.length;
  const fIdx = (sWrapped / L) * N;
  const i0 = Math.floor(fIdx) % N;
  const i1 = (i0 + 1) % N;
  const alpha = fIdx - Math.floor(fIdx);

  const a = track.samples[i0];
  const b = track.samples[i1];

  const pos = new THREE.Vector3().lerpVectors(a.pos, b.pos, alpha);
  const tangent = new THREE.Vector3().lerpVectors(a.tangent, b.tangent, alpha).normalize();
  const right = new THREE.Vector3().lerpVectors(a.right, b.right, alpha).normalize();
  const up = new THREE.Vector3().lerpVectors(a.up, b.up, alpha).normalize();

  return {
    pos,
    tangent,
    right,
    up,
    curvature: a.curvature + (b.curvature - a.curvature) * alpha,
    banking: a.banking + (b.banking - a.banking) * alpha,
    dayIndex: a.dayIndex,
    isBridge: a.isBridge,
    bridgeIndex: a.bridgeIndex,
    sWrapped,
  };
}
