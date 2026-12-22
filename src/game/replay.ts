import { deflateSync, inflateSync } from 'fflate';
import { LapRecord, ReplayFrame, ReplayPayload } from '../types';

const STORAGE_PREFIX = 't1_best_v1_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Compact quantized encoding of replay frames via fflate for short shareable URL hashes (#r=...).
 */
export function encodeReplayToHash(payload: ReplayPayload): string {
  // Downsample if huge (> 900 frames ≈ 45s+ at 20Hz -> keep ~600 frames max for crisp short URLs)
  let frames = payload.frames;
  if (frames.length > 650) {
    const step = frames.length / 650;
    const sampled: ReplayFrame[] = [];
    for (let i = 0; i < 650; i++) {
      sampled.push(frames[Math.min(frames.length - 1, Math.floor(i * step))]);
    }
    if (sampled[sampled.length - 1] !== frames[frames.length - 1]) {
      sampled.push(frames[frames.length - 1]);
    }
    frames = sampled;
  }

  // Delta-quantize into compact integer arrays
  const packed = {
    v: 1,
    u: payload.u,
    ms: Math.round(payload.ms),
    q: payload.q.map((x) => Math.round(x)),
    k: Math.round(payload.topKmh),
    h: payload.hits,
    // Each frame: [t_10ms, s_dm, lat_cm, yaw_mrad, spd_dm]
    f: frames.map((fr) => [
      Math.round(fr.t / 10),
      Math.round(fr.s * 10),
      Math.round(fr.lat * 100),
      Math.round(fr.yawOff * 1000),
      Math.round(fr.speed * 10),
    ]),
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(packed));
  const compressed = deflateSync(jsonBytes, { level: 9 });
  return bytesToBase64Url(compressed);
}

export function decodeReplayFromHash(hashToken: string): ReplayPayload | null {
  try {
    const compressed = base64UrlToBytes(hashToken.trim());
    const inflated = inflateSync(compressed);
    const json = JSON.parse(new TextDecoder().decode(inflated));
    if (!json || json.v !== 1 || !Array.isArray(json.f) || typeof json.u !== 'string') {
      return null;
    }
    const frames: ReplayFrame[] = json.f.map((row: number[]) => ({
      t: (row[0] || 0) * 10,
      s: (row[1] || 0) / 10,
      lat: (row[2] || 0) / 100,
      yawOff: (row[3] || 0) / 1000,
      speed: (row[4] || 0) / 10,
      steer: 0,
      brake: 0,
    }));
    return {
      v: 1,
      u: json.u,
      ms: Number(json.ms) || 0,
      q: [
        Number(json.q?.[0]) || 0,
        Number(json.q?.[1]) || 0,
        Number(json.q?.[2]) || 0,
        Number(json.q?.[3]) || 0,
      ],
      topKmh: Number(json.k) || 0,
      hits: Number(json.h) || 0,
      frames,
    };
  } catch {
    return null;
  }
}

export function interpolateReplayFrame(frames: ReplayFrame[], timeMs: number): ReplayFrame | null {
  if (!frames.length) return null;
  if (timeMs <= frames[0].t) return frames[0];
  const last = frames[frames.length - 1];
  if (timeMs >= last.t) return last;

  // Binary search
  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= timeMs) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1, b.t - a.t);
  const alpha = (timeMs - a.t) / span;

  return {
    t: timeMs,
    s: a.s + (b.s - a.s) * alpha,
    lat: a.lat + (b.lat - a.lat) * alpha,
    yawOff: a.yawOff + (b.yawOff - a.yawOff) * alpha,
    speed: a.speed + (b.speed - a.speed) * alpha,
    steer: a.steer + (b.steer - a.steer) * alpha,
    brake: a.brake + (b.brake - a.brake) * alpha,
  };
}

/**
 * Given a ghost replay and the player's current track distance `s`, compute time delta (ms).
 * Negative = player is AHEAD of ghost; Positive = player is BEHIND ghost.
 */
export function computeGhostDeltaMs(
  ghost: ReplayPayload | null,
  playerS: number,
  playerTimeMs: number
): number | null {
  if (!ghost || ghost.frames.length < 2) return null;
  const frames = ghost.frames;
  if (playerS <= frames[0].s) return playerTimeMs - frames[0].t;
  const last = frames[frames.length - 1];
  if (playerS >= last.s) return playerTimeMs - last.t;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].s <= playerS) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const ds = Math.max(0.001, b.s - a.s);
  const alpha = (playerS - a.s) / ds;
  const ghostTimeAtS = a.t + (b.t - a.t) * alpha;
  return playerTimeMs - ghostTimeAtS;
}

export function loadBestRecord(username: string): LapRecord | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + username.toLowerCase());
    if (!raw) return null;
    return JSON.parse(raw) as LapRecord;
  } catch {
    return null;
  }
}

export function saveBestRecord(record: LapRecord): boolean {
  try {
    const existing = loadBestRecord(record.username);
    if (!existing || record.timeMs < existing.timeMs) {
      localStorage.setItem(STORAGE_PREFIX + record.username.toLowerCase(), JSON.stringify(record));
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function formatLapTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${mins}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatDelta(ms: number): string {
  const sign = ms <= 0 ? '-' : '+';
  const abs = Math.abs(ms) / 1000;
  return `${sign}${abs.toFixed(3)}`;
}
