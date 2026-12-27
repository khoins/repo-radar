// The live view: every star gained today is a dot, and new ones fly in and land on their repo.
import { brief, dotUnit } from './model.js';

const $ = (s) => document.querySelector(s);
const NEW = '#ffa94a';
const WARM_MS = 45_000; // how long a landed star stays orange
const FLIGHT_MS = 1500;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 760px)');
const fmt = new Intl.NumberFormat('en');

let lanes = new Map(); // repo name -> {canvas, ctx, dots, num, count, warm, flights}
let frame, timer;
let unit = 1, grid, W = 0, H = 0, dpr = 1;

const spot = (i) => [(Math.floor(i / grid.deep) + 0.5) * grid.pitch, (i % grid.deep + 0.5) * grid.pitch + grid.pad];
const dotCount = (lane) => Math.max(lane.count > 0 ? 1 : 0, Math.floor(lane.count / unit));

function circle(ctx, [x, y], r) {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** Thousands of dots are slow to draw one by one, so each lane keeps a picture of them. */
function drawDots(lane) {
  const ctx = lane.dots.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  for (let i = dotCount(lane); i--;) circle(ctx, spot(i), grid.pitch / 3);
  ctx.fill();
}

function paint(lane, now) {
  const { ctx } = lane;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, lane.canvas.width, lane.canvas.height);
  if (!lane.dots.width) return;
  ctx.drawImage(lane.dots, 0, 0);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = ctx.strokeStyle = NEW;
  const last = dotCount(lane) - 1;
  for (const { at, i } of lane.warm) {
    const age = now - at, pop = calm.matches ? 0 : Math.max(0, 1 - age / 700), dot = spot(Math.min(i, last));
    ctx.globalAlpha = Math.max(0, Math.min(1, 1.3 * (1 - age / WARM_MS)));
    ctx.beginPath();
    circle(ctx, dot, (grid.pitch / 3) * (1.35 + pop * 2));
    ctx.fill();
    if (!pop) continue;
    ctx.globalAlpha = pop;
    ctx.lineWidth = 2;
    ctx.beginPath();
    circle(ctx, dot, 4 + (1 - pop) * 20);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const [tx, ty] = spot(last + 1);
  for (const f of lane.flights) {
    const p = Math.min(1, (now - f.start) / FLIGHT_MS), e = 1 - (1 - p) ** 2.2;
    const x = W + 20 + (tx - W - 20) * e, y = f.y + (ty - f.y) * e, tail = 170 * (1 - p) + 12;
    const glow = ctx.createLinearGradient(x, 0, x + tail, 0);
    glow.addColorStop(0, NEW);
    glow.addColorStop(1, `${NEW}00`);
    ctx.strokeStyle = glow;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + tail, y + (f.y - y) * 0.25);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    circle(ctx, [x, y], 4);
    ctx.fill();
  }
}

/** Draws every frame while something moves, and only now and then while orange dots fade. */
function tick() {
  const now = performance.now();
  let moving = false, fading = false;
  for (const lane of lanes.values()) {
    const arrived = lane.flights.filter((f) => now - f.start >= FLIGHT_MS);
    lane.flights = lane.flights.filter((f) => !arrived.includes(f));
    for (const f of arrived) touchDown(lane, f.land, now);
    if (!lane.flights.length && !lane.warm.length) continue;
    lane.warm = lane.warm.filter((w) => now - w.at < WARM_MS);
    paint(lane, now);
    moving ||= lane.flights.length > 0 || (!calm.matches && lane.warm.some((w) => now - w.at < 700));
    fading ||= lane.warm.length > 0;
  }
  schedule(moving, fading);
}
function schedule(moving, fading = false) {
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  if (moving) frame = requestAnimationFrame(tick);
  else if (fading) timer = setTimeout(tick, 500);
}

function touchDown(lane, land, now) {
  land(); // updates the counts, which redraws the dots
  lane.warm.push({ at: now, i: dotCount(lane) - 1 });
}

/** Sends a star to its repo and calls land when it gets there. */
export function fly(name, land) {
  const lane = lanes.get(name);
  if (!lane) return;
  const now = performance.now();
  if (calm.matches) touchDown(lane, land, now);
  else lane.flights.push({ start: now, land, y: H * (0.1 + Math.random() * 0.8) });
  schedule(true);
}

function measure() {
  const first = lanes.values().next().value;
  if (!first?.canvas.clientWidth) return;
  grid = phone.matches ? { pitch: 3.8, deep: 15, pad: 0.5 } : { pitch: 5, deep: 9, pad: 1.5 };
  W = first.canvas.clientWidth;
  H = first.canvas.clientHeight;
  dpr = Math.min(devicePixelRatio || 1, 2);
  for (const lane of lanes.values()) {
    for (const c of [lane.canvas, lane.dots]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
  }
  redraw();
}

function redraw() {
  // A few columns stay free, so there is room for stars to land.
  unit = dotUnit(Math.max(...[...lanes.values()].map((l) => l.count)), (Math.floor(W / grid.pitch) - 2) * grid.deep);
  $('#legend').textContent = `Each dot is ${unit === 1 ? 'one star' : `${fmt.format(unit)} stars`}. Orange dots just arrived.`;
  for (const lane of lanes.values()) {
    drawDots(lane);
    paint(lane, performance.now());
  }
}

/** repos: the list with up-to-date counts, in rank order. */
export function updateLive(repos) {
  let changed = false;
  for (const r of repos) {
    const lane = lanes.get(r.name);
    if (!lane || lane.count === r.gained) continue;
    lane.count = r.gained;
    lane.num.textContent = `+${fmt.format(r.gained)}`;
    changed = true;
  }
  const total = fmt.format(repos.reduce((sum, r) => sum + r.gained, 0));
  $('#total').textContent = total;
  $('#total').classList.toggle('long', total.length > 6);
  if (changed && grid) redraw();
}

export function showLive(repos) {
  lanes = new Map();
  $('#caption').textContent = `stars landed on ${repos.length} trending repos today`;
  // Repo text comes from strangers, so it only ever goes in through textContent.
  $('#lanes').replaceChildren(...repos.map((r) => {
    const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
    const li = document.createElement('li'), about = make('div', 'about'), canvas = document.createElement('canvas');
    const link = Object.assign(make('a', 'name', r.name.split('/')[1]), { href: `https://github.com/${r.name}`, target: '_blank', rel: 'noopener', title: r.name });
    const num = make('span', 'lead');
    canvas.setAttribute('aria-hidden', 'true');
    about.append(link, make('span', 'brief', [r.language, brief(r)].filter(Boolean).join('. ')));
    li.append(about, num, canvas);
    lanes.set(r.name, { canvas, ctx: canvas.getContext('2d'), dots: document.createElement('canvas'), num, count: null, warm: [], flights: [] });
    return li;
  }));
  updateLive(repos);
  measure();
}

/** Stars still in the air are dropped; the next check counts them. */
export function stopLive() {
  schedule(false);
  for (const lane of lanes.values()) {
    lane.flights = [];
    if (grid && W) paint(lane, performance.now());
  }
}

new ResizeObserver(() => {
  const first = lanes.values().next().value;
  if (first?.canvas.clientWidth && first.canvas.clientWidth !== W) measure();
}).observe($('#lanes'));
