import { livePool, newStars } from './model.js';

const POLL_MS = 10_000;
const RACE_ROWS = 10;
const $ = (s) => document.querySelector(s);
const canvas = $('#sky canvas');
const ctx = canvas.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const dark = matchMedia('(prefers-color-scheme: dark)');
const short = (name) => name.split('/')[1];
const link = (name) => `https://github.com/${name}`;

let bubbles = [];      // {name, perDay, r, x, y, vx, vy, pulse, phase}
let flying = [];       // stars on their way: {b, x0, y0, bend, start, ms}
let queue = [];        // stars due to launch: {b, at}
let pops = [];         // "+1" labels: {b, start}
const seen = new Map();   // highest star count per repo
const gained = new Map(); // stars landed this session
const rows = new Map();   // race list items
let total = 0;
let running = false, timer, frame, controller;
let W = 0, H = 0, hover = null, colors = {}, font = '';

function readColors() {
  const css = getComputedStyle(document.documentElement);
  for (const c of ['bubble', 'bubble-edge', 'ink', 'star', 'star-ink']) colors[c] = css.getPropertyValue(`--${c}`).trim();
  font = getComputedStyle(document.body).fontFamily;
}

function resize() {
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  W = box.width; H = box.height;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // Area tracks stars per day; together the bubbles fill about a third of the space.
  // The floor keeps quiet repos clickable.
  const sum = bubbles.reduce((s, b) => s + b.perDay, 0) || 1;
  const k = Math.sqrt((W * H * 0.36) / (Math.PI * sum));
  const biggest = Math.min(W, H) * 0.2;
  for (const b of bubbles) b.r = Math.max(13, Math.min(biggest, k * Math.sqrt(b.perDay)));
}

function step(now) {
  for (const b of bubbles) {
    const drift = calm.matches ? 0 : 0.012;
    b.vx += (W / 2 - b.x) * 0.0002 * (H / W) + Math.cos(now / 2600 + b.phase) * drift;
    b.vy += (H / 2 - b.y) * 0.0002 + Math.sin(now / 3100 + b.phase) * drift;
  }
  for (let pass = 0; pass < 6; pass++) separate();
  for (const b of bubbles) {
    b.vx *= 0.92; b.vy *= 0.92;
    b.x = Math.max(b.r + 4, Math.min(W - b.r - 4, b.x + b.vx));
    b.y = Math.max(b.r + 4, Math.min(H - b.r - 34, b.y + b.vy));
    b.pulse *= 0.94;
  }
}

function separate() {
  for (let i = 0; i < bubbles.length; i++) {
    for (let j = i + 1; j < bubbles.length; j++) {
      const a = bubbles[i], b = bubbles[j];
      const dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01;
      const d = Math.hypot(dx, dy), overlap = a.r + b.r + 5 - d;
      if (overlap <= 0) continue;
      // The lighter bubble moves more.
      const share = (b.r * b.r) / (a.r * a.r + b.r * b.r), push = overlap * 0.5;
      a.x -= (dx / d) * push * share; a.y -= (dy / d) * push * share;
      b.x += (dx / d) * push * (1 - share); b.y += (dy / d) * push * (1 - share);
    }
  }
}

function land(b) {
  b.pulse = 1;
  pops.push({ b, start: performance.now() });
  gained.set(b.name, (gained.get(b.name) ?? 0) + 1);
  total++;
  renderRace();
}

function starPath(x, y, r, spin) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = spin + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr);
  }
  ctx.closePath();
}

// Shortens a repo name to fit its bubble; empty when even a few letters will not fit.
function fit(text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let n = text.length;
  while (n > 3 && ctx.measureText(`${text.slice(0, n)}…`).width > width) n--;
  return n > 3 ? `${text.slice(0, n)}…` : '';
}

