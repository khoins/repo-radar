import test from 'node:test';
import assert from 'node:assert/strict';
import { appendHistory, emptyHistory } from '../scripts/lib.mjs';
import { ago, brief, countBy, filterRepos, isNew, livePool, newStars, nextFlap, rankChange, series, sortRepos } from '../site/model.js';

const T = (hour) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString();
const history = (...snaps) => snaps.reduce((h, [hour, names]) => {
  const list = { repos: names.map((name) => ({ name, stars: 100 + hour, gained: 1 })) };
  return appendHistory(h, { daily: list, weekly: list, monthly: list }, T(hour));
}, emptyHistory());

test('rank change compares with a day ago', () => {
  const h = history([0, ['a/a', 'b/b']], [12, ['a/a', 'b/b']], [24, ['b/b', 'a/a', 'c/c']]);
  assert.equal(rankChange(h, 'daily', 'b/b'), 1);
  assert.equal(rankChange(h, 'daily', 'a/a'), -1);
  assert.equal(rankChange(h, 'daily', 'c/c'), null);
  assert.equal(rankChange(emptyHistory(), 'daily', 'a/a'), null);
});

test('nothing is called new until there is a day of history', () => {
  assert.equal(isNew(history([0, ['a/a']], [4, ['a/a', 'c/c']]), 'daily', 'c/c'), false);
  const h = history([0, ['a/a']], [24, ['a/a', 'c/c']]);
  assert.equal(isNew(h, 'daily', 'c/c'), true);
  assert.equal(isNew(h, 'daily', 'a/a'), false);
});

test('series has a gap while a repo is off the list', () => {
  const h = history([0, ['b/b']], [4, ['a/a']], [8, ['b/b']], [12, ['b/b', 'a/a']]);
  assert.deepEqual(series(h, 'daily', 'a/a').map((p) => [p.rank, p.stars]), [[1, 104], [null, null], [2, 112]]);
  assert.deepEqual(series(h, 'daily', 'no/no'), []);
});

test('filters combine', () => {
  const repos = [
    { name: 'a/agent', description: 'Fast tool', language: 'Rust', topics: ['ai', 'cli'], isNew: true },
    { name: 'b/b', description: '', language: null, topics: ['ai'], isNew: false },
  ];
  const names = (f) => filterRepos(repos, f).map((r) => r.name);
  assert.deepEqual(names({}), ['a/agent', 'b/b']);
  assert.deepEqual(names({ q: 'FAST rust' }), ['a/agent']);
  assert.deepEqual(names({ topic: 'ai', onlyNew: true }), ['a/agent']);
  assert.deepEqual(names({ topic: 'ai', language: 'Go' }), []);
  assert.deepEqual(countBy(repos, (r) => r.topics), [['ai', 2], ['cli', 1]]);
});

test('live pool dedupes, scales to stars per day, and respects the cap', () => {
  const lists = {
    daily: { repos: [{ name: 'a/a', gained: 50 }] },
    weekly: { repos: [{ name: 'a/a', gained: 700 }, { name: 'b/b', gained: 70 }] },
    monthly: { repos: [{ name: 'c/c', gained: 300 }] },
  };
  assert.deepEqual(livePool(lists, 9).map((r) => r.perDay), [50, 10, 10]);
  assert.equal(livePool(lists, 2).length, 2);
});

test('new stars ignore the first sighting, un-starring and stale replies', () => {
  const seen = new Map();
  assert.deepEqual(newStars(seen, [['a/a', 10]]), []);
  assert.deepEqual(newStars(seen, [['a/a', 12]]), [{ name: 'a/a', delta: 2 }]);
  assert.deepEqual(newStars(seen, [['a/a', 11]]), []);
  assert.deepEqual(newStars(seen, [['a/a', 12]]), []);
  assert.deepEqual(newStars(seen, [['a/a', 13]]), [{ name: 'a/a', delta: 1 }]);
});

test('ages read naturally', () => {
  assert.equal(ago(T(0), Date.parse(T(0))), 'just now');
  assert.equal(ago(T(0), Date.parse(T(5))), '5 h ago');
  assert.equal(ago(T(0), Date.parse(T(72))), '3 days ago');
});

test('brief keeps the first sentence and drops emoji, codes and cut-off examples', () => {
  const b = (description) => brief({ description });
  assert.equal(b('📡 Your own AI-powered news radar. Generates daily briefings. | 用 AI'), 'Your own AI-powered news radar');
  assert.equal(b(':books: Freely available programming books'), 'Freely available programming books');
  assert.equal(b('Run a fleet of bots with your own subscription (e.g. Codex). On desktop.'), 'Run a fleet of bots with your own subscription');
  assert.equal(b("Google's Operations Research tools:"), "Google's Operations Research tools");
  assert.equal(b(''), 'No description');
  assert.equal(b(null), 'No description');
});

test('a flap reaches any character in at most six flips, and one step away takes one', () => {
  const size = 45;
  for (let from = 0; from < size; from++) {
    for (let to = 0; to < size; to++) {
      let at = from, flips = 0;
      while (at !== to && flips < 99) { at = nextFlap(at, to, size); flips++; }
      assert.ok(flips <= 6, `${from} to ${to} took ${flips}`);
      if ((from + 1) % size === to) assert.equal(flips, 1);
    }
  }
});

test('sorting puts the biggest first, keeps ties in rank order, and leaves the input alone', () => {
  const repos = [{ name: 'a', gained: 1, stars: 9 }, { name: 'b', gained: 5, stars: 9 }, { name: 'c', gained: 3, stars: 20 }];
  const names = (by) => sortRepos(repos, by).map((r) => r.name).join('');
  assert.deepEqual([names('rank'), names('gained'), names('stars')], ['abc', 'bca', 'cab']);
  assert.equal(repos[0].name, 'a');
});
