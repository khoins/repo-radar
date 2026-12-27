import { landingDelay, reposQuery, watchCounts } from './counts.js';
import { ago, brief, countBy, filterRepos, growth, growthText, isNew, newStars, rankChange, series, sortRepos } from './model.js';
import { fly, showLive, stopLive, updateLive } from './live.js';

const $ = (s) => document.querySelector(s);
const SVG = 'http://www.w3.org/2000/svg';
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const WORDS = { daily: 'today', weekly: 'this week', monthly: 'this month' };
const LABELS = { daily: 'Today', weekly: 'This week', monthly: 'This month' };
const STALE_MS = 12 * 3600e3;

const TOP = { top50: 50, top100: 100 };
const TOP_QUERY = 'q=stars:%3E50000&sort=stars';
const narrow = matchMedia('(max-width: 1180px)'); // details open under the repo

let latest, history;
let view = 'daily';

// Repo text comes from strangers, so it only ever goes in through textContent.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in node ? (node[k] = v) : node.setAttribute(k, v);
  node.append(...children.filter((c) => c != null));
  return node;
}
function svg(tag, attrs = {}, content) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (content != null) node.textContent = content;
  return node;
}

function pathFor(points, x, y, key) {
  let pen = 'M';
  return points.map((p) => {
    if (p[key] == null) { pen = 'M'; return ''; }
    const cmd = `${pen}${x(p).toFixed(1)} ${y(p).toFixed(1)}`;
    pen = 'L';
    return cmd;
  }).join('');
}
const scale = (min, max, from, to) => (v) => (max === min ? (from + to) / 2 : from + ((v - min) / (max - min)) * (to - from));
const extent = (vals) => [Math.min(...vals), Math.max(...vals)];

function chart(points, key, title, label) {
  const W = 340, H = 120, L = 52, R = 8, T = 10, B = 22;
  const real = points.filter((p) => p[key] != null);
  const [min, max] = extent(real.map((p) => p[key]));
  const sx = scale(...extent(points.map((p) => p.t)), L, W - R);
  // Rank 1 belongs at the top.
  const sy = key === 'rank' ? scale(min, max, T, H - B) : scale(min, max, H - B, T);
  const x = (p) => sx(p.t), y = (p) => sy(p[key]);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}: ${label(real[0][key])} to ${label(real.at(-1)[key])}` });
  // Close values would shorten to the same label, so those are written out in full.
  const tick = compact.format(min) === compact.format(max) ? fmt : compact;
  for (const v of new Set([min, max])) {
    root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: sy(v), y2: sy(v) }),
      svg('text', { class: 'axis', x: L - 6, y: sy(v) + 4, 'text-anchor': 'end' }, key === 'rank' ? `#${v}` : tick.format(v)));
  }
  root.append(svg('text', { class: 'axis', x: L, y: H - 4 }, when.format(points[0].t)),
    svg('text', { class: 'axis', x: W - R, y: H - 4, 'text-anchor': 'end' }, when.format(points.at(-1).t)),
    svg('path', { class: 'line', d: pathFor(points, x, y, key) }));
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  const dot = svg('circle', { class: 'pt', r: 4 });
  root.append(cross, dot);
  const readout = el('span');
  const select = (p, hover) => {
    dot.setAttribute('cx', x(p)); dot.setAttribute('cy', y(p));
    cross.setAttribute('x1', x(p)); cross.setAttribute('x2', x(p));
    cross.setAttribute('visibility', hover ? 'visible' : 'hidden');
    readout.textContent = `: ${label(p[key])}, ${when.format(p.t)}`;
  };
  select(real.at(-1), false);
  root.addEventListener('pointermove', (e) => {
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(root.getScreenCTM().inverse()).x;
    select(real.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)), true);
  });
  root.addEventListener('pointerleave', () => select(real.at(-1), false));
  return el('figure', {}, el('figcaption', {}, title, readout), root);
}

function detail(points) {
  if (points.filter((p) => p.rank).length < 2) {
    return el('div', { className: 'detail' }, el('p', { textContent: 'Not enough history yet. A point is added every four hours while this repo is on the list.' }));
  }
  return el('div', { className: 'detail' },
    chart(points, 'stars', 'Total stars', (v) => fmt.format(v)),
    chart(points, 'rank', 'Rank', (v) => `#${v}`));
}

// ---- The table

let repos = [];        // the current list, in rank order
let shown = [];        // after filters and sorting
let picked = null;     // name of the selected repo
let sort = 'rank';
let paused = false;    // only the live view can be paused
const landed = new Map(); // stars since the last update, by repo name

