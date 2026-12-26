import * as S from './shaders.js';

const ZOOM = 0.94;   // size of the face on the page (1 = fills it edge to edge)
const BLUR = 1.6;    // sideways blur over everything, in CSS pixels

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.getElementById('eye'), link = document.getElementById('link');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const minJerk = t => t * t * t * (10 - 15 * t + 6 * t * t);
const DEG = Math.PI / 180;

/* ------------------------------------------------------------------ motion */

// Smooth 1D noise, roughly -1..1, one feature per unit of t.
const slopes = Array.from({ length: 1024 }, () => Math.random() * 2 - 1);
function noise(t, seed) {
  t += seed * 57.31;
  const i = Math.floor(t), f = t - i, g = n => slopes[((n % 1024) + 1024) % 1024];
  return 2 * (g(i) * f * (1 - minJerk(f)) + g(i + 1) * (f - 1) * minJerk(f)) * 1.6;
}

// Someone holding a pose. People do not shake: they settle on a spot, sag away from it a little, notice, and
// correct in one smooth move. Sway and tilt come from the same neck, so they always go together.
const body = { x: 0, y: 0, vx: 0, vy: 0, hx: 0, hy: 0, sx: 0, sy: 0, next: 1.5, stiff: 9, turn: 0, nod: 0, vt: 0, vn: 0, breathAt: 0, breathLen: 4.2, breathAmp: 1, breath: 0 };
const bell = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
function headPose(t, dt) {
  if (calm.matches) return [0, 0, 0, 1];
  const b = body;
  if (t > b.next) {                                      // a postural correction: mostly back to centre, rarely a proper shift
    const shift = Math.random() < 0.18 ? 2.1 : 1;
    b.hx = b.hx * 0.25 + bell() * 5.2 * shift; b.hy = b.hy * 0.2 + bell() * 2.2 * shift;
    b.sx = bell() * 0.9; b.sy = rand(0.05, 0.5);         // the slow sag until the next one (gravity wins)
    b.stiff = rand(5, 13); b.next = t + rand(2.2, 6.5);
  }
  b.hx += b.sx * dt; b.hy += b.sy * dt;
  const damp = 2 * 0.82 * Math.sqrt(b.stiff);            // just under critical: arrives, overshoots a hair, rests
  b.vx += ((b.hx - b.x) * b.stiff - b.vx * damp) * dt; b.vy += ((b.hy - b.y) * b.stiff - b.vy * damp) * dt;
  b.x += b.vx * dt; b.y += b.vy * dt;
  // The head follows the eyes, later and by much less.
  b.vt += ((gaze.x - b.turn) * 16 - b.vt * 7.4) * dt; b.vn += ((gaze.y - b.nod) * 16 - b.vn * 7.4) * dt;
  b.turn += b.vt * dt; b.nod += b.vn * dt;
  // Breath: in, a longer out, and a pause.
  let k = (t - b.breathAt) / b.breathLen;
  if (k >= 1) { b.breathAt = t; b.breathLen = rand(3.7, 5.2); b.breathAmp = Math.random() < 0.08 ? 1.7 : rand(0.8, 1.15); k = 0; }
  const breath = b.breathAmp * (k < 0.38 ? smooth(0, 0.38, k) : 1 - smooth(0.38, 0.86, k));
  const x = b.x + b.turn * 11, y = b.y - breath * 2.1 + b.nod * 8;
  const a = b.x * 0.00085 + b.turn * 0.010 + 0.0006 * noise(t * 0.2, 11);
  return [x + 0.05 * noise(t * 8, 4), y + 0.05 * noise(t * 8.6, 10), a, 1 + breath * 0.0022];
}

// Blinks: fast down, brief contact, slower up. Spacing is irregular, with some doubles and some incomplete.
const blink = { t0: -1, next: 2.4, depth: 1, down: 0.09, hold: 0.04, up: 0.24, again: false };
function startBlink(t) {
  Object.assign(blink, {
    t0: t, again: Math.random() < 0.13,
    depth: Math.random() < 0.12 ? rand(0.8, 0.92) : 1,
    down: rand(0.08, 0.105), hold: rand(0.025, 0.06), up: rand(0.2, 0.29),
  });
}
function blinkAmount(t) {
  if (blink.t0 < 0) { if (t >= blink.next) startBlink(t); else return 0; }
  const e = t - blink.t0, { down, hold, up, depth } = blink;
  if (e < down) return depth * Math.pow(minJerk(e / down), 0.85);
  if (e < down + hold) return depth;
  if (e < down + hold + up) { const k = (e - down - hold) / up; return depth * Math.pow(1 - k, 2) * (1 + 2 * k) * (1 - 0.25 * k); }
  blink.t0 = -1;
  blink.next = t + (blink.again ? 0.09 : clamp(Math.exp(1.25 + 1.5 * bell()), 1.3, 9));
  return 0;
}

