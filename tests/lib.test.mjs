import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appendHistory, buildLatest, emptyHistory, parseTop, parseTrending } from '../scripts/lib.mjs';

const html = readFileSync(new URL('./fixtures/trending.html', import.meta.url), 'utf8');
const repo = (name, stars = 10, gained = 1) => ({ name, stars, gained, topics: [] });
const all = (repos) => ({ daily: { repos }, weekly: { repos }, monthly: { repos } });
const T = (day, hour = 0) => new Date(Date.UTC(2026, 0, day, hour)).toISOString();

test('reads a real Trending page', () => {
  const repos = parseTrending(html);
  assert.equal(repos.length, 5);
  const { gained, ...first } = repos[0];
  assert.deepEqual(first, {
    name: 'remotion-dev/remotion', description: '🎥 Make videos programmatically with React',
    language: 'TypeScript', languageColor: '#3178c6', stars: 28997, topics: [],
  });
  assert.ok(gained > 0);
});

test('accepts the weekly and monthly wording, and a repo with no language or description', () => {
  for (const when of ['this week', 'this month']) {
    const [r] = parseTrending(`<article class="Box-row"><h2><a href="/a/b.js">a / b.js</a></h2>
      <a href="/a/b.js/stargazers"><svg></svg> 1,234</a> <span>1,001 stars ${when}</span></article>`);
    assert.deepEqual([r.name, r.stars, r.gained, r.language, r.description], ['a/b.js', 1234, 1001, null, '']);
  }
});

test('decodes entities after stripping tags, so escaped markup stays text', () => {
  const [r] = parseTrending(html.split('</article>')[0].replace(/(<p class="col-9[^>]*>)[\s\S]*?<\/p>/, '$1 a &amp; &lt;b&gt; &#39;c&#39;</p>'));
  assert.equal(r.description, "a & <b> 'c'");
});

test('rejects a page with no repos or mostly unreadable repos', () => {
  assert.throws(() => parseTrending('<html></html>'), /0 of 0/);
  assert.throws(() => parseTrending(html.replaceAll('/stargazers', '/fans')), /0 of 5/);
});

test('a failed period keeps its last good list and records the error', () => {
  const old = buildLatest(null, all([repo('a/a')]), T(1));
  const next = buildLatest(old, { ...all([repo('b/b')]), daily: { error: 'HTTP 500' } }, T(2));
  assert.equal(next.lists.daily.repos[0].name, 'a/a');
  assert.equal(next.lists.daily.fetchedAt, T(1));
  assert.equal(next.lists.daily.error, 'HTTP 500');
  assert.equal(next.lists.weekly.repos[0].name, 'b/b');
  assert.equal(buildLatest(next, all([repo('b/b')]), T(3)).lists.daily.error, null);
});

test('history keeps 30 days, drops forgotten repos, and skips failed periods', () => {
  let h = appendHistory(emptyHistory(), all([repo('old/old'), repo('a/a', 5)]), T(1));
  h = appendHistory(h, { ...all([repo('a/a', 7)]), daily: { error: 'x' } }, T(20));
  assert.equal(h.snaps[1].daily, undefined);
  h = appendHistory(h, all([repo('a/a', 9)]), T(40));
  assert.deepEqual(h.repos, ['a/a']);
  assert.deepEqual(h.snaps.map((s) => s.t), [T(20), T(40)]);
  assert.deepEqual(h.snaps[1].daily, [[0, 1, 9]]);
  assert.equal(h.firstSeen.daily['a/a'], T(1));
  assert.equal(h.firstSeen.daily['old/old'], undefined);
});

const item = (i) => ({ full_name: `o/r${i}`, description: i ? 'd' : null, language: null, stargazers_count: 1000 - i, topics: i ? ['t'] : undefined });

test('reads the most-starred repos and refuses a short or partial reply', () => {
  const items = Array.from({ length: 100 }, (_, i) => item(i));
  const repos = parseTop({ incomplete_results: false, items });
  assert.equal(repos.length, 100);
  assert.deepEqual(repos[0], { name: 'o/r0', description: '', language: null, stars: 1000, topics: [] });
  assert.throws(() => parseTop({ incomplete_results: false, items: items.slice(1) }), /99 of 100/);
  assert.throws(() => parseTop({ incomplete_results: true, items }), /partial/);
});

test('the top list is saved beside the trending lists but stays out of history', () => {
  const results = { ...all([repo('a/a')]), top: { repos: [repo('big/big')] } };
  const first = buildLatest(null, results, T(1));
  assert.equal(first.lists.top.repos[0].name, 'big/big');
  const next = buildLatest(first, { ...results, top: { error: 'HTTP 500' } }, T(2));
  assert.deepEqual([next.lists.top.repos[0].name, next.lists.top.error, next.lists.top.fetchedAt], ['big/big', 'HTTP 500', T(1)]);
  assert.deepEqual(appendHistory(emptyHistory(), results, T(1)).repos, ['a/a']);
});
