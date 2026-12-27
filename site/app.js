import { landingDelay, reposQuery, watchCounts } from './counts.js';
import { FIGURE, PLAIN, SELECTED, createFlaps, setSound } from './flaps.js';
import { ago, brief, countBy, filterRepos, isNew, newStars, rankChange, series, sortRepos } from './model.js';
import { startLive, stopLive } from './live.js';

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
const narrow = matchMedia('(max-width: 960px)'); // details open as a sheet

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

// ---- The board

let repos = [];        // the current list, in rank order
let shown = [];        // after filters and sorting
let picked = null;     // name of the selected repo
let sort = 'rank';
let geo = {};
let paused = false;
const landed = new Map(); // stars since the last update, by repo name

const isTop = () => view in TOP;
const short = (r) => r.name.split('/')[1];
const extra = (r) => landed.get(r.name) ?? 0;
const stars = (r) => r.stars + extra(r);
const gained = (r) => r.gained + extra(r);
const size = (r) => (isTop() ? stars(r) : gained(r));
const pickedRepo = () => repos.find((r) => r.name === picked);
// Long numbers are shortened rather than cut, so a flap never shows a wrong figure.
const figure = (n, count, sign = '') => {
  const full = sign + fmt.format(n);
  return full.length <= count ? full : sign + compact.format(n);
};

let flaps = createFlaps($('#board canvas'), $('#board'), () => { flaps = null; document.body.classList.add('plain'); });
document.body.classList.toggle('plain', !flaps);

/** Columns in flap widths. The same table places the flaps and the plain text used without WebGL. */
function columns(width) {
  if (width < 560) return { units: 25, cols: [['name', 0, 17], [isTop() ? 'stars' : 'gained', 18, 7]] };
  const wide = width > 1000;
  const cols = wide ? [['rank', 0, 3], ['name', 4, 36], ['language', 41, 10]] : [['rank', 0, 3], ['name', 4, 25]];
  if (!isTop()) cols.push(['gained', wide ? 52 : 30, 7]);
  cols.push(['stars', wide ? 60 : 38, 8]);
  return { units: wide ? 68 : 46, cols };
}

function cellText(r, col, count) {
  if (col === 'rank') return String(r.rank);
  if (col === 'gained') return figure(gained(r), count, '+');
  if (col === 'stars') return figure(stars(r), count);
  if (col === 'name') return geo.wide ? r.name : short(r);
  const language = r.language ?? '';
  return language.length > count ? language.split(' ')[0] : language;
}

function layout() {
  const board = $('#board').getBoundingClientRect();
  const { units, cols } = columns(board.width);
  const cw = board.width / units, ch = Math.min(cw * 1.7, 28);
  geo = { width: board.width, cw, ch, cols, pitch: ch + 31, phone: units === 25, wide: units === 68 };
  $('#repos').style.height = `${shown.length * geo.pitch}px`;
  const top = $('#repos').getBoundingClientRect().top - board.top;
  const big = $('#big').getBoundingClientRect();
  const bigCount = isTop() ? 10 : 7;
  const groups = [{ id: 'big', x: big.left - board.left, y: big.top - board.top, count: bigCount, w: big.width / bigCount, h: big.height }];
  // Every row of the list gets flaps, so filtering turns rows blank instead of cutting them off.
  repos.forEach((_, i) => {
    for (const [col, at, count] of cols) groups.push({ id: col + i, x: at * cw, y: top + i * geo.pitch + 3, count, w: cw, h: ch });
  });
  flaps?.layout(board.width, top + shown.length * geo.pitch, groups);
}

/** wave: turn the rows over from the top down, as when a list first appears. */
function writeFlaps(wave) {
  const total = fmt.format(repos.reduce((sum, r) => sum + size(r), 0));
  $('#big').textContent = total;
  flaps?.put('big', total, { right: true, kind: FIGURE });
  repos.forEach((_, i) => {
    const r = shown[i];
    for (const [col, , count] of geo.cols) {
      const text = r ? cellText(r, col, count) : '';
      const highlight = col === 'gained' || (isTop() && col === 'stars');
      flaps?.put(col + i, text, {
        delay: wave ? Math.min(i, 16) * 14 : 0,
        right: ['rank', 'gained', 'stars'].includes(col),
        kind: highlight ? FIGURE : r?.name === picked ? SELECTED : PLAIN,
      });
      const plain = $('#repos').children[i]?.querySelector(`.v[data-col=${col}]`);
      if (plain) plain.textContent = text;
    }
  });
}