// Gaze: the eye glides after slow movement and jumps (saccades) to catch up with fast movement.
const pointer = { x: 0, y: 0, seen: false };
const gaze = { x: 0, y: 0, from: [0, 0], to: [0, 0], t0: -1, dur: 0, late: 0, rest: 0, vx: 0, vy: 0, last: [0, 0], tv: [0, 0], micro: [0, 0], microTo: [0, 0], nextMicro: 1, glance: [0, 0], nextGlance: 2 };
const soft = (v, m) => m * Math.tanh(v / m);
const land = k => { const q = 1 - Math.pow(1 - k, 3.2); return q * smooth(0, 0.3, k) + (1 - smooth(0, 0.3, k)) * k * k * 6; };   // quick launch, long settle
function wantedGaze(t, eyeX, eyeY, scale) {
  if (!pointer.seen) {                                   // nobody there: look straight ahead, glance about a little
    if (t > gaze.nextGlance) {
      gaze.glance = Math.random() < 0.55 ? [0, 0] : [rand(-9, 9) * DEG, rand(-3, 4) * DEG];
      gaze.nextGlance = t + rand(1.4, 4.2);
    }
    return gaze.glance;
  }
  const D = 560, dx = (pointer.x - eyeX) / scale, dy = (pointer.y - eyeY) / scale;   // D = how far behind the page the eye sits
  const v = Math.atan2(dy, Math.hypot(D, dx * 0.5));
  return [soft(Math.atan2(dx, D), 33 * DEG), v < 0 ? soft(v, 15 * DEG) : soft(v, 19 * DEG)];
}
function updateGaze(t, dt, want) {
  const g = gaze; dt = Math.max(dt, 0.001);
  // How fast the target itself is moving. Sudden jumps do not count as movement.
  const sx = (want[0] - g.last[0]) / dt, sy = (want[1] - g.last[1]) / dt, leap = Math.hypot(sx, sy) > 260 * DEG, f = 1 - Math.exp(-dt * 12);
  g.last = [...want]; g.tv[0] += ((leap ? 0 : sx) - g.tv[0]) * f; g.tv[1] += ((leap ? 0 : sy) - g.tv[1]) * f;
  const moving = Math.hypot(g.tv[0], g.tv[1]) > 5 * DEG;
  if (g.t0 >= 0) {                                       // mid-saccade: ballistic, not steerable
    const k = clamp((t - g.t0) / g.dur, 0, 1), e = land(k);
    g.x = g.from[0] + (g.to[0] - g.from[0]) * e; g.y = g.from[1] + (g.to[1] - g.from[1]) * e;
    if (k >= 1) { g.t0 = -1; g.rest = t + rand(0.05, 0.11); g.vx = g.tv[0]; g.vy = g.tv[1]; }
  } else {
    const ex = want[0] - g.x, ey = want[1] - g.y, err = Math.hypot(ex, ey) / DEG;
    g.late = err > (moving ? 7.5 : 4.5) ? g.late + dt : 0;   // jump to something new, glide along with something moving
    if (g.late > 0.045 && t > g.rest) {
      const gain = err > 8 ? rand(0.92, 0.98) : 1;       // big jumps land slightly short, then correct
      g.dur = 0.05 + 0.0042 * err;                         // includes the soft landing
      g.from = [g.x, g.y]; g.to = [g.x + ex * gain + g.tv[0] * g.dur * 0.6, g.y + ey * gain + g.tv[1] * g.dur * 0.6]; g.t0 = t; g.late = 0;
      if (err > 17 && blink.t0 < 0 && Math.random() < 0.3) startBlink(t);
    } else {
      // Match the target's speed and ease out what is left, with a little momentum so it never starts or stops dead.
      const gx = g.tv[0] * 0.8 + ex * 5.5, gy = g.tv[1] * 0.8 + ey * 5.5, k = Math.min(1, 70 * DEG / Math.max(Math.hypot(gx, gy), 1e-6)), m = 1 - Math.exp(-dt * 22);
      g.vx += (gx * k - g.vx) * m; g.vy += (gy * k - g.vy) * m; g.x += g.vx * dt; g.y += g.vy * dt;
    }
  }
  // Tiny fixation movements, only while it rests on something.
  if (t > g.nextMicro) { g.microTo = moving ? [0, 0] : [rand(-0.26, 0.26) * DEG, rand(-0.16, 0.16) * DEG]; g.nextMicro = t + rand(0.6, 2.2); }
  const m = 1 - Math.exp(-dt * (moving ? 6 : 70));
  g.micro[0] += ((moving ? 0 : g.microTo[0]) - g.micro[0]) * m; g.micro[1] += ((moving ? 0 : g.microTo[1]) - g.micro[1]) * m;
  return [g.x + g.micro[0] + 0.12 * DEG * noise(t * 0.9, 20), g.y + g.micro[1] + 0.1 * DEG * noise(t * 0.8, 21)];
}

