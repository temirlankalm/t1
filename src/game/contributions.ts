import { ContributionDay, ContributionProfile } from '../types';

export const FEATURED_DRIVERS = [
  'temirlankalm',
  'torvalds',
  'rauchg',
  'mrdoob',
  'gaearon',
  'antirez',
  'yyx990803',
  'sindresorhus',
  'karpathy',
  'emilkowalski',
] as const;

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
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

export function buildProfileFromDays(
  username: string,
  days: ContributionDay[],
  source: 'github' | 'custom' | 'demo'
): ContributionProfile {
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const trimmed = sorted.length > 365 ? sorted.slice(sorted.length - 365) : sorted;

  let totalContributions = 0;
  let activeDays = 0;
  let maxDayCount = 0;
  let maxDayDate = trimmed[0]?.date ?? '2026-01-01';
  let longestStreak = 0;
  let curStreak = 0;
  let longestGap = 0;
  let curGap = 0;

  for (const d of trimmed) {
    const count = Math.max(0, Math.round(d.count || 0));
    d.count = count;
    if (d.level === undefined || d.level === null) {
      d.level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4;
    }
    totalContributions += count;
    if (count > 0) {
      activeDays++;
      curStreak++;
      if (curStreak > longestStreak) longestStreak = curStreak;
      curGap = 0;
      if (count > maxDayCount) {
        maxDayCount = count;
        maxDayDate = d.date;
      }
    } else {
      curGap++;
      if (curGap > longestGap) longestGap = curGap;
      curStreak = 0;
    }
  }

  return {
    username,
    totalContributions,
    activeDays,
    maxDayCount,
    maxDayDate,
    longestStreak,
    longestGap,
    days: trimmed,
    source,
  };
}

/**
 * Deterministic fallback profile if GitHub is offline or unreachable.
 */
export function generateSyntheticProfile(username: string): ContributionProfile {
  const clean = username.trim().replace(/^@/, '') || 'temirlankalm';
  const rand = makePrng(hashString(clean.toLowerCase()));
  const days: ContributionDay[] = [];
  const end = new Date();
  end.setHours(0, 0, 0, 0);

  // Pick 2-4 vacation/bridge gaps of 6-22 days so circuits always have iconic bridges
  const gapWindows: Array<[number, number]> = [];
  const gapCount = 2 + Math.floor(rand() * 3);
  for (let g = 0; g < gapCount; g++) {
    const start = Math.floor(((g + 0.35 + rand() * 0.3) / gapCount) * 330);
    const len = 7 + Math.floor(rand() * 17);
    gapWindows.push([start, start + len]);
  }

  // Pick 3-5 sprint bursts
  const sprintCenters: number[] = [];
  for (let s = 0; s < 4; s++) {
    sprintCenters.push(Math.floor(rand() * 365));
  }

  for (let i = 0; i < 365; i++) {
    const dt = new Date(end);
    dt.setDate(end.getDate() - (364 - i));
    const date = dt.toISOString().slice(0, 10);
    const inGap = gapWindows.some(([a, b]) => i >= a && i <= b);
    let count = 0;
    if (!inGap) {
      const dow = dt.getDay();
      const weekendPenalty = dow === 0 || dow === 6 ? 0.52 : 1.0;
      let sprintBoost = 0;
      for (const c of sprintCenters) {
        const dist = Math.abs(i - c);
        if (dist < 16) sprintBoost += (1 - dist / 16) * 0.65;
      }
      const p = Math.min(0.92, (0.48 + sprintBoost) * weekendPenalty);
      if (rand() < p) {
        const raw = Math.pow(rand(), 1.9) * (12 + sprintBoost * 16);
        count = Math.max(1, Math.round(raw));
      }
    }
    const level = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 11 ? 3 : 4;
    days.push({ date, count, level });
  }

  return buildProfileFromDays(clean, days, 'demo');
}

const profileCache = new Map<string, ContributionProfile>();

export async function loadContributionProfile(rawUsername: string): Promise<ContributionProfile> {
  const username = rawUsername.trim().replace(/^@/, '') || 'temirlankalm';
  const key = username.toLowerCase();
  if (profileCache.has(key)) {
    return profileCache.get(key)!;
  }

  const resp = await fetch(`/api/contributions?user=${encodeURIComponent(username)}`);
  if (resp.ok) {
    const data = (await resp.json()) as ContributionProfile;
    if (data && Array.isArray(data.days) && data.days.length > 0) {
      profileCache.set(key, data);
      return data;
    }
  } else {
    let errMsg = `Could not load @${username}`;
    try {
      const body = await resp.json();
      if (body && body.error) errMsg = body.error;
    } catch {
      // ignore
    }
    if (resp.status === 404 || resp.status === 400) {
      throw new Error(errMsg);
    }
  }

  // Fallback for offline/local static preview without API
  const fallback = generateSyntheticProfile(username);
  profileCache.set(key, fallback);
  return fallback;
}

/**
 * Parse custom JSON commit import (supports several common schemas).
 */
export function parseCustomContributionJson(rawText: string, fallbackName = 'custom'): ContributionProfile {
  const parsed = JSON.parse(rawText);
  const username =
    (typeof parsed?.username === 'string' && parsed.username.trim()) ||
    (typeof parsed?.user === 'string' && parsed.user.trim()) ||
    fallbackName;

  let rawDays: ContributionDay[] = [];

  if (Array.isArray(parsed)) {
    rawDays = parsed
      .filter((item) => item && (item.date || item.day))
      .map((item) => {
        const count = Number(item.count ?? item.contributions ?? item.commits ?? 0);
        return {
          date: String(item.date ?? item.day).slice(0, 10),
          count: Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0,
          level: Number(item.level ?? (count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4)),
        };
      });
  } else if (Array.isArray(parsed?.days)) {
    rawDays = parsed.days.map((item: any) => {
      const count = Number(item.count ?? item.contributions ?? item.commits ?? 0);
      return {
        date: String(item.date ?? item.day).slice(0, 10),
        count: Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0,
        level: Number(item.level ?? (count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4)),
      };
    });
  } else if (Array.isArray(parsed?.contributions)) {
    rawDays = parsed.contributions.map((item: any) => {
      const count = Number(item.count ?? item.commits ?? 0);
      return {
        date: String(item.date).slice(0, 10),
        count: Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0,
        level: Number(item.level ?? (count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4)),
      };
    });
  } else if (parsed && typeof parsed === 'object') {
    const entries = Object.entries(parsed).filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k));
    rawDays = entries.map(([date, val]) => {
      const count = Number(val) || 0;
      return {
        date,
        count: Math.max(0, Math.round(count)),
        level: count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 10 ? 3 : 4,
      };
    });
  }

  if (rawDays.length < 14) {
    throw new Error('JSON must contain at least 14 dated contribution entries.');
  }

  return buildProfileFromDays(username, rawDays, 'custom');
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3) return isoDate;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const m = months[(parts[1] - 1) % 12] || 'jan';
  const d = String(parts[2]).padStart(2, '0');
  return `${m} ${d}`;
}

export function formatFullDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3) return isoDate;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const m = months[(parts[1] - 1) % 12] || 'JAN';
  const d = String(parts[2]).padStart(2, '0');
  return `${d} ${m} ${parts[0]}`;
}