const isTop = () => view in TOP;
const short = (r) => r.name.split('/')[1];
const extra = (r) => landed.get(r.name) ?? 0;
/** The repo with the stars counted since the last update added on. */
const current = (r) => ({ ...r, stars: r.stars + extra(r), gained: r.gained + extra(r) });
const size = (r) => (isTop() ? current(r).stars : current(r).gained);
const plus = (n) => `+${fmt.format(n)}`;

/** What each live number on the page says. Cells carry the key in data-live. */
const FIGURES = {
  lead: (r) => (isTop() ? fmt.format(r.stars) : plus(r.gained)),
  growth: (r) => growthText(growth(r)),
  stars: (r) => fmt.format(r.stars),
  // Phones have room for one small number under the big one: the one the list is sorted by.
  sub: (r) => (isTop() ? '' : sort === 'stars' ? `${compact.format(r.stars)} total` : growthText(growth(r))),
};

function fill(node, r) {
  const now = current(r);
  for (const cell of node.querySelectorAll('[data-live]')) cell.textContent = FIGURES[cell.dataset.live](now);
}

function live(tag, key, className = '') {
  const node = el(tag, { className });
  node.dataset.live = key;
  return node;
}

function row(r) {
  const move = r.change > 0 ? `Up ${r.change}` : r.change < 0 ? `Down ${-r.change}` : '';
  const b = el('button', { type: 'button' },
    el('span', { className: 'name' }, short(r), ' ', el('small', { textContent: r.name.split('/')[0] })),
    el('span', { className: 'brief' },
      r.isNew ? el('b', { textContent: 'New ' }) : null,
      move ? el('b', { textContent: `${move} `, title: 'Compared with a day ago' }) : null,
      brief(r)));
  b.onclick = () => pick(r.name);
  const lead = live('span', 'lead', 'lead');
  const tr = el('tr', {},
    el('td', { className: 'rank', textContent: r.rank }),
    el('th', { scope: 'row' }, b),
    el('td', { className: 'language', textContent: r.language ?? '' }),
    el('td', { className: 'num' }, lead, el('span', { className: 'meter' }, el('i')), live('span', 'sub', 'sub')));
  if (!isTop()) tr.append(live('td', 'growth', 'num wide'), live('td', 'stars', 'num wide'));
  tr.dataset.name = r.name;
  fill(tr, r);
  return tr;
}

function sortButton(id, label) {
  const b = el('button', { type: 'button' }, label, el('span', { ariaHidden: 'true', textContent: sort === id ? (id === 'rank' ? ' ▲' : ' ▼') : '' }));
  b.setAttribute('aria-pressed', String(sort === id));
  b.dataset.sort = id;
  b.onclick = () => {
    const group = b.closest('#sorts, thead');
    sort = id;
    renderRows();
    group.querySelector(`[data-sort=${id}]`).focus();
  };
  return b;
}

function renderSorts() {
  const th = (content, className = '') => el('th', { scope: 'col', className }, content);
  const heads = isTop()
    ? [th('Rank', 'rank'), th('Repo'), th('Language', 'language'), th('Total stars', 'num')]
    : [th(sortButton('rank', 'Rank'), 'rank'), th('Repo'), th('Language', 'language'), th(sortButton('gained', 'Gained'), 'num'),
      th(sortButton('growth', 'Growth'), 'num wide'), th(sortButton('stars', 'Total stars'), 'num wide')];
  $('#table thead tr').replaceChildren(...heads);
  // Phones have no room for column headings, so sorting gets its own row.
  $('#sorts').replaceChildren(...(isTop() ? [] : [['rank', 'Rank'], ['gained', 'Gained'], ['growth', 'Growth'], ['stars', 'Total stars']].map((s) => sortButton(...s))));
}

let feedError = '';
function renderStatus() {
  const filtered = shown.length < repos.length ? `Showing ${shown.length} of ${repos.length} repos. ` : '';
  $('#status').textContent = filtered + feedError;
  $('#live-status').textContent = feedError;
}