/* ------------------------------------------------------------------ panels */

const CELL = 64;                                         // art units; every pane snaps to this grid
const SLOTS = 11;                                        // panes in rotation; about seven show at any moment
const SIZES = [[1, 1], [1, 1], [1, 1], [2, 2], [2, 2], [3, 3]];   // always square
const panels = [];
const pick = list => list[Math.random() * list.length | 0];
function overlaps(a, b) { return a.c < b.c + b.w && b.c < a.c + a.w && a.r < b.r + b.h && b.r < a.r + a.h; }
function spawn(p, t, wait) {
  for (let tries = 0; tries < 20; tries++) {
    [p.w, p.h] = pick(SIZES);
    p.c = Math.round((470 + (Math.random() + Math.random() - 1) * 760) / CELL - p.w / 2);
    p.r = Math.round((345 + (Math.random() + Math.random() - 1) * 440) / CELL - p.h / 2);
    if (!panels.some(o => o !== p && overlaps(p, o))) break;
  }
  const cx = (p.c + p.w / 2) * CELL - 491, cy = (p.r + p.h / 2) * CELL - 325;
  const onEye = 1 - smooth(60, 230, Math.hypot(cx, cy * 1.4) - Math.max(p.w, p.h) * CELL * 0.35);
  p.peak = rand(0.22, 0.50) * (1 - 0.5 * onEye);            // never hides the eye itself
  p.tint = Math.random() < 0.3 ? rand(0.35, 0.9) : 0;
  p.seed = Math.random();
  const pace = Math.random();                            // everything breathes, some slower than others
  p.fadeIn = rand(1.6, 2.8) + pace * rand(0, 1.6); p.hold = rand(0.8, 2.2) + pace * rand(0, 2.5); p.fadeOut = rand(2, 3.4) + pace * rand(0, 2);
  p.pulse = rand(3.5, 7); p.phase = Math.random() * 6.28; p.depth = rand(0.08, 0.3);
  p.life = p.fadeIn + p.hold + p.fadeOut; p.born = t + wait; p.kill = 0;
}
// The grid answers to whatever crosses it, cursor or gaze: empty cells light up, lit panes are wiped away.
const touched = [], trail = { c: null, r: null };
const FADE = 1.3;
function paint(c, r, t) {
  const hit = [...touched, ...panels].find(p => !p.kill && t > p.born + 1 && t < p.born + p.life && c >= p.c && c < p.c + p.w && r >= p.r && r < p.r + p.h);
  if (hit) { hit.kill = t; return; }
  if (Math.random() < 0.35 || [...touched, ...panels].some(p => !p.kill && t > p.born && t < p.born + p.life && c >= p.c && c < p.c + p.w && r >= p.r && r < p.r + p.h)) return;
  const p = {}; spawn(p, t, 0);
  Object.assign(p, { w: 1, h: 1, c, r, peak: rand(0.28, 0.5), fadeIn: rand(0.5, 0.9), hold: rand(0.5, 1.6), fadeOut: rand(1.6, 2.8) });
  p.life = p.fadeIn + p.hold + p.fadeOut; touched.push(p);
  const live = touched.filter(q => !q.kill); if (live.length > 7) live[0].kill = t;
}
function sweep(x, y, t) {                                // visit every cell between here and the last position
  const c = Math.floor(x / CELL), r = Math.floor(y / CELL);
  if (trail.c !== null && (c !== trail.c || r !== trail.r)) {
    const n = Math.min(Math.max(Math.abs(c - trail.c), Math.abs(r - trail.r)), 24);
    for (let i = 1; i <= n; i++) paint(Math.round(trail.c + (c - trail.c) * i / n), Math.round(trail.r + (r - trail.r) * i / n), t);
  }
  trail.c = c; trail.r = r;
}
function updatePanels(t) {
  for (let i = touched.length - 1; i >= 0; i--) { const p = touched[i]; if (t - p.born > p.life || (p.kill && t - p.kill > FADE)) touched.splice(i, 1); }
  for (const p of panels) {
    if (p.kill && t - p.kill > FADE) { spawn(p, t, rand(0.4, 2)); continue; }
    const e = t - p.born;
    if (e > p.life) spawn(p, t, Math.random() < 0.25 ? rand(1, 2.6) : rand(0.05, 0.9));
  }
}
function panelAlpha(p, t) {
  const e = t - p.born;
  if (e <= 0 || e >= p.life) return 0;
  const rise = smooth(0, p.fadeIn, e);
  return p.peak * (p.kill ? 1 - smooth(0, FADE, t - p.kill) : 1) * rise * (1 - smooth(p.fadeIn + p.hold, p.life, e)) * (1 - p.depth * (0.5 + 0.5 * Math.sin(e * 6.283 / p.pulse + p.phase)));
}

