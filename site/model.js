// Pure logic shared by the page and the tests. No DOM here.
export const DAY = 24 * 3600e3;

/** Rank movement against the newest snapshot at least 24h older than the latest. Positive = climbed. */
export function rankChange(history, period, name) {
  const snaps = history.snaps.filter((s) => s[period]);
  const last = snaps.at(-1);
  const before = last && snaps.findLast((s) => Date.parse(last.t) - Date.parse(s.t) >= DAY);
  if (!before) return null;
  const id = history.repos.indexOf(name);
  const rank = (s) => s[period].findIndex(([i]) => i === id);
  const [was, is] = [rank(before), rank(last)];
  return was < 0 || is < 0 ? null : was - is;
}

/** First seen within 24h of the latest snapshot. Unknown (false) until a day of history exists. */
export function isNew(history, period, name) {
  const snaps = history.snaps.filter((s) => s[period]);
  if (!snaps.length) return false;
  const last = Date.parse(snaps.at(-1).t);
  if (last - Date.parse(snaps[0].t) < DAY) return false;
  const seen = history.firstSeen[period][name];
  return !!seen && last - Date.parse(seen) < DAY;
}

/** One point per snapshot; rank and stars are null while the repo was off the list. */
export function series(history, period, name) {
  const id = history.repos.indexOf(name);
  const points = history.snaps.filter((s) => s[period]).map((s) => {
    const i = s[period].findIndex((row) => row[0] === id);
    return { t: Date.parse(s.t), rank: i < 0 ? null : i + 1, stars: i < 0 ? null : s[period][i][2] };
  });
  const first = points.findIndex((p) => p.rank);
  return first < 0 ? [] : points.slice(first);
}

export function filterRepos(repos, { q = '', language = '', topic = '', onlyNew = false }) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return repos.filter((r) => {
    const hay = [r.name, r.description, r.language, ...r.topics].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w)) && (!language || r.language === language)
      && (!topic || r.topics.includes(topic)) && (!onlyNew || r.isNew);
  });
}

export function countBy(repos, values) {
  const counts = new Map();
  for (const r of repos) for (const v of values(r)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Repos for the live view, with stars per day estimated from the shortest list each is on. */
export function livePool(lists, cap) {
  const pool = new Map();
  for (const [p, days] of [['daily', 1], ['weekly', 7], ['monthly', 30]]) {
    for (const r of lists[p].repos) {
      if (pool.size < cap && !pool.has(r.name)) pool.set(r.name, { name: r.name, perDay: r.gained / days });
    }
  }
  return [...pool.values()];
}

/** Updates the high-water marks in `seen`; returns new stars per repo. A first sighting is a baseline. */
export function newStars(seen, counts) {
  const out = [];
  for (const [name, n] of counts) {
    const high = seen.get(name);
    if (high === undefined || n > high) seen.set(name, n);
    if (high !== undefined && n > high) out.push({ name, delta: n - high });
  }
  return out;
}

export function ago(iso, now = Date.now()) {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60e3));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