function draw(now) {
  ctx.clearRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const b of bubbles) {
    const r = b.r * (1 + b.pulse * 0.07);
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
    ctx.fillStyle = colors.bubble;
    ctx.fill();
    ctx.lineWidth = b === hover ? 2.5 : 1.25;
    ctx.strokeStyle = b === hover ? colors.ink : colors['bubble-edge'];
    ctx.stroke();
    if (b.pulse > 0.02) {
      ctx.globalAlpha = b.pulse;
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.star;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + (1 - b.pulse) * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const size = Math.max(11, Math.min(20, b.r * 0.3));
    ctx.font = `600 ${size}px ${font}`;
    const label = b.r > 20 ? fit(short(b.name), b.r * 1.75) : '';
    const n = gained.get(b.name);
    const two = n && b.r > 28;
    ctx.fillStyle = colors.ink;
    if (label) ctx.fillText(label, b.x, b.y - (two ? size * 0.55 : 0));
    if (two) {
      ctx.fillStyle = colors['star-ink'];
      ctx.fillText(`+${n}`, b.x, b.y + size * 0.7);
    }
  }

  flying = flying.filter((s) => {
    const p = (now - s.start) / s.ms;
    if (p >= 1) { land(s.b); return false; }
    const at = (q) => {
      const e = q * q;
      return [s.x0 + (s.b.x - s.x0) * e + Math.sin(q * Math.PI) * s.bend, s.y0 + (s.b.y - s.y0) * e];
    };
    ctx.strokeStyle = colors.star;
    ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const q = Math.max(0, p - i * 0.014), q2 = Math.max(0, q - 0.014);
      ctx.globalAlpha = 0.5 * (1 - i / 9);
      ctx.lineWidth = 3.5 * (1 - i / 9);
      ctx.beginPath(); ctx.moveTo(...at(q)); ctx.lineTo(...at(q2)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.star;
    starPath(...at(p), 8, p * 7);
    ctx.fill();
    return true;
  });

  ctx.font = `700 15px ${font}`;
  ctx.fillStyle = colors['star-ink'];
  pops = pops.filter(({ b, start }) => {
    const p = (now - start) / 1300;
    if (p >= 1) return false;
    ctx.globalAlpha = 1 - p;
    ctx.fillText('+1', b.x, b.y - b.r - 8 - p * 22);
    ctx.globalAlpha = 1;
    return true;
  });
}

function tick(now) {
  if (!running) return;
  queue = queue.filter((s) => {
    if (now < s.at) return true;
    if (calm.matches) { land(s.b); return false; }
    const side = Math.random() < 0.5 ? -20 : W + 20;
    flying.push({ b: s.b, x0: side, y0: Math.random() * H * 0.6, bend: (Math.random() - 0.5) * 120, start: now, ms: 1200 + Math.random() * 700 });
    return false;
  });
  step(now);
  draw(now);
  if (hover) placeTip();
  frame = requestAnimationFrame(tick);
}

function renderRace() {
  $('#total').textContent = total.toLocaleString('en');
  const top = [...gained].sort((a, b) => b[1] - a[1]).slice(0, RACE_ROWS);
  const names = new Set(top.map(([n]) => n));
  for (const [n, li] of rows) if (!names.has(n)) { li.remove(); rows.delete(n); }
  const list = $('#race');
  top.forEach(([name, n], i) => {
    let li = rows.get(name);
    if (!li) {
      li = document.createElement('li');
      const a = document.createElement('a');
      Object.assign(a, { href: link(name), target: '_blank', rel: 'noopener', title: name });
      const label = document.createElement('span');
      label.textContent = short(name);
      a.append(label, document.createElement('b'));
      const bar = document.createElement('div');
      bar.className = 'bar';
      li.append(a, bar);
      rows.set(name, li);
      list.append(li);
    }
    li.style.transform = `translateY(${i * 44}px)`;
    li.querySelector('b').textContent = `+${n}`;
    li.querySelector('.bar').style.width = `${(n / top[0][1]) * 100}%`;
  });
  list.style.height = `${top.length * 44}px`;
  $('#race-empty').hidden = top.length > 0;
}

async function poll() {
  const started = Date.now();
  let wait = POLL_MS;
  controller = new AbortController();
  const { signal } = controller;
  try {
    const q = bubbles.map((b) => `repo:${b.name}`).join(' ');
    const res = await fetch(`https://api.github.com/search/repositories?per_page=100&q=${encodeURIComponent(q)}`,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), cache: 'no-store' });
    if (res.status === 403 || res.status === 429) {
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
      wait = Math.min(Math.max(Number(res.headers.get('retry-after')) * 1000, reset || 0, 15_000), 5 * 60_000);
      throw new Error(`GitHub asked us to slow down. Trying again in ${Math.round(wait / 1000)} seconds.`);
    }
    if (!res.ok) throw new Error(`GitHub returned an error (${res.status}). Trying again soon.`);
    const { items } = await res.json();
    if (signal.aborted) return;
    const byName = new Map(bubbles.map((b) => [b.name.toLowerCase(), b]));
    const now = performance.now();
    for (const { name, delta } of newStars(seen, items.map((i) => [i.full_name.toLowerCase(), i.stargazers_count]))) {
      const b = byName.get(name);
      if (!b) continue;
      // Spread arrivals over the gap until the next check, so the sky is not all-or-nothing.
      for (let i = 0; i < delta; i++) queue.push({ b, at: now + Math.random() * POLL_MS });
    }
    $('#live-status').textContent = `Watching ${items.length} trending repos`;
  } catch (e) {
    if (signal.aborted) return;
    $('#live-status').textContent = e.message.startsWith('GitHub') ? e.message : 'Could not reach GitHub. Trying again soon.';
  }
  if (running) timer = setTimeout(poll, Math.max(1000, wait - (Date.now() - started)));
}