/* ------------------------------------------------------------------ curves */

// Each line shoots out, rests, slips away and starts over, with new timing every round.
const GAINS = [0.95, 0.85, 0.75], strokes = [];
function restroke(l, t) {
  Object.assign(l, { t0: t + rand(0.5, 3), draw: rand(6, 9.5), hold: rand(2, 5), erase: rand(5.5, 9), back: Math.random() < 0.25 });
}
function updateStroke(l, t) {
  if (calm.matches) return [-0.2, 1.2];
  if (t > l.t0 + l.draw + l.hold + l.erase) restroke(l, t);
  const e = t - l.t0, ease = x => { x = clamp(x, 0, 1); return 0.35 * x + 0.65 * x * x * (3 - 2 * x); };
  const a = ease(e / l.draw) * 1.12 - 0.02, b = ease((e - l.draw - l.hold) / l.erase) * 1.12 - 0.07;
  const drawing = e > 0 && e < l.draw, erasing = e > l.draw + l.hold;
  l.tip = drawing ? (l.back ? 1 - a + 0.03 : a - 0.03) : erasing ? (l.back ? 1 - b - 0.03 : b + 0.03) : -1;
  l.dir = l.back ? -1 : 1;
  return l.back ? [1 - a, 1 - b] : [b, a];
}

// Dust: sheds from whichever end of a line is moving, hangs, drifts and fades.
const DUST = 700, dust = [], dustData = new Float32Array(DUST * 4);
function linePoint(l, i, s, t) {                 // must match lineVS
  const f = clamp(s, 0, 1) * (l.pts.length - 1), n = Math.min(f | 0, l.pts.length - 2), k = f - n;
  const [x0, y0] = l.pts[n], [x1, y1] = l.pts[n + 1], d = Math.hypot(x1 - x0, y1 - y0);
  return {
    x: x0 + (x1 - x0) * k,
    y: y0 + (y1 - y0) * k + Math.sin(s * 4.2 + t * 0.21 + i * 5) * 2.2 * s + Math.sin(s * 9 - t * 0.13 + i) * 0.8 * s,
    tx: (x1 - x0) / d, ty: (y1 - y0) / d,
  };
}
function updateDust(dt, t, lines) {
  if (!calm.matches) lines.forEach((l, i) => {
    const k = strokes[i]; if (k.tip < 0 || k.tip > 1) return;
    const from = k.was >= 0 && Math.abs(k.was - k.tip) < 0.1 ? k.was : k.tip;
    k.owed = (k.owed || 0) + dt * 11 * smooth(0, 0.08, k.tip) * (1 - 0.75 * smooth(0.75, 1, k.tip));
    for (; k.owed >= 1 && dust.length < DUST; k.owed--) {
      const s = from + (k.tip - from) * Math.random(), q = linePoint(l, i, s, t), big = Math.random();
      const along = -k.dir * rand(-4, 16), out = rand(-1, 1) * rand(3, 24);
      dust.push({
        x: q.x + rand(-7, 7), y: q.y + rand(-7, 7), vx: q.tx * along - q.ty * out, vy: q.ty * along + q.tx * out - rand(0, 4),
        size: big < 0.07 ? rand(2.4, 3.8) : big < 0.35 ? rand(1.3, 2.1) : rand(0.6, 1.2), a: big < 0.07 ? 0.5 : rand(0.55, 1), age: 0, life: rand(0.5, 1.1) + Math.pow(Math.random(), 3) * 2, seed: Math.random() * 90,
      });
    }
  });
  for (const k of strokes) k.was = k.tip;
  let n = 0;
  for (let i = dust.length - 1; i >= 0; i--) {
    const d = dust[i]; d.age += dt;
    if (d.age >= d.life) { dust[i] = dust[dust.length - 1]; dust.pop(); continue; }
    const drag = Math.exp(-dt * 1.7); d.vx = d.vx * drag + 16 * noise(t * 0.7, d.seed) * dt; d.vy = d.vy * drag + (16 * noise(t * 0.7, d.seed + 40) - 2.5) * dt;
    d.x += d.vx * dt; d.y += d.vy * dt;
  }
  for (const d of dust) {
    const k = d.age / d.life;
    dustData.set([d.x, d.y, d.size * (1 - 0.35 * k), d.a * smooth(0, 0.05, k) * Math.pow(1 - k, 1.4) * (0.78 + 0.22 * Math.sin(d.age * 14 + d.seed))], n++ * 4);
  }
  return n;
}

/* ------------------------------------------------------------------ shapes traced from the pictures */