function renderRows() {
  const form = $('#filters');
  shown = sortRepos(filterRepos(repos.map(current), { q: form.q.value, language: form.language.value, topic: form.topic.value, onlyNew: form.onlyNew.checked && !isTop() }),
    isTop() ? 'rank' : sort).map((r) => repos[r.rank - 1]);
  if (!shown.some((r) => r.name === picked)) picked = narrow.matches ? null : shown[0]?.name ?? null;
  $('#empty').hidden = shown.length > 0;
  $('#empty').textContent = repos.length ? 'No repos match these filters.' : 'No data yet. The next scheduled update fills this in.';
  renderStatus();
  renderSorts();
  $('#repos').replaceChildren(...shown.map(row));
  $('#table').classList.toggle('top', isTop());
  renderSummary();
  renderPicked();
}

function renderSummary() {
  const list = latest.lists[isTop() ? 'top' : view];
  const total = fmt.format(repos.reduce((sum, r) => sum + size(r), 0));
  $('#summary').replaceChildren(
    isTop() ? `The ${repos.length} most-starred repos hold ${total} stars` : `${repos.length} repos gained ${total} stars ${WORDS[view]}`,
    el('small', { textContent: list?.fetchedAt ? ` Updated ${ago(list.fetchedAt)}` : '' }));
  const max = Math.max(1, ...repos.map(size));
  for (const tr of $('#repos').querySelectorAll('tr[data-name]')) {
    tr.querySelector('.meter i').style.width = `${(size(repos.find((r) => r.name === tr.dataset.name)) / max) * 100}%`;
  }
}

function renderPanel(r) {
  const places = Object.entries(LABELS).map(([p, label]) => {
    const i = latest.lists[p].repos.findIndex((o) => o.name === r.name);
    return el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: i < 0 ? 'Not listed' : `No. ${i + 1}` }));
  });
  $('#panel').replaceChildren(...[
    el('div', { className: 'title' }, el('p', { textContent: r.name.split('/')[0] }), el('h2', { textContent: short(r) })),
    el('p', { className: 'facts' }, [r.name.split('/')[0], r.language].filter(Boolean).join(', '), ', ', live('span', 'stars'), ' stars'),
    el('p', { textContent: r.description || 'No description' }),
    el('dl', {}, ...places),
    r.topics.length ? el('p', { className: 'topics', textContent: `Topics: ${r.topics.join(', ')}` }) : null,
    el('a', { className: 'go', href: `https://github.com/${r.name}`, target: '_blank', rel: 'noopener', textContent: 'Open on GitHub' }),
    isTop() ? null : detail(series(history, view, r.name)),
  ].filter(Boolean));
  fill($('#panel'), r);
}

/** Marks the selected row and puts its details beside the table, or under the row when there is no room. */
function renderPicked() {
  const r = repos.find((o) => o.name === picked);
  const panel = $('#panel');
  $('#side').append(panel);
  $('#repos .open')?.remove();
  for (const tr of $('#repos').rows) {
    const on = tr.dataset.name === picked;
    tr.classList.toggle('on', on);
    const b = tr.querySelector('button');
    b.removeAttribute(narrow.matches ? 'aria-pressed' : 'aria-expanded');
    b.setAttribute(narrow.matches ? 'aria-expanded' : 'aria-pressed', String(on));
  }
  panel.hidden = !r;
  if (!r) return panel.replaceChildren();
  renderPanel(r);
  if (narrow.matches) $('#repos .on').after(el('tr', { className: 'open on' }, el('td', { colSpan: [...$('#repos .on').cells].filter((c) => c.offsetWidth).length }, panel)));
}

function pick(name) {
  picked = narrow.matches && picked === name ? null : name;
  renderPicked();
}

// ---- Live star counts, for the table and the live view

let stopWatching, landings = [];
function stopFeed() {
  stopWatching?.();
  stopWatching = null;
  landings.forEach(clearTimeout);
  landings = [];
}
function startFeed() {
  stopFeed();
  if ((paused && view === 'live') || document.hidden || !repos.length) return;
  const byName = new Map(repos.map((r) => [r.name.toLowerCase(), r]));
  // Starting from what the page shows means the first check brings it up to date.
  const seen = new Map(repos.map((r) => [r.name.toLowerCase(), current(r).stars]));
  let first = true;
  stopWatching = watchCounts(isTop() ? TOP_QUERY : reposQuery(repos.map((r) => r.name)), (counts) => {
    showFeedError('');
    for (const { name, delta } of newStars(seen, counts.filter(([n]) => byName.has(n)))) {
      const r = byName.get(name);
      if (first) landed.set(r.name, extra(r) + delta);
      else for (let i = 0; i < delta; i++) landings.push(setTimeout(arrive, landingDelay(), r));
    }
    first = false;
    refreshCounts();
  }, showFeedError);
}
function arrive(r) {
  const land = () => {
    landed.set(r.name, extra(r) + 1);
    refreshCounts();
  };
  view === 'live' ? fly(r.name, land) : land();
}
function showFeedError(message) {
  feedError = message;
  renderStatus();
}
function refreshCounts() {
  if (view === 'live') return updateLive(repos.map(current));
  for (const tr of $('#repos').querySelectorAll('tr[data-name]')) fill(tr, repos.find((r) => r.name === tr.dataset.name));
  const r = repos.find((o) => o.name === picked);
  if (r) fill($('#panel'), r);
  renderSummary();
}

