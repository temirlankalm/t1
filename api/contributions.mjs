export function parseContributionsHtml(html, username) {
  // Extract tooltips keyed by their target element `for="..."`
  const tooltipCounts = new Map();
  const tooltipRe = /<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/tool-tip>/gi;
  let tm;
  while ((tm = tooltipRe.exec(html)) !== null) {
    const forId = tm[1];
    const text = tm[2].replace(/\s+/g, ' ').trim();
    const numMatch = text.match(/^([0-9,]+)\s+contribution/i);
    const count = numMatch ? parseInt(numMatch[1].replace(/,/g, ''), 10) : 0;
    tooltipCounts.set(forId, Number.isFinite(count) ? count : 0);
  }

  // Extract each day cell
  const days = [];
  const tdRe = /<td\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*>/gi;
  let dm;
  while ((dm = tdRe.exec(html)) !== null) {
    const tag = dm[0];
    const date = dm[1];
    const levelMatch = tag.match(/\bdata-level="(\d)"/i);
    const idMatch = tag.match(/\bid="([^"]+)"/i);
    const level = levelMatch ? parseInt(levelMatch[1], 10) : 0;
    const id = idMatch ? idMatch[1] : '';
    let count = id && tooltipCounts.has(id) ? tooltipCounts.get(id) : 0;
    if (count === 0 && level > 0) {
      // Fallback if tooltip parsing didn't match
      count = level === 1 ? 2 : level === 2 ? 5 : level === 3 ? 10 : 18;
    }
    days.push({ date, count, level });
  }

  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Keep the most recent 365 days if more were returned
  const trimmed = days.length > 365 ? days.slice(days.length - 365) : days;

  let totalContributions = 0;
  let activeDays = 0;
  let maxDayCount = 0;
  let maxDayDate = trimmed[0]?.date ?? '';
  let longestStreak = 0;
  let currentStreak = 0;
  let longestGap = 0;
  let currentGap = 0;

  for (const d of trimmed) {
    totalContributions += d.count;
    if (d.count > 0) {
      activeDays++;
      currentStreak++;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
      currentGap = 0;
      if (d.count > maxDayCount) {
        maxDayCount = d.count;
        maxDayDate = d.date;
      }
    } else {
      currentGap++;
      if (currentGap > longestGap) longestGap = currentGap;
      currentStreak = 0;
    }
  }

  // Check heading total if present
  const headingMatch = html.match(/([0-9,]+)\s+contributions?\s+in\s+the\s+last\s+year/i);
  if (headingMatch) {
    const parsedHeading = parseInt(headingMatch[1].replace(/,/g, ''), 10);
    if (Number.isFinite(parsedHeading) && parsedHeading > totalContributions) {
      totalContributions = parsedHeading;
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
    source: 'github',
  };
}

export async function fetchGitHubContributions(rawUser) {
  const user = String(rawUser || '').trim().replace(/^@/, '');
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(user)) {
    const err = new Error('Invalid GitHub username');
    err.status = 400;
    throw err;
  }

  const url = `https://github.com/users/${encodeURIComponent(user)}/contributions`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'T1-Temir1-Circuit/1.0 (+https://t1.temr.dev)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });

  if (resp.status === 404) {
    const err = new Error(`GitHub user "@${user}" not found`);
    err.status = 404;
    throw err;
  }

  if (!resp.ok) {
    const err = new Error(`GitHub returned HTTP ${resp.status}`);
    err.status = 502;
    throw err;
  }

  const html = await resp.text();
  const parsed = parseContributionsHtml(html, user);
  if (!parsed.days.length) {
    const err = new Error(`No contribution calendar available for "@${user}"`);
    err.status = 404;
    throw err;
  }
  return parsed;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const user = (req.query && req.query.user) || 'temirlankalm';
  try {
    const data = await fetchGitHubContributions(user);
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json(data);
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    res.status(status).json({ error: err?.message || 'Failed to fetch contributions' });
  }
}
