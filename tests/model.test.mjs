import test from 'node:test';
import assert from 'node:assert/strict';
import { appendHistory, emptyHistory } from '../scripts/lib.mjs';
import { ago, brief, countBy, dotUnit, filterRepos, growth, growthText, isNew, newStars, rankChange, series, sortRepos } from '../site/model.js';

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

test('growth compares stars gained with what the repo had before', () => {
  assert.equal(growth({ stars: 150, gained: 50 }), 0.5);
  assert.equal(growth({ stars: 40, gained: 40 }), 40, 'a repo that started from nothing still sorts');
  assert.deepEqual([0.0008, 0.0699, 0.16, 3.21, 11.4].map(growthText), ['+0.1%', '+7.0%', '+16%', '+321%', '12x']);
});

test('one dot is one star until the biggest repo would not fit', () => {
  assert.equal(dotUnit(1380, 1425), 1);
  assert.equal(dotUnit(1426, 1425), 2);
  assert.equal(dotUnit(32184, 1400), 25);
  assert.equal(dotUnit(9e9, 1400), 10e6);
  assert.equal(dotUnit(5, 0), 1, 'no room yet, such as before the page is laid out');
});

test('sorting puts the biggest first, keeps ties in rank order, and leaves the input alone', () => {
  const repos = [{ name: 'a', gained: 1, stars: 9 }, { name: 'b', gained: 5, stars: 9 }, { name: 'c', gained: 3, stars: 20 }];
  const names = (by) => sortRepos(repos, by).map((r) => r.name).join('');
  assert.deepEqual([names('rank'), names('gained'), names('stars')], ['abc', 'bca', 'cab']);
  assert.equal(repos[0].name, 'a');
  assert.equal(sortRepos([{ name: 'a', stars: 100, gained: 9 }, { name: 'b', stars: 10, gained: 5 }], 'growth')[0].name, 'b');
});