function row(r, i, max) {
  const { cw, ch, pitch, cols, phone, wide } = geo;
  const b = el('button', { type: 'button' });
  b.dataset.name = r.name;
  b.style.cssText = `top:${i * pitch}px;height:${pitch - 3}px`;
  for (const [col, at, count] of cols) {
    const v = el('span', { className: 'v' });
    v.dataset.col = col;
    v.style.cssText = `left:${10 + at * cw}px;width:${count * cw}px;line-height:${ch}px;font-size:${cw * 1.3}px`;
    b.append(v);
  }
  // Whatever the flaps have no room for goes at the start of the line below.
  const lead = [];
  if (phone) lead.push(`${r.rank}.`);
  if (phone ? short(r).length > 17 : wide ? r.name.length > 36 : short(r).length > 25) lead.push(`${short(r)}:`);
  if (!wide && !phone && r.language) lead.push(`${r.language}.`);
  const move = r.change > 0 ? `Up ${r.change}` : r.change < 0 ? `Down ${-r.change}` : '';
  const line = el('span', { className: 'line-2' },
    r.isNew ? el('b', { textContent: 'New' }) : null,
    move ? el('b', { textContent: move, title: 'Compared with a day ago' }) : null,
    [...lead, brief(r)].join(' '));
  line.style.cssText = `top:${ch + 4}px;left:${phone ? 10 : 10 + 4 * cw}px`;
  const bar = el('i');
  bar.style.transform = `scaleX(${size(r) / max})`;
  b.append(line, el('span', { className: 'bar-2' }, bar));
  b.setAttribute('aria-label', [`${r.name}, rank ${r.rank}`, move, r.isNew ? 'new' : '',
    isTop() ? '' : `${fmt.format(gained(r))} stars gained ${WORDS[view]}`, `${fmt.format(stars(r))} stars in total`,
    r.language, brief(r)].filter(Boolean).join(', '));
  b.setAttribute('aria-pressed', String(r.name === picked));
  b.onclick = () => pick(r.name);
  return el('li', {}, b);
}

function renderSorts() {
  if (isTop()) return $('#sorts').replaceChildren(el('p', { textContent: 'Most stars first' }));
  const at = Object.fromEntries(geo.cols.map(([col, x]) => [col, x * geo.cw]));
  $('#sorts').replaceChildren(...[
    ['rank', 'Trending rank', 0],
    ['gained', 'Gained', geo.phone ? geo.width * 0.46 : at.gained],
    ['stars', geo.phone ? 'Total' : 'Total stars', geo.phone ? geo.width * 0.76 : at.stars],
  ].map(([id, label, x]) => {
    const arrow = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    arrow.append(svg('path', { d: 'M5 9h14l-7 8z' }));
    const b = el('button', { type: 'button' }, label, arrow);
    b.setAttribute('aria-pressed', String(sort === id));
    b.style.left = `${x}px`;
    b.onclick = () => {
      sort = id;
      renderRows();
      $('#sorts [aria-pressed=true]').focus();
    };
    return b;
  }));
}

let feedError = '';
function renderStatus() {
  const filtered = shown.length < repos.length ? `Showing ${shown.length} of ${repos.length} repos. ` : '';
  $('#status').textContent = filtered + feedError;
}

// The message takes up a line, so the flaps have to move with the rows.
function showFeedError(message) {
  feedError = message;
  renderStatus();
  layout();
}

function renderRows() {
  const form = $('#filters');
  shown = sortRepos(filterRepos(repos, { q: form.q.value, language: form.language.value, topic: form.topic.value, onlyNew: form.onlyNew.checked && !isTop() }),
    isTop() ? 'rank' : sort);
  if (!shown.some((r) => r.name === picked)) picked = narrow.matches ? null : shown[0]?.name ?? null;
  $('#empty').hidden = shown.length > 0;
  $('#empty').textContent = repos.length ? 'No repos match these filters.' : 'No data yet. The next scheduled update fills this in.';
  renderStatus();
  layout();
  renderSorts();
  const max = Math.max(1, ...repos.map(size));
  $('#repos').replaceChildren(...shown.map((r, i) => row(r, i, max)));
  renderPanel();
  writeFlaps(true);
}

function renderPanel(open = false) {
  const r = pickedRepo();
  const panel = $('#panel');
  panel.hidden = !r;
  panel.classList.toggle('open', open);
  if (!r) return panel.replaceChildren();
  const fact = (term, value, key) => {
    const dd = el('dd', { textContent: value });
    if (key) dd.dataset.live = key;
    return el('div', {}, el('dt', { textContent: term }), dd);
  };
  const facts = [fact('Total stars', fmt.format(stars(r)), 'stars')];
  if (isTop()) facts.push(fact('Rank', String(r.rank)));
  else facts.unshift(fact(`Gained ${WORDS[view]}`, `+${fmt.format(gained(r))}`, 'gained'));
  for (const [p, label] of Object.entries(LABELS)) {
    if (p === view) continue;
    const i = latest.lists[p].repos.findIndex((o) => o.name === r.name);
    facts.push(fact(label, i < 0 ? 'Not listed' : `Rank ${i + 1}`));
  }
  const cross = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  cross.append(svg('path', { d: 'M6 6l12 12M18 6L6 18' }));
  const close = el('button', { type: 'button', id: 'close', 'aria-label': 'Close details' }, cross);
  close.onclick = closeSheet;
  const buttons = el('div', { className: 'actions' });
  if (!isTop()) {
    const toggle = el('button', { type: 'button', textContent: 'History' });
    toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => {
      const show = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(show));
      show ? panel.append(detail(series(history, view, r.name))) : panel.querySelector('.detail').remove();
    };
    buttons.append(toggle);
  }
  buttons.append(el('a', { className: 'go', href: `https://github.com/${r.name}`, target: '_blank', rel: 'noopener', textContent: 'Open on GitHub' }));
  panel.replaceChildren(close,
    el('div', { className: 'about' },
      el('h2', {}, short(r), ' ', el('span', { textContent: `by ${r.name.split('/')[0]}` })),
      el('p', { textContent: r.description || 'No description' })),
    el('dl', {}, ...facts), buttons);
}