function resume() {
  if (running || document.hidden || !bubbles.length) return;
  running = true;
  readColors();
  resize();
  frame = requestAnimationFrame(tick);
  poll();
}

function pause() {
  running = false;
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  controller?.abort();
}

let active = false;
export function startLive(lists) {
  active = true;
  if (!bubbles.length) {
    const pool = livePool(lists, innerWidth < 760 ? 25 : 50);
    if (!pool.length) {
      $('#live-status').textContent = 'No trending repos to watch yet. The first scheduled update fills this in.';
      return;
    }
    const box = canvas.getBoundingClientRect();
    bubbles = pool.map((p, i) => {
      const a = i * 2.4, d = 12 * Math.sqrt(i) + 1;
      return { ...p, r: 13, x: box.width / 2 + Math.cos(a) * d * 2, y: box.height / 2 + Math.sin(a) * d, vx: 0, vy: 0, pulse: 0, phase: i * 1.7 };
    });
    $('#live-status').textContent = 'Connecting to GitHub';
  }
  resume();
}
export function stopLive() {
  active = false;
  pause();
}

document.addEventListener('visibilitychange', () => (document.hidden ? pause() : active && resume()));
new ResizeObserver(() => running && resize()).observe(canvas);
dark.addEventListener('change', readColors);

const tip = $('#tip');
function placeTip() {
  tip.style.left = `${Math.max(8, Math.min(W - tip.offsetWidth - 8, hover.x - tip.offsetWidth / 2))}px`;
  tip.style.top = `${Math.max(8, hover.y - hover.r - tip.offsetHeight - 10)}px`;
}
const hit = (e) => bubbles.find((b) => Math.hypot(b.x - e.offsetX, b.y - e.offsetY) <= b.r) ?? null;
canvas.addEventListener('pointermove', (e) => {
  hover = hit(e);
  canvas.style.cursor = hover ? 'pointer' : '';
  tip.hidden = !hover;
  if (hover) tip.textContent = `${hover.name}: about ${Math.round(hover.perDay).toLocaleString('en')} stars a day`;
});
canvas.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; });
canvas.addEventListener('click', (e) => { const b = hit(e); if (b) open(link(b.name), '_blank', 'noopener'); });