// Height of the eyelid crease and lash line, every 50 art units from x = 150.
const LIDS = [
  [[312, 248, 200, 167, 148, 138, 134, 133, 134, 139, 149, 165, 188, 220, 260, 300], [405, 348, 304, 273, 246, 228, 218, 214, 216, 227, 246, 273, 308, 348, 372, 380]],   // open
  [[330, 278, 232, 207, 187, 175, 169, 167, 168, 173, 183, 197, 217, 246, 282, 312], [410, 384, 350, 325, 304, 294, 289, 288, 289, 296, 312, 335, 358, 372, 378, 380]],   // half
  [[330, 308, 282, 258, 240, 229, 224, 223, 225, 232, 240, 256, 275, 298, 318, 335], [408, 393, 386, 388, 396, 408, 416, 420, 421, 419, 415, 407, 393, 380, 374, 376]],   // closed
  [[418, 425, 432, 440, 450, 457, 461, 462, 461, 457, 449, 436, 415, 388, 376, 381]],   // lower lid
];
const CURVES = [
  [[618.9, 266.3], [637.7, 263.5], [675.2, 259.8], [731.4, 257.9], [787.7, 256.9], [825.2, 253.2], [862.7, 247.6], [900.2, 239.1], [937.7, 228.8], [975.2, 213.8], [1022.1, 196.9], [1087.8, 178.2], [1181.5, 159.4], [1289.4, 150.0]],
  [[647.0, 255.1], [675.2, 259.8], [712.7, 268.2], [750.2, 278.5], [787.7, 287.9], [825.2, 298.2], [862.7, 307.6], [900.2, 316.0], [937.7, 323.5], [975.2, 331.0], [1040.9, 338.5], [1125.3, 339.5], [1209.7, 327.3], [1289.4, 307.6]],
  [[731.4, 330.1], [787.7, 328.2], [825.2, 326.3], [862.7, 322.6], [900.2, 317.0], [937.7, 310.4], [975.2, 301.9], [1012.7, 290.7], [1050.3, 276.6], [1115.9, 251.3], [1190.9, 225.1], [1289.4, 202.5]],
];

// Monotone cubic interpolation, matching the one used when the plates were measured.
function pchip(xs, ys) {
  const n = xs.length, h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i]);
  return x => {
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], a = t * t * (3 - 2 * t);
    return ys[i] * (1 - a) + ys[i + 1] * a + h[i] * (m[i] * t * (1 - t) * (1 - t) - m[i + 1] * t * t * (1 - t));
  };
}

/* ------------------------------------------------------------------ WebGL */

function program(vs, fs) {                                // hands the shaders to the graphics driver; ready() waits for the result
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}
function ready(p) {
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join('\n'));
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function use({ p, u }, values) {                          // pick a program and set its inputs
  gl.useProgram(p);
  for (const [name, v] of Object.entries(values)) v.length ? gl[`uniform${v.length}fv`](u[name], v) : gl.uniform1f(u[name], v);
}
function sampling(min, wrap) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
}
function texture(source) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
  sampling(gl.LINEAR_MIPMAP_LINEAR, gl.MIRRORED_REPEAT);
  return t;
}
const surface = () => ({ texture: gl.createTexture(), buffer: gl.createFramebuffer() });   // a picture to draw into
function allocate(s, w, h, min) {
  gl.bindTexture(gl.TEXTURE_2D, s.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); sampling(min, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.buffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.texture, 0);
}
async function image(name) {                              // decoded in the background, so the page never stalls on it
  const r = await fetch(`assets/${name}.webp`); if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function lidTexture() {
  const W = 512, data = new Float32Array(W * 4 * 4), xs = LIDS[0][0].map((_, i) => 150 + 50 * i);
  LIDS.forEach((row, j) => row.forEach((ys, k) => {
    const f = pchip(xs, ys);
    for (let i = 0; i < W; i++) data[(j * W + i) * 4 + k] = f(150 + 750 * i / (W - 1));
  }));
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, 4, 0, gl.RGBA, gl.FLOAT, data); sampling(gl.LINEAR, gl.CLAMP_TO_EDGE);
  return t;
}
function ribbon(points) {
  const f = pchip(points.map(p => p[0]), points.map(p => p[1])), N = 200, a = points[0][0], b = points.at(-1)[0];
  const pts = Array.from({ length: N + 1 }, (_, i) => { const x = a + (b - a) * i / N; return [x, f(x)]; });
  // Soften the traced points so the line reads as one stroke.
  for (let pass = 0; pass < 60; pass++) for (let i = 1; i < N; i++) pts[i][1] = (pts[i - 1][1] + 2 * pts[i][1] + pts[i + 1][1]) / 4;
  const v = [];
  pts.forEach(([x, y], i) => {
    const [x0, y0] = pts[Math.max(i - 1, 0)], [x1, y1] = pts[Math.min(i + 1, N)], l = Math.hypot(x1 - x0, y1 - y0);
    for (const side of [-1, 1]) v.push(x, y, -(y1 - y0) / l, (x1 - x0) / l, side, i / N);
  });
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
  gl.bindVertexArray(null);
  return { vao, count: v.length / 6, pts };
}