function markPicked() {
  for (const b of $('#repos').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.name === picked));
  writeFlaps(false);
}
function pick(name) {
  picked = name;
  renderPanel(true);
  markPicked();
  if (narrow.matches) $('#close').focus();
}
function closeSheet() {
  const name = picked;
  if (narrow.matches) picked = null;
  renderPanel();
  markPicked();
  [...$('#repos').querySelectorAll('button')].find((b) => b.dataset.name === name)?.focus();
}

// ---- Live star counts on the board

let stopWatching, landings = [];
function stopFeed() {
  stopWatching?.();
  stopWatching = null;
  landings.forEach(clearTimeout);
  landings = [];
}
function startFeed() {
  stopFeed();
  if (view === 'live' || paused || document.hidden || !repos.length) return;
  const byName = new Map(repos.map((r) => [r.name.toLowerCase(), r]));
  // Starting from what the page shows means the first check brings it up to date.
  const seen = new Map(repos.map((r) => [r.name.toLowerCase(), stars(r)]));
  let first = true;
  stopWatching = watchCounts(isTop() ? TOP_QUERY : reposQuery(repos.map((r) => r.name)), (counts) => {
    if (feedError) showFeedError('');
    for (const { name, delta } of newStars(seen, counts.filter(([n]) => byName.has(n)))) {
      const r = byName.get(name);
      if (first) landed.set(r.name, extra(r) + delta);
      else for (let i = 0; i < delta; i++) landings.push(setTimeout(land, landingDelay(), r));
    }
    first = false;
    refreshCounts();
  }, showFeedError);
}
function land(r) {
  landed.set(r.name, extra(r) + 1);
  refreshCounts();
}
function refreshCounts() {
  writeFlaps(false);
  const r = pickedRepo();
  if (!r) return;
  for (const dd of $('#panel').querySelectorAll('[data-live]')) {
    dd.textContent = dd.dataset.live === 'stars' ? fmt.format(stars(r)) : `+${fmt.format(gained(r))}`;
  }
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
  $('#big').className = isTop() ? 'wide' : '';
  const updated = list.fetchedAt ? `, updated ${ago(list.fetchedAt)}` : '';
  $('#summary').textContent = isTop()
    ? `total stars across the ${repos.length} most-starred repos${updated}`
    : `stars gained ${WORDS[view]} by ${repos.length} trending repos${updated}`;
  $('#foot').textContent = `Yellow bars compare ${isTop() ? 'total stars' : 'stars gained'}. Star counts are checked with GitHub every 10 seconds while this page is open.`;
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
  $('#pause').hidden = $('#sound').hidden = live;
  scrollTo(0, 0);
  stopFeed();
  if (live) startLive(latest.lists);
  else {
    stopLive();
    renderList();
    startFeed();
  }
}

const load = async (file) => {
  const res = await fetch(`data/${file}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
};

$('#filters').addEventListener('input', renderRows);
$('#filters').addEventListener('submit', (e) => e.preventDefault());
addEventListener('keydown', (e) => { if (e.key === 'Escape' && narrow.matches && $('#panel').classList.contains('open')) closeSheet(); });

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
  $('#pause').setAttribute('aria-pressed', String(paused));
  startFeed();
};
$('#sound').onclick = () => {
  const on = $('#sound').getAttribute('aria-pressed') !== 'true';
  $('#sound').setAttribute('aria-pressed', String(on));
  setSound(on);
};

try {
  [latest, history] = await Promise.all([load('latest.json'), load('history.json')]);
  renderNotice();
  addEventListener('hashchange', route);
  route();
  document.addEventListener('visibilitychange', () => (document.hidden ? stopFeed() : startFeed()));
  // Only a new width moves the columns. Everything else that changes height already lays the board out.
  new ResizeObserver(() => { if (view !== 'live' && $('#board').getBoundingClientRect().width !== geo.width) renderRows(); }).observe($('#board'));
  document.fonts.ready.then(() => view !== 'live' && layout());
} catch (e) {
  console.error(e);
  $('#notice').textContent = 'No data to show. Either the first update has not run yet or the data could not be loaded.';
  $('#notice').hidden = false;
}