function renderNotice() {
  const problems = Object.entries(latest.lists).filter(([, l]) => l.error);
  const names = { ...LABELS, top: 'Top 100' };
  const age = Date.now() - Date.parse(latest.generatedAt);
  let msg = '';
  if (problems.length) {
    msg = `The last update failed for: ${problems.map(([p, l]) => `${names[p]} (${l.fetchedAt ? `showing data from ${ago(l.fetchedAt)}` : 'no data yet'})`).join(', ')}.`;
  } else if (age > STALE_MS) {
    msg = `Updates seem to have stopped. This data is from ${ago(latest.generatedAt)}.`;
  }
  $('#notice').textContent = msg;
  $('#notice').hidden = !msg;
}

function fillSelect(select, all, counts) {
  const keep = counts.some(([v]) => v === select.value) ? select.value : '';
  select.replaceChildren(new Option(all, ''), ...counts.map(([v, n]) => new Option(`${v} (${n})`, v)));
  select.value = keep;
}

function renderList() {
  const list = latest.lists[isTop() ? 'top' : view] ?? { repos: [] };
  repos = isTop()
    ? list.repos.slice(0, TOP[view]).map((r, i) => ({ ...r, rank: i + 1 }))
    : list.repos.map((r, i) => ({ ...r, rank: i + 1, change: rankChange(history, view, r.name), isNew: isNew(history, view, r.name) }));
  const form = $('#filters');
  fillSelect(form.language, 'All languages', countBy(repos, (r) => (r.language ? [r.language] : [])));
  fillSelect(form.topic, 'All topics', countBy(repos, (r) => r.topics).filter(([t, n]) => n > 1 || t === form.topic.value));
  $('#only-new').hidden = isTop();
  picked = null;
  feedError = '';
  renderRows();
}

function route() {
  const hash = location.hash.slice(1);
  view = hash === 'live' || hash in TOP || hash in WORDS ? hash : 'daily';
  const live = view === 'live';
  for (const a of document.querySelectorAll('nav a')) {
    a.hash === `#${view}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  }
  $('#list-view').hidden = live;
  $('#live-view').hidden = !live;
  $('#pause').hidden = !live;
  scrollTo(0, 0);
  stopFeed();
  stopLive();
  if (live) {
    repos = latest.lists.daily.repos.map((r, i) => ({ ...r, rank: i + 1 }));
    showLive(repos.map(current));
    showFeedError(repos.length ? '' : 'No trending repos to watch yet. The first scheduled update fills this in.');
  } else renderList();
  startFeed();
}

const load = async (file) => {
  const res = await fetch(`data/${file}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
};

$('#filters').addEventListener('input', renderRows);
$('#filters').addEventListener('submit', (e) => e.preventDefault());
narrow.addEventListener('change', () => view !== 'live' && latest && renderRows());

// Night follows the device until the button is used, then remembers that choice.
const root = document.documentElement;
const showTheme = () => $('#night').setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
$('#night').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('radar-theme', root.dataset.theme); } catch {}
  showTheme();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  try { if (localStorage.getItem('radar-theme')) return; } catch {}
  root.dataset.theme = e.matches ? 'dark' : 'light';
  showTheme();
});
showTheme();
$('#pause').onclick = () => {
  paused = !paused;
  if (paused) stopLive();
  $('#pause').setAttribute('aria-pressed', String(paused));
  startFeed();
};

try {
  [latest, history] = await Promise.all([load('latest.json'), load('history.json')]);
  renderNotice();
  addEventListener('hashchange', route);
  route();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return startFeed();
    // Stars in the air are dropped with the feed, or the next check would count them twice.
    stopFeed();
    stopLive();
  });
} catch (e) {
  console.error(e);
  $('#notice').textContent = 'No data to show. Either the first update has not run yet or the data could not be loaded.';
  $('#notice').hidden = false;
}