async function main() {
  // Shaders compile side by side while the pictures download.
  const programs = [[S.quadVS, S.sceneFS], [S.quadVS, S.postFS], [S.panelVS, S.panelFS], [S.lineVS, S.lineFS], [S.dustVS, S.dustFS], [S.quadVS, S.tapeFS], [S.wordVS, S.wordFS]].map(([v, f]) => program(v, f));
  const images = await Promise.all(['open', 'eyeball', 'iris', 'glint', 'lash'].map(image));
  const parallel = gl.getExtension('KHR_parallel_shader_compile');   // lets the page keep running while the driver finishes
  for (const p of programs) while (parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) await new Promise(r => setTimeout(r, 8));
  const [scene, post, pane, line, specks, tape, word] = programs.map(ready);
  const [open, ...others] = images.map(texture), textures = [open, open, open, ...others, lidTexture()];
  gl.useProgram(scene.p);                                // every other program reads its one picture from slot 0, the default
  ['uOpen', 'uHalf', 'uClosed', 'uBall', 'uIris', 'uGlint', 'uLash', 'uGeo'].forEach((name, i) => gl.uniform1i(scene.u[name], i));
  // The two eyelid pictures are nearly half the download, so they come after the first picture. Until then the eye does not blink.
  let lids = false;
  const loadLids = () => Promise.all(['half', 'closed'].map(image)).then(([half, closed]) => { textures[1] = texture(half); textures[2] = texture(closed); blink.next = Math.max(blink.next, clock + 0.6); lids = true; }, console.error);
  const lines = CURVES.map(ribbon), empty = gl.createVertexArray(), eye = surface(), picture = surface();
  const dustVao = gl.createVertexArray(), dustBuf = gl.createBuffer();
  gl.bindVertexArray(dustVao); gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf); gl.bufferData(gl.ARRAY_BUFFER, dustData.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

  let W = 0, H = 0, view = [0, 0, 1, 0], dpr = 1;
  let SW = 1, SH = 1, quality = 1, spent = 0, frames = 0, stale = false, before = null, settled = false;
  function pace(dt) {                                      // on a machine that cannot keep up, draw fewer pixels
    if (dt > 0.4) { spent = frames = 0; return; }          // a hidden tab says nothing about speed
    spent += dt; if (++frames < 8 || spent < 1.5) return;
    const each = spent / frames; spent = frames = 0;
    if (settled) return;
    if (before && each > before.each * 0.9 && Math.abs(each - 1 / 30) < 0.002) { quality = before.quality; settled = stale = true; return; }   // an even 30 a second that does not improve: the device is holding the rate, so stay sharp
    before = null;
    if (each > 0.0235 && quality > 0.4) { before = { each, quality }; quality = Math.max(0.4, quality * clamp(Math.sqrt(0.0167 / each), 0.6, 0.85)); stale = true; }
  }
  function resize() {
    const cw = innerWidth, ch = innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 2); dpr *= Math.min(1, Math.sqrt(4.2e6 / (cw * ch * dpr * dpr))) * quality;
    const k = dpr > 1.2 ? Math.max(0.62, 1.2 / dpr) : 1;   // the eye itself needs no more than this; text and tape stay sharp
    W = canvas.width = Math.max(1, Math.round(cw * dpr)); H = canvas.height = Math.max(1, Math.round(ch * dpr));
    SW = Math.round(W * k); SH = Math.round(H * k);
    // Slightly smaller than the page: the soft edges mirror outwards and the right side runs on into white.
    const s = Math.max(W / 1280, H / 720) * ZOOM, gap = H - 720 * s;
    view = [Math.min(-10 * s, W * (W / H < 1.2 ? 0.5 : 0.385) - 491 * s), gap >= 0 ? gap / 2 : clamp(H * 0.455 - 325 * s, gap, 0), s, 0];
    if (label.rect) drawLabel();
    allocate(picture, W, H, gl.LINEAR); allocate(eye, SW, SH, gl.LINEAR_MIPMAP_LINEAR);
  }

  // The link stays real text in the page, but what you see is this copy, drawn under the effects.
  const label = { texture: gl.createTexture(), rect: null };
  function drawLabel() {
    const r = link.getBoundingClientRect(), css = getComputedStyle(link), pad = 8, c = document.createElement('canvas');
    c.width = Math.ceil((r.width + pad * 2) * dpr); c.height = Math.ceil((r.height + pad * 2) * dpr);
    const x = c.getContext('2d'); x.scale(dpr, dpr); x.textBaseline = 'middle'; x.font = `${css.fontSize} ${css.fontFamily}`; x.letterSpacing = css.letterSpacing;
    x.fillText(link.textContent, pad, r.height / 2 + pad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, label.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); sampling(gl.LINEAR, gl.CLAMP_TO_EDGE);
    label.rect = [Math.round((r.left - pad) * dpr), Math.round((r.top - pad) * dpr), c.width, c.height];
  }
  document.fonts.load('14px Michroma').then(drawLabel, drawLabel);

  function render(f) {
    const page = { uRes: [W, H], uView: view }, still = calm.matches;
    // The eye.
    gl.viewport(0, 0, SW, SH); gl.disable(gl.BLEND); gl.bindVertexArray(empty); gl.bindFramebuffer(gl.FRAMEBUFFER, eye.buffer);
    textures.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    use(scene, {
      uRes: [SW, SH], uView: view.map(v => v * SW / W), uHead: f.head, uGaze: f.gaze, uLid: f.lid, uLidSpeed: f.lidSpeed,
      uLower: f.lower, uPupil: f.pupil, uWobble: f.wobble, uTime: f.t % 3600,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Onto the page, with grain.
    gl.viewport(0, 0, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, picture.buffer);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, eye.texture); gl.generateMipmap(gl.TEXTURE_2D);
    use(post, { ...page, uFrame: Math.floor(f.t * 18) % 61 }); gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Lines and dust, then panes over them, then the link.
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    lines.forEach((l, i) => {
      use(line, { ...page, uTime: still ? 0 : f.t, uDraw: f.strokes[i], uGain: GAINS[i], uSeed: i });
      gl.bindVertexArray(l.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, l.count);
    });
    if (f.dust) {
      use(specks, page); gl.bindVertexArray(dustVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, dustData, 0, f.dust * 4);
      gl.drawArrays(gl.POINTS, 0, f.dust);
    }
    gl.bindVertexArray(empty);
    for (const p of [...panels, ...touched]) {
      const a = panelAlpha(p, f.t); if (a < 0.004) continue;
      use(pane, { ...page, uRect: [p.c, p.r, p.w, p.h].map(v => v * CELL), uAlpha: a, uSeed: p.seed, uTint: p.tint });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (label.rect) {
      gl.bindTexture(gl.TEXTURE_2D, label.texture);
      use(word, { uRes: [W, H], uRect: label.rect, uInk: [0.25, 0.53, 0.55, 0.74] }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Everything through the tape.
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, picture.texture);
    use(tape, { uRes: [W, H], uFrame: still ? 0 : Math.floor(f.t * 29.97) % 997, uTime: still ? 0 : f.t % 3600, uBlur: BLUR * dpr, uText: label.rect || [-99, -99, 0, 0] });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  let last = 0, clock = 0, lidWas = 0, lidGaze = 0, light = 0, lost = false;
  const pupil = { r: 0.32, v: 0, alert: 0 }, swing = { x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, gvx: 0, gvy: 0 };
  // The iris is soft tissue on a loose lens: it lags a fast eye movement, then rings briefly.
  function updateSwing(g, dt) {
    if (dt <= 0) return;
    const w = swing, vx = (g[0] - w.gx) / dt, vy = (g[1] - w.gy) / dt, ax = (vx - w.gvx) / dt, ay = (vy - w.gvy) / dt, h = dt / 4, F = 6.283 * 6.5;
    for (let i = 0; i < 4; i++) {
      w.vx += (-F * F * w.x - 0.34 * F * w.vx - ax * 0.30) * h; w.vy += (-F * F * w.y - 0.34 * F * w.vy - ay * 0.30) * h;
      w.x += w.vx * h; w.y += w.vy * h;
    }
    Object.assign(w, { gx: g[0], gy: g[1], gvx: vx, gvy: vy });
  }
  // The pupil is never still: it drifts, tightens on something close, opens when startled, and reacts to each blink.
  function updatePupil(t, dt, near) {
    const p = pupil, jump = gaze.t0 >= 0 ? Math.hypot(gaze.to[0] - gaze.from[0], gaze.to[1] - gaze.from[1]) / DEG : 0;
    p.alert += ((jump > 8 ? 1 : 0) - p.alert) * (1 - Math.exp(-dt * (jump > 8 ? 9 : 0.9)));
    const want = 0.335 + 0.040 * noise(t * 0.33, 31) + 0.018 * noise(t * 1.15, 32) + 0.045 * p.alert + 0.07 * light - 0.055 * near;
    p.v += ((clamp(want, 0.25, 0.45) - p.r) * 42 - p.v * 8.5) * dt; p.r += p.v * dt;
    return clamp(p.r, 0.23, 0.47);
  }
  function step(dt) {
    clock += dt; const t = clock, head = headPose(t, dt);
    // Where the eye really is on screen, so it keeps its target while the head drifts.
    const c = Math.cos(head[2]) * head[3], s = Math.sin(head[2]) * head[3], ax = 491.5 - 560, ay = 325 - 820;
    const ex = (560 + head[0] + c * ax - s * ay) * view[2] + view[0], ey = (820 + head[1] + s * ax + c * ay) * view[2] + view[1];
    const g = updateGaze(t, dt, wantedGaze(t, ex / dpr, ey / dpr, view[2] / dpr)), b = lids ? blinkAmount(t) : 0;
    // Lids ride with the eye: down when it looks down, slightly up when it looks up.
    const want = !lids ? 0 : g[1] > 0 ? g[1] / (19 * DEG) * 0.2 : g[1] / (15 * DEG) * 0.075;
    lidGaze += (want - lidGaze) * (1 - Math.exp(-dt * 32));
    const lid = lidGaze + 0.012 * noise(t * 0.35, 30) + (1 - lidGaze) * b;
    light += (b - light) * (1 - Math.exp(-dt * (b > light ? 5 : 2.2)));        // pupil opens a touch in the dark of a blink
    const f = {
      t, head: [head[0], head[1] + 0.9 * b, head[2], head[3]],
      gaze: [g[0] - 1.6 * DEG * b, g[1] + 2.2 * DEG * b],
      lid, lidSpeed: Math.min(Math.abs(lid - lidWas) * 206 * Math.min(1, 0.0125 / Math.max(dt, 0.001)), 60),
      lower: g[1] > 0 ? g[1] * 26 : g[1] * 9,
      pupil: updatePupil(t, dt, pointer.seen ? 1 - smooth(60, 300, Math.hypot(pointer.x * dpr - ex, pointer.y * dpr - ey) / view[2]) : 0),
    };
    lidWas = lid;
    updateSwing(f.gaze, dt);
    if (pointer.seen) sweep((pointer.x * dpr - view[0]) / view[2], (pointer.y * dpr - view[1]) / view[2], t);
    else trail.c = null;
    updatePanels(t);
    f.wobble = [soft(swing.x, 0.075), soft(swing.y, 0.075)];
    f.strokes = strokes.map(l => updateStroke(l, t));
    f.dust = updateDust(dt, t, lines);
    return f;
  }

  resize(); addEventListener('resize', () => { stale = true; });
  let letGo;
  const away = () => { pointer.seen = false; gaze.glance = [0, 0]; gaze.nextGlance = clock + 2; };
  const move = e => { clearTimeout(letGo); pointer.x = e.clientX; pointer.y = e.clientY; pointer.seen = true; };
  addEventListener('pointermove', move, { passive: true }); addEventListener('pointerdown', move, { passive: true });
  // A finger "leaves" the moment it lifts, so the eye keeps looking there for a little while.
  document.documentElement.addEventListener('pointerleave', e => { clearTimeout(letGo); if (e.pointerType === 'mouse') away(); else letGo = setTimeout(away, 2500); });
  // The graphics chip can be reset (sleep, driver update). Show the still picture, then start afresh; if it keeps happening, stay still.
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; document.body.className = 'still'; });
  canvas.addEventListener('webglcontextrestored', () => {
    const last = +sessionStorage.getItem('restarted') || 0; if (Date.now() - last < 20000) return;
    sessionStorage.setItem('restarted', Date.now()); location.reload();
  });

  for (let i = 0; i < SLOTS; i++) {
    const p = { c: -99, r: -99, w: 0, h: 0 }; panels.push(p); spawn(p, 0, rand(0, 4));
    if (i < 7) {                                           // already there when the page opens, each at its own point in its life
      for (let n = 0; n < 30 && (p.peak < 0.34 || p.c < 0 || p.r < 0 || p.r > 9); n++) spawn(p, 0, 0);   // easy to see: in view and off the eye
      p.born = -rand(p.fadeIn * 0.75, p.fadeIn + p.hold * 0.8);
    }
  }
  lines.forEach((_, i) => { const l = { tip: -1, was: -1 }; restroke(l, i * 3 - 2.5); strokes.push(l); });
  const tick = now => {
    if (lost) return;
    const real = (now - last) / 1000; last = now;
    pace(real); if (stale) { stale = false; resize(); }
    render(step(clamp(real, 0, 0.05))); requestAnimationFrame(tick);
  };
  requestAnimationFrame(t => { last = t; tick(t); if (lost) return; canvas.classList.add('ready'); document.body.className = 'live'; loadLids(); });
}

const giveUp = e => { console.error(e); document.body.className = 'still'; };   // no WebGL2, or something failed to load
if (gl) main().catch(giveUp); else giveUp('WebGL2 is not available');
