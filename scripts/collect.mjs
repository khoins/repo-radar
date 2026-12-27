import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { PERIODS, appendHistory, buildLatest, emptyHistory, parseTop, parseTrending } from './lib.mjs';

const DATA = process.env.DATA_DIR ?? 'site/data';
const WEB = process.env.GITHUB_WEB ?? 'https://github.com';
const API = process.env.GITHUB_API ?? 'https://api.github.com';
const RETRY_MS = Number(process.env.RETRY_MS ?? 5000);

async function get(url, headers = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'repo-radar', ...headers },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, RETRY_MS * attempt));
    }
  }
}

// Only a missing file means "first run". Unreadable data must stop the run, not be overwritten.
async function readJson(file) {
  try {
    return JSON.parse(await readFile(`${DATA}/${file}`, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function search(query) {
  const token = process.env.GITHUB_TOKEN;
  const res = await get(`${API}/search/repositories?per_page=100&${query}`, token ? { Authorization: `Bearer ${token}` } : {});
  return res.json();
}

/** The Trending page has no topics, so fetch them (and exact star counts) from the search API. */
async function enrich(repos, previous) {
  const known = new Map(PERIODS.flatMap((p) => previous?.lists[p].repos ?? []).map((r) => [r.name.toLowerCase(), r]));
  const found = new Map();
  try {
    const q = [...new Set(repos.map((r) => `repo:${r.name}`))].join(' ');
    for (const i of (await search(`q=${encodeURIComponent(q)}`)).items) found.set(i.full_name.toLowerCase(), i);
  } catch (e) {
    console.log(`::warning::Could not fetch topics: ${e.message}`);
  }
  for (const r of repos) {
    const hit = found.get(r.name.toLowerCase());
    r.topics = hit?.topics ?? known.get(r.name.toLowerCase())?.topics ?? [];
    if (hit) r.stars = hit.stargazers_count;
  }
}

const previous = await readJson('latest.json');
const history = (await readJson('history.json')) ?? emptyHistory();
const now = new Date().toISOString();

const results = {};
for (const p of PERIODS) {
  try {
    results[p] = { repos: parseTrending(await (await get(`${WEB}/trending?since=${p}`)).text()) };
    console.log(`${p}: ${results[p].repos.length} repos`);
  } catch (e) {
    results[p] = { error: e.message };
    console.log(`::error::${p}: ${e.message}`);
  }
}
const all = PERIODS.flatMap((p) => results[p].repos ?? []);
if (all.length) await enrich(all, previous);
try {
  results.top = { repos: parseTop(await search('q=stars:%3E50000&sort=stars')) };
  console.log(`top: ${results.top.repos.length} repos`);
} catch (e) {
  results.top = { error: e.message };
  console.log(`::error::top: ${e.message}`);
}

await mkdir(DATA, { recursive: true });
await writeFile(`${DATA}/latest.json`, JSON.stringify(buildLatest(previous, results, now), null, 1) + '\n');
await writeFile(`${DATA}/history.json`, JSON.stringify(appendHistory(history, results, now)) + '\n');
