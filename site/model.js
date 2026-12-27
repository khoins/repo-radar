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

/** One line about a repo: the first sentence of its description, without emoji. */
export function brief({ description }) {
  const text = (description ?? '')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/:[a-z0-9_+-]+:/g, '')
    .split(' | ')[0]
    .replace(/\s*\(?e\.g\..*$/s, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Skip the opening characters, so "Next.js 16. A framework" is not cut to a fragment.
  const end = text.slice(20).search(/[.!?](\s|$)/);
  return (end < 0 ? text : text.slice(0, end + 20)).replace(/[:.\s]+$/, '') || 'No description';
}

/** Stars gained as a share of what the repo had before: 0.5 means it grew by half. */
export const growth = ({ stars, gained }) => gained / Math.max(1, stars - gained);

export function growthText(share) {
  if (share >= 10) return `${Math.round(share + 1)}x`;
  const percent = share * 100;
  return `+${percent < 9.95 ? percent.toFixed(1) : Math.round(percent)}%`;
}

/** by: rank, gained, growth or stars. The list arrives in rank order. */
export function sortRepos(repos, by) {
  const value = by === 'growth' ? growth : (r) => r[by];
  return by === 'rank' ? [...repos] : [...repos].sort((a, b) => value(b) - value(a));
}

/** Stars per dot: the smallest round number that lets the biggest repo fit in `room` dots. */
export function dotUnit(biggest, room) {
  if (room < 1) return 1;
  for (let ten = 1; ; ten *= 10) for (const n of [1, 2, 2.5, 5]) {
    const unit = n * ten;
    if (Number.isInteger(unit) && biggest / unit <= room) return unit;
  }
}
