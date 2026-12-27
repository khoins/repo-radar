import { ago, countBy, filterRepos, isNew, rankChange, series } from './model.js';
import { startLive, stopLive } from './live.js';

const $ = (s) => document.querySelector(s);
const SVG = 'http://www.w3.org/2000/svg';
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const WORDS = { daily: 'today', weekly: 'this week', monthly: 'this month' };
const STALE_MS = 12 * 3600e3;

let latest, history;
let period = 'daily';
let topic = '';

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

function sparkline(points) {
  const node = svg('svg', { class: 'spark', viewBox: '0 0 96 30', 'aria-hidden': 'true' });
  const real = points.filter((p) => p.stars != null);
  if (real.length < 2) return node;
  const sx = scale(...extent(points.map((p) => p.t)), 2, 94);
  const sy = scale(...extent(real.map((p) => p.stars)), 27, 3);
  node.append(svg('path', { class: 'line', d: pathFor(points, (p) => sx(p.t), (p) => sy(p.stars), 'stars') }));
  return node;
}

function chart(points, key, title, label) {
  const W = 440, H = 120, L = 46, R = 8, T = 10, B = 22;
  const real = points.filter((p) => p[key] != null);
  const [min, max] = extent(real.map((p) => p[key]));
  const sx = scale(...extent(points.map((p) => p.t)), L, W - R);
  // Rank 1 belongs at the top.
  const sy = key === 'rank' ? scale(min, max, T, H - B) : scale(min, max, H - B, T);
  const x = (p) => sx(p.t), y = (p) => sy(p[key]);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}: ${label(real[0][key])} to ${label(real.at(-1)[key])}` });
  for (const v of new Set([min, max])) {
    root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: sy(v), y2: sy(v) }),
      svg('text', { class: 'axis', x: L - 6, y: sy(v) + 4, 'text-anchor': 'end' }, key === 'rank' ? `#${v}` : compact.format(v)));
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

function repoRow(r) {
  const points = series(history, period, r.name);
  const move = r.change > 0 ? `up ${r.change}` : r.change < 0 ? `down ${-r.change}` : '';
  const dot = el('i', { className: 'dot' });
  if (r.languageColor) dot.style.background = r.languageColor;
  const toggle = el('button', { type: 'button', className: 'toggle', textContent: 'History' });
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', `History for ${r.name}`);
  const li = el('li', {}, el('div', { className: 'row' },
    el('div', { className: 'rank' }, String(r.rank), move ? el('span', { className: 'move', title: 'Compared with a day ago', textContent: move }) : null),
    el('div', {},
      el('a', { className: 'name', href: `https://github.com/${r.name}`, target: '_blank', rel: 'noopener', textContent: r.name }),
      r.isNew ? el('span', { className: 'badge', textContent: 'New' }) : null,
      r.description ? el('p', { className: 'desc', textContent: r.description }) : null,
      el('div', { className: 'meta' },
        r.language ? el('span', {}, dot, r.language) : null,
        el('span', { textContent: `${fmt.format(r.stars)} stars` }),
        r.topics.length ? el('span', { textContent: r.topics.slice(0, 4).join(', ') }) : null)),
    sparkline(points),
    el('div', { className: 'gained' }, el('b', { textContent: `+${fmt.format(r.gained)}` }), el('small', { textContent: WORDS[period] })),
    toggle));
  toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    open ? li.append(detail(points)) : li.lastChild.remove();
  };
  return li;
}

function renderNotice() {
  const problems = Object.entries(latest.lists).filter(([, l]) => l.error);
  const names = { daily: 'Today', weekly: 'This week', monthly: 'This month' };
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

function renderList() {
  const list = latest.lists[period];
  const repos = list.repos.map((r, i) => ({ ...r, rank: i + 1, change: rankChange(history, period, r.name), isNew: isNew(history, period, r.name) }));
  const form = $('#filters');
  const languages = countBy(repos, (r) => (r.language ? [r.language] : []));
  const keep = languages.some(([l]) => l === form.language.value) ? form.language.value : '';
  form.language.replaceChildren(new Option('All languages', ''), ...languages.map(([l, n]) => new Option(`${l} (${n})`, l)));
  form.language.value = keep;

  const topics = countBy(repos, (r) => r.topics);
  if (!topics.some(([t]) => t === topic)) topic = '';
  const top = topics.filter(([, n]) => n > 1).slice(0, 16);
  if (topic && !top.some(([t]) => t === topic)) top.push(topics.find(([t]) => t === topic));
  $('#topics').replaceChildren(...top.map(([t, n]) => {
    const b = el('button', { type: 'button' }, t, el('span', { textContent: n }));
    b.dataset.topic = t;
    b.setAttribute('aria-pressed', String(t === topic));
    return b;
  }));

  const shown = filterRepos(repos, { q: form.q.value, language: keep, topic, onlyNew: form.onlyNew.checked });
  $('#repos').replaceChildren(...shown.map(repoRow));
  $('#empty').hidden = shown.length > 0;
  $('#empty').textContent = repos.length ? 'No repos match these filters.' : 'No data yet. The first scheduled update fills this in.';
  $('#updated').textContent = list.fetchedAt ? `Updated ${ago(list.fetchedAt)}` : '';
}

function route() {
  const view = location.hash.slice(1);
  const live = view === 'live';
  if (Object.hasOwn(WORDS, view)) period = view;
  for (const a of document.querySelectorAll('nav a')) {
    a.hash === (live ? '#live' : `#${period}`) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  }
  $('#list-view').hidden = live;
  $('#live-view').hidden = !live;
  if (live) {
    $('#updated').textContent = '';
    startLive(latest.lists);
  } else {
    stopLive();
    renderList();
  }
}

const load = async (file) => {
  const res = await fetch(`data/${file}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
};

$('#filters').addEventListener('input', renderList);
$('#filters').addEventListener('submit', (e) => e.preventDefault());
$('#filters').addEventListener('reset', () => { topic = ''; setTimeout(renderList); });
$('#topics').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const picked = b.dataset.topic;
  topic = topic === picked ? '' : picked;
  renderList();
  [...document.querySelectorAll('#topics button')].find((n) => n.dataset.topic === picked)?.focus();
});

try {
  [latest, history] = await Promise.all([load('latest.json'), load('history.json')]);
  renderNotice();
  addEventListener('hashchange', route);
  route();
} catch (e) {
  console.error(e);
  $('#notice').textContent = 'No data to show. Either the first update has not run yet or the data could not be loaded.';
  $('#notice').hidden = false;
}
