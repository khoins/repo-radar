import test from 'node:test';
import assert from 'node:assert/strict';
import { watchCounts } from '../site/counts.js';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });

test('checks every ten seconds, stops when told, and a rate limit outlasts the watcher that hit it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  let calls = 0, next = () => reply(200, { items: [{ full_name: 'A/a', stargazers_count: 5 }] });
  t.mock.method(globalThis, 'fetch', async () => { calls++; return next(); });
  const seen = [], errors = [];
  const watch = () => watchCounts('q=x', (counts) => seen.push(counts), (m) => errors.push(m));
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };

  let stop = watch();
  await tick(0);
  assert.deepEqual([calls, seen], [1, [[['a/a', 5]]]]);
  await tick(10_000);
  assert.equal(calls, 2);

  next = () => reply(403, {}, { 'retry-after': '60' });
  await tick(10_000);
  assert.equal(calls, 3);
  assert.match(errors[0], /slow down/);
  stop();
  next = () => reply(200, { items: [] });
  stop = watch();
  await tick(30_000);
  assert.equal(calls, 3, 'a new view must wait out the limit too');
  await tick(31_000);
  assert.equal(calls, 4);
  stop();
  await tick(60_000);
  assert.equal(calls, 4);
});
