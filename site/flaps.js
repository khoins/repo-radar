// Draws a wall of split-flap characters with WebGL2. It knows about text and positions, not repos.
import { nextFlap } from './model.js';

const DRUM = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_./+#,:';
const COLS = 8, ROWS = 6;      // glyph sheet
const FLIP_MS = 38;
const MAX_DRAWN = 6000;
const MARGIN = 500;            // px drawn above and below the screen, so scrolling never outruns the canvas
const FONT = "600 158px 'Atkinson Mono', ui-monospace, monospace";
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const indexOf = (c) => Math.max(0, DRUM.indexOf(c));

export const PLAIN = 0, SELECTED = 1, FIGURE = 2;

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aBox;   // x, y, width, height
layout(location=1) in vec4 aFlap;  // current, next, progress, kind
uniform vec2 uView; uniform int uPart;
out vec2 vUv, vC; out float vShade; flat out float vKind, vCh; flat out vec2 vCell;
void main() {
  vec2 q = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
  float cur = aFlap.x, next = aFlap.y, p = aFlap.z, squash = 1., flare = 0.;
  bool top;
  vCell = aBox.zw; vShade = 1.; vKind = aFlap.w; vCh = cur;
  if (uPart == 0) { top = true; vCh = p > 0. ? next : cur; vShade = p > 0. ? mix(.4, 1., p) : 1.; }
  else if (uPart == 1) { top = false; vShade = p > .5 ? mix(1., .5, (p - .5) * 2.) : 1.; }
  else {
    if (p <= 0.) { gl_Position = vec4(9, 9, 9, 1); return; }
    float a = p * 3.14159;
    top = p < .5; vCh = top ? cur : next; squash = abs(cos(a)); flare = sin(a) * .1;
    vShade = top ? 1. - .5 * sin(a) : 1. + .5 * sin(a);
  }
  vUv = vec2(q.x, top ? q.y * .5 : .5 + q.y * .5);
  vC = vec2(q.x, top ? q.y : 1. - q.y);
  float y = top ? -(1. - q.y) * squash : q.y * squash, far = top ? 1. - q.y : q.y;
  vec2 px = aBox.xy + aBox.zw * .5 + vec2((q.x - .5) * aBox.z * (1. + flare * far), y * aBox.w * .5);
  gl_Position = vec4(px / uView * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv, vC; in float vShade; flat in float vKind, vCh; flat in vec2 vCell;
uniform sampler2D uTex; out vec4 o;
void main() {
  float c = floor(vCh + .5), rad = vCell.x * .13;
  float ink = texture(uTex, (vec2(mod(c, ${COLS}.), floor(c / ${COLS}.)) + vUv) / vec2(${COLS}, ${ROWS})).r;
  vec2 e = vec2(min(vC.x, 1. - vC.x) * vCell.x, vC.y * vCell.y * .5);
  float edge = 1. - smoothstep(rad - .7, rad + .1, length(max(rad - e, 0.)));
  bool selected = vKind > .5 && vKind < 1.5;
  vec3 yellow = vec3(1., .796, .02);
  vec3 card = selected ? yellow : vec3(.158, .156, .15);
  vec3 text = selected ? vec3(.06) : vKind > 1.5 ? yellow : vec3(1., .99, .96);
  // The hinge darkens the card only, so it never cuts through a letter.
  card *= (1.06 - .14 * vUv.y) * mix(.62, 1., smoothstep(0., 1.2, abs(vUv.y - .5) * vCell.y));
  o = vec4(mix(card, text, ink) * vShade, 1) * edge;
}`;

/** Returns null when the browser has no WebGL2. onLost runs if the graphics context goes away later. */
export function createFlaps(canvas, host, onLost) {
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const uView = gl.getUniformLocation(program, 'uView'), uPart = gl.getUniformLocation(program, 'uPart');
  const instances = new Float32Array(MAX_DRAWN * 8);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, instances.byteLength, gl.DYNAMIC_DRAW);
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());

  let flaps = [], groups = new Map();
  let width = 0, height = 0, offset = 0, drawnHeight = 0;
  let frame = 0, last = 0, lost = false;
  const wake = () => { if (!frame && !lost) { last = performance.now(); frame = requestAnimationFrame(draw); } };

  function paintGlyphs() {
    const sheet = document.createElement('canvas'), x = sheet.getContext('2d');
    sheet.width = COLS * 128; sheet.height = ROWS * 192;
    x.fillRect(0, 0, sheet.width, sheet.height);
    x.fillStyle = '#fff'; x.font = FONT; x.textAlign = 'center';
    // Letters are drawn wider than they are in the font, to fill the flap.
    [...DRUM].forEach((ch, i) => {
      x.setTransform(1.16, 0, 0, 1, (i % COLS) * 128 + 64, Math.floor(i / COLS) * 192 + 149);
      x.fillText(ch, 0, 0);
    });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    wake();
  }
  paintGlyphs();
  document.fonts.load(FONT).then(paintGlyphs).catch(() => {});

  // The canvas covers the screen plus a margin and moves in steps, so 100 rows cost no more than 15.
  function place(force) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const h = Math.max(1, Math.min(height, innerHeight + MARGIN * 2));
    const top = host.getBoundingClientRect().top;
    const want = Math.round(Math.max(0, Math.min(height - h, -top - MARGIN)));
    if (!force && Math.abs(want - offset) < MARGIN * 0.6) return;
    offset = want;
    canvas.style.top = `${offset}px`;
    const [w, ph] = [Math.max(1, Math.round(width * dpr)), Math.round(h * dpr)];
    if (canvas.width !== w || canvas.height !== ph) {
      canvas.width = w; canvas.height = ph;
      canvas.style.height = `${h}px`;
      gl.viewport(0, 0, w, ph);
    }
    drawnHeight = h;
    wake();
  }
  addEventListener('scroll', () => place(false), { passive: true });

  /** list: [{id, x, y, count, w, h}]. Flaps keep what they were showing, so a resize does not replay the board. */
  function layout(w, h, list) {
    width = w; height = h;
    const oldGroups = groups, oldFlaps = flaps;
    flaps = []; groups = new Map();
    for (const g of list) {
      groups.set(g.id, { at: flaps.length, count: g.count });
      const old = oldGroups.get(g.id);
      for (let i = 0; i < g.count; i++) {
        const was = old && i < old.count ? oldFlaps[old.at + i] : { cur: 0, to: 0, next: 0, p: 0, wait: 0, kind: PLAIN };
        flaps.push({ ...was, x: g.x + (i + 0.04) * g.w, y: g.y, w: g.w * 0.92, h: g.h });
      }
    }
    place(true);
  }

  /** delay: ms before the first flap turns. */
  function put(id, text, { delay = 0, right = false, kind = PLAIN } = {}) {
    const g = groups.get(id);
    if (!g) return;
    const s = text.toUpperCase().slice(0, g.count);
    const padded = right ? s.padStart(g.count) : s.padEnd(g.count);
    for (let i = 0; i < g.count; i++) {
      const f = flaps[g.at + i], to = indexOf(padded[i]);
      f.kind = kind;
      if (f.to === to) continue;
      f.to = to;
      if (calm.matches) { f.cur = to; f.p = 0; } else if (!f.p) f.wait = delay + (delay ? i * 3 : 0);
    }
    wake();
  }

  function draw(now) {
    frame = 0;
    const dt = Math.min(50, now - last);
    last = now;
    let moving = false, landed = 0, n = 0;
    for (const f of flaps) {
      if (f.wait > 0) { f.wait -= dt; moving = true; }
      else if (f.cur !== f.to || f.p > 0) {
        moving = true;
        if (!f.p) f.next = nextFlap(f.cur, f.to, DRUM.length);
        f.p += dt / FLIP_MS;
        if (f.p >= 1) {
          f.cur = f.next;
          f.next = nextFlap(f.cur, f.to, DRUM.length);
          f.p = f.cur === f.to ? 0 : f.p % 1;
          landed++;
        }
      }
      if (f.y + f.h > offset && f.y < offset + drawnHeight && n < MAX_DRAWN) {
        instances.set([f.x, f.y - offset, f.w, f.h, f.cur, f.next, f.p, f.kind], n++ * 8);
      }
    }
    click(landed, now);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uView, width, drawnHeight);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances, 0, n * 8);
    for (const part of [0, 1, 2]) {
      gl.uniform1i(uPart, part);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }
    // Nothing runs while every flap is at rest.
    if (moving && !frame) frame = requestAnimationFrame(draw);
  }

  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
    cancelAnimationFrame(frame);
    onLost();
  });

  return { layout, put };
}

let audio, noise, lastClick = 0;
export function setSound(on) {
  if (on && !audio) {
    audio = new AudioContext();
    noise = audio.createBuffer(1, audio.sampleRate * 0.03, audio.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / d.length) * 7);
  }
  (on ? audio.resume() : audio?.suspend())?.catch(() => {});
}
function click(count, now) {
  if (!count || audio?.state !== 'running' || now - lastClick < 22) return;
  lastClick = now;
  const source = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain();
  source.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.value = 1700 + Math.random() * 1500;
  gain.gain.value = Math.min(0.5, 0.1 + Math.sqrt(count) * 0.035);
  source.connect(filter).connect(gain).connect(audio.destination);
  source.start();
}
