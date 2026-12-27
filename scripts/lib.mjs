export const PERIODS = ['daily', 'weekly', 'monthly'];
const KEEP_MS = 30 * 24 * 3600e3;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? whole;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
const text = (html) => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const number = (s) => Number(s.replace(/,/g, ''));

function parseArticle(html) {
  const heading = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/)?.[1] ?? '';
  const name = heading.match(/\shref="\/([\w.-]+\/[\w.-]+)"/)?.[1];
  const gained = html.match(/([\d,]+)\s+stars?\s+(?:today|this week|this month)/)?.[1];
  const stars = html.match(/href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/)?.[1];
  if (!name || !gained || !stars || !/^[\d,]+$/.test(text(stars))) return null;
  return {
    name,
    description: text(html.match(/<p class="col-9[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ''),
    language: text(html.match(/itemprop="programmingLanguage">([^<]*)</)?.[1] ?? '') || null,
    languageColor: html.match(/repo-language-color"\s+style="background-color:\s*(#[\da-f]{3,8})/i)?.[1] ?? null,
    stars: number(text(stars)),
    gained: number(gained),
    topics: [],
  };
}

/** Throws rather than returning a list that is empty or mostly unreadable. */
export function parseTrending(html) {
  const articles = html.split(/<article class="Box-row/).slice(1);
  const repos = articles.map(parseArticle).filter(Boolean);
  if (!repos.length || repos.length < articles.length * 0.8) {
    throw new Error(`Could read ${repos.length} of ${articles.length} repos; the Trending page may have changed`);
  }
  return repos;
}

export const TOP_SIZE = 100;

/** The most-starred repos, from GitHub's search API. It has no stars-gained figures. */
export function parseTop({ items, incomplete_results: partial }) {
  if (partial) throw new Error('GitHub search returned a partial result');
  if (items.length < TOP_SIZE) throw new Error(`GitHub search returned ${items.length} of ${TOP_SIZE} repos`);
  return items.map((i) => ({
    name: i.full_name,
    description: i.description ?? '',
    language: i.language ?? null,
    stars: i.stargazers_count,
    topics: i.topics ?? [],
  }));
}

/** results: {list: {repos} | {error}}. A failed list keeps its previous repos. */
export function buildLatest(previous, results, now) {
  const lists = {};
  for (const p of [...PERIODS, 'top']) {
    const r = results[p];
    if (!r) continue;
    lists[p] = r.error
      ? { fetchedAt: null, repos: [], ...previous?.lists?.[p], error: r.error }
      : { fetchedAt: now, repos: r.repos, error: null };
  }
  return { generatedAt: now, lists };
}

export const emptyHistory = () => ({ repos: [], snaps: [], firstSeen: { daily: {}, weekly: {}, monthly: {} } });

/** Appends one snapshot of the periods that succeeded and drops data over 30 days old. */
export function appendHistory(history, results, now) {
  // Expand indexes to names, so pruned repos also leave the name table.
  const rows = (snap, p) => snap[p]?.map(([i, gained, stars]) => [history.repos[i], gained, stars]);
  const cutoff = Date.parse(now) - KEEP_MS;
  const snaps = history.snaps
    .filter((s) => Date.parse(s.t) >= cutoff)
    .map((s) => ({ t: s.t, daily: rows(s, 'daily'), weekly: rows(s, 'weekly'), monthly: rows(s, 'monthly') }));
  const ok = PERIODS.filter((p) => !results[p].error);
  if (ok.length) {
    const snap = { t: now };
    for (const p of ok) snap[p] = results[p].repos.map((r) => [r.name, r.gained, r.stars]);
    snaps.push(snap);
  }

  const next = emptyHistory();
  const index = new Map();
  const id = (name) => {
    if (!index.has(name)) index.set(name, next.repos.push(name) - 1);
    return index.get(name);
  };
  for (const s of snaps) {
    const out = { t: s.t };
    for (const p of PERIODS) {
      if (!s[p]) continue;
      out[p] = s[p].map(([name, gained, stars]) => {
        next.firstSeen[p][name] ??= history.firstSeen[p][name] ?? s.t;
        return [id(name), gained, stars];
      });
    }
    next.snaps.push(out);
  }
  return next;
}
