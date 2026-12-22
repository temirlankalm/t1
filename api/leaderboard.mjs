import { list, put } from '@vercel/blob';
import fs from 'node:fs/promises';
import path from 'node:path';

const LOCAL_STORE_PATH = path.resolve(process.cwd(), '.t1-leaderboards-dev.json');
const MAX_CIRCUIT_RECORDS = 50;
const MAX_GLOBAL_RECORDS = 80;

function sanitizeCircuit(raw) {
  const clean = String(raw || 'temirlankalm')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(clean)) {
    return 'temirlankalm';
  }
  return clean;
}

function sanitizeDriverName(raw) {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._\- ]/g, '')
    .slice(0, 24)
    .trim();
  return clean || 'anonymous';
}

function useBlobStore() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

async function readJsonFromBlob(pathname, fallback) {
  try {
    const { blobs } = await list({ prefix: pathname, limit: 5 });
    const exact = blobs.find((b) => b.pathname === pathname);
    if (!exact) return fallback;
    const resp = await fetch(`${exact.url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) return fallback;
    return await resp.json();
  } catch {
    return fallback;
  }
}

async function writeJsonToBlob(pathname, data) {
  await put(pathname, JSON.stringify(data), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 0,
  });
}

async function readLocalStore() {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { circuits: {}, global: [], counts: {} };
  }
}

async function writeLocalStore(data) {
  await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

async function getCircuitRecords(circuit) {
  if (useBlobStore()) {
    return await readJsonFromBlob(`t1/circuits/${circuit}.json`, []);
  }
  const store = await readLocalStore();
  return Array.isArray(store.circuits?.[circuit]) ? store.circuits[circuit] : [];
}

async function saveCircuitRecords(circuit, records) {
  if (useBlobStore()) {
    await writeJsonToBlob(`t1/circuits/${circuit}.json`, records);
    return;
  }
  const store = await readLocalStore();
  store.circuits = store.circuits || {};
  store.circuits[circuit] = records;
  await writeLocalStore(store);
}

async function getGlobalState() {
  const fallback = { records: [], counts: {} };
  if (useBlobStore()) {
    return await readJsonFromBlob('t1/global.json', fallback);
  }
  const store = await readLocalStore();
  return {
    records: Array.isArray(store.global) ? store.global : [],
    counts: store.counts || {},
  };
}

async function saveGlobalState(globalState) {
  if (useBlobStore()) {
    await writeJsonToBlob('t1/global.json', globalState);
    return;
  }
  const store = await readLocalStore();
  store.global = globalState.records;
  store.counts = globalState.counts;
  await writeLocalStore(store);
}

export async function getLeaderboardPayload(rawCircuit) {
  const circuit = sanitizeCircuit(rawCircuit);
  const [circuitRecords, globalState] = await Promise.all([
    getCircuitRecords(circuit),
    getGlobalState(),
  ]);

  const sortedCircuit = [...circuitRecords].sort((a, b) => a.timeMs - b.timeMs);
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayRecords = sortedCircuit.filter((r) => String(r.dateIso || '').startsWith(todayPrefix));
  const todayRecord = todayRecords[0] || sortedCircuit[0] || null;
  const bestRecord = sortedCircuit[0] || null;

  const globalTop = [...(globalState.records || [])]
    .sort((a, b) => a.timeMs - b.timeMs)
    .slice(0, 40);

  const recentRuns = [...(globalState.records || [])]
    .sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''))
    .slice(0, 20);

  const popularCircuits = Object.entries(globalState.counts || {})
    .map(([name, runs]) => ({ circuit: name, runs: Number(runs) || 0 }))
    .sort((a, b) => b.runs - a.runs)
    .slice(0, 12);

  return {
    circuit,
    todayRecord,
    bestRecord,
    circuitRecords: sortedCircuit.slice(0, MAX_CIRCUIT_RECORDS),
    globalTop,
    recentRuns,
    popularCircuits,
    storage: useBlobStore() ? 'vercel-blob' : 'local-dev',
  };
}

export async function submitLeaderboardEntry(body) {
  const circuit = sanitizeCircuit(body?.circuit);
  const driverName = sanitizeDriverName(body?.driverName);
  const timeMs = Math.round(Number(body?.timeMs));
  const topKmh = Math.min(420, Math.max(0, Math.round(Number(body?.topKmh) || 0)));
  const hits = Math.max(0, Math.min(999, Math.round(Number(body?.hits) || 0)));
  const trackLengthM = Math.max(1000, Math.min(20000, Number(body?.trackLengthM) || 4500));
  const sectors = Array.isArray(body?.sectors) && body.sectors.length === 4
    ? body.sectors.map((x) => Math.max(0, Math.round(Number(x) || 0)))
    : [0, 0, 0, 0];

  // Basic anti-cheat sanity validation: average speed cannot exceed 95 m/s (342 km/h)
  const minPlausibleMs = Math.round((trackLengthM / 95) * 1000);
  if (!Number.isFinite(timeMs) || timeMs < minPlausibleMs || timeMs > 3600_000) {
    const err = new Error('Lap time outside plausible circuit bounds');
    err.status = 400;
    throw err;
  }

  // Keep ghost replay hash if compact (<= 22 KB)
  let ghostHash = null;
  if (typeof body?.ghostHash === 'string' && body.ghostHash.length > 0 && body.ghostHash.length <= 22000) {
    ghostHash = body.ghostHash;
  }

  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    circuit,
    driverName,
    timeMs,
    topKmh,
    hits,
    sectors,
    trackLengthM: Math.round(trackLengthM),
    dateIso: new Date().toISOString(),
    ghostHash,
  };

  // 1. Merge into per-circuit leaderboard (keep each driver's best time on this circuit)
  const existing = await getCircuitRecords(circuit);
  const driverKey = driverName.toLowerCase();
  const prevIdx = existing.findIndex((r) => String(r.driverName || '').toLowerCase() === driverKey);

  let improved = true;
  if (prevIdx >= 0) {
    if (timeMs < existing[prevIdx].timeMs) {
      existing[prevIdx] = entry;
    } else {
      improved = false;
    }
  } else {
    existing.push(entry);
  }

  existing.sort((a, b) => a.timeMs - b.timeMs);
  const trimmedCircuit = existing.slice(0, MAX_CIRCUIT_RECORDS);
  await saveCircuitRecords(circuit, trimmedCircuit);

  // 2. Merge into global leaderboard
  const globalState = await getGlobalState();
  globalState.counts = globalState.counts || {};
  globalState.counts[circuit] = (Number(globalState.counts[circuit]) || 0) + 1;

  // Store global entry without heavy ghostHash to keep global index super fast & tiny
  const globalEntry = { ...entry, ghostHash: undefined };
  const gIdx = globalState.records.findIndex(
    (r) => r.circuit === circuit && String(r.driverName || '').toLowerCase() === driverKey
  );
  if (gIdx >= 0) {
    if (timeMs < globalState.records[gIdx].timeMs) {
      globalState.records[gIdx] = globalEntry;
    }
  } else {
    globalState.records.push(globalEntry);
  }

  globalState.records.sort((a, b) => a.timeMs - b.timeMs);
  globalState.records = globalState.records.slice(0, MAX_GLOBAL_RECORDS);
  await saveGlobalState(globalState);

  const rank = trimmedCircuit.findIndex((r) => String(r.driverName || '').toLowerCase() === driverKey) + 1;
  const leaderboard = await getLeaderboardPayload(circuit);

  return {
    saved: true,
    improved,
    rank: rank > 0 ? rank : trimmedCircuit.length + 1,
    entry,
    leaderboard,
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  try {
    if (req.method === 'GET') {
      const circuit = (req.query && req.query.circuit) || 'temirlankalm';
      const payload = await getLeaderboardPayload(circuit);
      res.status(200).json(payload);
      return;
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const result = await submitLeaderboardEntry(body);
      res.status(200).json(result);
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    res.status(status).json({ error: err?.message || 'Leaderboard error' });
  }
}
