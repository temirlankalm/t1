import { LeaderboardResponse, SubmitRecordResult } from '../types';

const DRIVER_NAME_KEY = 't1_driver_name_v1';

export function loadSavedDriverName(): string {
  try {
    return localStorage.getItem(DRIVER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveDriverName(name: string): void {
  try {
    localStorage.setItem(DRIVER_NAME_KEY, name.trim().slice(0, 24));
  } catch {
    // ignore
  }
}

export async function fetchLeaderboard(circuit: string): Promise<LeaderboardResponse | null> {
  try {
    const resp = await fetch(`/api/leaderboard?circuit=${encodeURIComponent(circuit)}`, {
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    return (await resp.json()) as LeaderboardResponse;
  } catch {
    return null;
  }
}

export async function submitLeaderboardRecord(payload: {
  circuit: string;
  driverName: string;
  timeMs: number;
  topKmh: number;
  hits: number;
  sectors: [number, number, number, number];
  trackLengthM: number;
  ghostHash?: string | null;
}): Promise<SubmitRecordResult> {
  const resp = await fetch('/api/leaderboard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Could not save record');
  }
  return data as SubmitRecordResult;
}
