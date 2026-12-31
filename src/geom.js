// Geometry + drawing primitives shared by the on-screen renderer and the PDF exporter.
//
// Every annotation is turned into a list of "drawables" (vector paths with a style, or text).
// The same drawables are painted on a <canvas> and converted to PDF operators, so what you see
// on screen is exactly what ends up in the saved PDF.
import { getStroke } from '/vendor/perfect-freehand.mjs';

export const FONT = 'Arial, "Liberation Sans", Helvetica, sans-serif';
export const LINE_H = 1.25;      // line height (× font size)
export const BASELINE = 0.9715;  // baseline offset from top of line box (× font size)

// Nib characteristics of the different pens. The points are already smoothed and evenly spaced by
// smoothStroke() below, so perfect-freehand only needs a light touch (a high `smoothing` thins out the outline
// to a few vertices per pen width, which is what made fast strokes look faceted).
const NIBS = {
  pen:      { thinning: 0.16, smoothing: 0.12, streamline: 0.12, taper: 0 },
  fountain: { thinning: 0.66, smoothing: 0.14, streamline: 0.12, taper: 1.8 },
  pencil:   { thinning: 0.3, smoothing: 0.14, streamline: 0.15, taper: 0 },
};
export const PEN_KINDS = ['pen', 'fountain', 'pencil', 'highlighter'];

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// ---------------------------------------------------------------------------
// Path helpers. A path is an array of ['M',x,y] ['L',x,y] ['Q',cx,cy,x,y] ['C',..6] ['Z']
// ---------------------------------------------------------------------------
function outlineToPath(pts) {
  const n = pts.length;
  if (n < 3) return [];
  const path = [['M', pts[0][0], pts[0][1]]];
  for (let i = 1; i < n - 1; i++) {
    const m = mid(pts[i], pts[i + 1]);
    path.push(['Q', pts[i][0], pts[i][1], m[0], m[1]]);
  }
  path.push(['Z']);
  return path;
}

function polylinePath(p) {
  if (p.length === 1) return [['M', p[0][0], p[0][1]], ['L', p[0][0] + 0.01, p[0][1]]];
  const path = [['M', p[0][0], p[0][1]]];
  if (p.length === 2) { path.push(['L', p[1][0], p[1][1]]); return path; }
  for (let i = 1; i < p.length - 1; i++) {
    const m = mid(p[i], p[i + 1]);
    path.push(['Q', p[i][0], p[i][1], m[0], m[1]]);
  }
  path.push(['L', p[p.length - 1][0], p[p.length - 1][1]]);
  return path;
}

export function toPath2D(ops) {
  const p = new Path2D();
  for (const o of ops) {
    switch (o[0]) {
      case 'M': p.moveTo(o[1], o[2]); break;
      case 'L': p.lineTo(o[1], o[2]); break;
      case 'Q': p.quadraticCurveTo(o[1], o[2], o[3], o[4]); break;
      case 'C': p.bezierCurveTo(o[1], o[2], o[3], o[4], o[5], o[6]); break;
      case 'Z': p.closePath(); break;
    }
  }
  return p;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------
let mctx = null;
export const fontCss = (a, size = a.size) => `${a.i ? 'italic ' : ''}${a.b ? 'bold ' : ''}${size}px ${FONT}`;
// Underline geometry (× font size), close to Arial's own underline
export const UL_OFFSET = 0.12, UL_THICK = 0.07;
export function measureText(a) {
  mctx = mctx || document.createElement('canvas').getContext('2d');
  mctx.font = fontCss(a);
  const lines = String(a.s).split('\n');
  const widths = lines.map((l) => mctx.measureText(l).width);
  const w = Math.max(a.size * 0.5, ...widths);
  return { lines, widths, w, h: lines.length * a.size * LINE_H };
}

// Characters Helvetica/WinAnsi can encode in a PDF; anything else is exported as an image.
const WINANSI = /^[\x20-\x7E -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ\n\r\t]*$/;
export const isWinAnsi = (s) => WINANSI.test(s);

// ---------------------------------------------------------------------------
// Annotation -> drawables
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Stroke smoothing. A digitizer delivers sparse, slightly noisy samples (a quick stroke may have one sample
// every few pixels), and drawing straight through them gives a faceted, wobbly line. So the raw samples are
//   1. joined by a centripetal Catmull-Rom spline (round corners, no overshoot),
//   2. resampled at an even spacing, and
//   3. low-passed with a small Gaussian (about a third of the pen width) whose ends are pinned to the real
//      first / last sample, so the ink always reaches the pen tip with no lag.
// Pressure is smoothed the same way. For mouse / touch strokes (simulated pressure) the speed-based width of
// perfect-freehand is reproduced from the raw spacing before resampling, because after resampling the speed is
// no longer visible to it.
// ---------------------------------------------------------------------------
function catmull(p0, p1, p2, p3, t0, t1, t2, t3, t) {
  const A = (a, b, ta, tb) => { const k = (tb - ta) || 1e-6; return [(tb - t) / k * a[0] + (t - ta) / k * b[0], (tb - t) / k * a[1] + (t - ta) / k * b[1]]; };
  const a1 = A(p0, p1, t0, t1), a2 = A(p1, p2, t1, t2), a3 = A(p2, p3, t2, t3);
  const b1 = [((t2 - t) * a1[0] + (t - t0) * a2[0]) / ((t2 - t0) || 1e-6), ((t2 - t) * a1[1] + (t - t0) * a2[1]) / ((t2 - t0) || 1e-6)];
  const b2 = [((t3 - t) * a2[0] + (t - t1) * a3[0]) / ((t3 - t1) || 1e-6), ((t3 - t) * a2[1] + (t - t1) * a3[1]) / ((t3 - t1) || 1e-6)];
  return [((t2 - t) * b1[0] + (t - t1) * b2[0]) / ((t2 - t1) || 1e-6), ((t2 - t) * b1[1] + (t - t1) * b2[1]) / ((t2 - t1) || 1e-6)];
}

export function smoothStroke(raw, w, sim) {
  const n = raw.length;
  if (n < 3) return { pts: raw, sim: !!sim };

  // pressure per raw point (simulated like perfect-freehand does it, from the distance between samples)
  const pr = new Array(n);
  if (sim) {
    let V = 0.5;
    pr[0] = V;
    for (let i = 1; i < n; i++) {
      const d = Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
      const r = Math.min(1, d / w);
      V = Math.min(1, V + (Math.min(1, 1 - r) - V) * (r * 0.275));
      pr[i] = V;
    }
  } else for (let i = 0; i < n; i++) pr[i] = raw[i][2] > 0 ? raw[i][2] : (i ? pr[i - 1] : 0.5);

  const step = Math.min(1, Math.max(0.35, w * 0.2));        // spacing of the resampled points (pt)
  const sigma = Math.min(1.5, Math.max(0.5, w * 0.3));      // low-pass width (pt)

  // 0. take the edge off per-sample jitter: pull each point a little toward its neighbours' midpoint, but not at
  //    real corners (turning angle above ~70 degrees) so letters like N or M keep their sharp tips
  const P = raw.map((q) => [q[0], q[1]]);
  for (let i = 1; i < n - 1; i++) {
    const ax = raw[i][0] - raw[i - 1][0], ay = raw[i][1] - raw[i - 1][1], bx = raw[i + 1][0] - raw[i][0], by = raw[i + 1][1] - raw[i][1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
    const c = Math.max(0, Math.min(1, 1 - (ang - 0.52) / (1.22 - 0.52)));   // 30deg: full, 70deg: none
    const lam = 0.4 * c;
    if (lam > 0) {
      P[i] = [raw[i][0] + ((raw[i - 1][0] + raw[i + 1][0]) / 2 - raw[i][0]) * lam, raw[i][1] + ((raw[i - 1][1] + raw[i + 1][1]) / 2 - raw[i][1]) * lam];
    }
  }

  // 1. spline through the points, sampled finely
  const dense = [[P[0][0], P[0][1], pr[0]]];
  const sub = step * 0.5;
  for (let i = 0; i < n - 1; i++) {
    const p1 = P[i], p2 = P[i + 1];
    const p0 = i > 0 ? P[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = i + 2 < n ? P[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const kt = (a, b) => Math.max(Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5), 1e-4);
    const t0 = 0, t1 = t0 + kt(p0, p1), t2 = t1 + kt(p1, p2), t3 = t2 + kt(p2, p3);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const m = Math.max(1, Math.ceil(len / sub));
    for (let j = 1; j <= m; j++) {
      const f = j / m;
      const q = j === m ? p2 : catmull(p0, p1, p2, p3, t0, t1, t2, t3, t1 + (t2 - t1) * f);
      dense.push([q[0], q[1], pr[i] + (pr[i + 1] - pr[i]) * f]);
    }
  }

  // 2. even spacing along the curve
  const S = [dense[0]];
  let need = step;
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1], b = dense[i];
    let seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let from = 0;
    while (seg - from >= need) {
      from += need;
      const f = from / seg;
      S.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
      need = step;
    }
    need -= seg - from;
  }
  const lastRaw = dense[dense.length - 1];
  const tail = S[S.length - 1];
  if (Math.hypot(lastRaw[0] - tail[0], lastRaw[1] - tail[1]) > 0.02) S.push(lastRaw);
  const m = S.length;
  if (m < 3) return { pts: S, sim: false };

  // 3. Gaussian low-pass, ends pinned (point reflection about the end points keeps them exactly in place)
  const R = Math.min(12, Math.ceil(2.2 * sigma / step));
  const wgt = [];
  let wsum = 0;
  for (let k = -R; k <= R; k++) { const g = Math.exp(-((k * step) ** 2) / (2 * sigma * sigma)); wgt.push(g); wsum += g; }
  for (let k = 0; k < wgt.length; k++) wgt[k] /= wsum;
  const at = (i) => {
    if (i < 0) { const j = Math.min(-i, m - 1); return [2 * S[0][0] - S[j][0], 2 * S[0][1] - S[j][1], S[j][2]]; }
    if (i > m - 1) { const j = Math.max(m - 1 - (i - (m - 1)), 0); return [2 * S[m - 1][0] - S[j][0], 2 * S[m - 1][1] - S[j][1], S[j][2]]; }
    return S[i];
  };
  const out = new Array(m);
  for (let i = 0; i < m; i++) {
    let x = 0, y = 0, p = 0;
    for (let k = -R; k <= R; k++) { const q = at(i + k), g = wgt[k + R]; x += q[0] * g; y += q[1] * g; p += q[2] * g; }
    out[i] = [x, y, p];
  }
  out[0] = [S[0][0], S[0][1], out[0][2]];
  out[m - 1] = [S[m - 1][0], S[m - 1][1], out[m - 1][2]];
  return { pts: out, sim: false };
}

function strokeDrawables(a) {
  const sm = smoothStroke(a.p, a.w, !!a.sim);
  if (a.k === 'highlighter') {
    return [{
      path: polylinePath(sm.pts), stroke: a.c, lw: a.w, cap: 'square', join: 'round',
      alpha: a.o ?? 0.4, blend: 'multiply', layer: 'hl',
    }];
  }
  const nib = NIBS[a.k] || NIBS.pen;
  const outline = getStroke(sm.pts, {
    size: a.w, thinning: nib.thinning, smoothing: nib.smoothing, streamline: nib.streamline,
    simulatePressure: sm.sim, easing: (t) => t, last: true,
    start: { cap: true, taper: 0 }, end: { cap: true, taper: nib.taper ? a.w * nib.taper : 0 },
  });
  return [{ path: outlineToPath(outline), fill: a.c, alpha: a.o ?? 1, grain: a.k === 'pencil', layer: 'ink' }];
}

const KAPPA = 0.5522847498;

// Shapes that are just a line / arrow (shift snaps their angle instead of making them square)
export const LINEAR_SHAPES = new Set(['line', 'arrow', 'doubleArrow']);
// Shapes that are drawn as open strokes (a fill makes no sense for them)
export const OPEN_SHAPES = new Set(['line', 'arrow', 'doubleArrow', 'check', 'xmark', 'plus', 'brace']);

// Regular polygon / star points on the unit circle, normalised later to fill the whole box
function ngon(n, rot = -Math.PI / 2, inner = 0) {
  const pts = [];
  const m = inner ? n * 2 : n;
  for (let i = 0; i < m; i++) {
    const r = inner && i % 2 ? inner : 1;
    const t = rot + (i * Math.PI * 2) / m;
    pts.push([Math.cos(t) * r, Math.sin(t) * r]);
  }
  return pts;
}
const UNIT = {
  pentagon: ngon(5),
  hexagon: ngon(6, 0),
  star: ngon(5, -Math.PI / 2, 0.382),
};
for (const k of Object.keys(UNIT)) {
  const pts = UNIT[k];
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0]));
  const y0 = Math.min(...pts.map((q) => q[1])), y1 = Math.max(...pts.map((q) => q[1]));
  UNIT[k] = pts.map((q) => [(q[0] - x0) / (x1 - x0), (q[1] - y0) / (y1 - y0)]);
}

function arrowHead(x, y, ux, uy, len, color) {
  const hw = len * 0.5, bx = x - ux * len, by = y - uy * len;
  return {
    fill: color, alpha: 1, layer: 'ink',
    path: [['M', x, y], ['L', bx - uy * hw, by + ux * hw], ['L', bx + uy * hw, by - ux * hw], ['Z']],
  };
}

function shapeDrawables(a) {
  const [x1, y1] = a.p1, [x2, y2] = a.p2;
  const stroke = { stroke: a.c, lw: a.w, cap: 'round', join: 'round', dash: a.d ? [a.w * 3.2, a.w * 2.6] : null, alpha: 1, layer: 'ink' };
  const fill = a.f && !OPEN_SHAPES.has(a.kind) ? { fill: a.c, alpha: 0.2, layer: 'ink' } : null;
  const out = [];
  const closed = (path) => { if (fill) out.push({ ...fill, path }); out.push({ ...stroke, path }); };
  const open = (path) => out.push({ ...stroke, path });
  const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2);
  const w = xb - xa, h = yb - ya, cx = (xa + xb) / 2, cy = (ya + yb) / 2;
  const X = (u) => xa + u * w, Y = (v) => ya + v * h;     // unit box -> real box
  const poly = (pts) => [...pts.map((q, i) => [i ? 'L' : 'M', X(q[0]), Y(q[1])]), ['Z']];
  switch (a.kind) {
    case 'line':
      open([['M', x1, y1], ['L', x2, y2]]);
      break;
    case 'arrow': case 'doubleArrow': {
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const both = a.kind === 'doubleArrow';
      const hl = Math.min(both ? len * 0.4 : len * 0.7, Math.max(11, a.w * 4.6));
      const s = both ? hl * 0.75 : 0;
      open([['M', x1 + ux * s, y1 + uy * s], ['L', x2 - ux * hl * 0.75, y2 - uy * hl * 0.75]]);
      out.push(arrowHead(x2, y2, ux, uy, hl, a.c));
      if (both) out.push(arrowHead(x1, y1, -ux, -uy, hl, a.c));
      break;
    }
    case 'rect':
      closed([['M', xa, ya], ['L', xb, ya], ['L', xb, yb], ['L', xa, yb], ['Z']]);
      break;
    case 'roundRect': {
      const r = Math.min(w, h) * 0.2, k = r * (1 - KAPPA);
      closed([
        ['M', xa + r, ya], ['L', xb - r, ya], ['C', xb - k, ya, xb, ya + k, xb, ya + r],
        ['L', xb, yb - r], ['C', xb, yb - k, xb - k, yb, xb - r, yb],
        ['L', xa + r, yb], ['C', xa + k, yb, xa, yb - k, xa, yb - r],
        ['L', xa, ya + r], ['C', xa, ya + k, xa + k, ya, xa + r, ya], ['Z'],
      ]);
      break;
    }
    case 'triangle':
      closed([['M', cx, ya], ['L', xb, yb], ['L', xa, yb], ['Z']]);
      break;
    case 'rtriangle':
      closed([['M', xa, ya], ['L', xa, yb], ['L', xb, yb], ['Z']]);
      break;
    case 'diamond':
      closed([['M', cx, ya], ['L', xb, cy], ['L', cx, yb], ['L', xa, cy], ['Z']]);
      break;
    case 'parallelogram': {
      const o = w * 0.25;
      closed([['M', xa + o, ya], ['L', xb, ya], ['L', xb - o, yb], ['L', xa, yb], ['Z']]);
      break;
    }
    case 'pentagon': case 'hexagon': case 'star':
      closed(poly(UNIT[a.kind]));
      break;
    case 'ellipse': {
      const rx = w / 2, ry = h / 2, kx = KAPPA * rx, ky = KAPPA * ry;
      closed([
        ['M', cx + rx, cy],
        ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
        ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
        ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
        ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
        ['Z'],
      ]);
      break;
    }
    case 'heart':
      closed([
        ['M', X(0.5), Y(0.96)],
        ['C', X(0.16), Y(0.68), X(0), Y(0.48), X(0), Y(0.29)],
        ['C', X(0), Y(0.11), X(0.13), Y(0), X(0.27), Y(0)],
        ['C', X(0.39), Y(0), X(0.47), Y(0.07), X(0.5), Y(0.18)],
        ['C', X(0.53), Y(0.07), X(0.61), Y(0), X(0.73), Y(0)],
        ['C', X(0.87), Y(0), X(1), Y(0.11), X(1), Y(0.29)],
        ['C', X(1), Y(0.48), X(0.84), Y(0.68), X(0.5), Y(0.96)],
        ['Z'],
      ]);
      break;
    case 'bubble': {
      const r = Math.min(w, h) * 0.14, bh = h * 0.8, k = r * (1 - KAPPA);
      const yb2 = ya + bh;
      closed([
        ['M', xa + r, ya], ['L', xb - r, ya], ['C', xb - k, ya, xb, ya + k, xb, ya + r],
        ['L', xb, yb2 - r], ['C', xb, yb2 - k, xb - k, yb2, xb - r, yb2],
        ['L', X(0.42), yb2], ['L', X(0.16), yb], ['L', X(0.22), yb2],
        ['L', xa + r, yb2], ['C', xa + k, yb2, xa, yb2 - k, xa, yb2 - r],
        ['L', xa, ya + r], ['C', xa, ya + k, xa + k, ya, xa + r, ya], ['Z'],
      ]);
      break;
    }
    case 'check':
      open([['M', X(0.06), Y(0.55)], ['L', X(0.36), Y(0.88)], ['L', X(0.96), Y(0.1)]]);
      break;
    case 'xmark':
      open([['M', X(0.08), Y(0.08)], ['L', X(0.92), Y(0.92)], ['M', X(0.92), Y(0.08)], ['L', X(0.08), Y(0.92)]]);
      break;
    case 'plus':
      open([['M', cx, ya], ['L', cx, yb], ['M', xa, cy], ['L', xb, cy]]);
      break;
    case 'brace':
      open([
        ['M', xb, ya], ['C', X(0.55), ya, X(0.5), Y(0.07), X(0.5), Y(0.2)],
        ['L', X(0.5), Y(0.38)], ['C', X(0.5), Y(0.46), X(0.42), cy, xa, cy],
        ['C', X(0.42), cy, X(0.5), Y(0.54), X(0.5), Y(0.62)],
        ['L', X(0.5), Y(0.8)], ['C', X(0.5), Y(0.93), X(0.55), yb, xb, yb],
      ]);
      break;
  }
  return out;
}

function textDrawables(a) {
  const m = measureText(a);
  return [{ text: { lines: m.lines, widths: m.widths, x: a.x, y: a.y, size: a.size, color: a.c, w: m.w, h: m.h, b: !!a.b, i: !!a.i, u: !!a.u }, alpha: 1, layer: 'ink' }];
}

const dcache = new WeakMap();
export function annDrawables(a, fresh = false) {
  if (!fresh) { const c = dcache.get(a); if (c) return c; }
  const d = a.t === 'stroke' ? strokeDrawables(a) : a.t === 'shape' ? shapeDrawables(a) : textDrawables(a);
  if (!fresh) dcache.set(a, d);
  return d;
}

// ---------------------------------------------------------------------------
// Painting on a canvas context (context transform = page units)
// ---------------------------------------------------------------------------
const grainTiles = new Map();
function grainTile(color) {
  let t = grainTiles.get(color);
  if (t) return t;
  const S = 96;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const id = g.createImageData(S, S);
  const h = color.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), gg = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  for (let i = 0; i < S * S; i++) {
    const hole = Math.random() < 0.2;
    id.data[i * 4] = r; id.data[i * 4 + 1] = gg; id.data[i * 4 + 2] = b;
    id.data[i * 4 + 3] = hole ? 70 + Math.random() * 60 : 190 + Math.random() * 65;
  }
  g.putImageData(id, 0, 0);
  grainTiles.set(color, c);
  return c;
}

export function paintDrawable(ctx, d, k = 1) {
  ctx.save();
  ctx.globalAlpha = d.alpha ?? 1;
  if (d.text) {
    const t = d.text;
    ctx.font = fontCss(t, t.size);
    ctx.fillStyle = t.color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    t.lines.forEach((ln, i) => {
      if (!ln) return;
      const base = t.y + BASELINE * t.size + i * t.size * LINE_H;
      ctx.fillText(ln, t.x, base);
      if (t.u) ctx.fillRect(t.x, base + UL_OFFSET * t.size, ctx.measureText(ln).width, Math.max(0.5, UL_THICK * t.size));
    });
    ctx.restore();
    return;
  }
  const p = d.p2d || (d.p2d = toPath2D(d.path));
  if (d.fill) {
    if (d.grain) {
      const pat = ctx.createPattern(grainTile(d.fill), 'repeat');
      if (pat && pat.setTransform) pat.setTransform(new DOMMatrix().scale(1 / k));
      ctx.fillStyle = pat || d.fill;
    } else ctx.fillStyle = d.fill;
    ctx.fill(p);
  }
  if (d.stroke) {
    ctx.strokeStyle = d.stroke;
    ctx.lineWidth = d.lw;
    ctx.lineCap = d.cap || 'round';
    ctx.lineJoin = d.join || 'round';
    ctx.setLineDash(d.dash || []);
    ctx.stroke(p);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Bounding boxes, hit testing, transforms
// ---------------------------------------------------------------------------
const bcache = new WeakMap();
// Bounding box of an annotation without using the cache (for strokes / shapes that are still being drawn)
export function annBBoxFresh(a) {
  if (a.t === 'stroke') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of a.p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    const pad = a.w * (a.k === 'highlighter' ? 0.75 : 0.6) + 1;
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  }
  if (a.t === 'shape') {
    const pad = a.w * 0.6 + 1 + (a.kind === 'arrow' || a.kind === 'doubleArrow' ? Math.max(11, a.w * 4.6) * 0.5 : 0);
    return [Math.min(a.p1[0], a.p2[0]) - pad, Math.min(a.p1[1], a.p2[1]) - pad, Math.max(a.p1[0], a.p2[0]) + pad, Math.max(a.p1[1], a.p2[1]) + pad];
  }
  const m = measureText(a);
  return [a.x - 2, a.y - 1, a.x + m.w + 2, a.y + m.h + 1];
}
export function annBBox(a) {
  const c = bcache.get(a);
  if (c) return c;
  const b = annBBoxFresh(a);
  bcache.set(a, b);
  return b;
}

export function unionBBox(list) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of list) { const b = annBBox(a); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
  return [x0, y0, x1, y1];
}

export function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/** Flatten a drawable path into polylines. Returns [{ pts, closed }] */
function flattenPath(ops) {
  const out = [];
  let cur = null, last = null;
  const push = (x, y) => { cur.pts.push([x, y]); last = [x, y]; };
  for (const o of ops) {
    switch (o[0]) {
      case 'M': cur = { pts: [], closed: false }; out.push(cur); push(o[1], o[2]); break;
      case 'L': push(o[1], o[2]); break;
      case 'Q': {
        const [x0, y0] = last;
        for (let i = 1; i <= 10; i++) {
          const t = i / 10, u = 1 - t;
          push(u * u * x0 + 2 * u * t * o[1] + t * t * o[3], u * u * y0 + 2 * u * t * o[2] + t * t * o[4]);
        }
        break;
      }
      case 'C': {
        const [x0, y0] = last;
        for (let i = 1; i <= 14; i++) {
          const t = i / 14, u = 1 - t;
          push(u * u * u * x0 + 3 * u * u * t * o[1] + 3 * u * t * t * o[3] + t * t * t * o[5],
               u * u * u * y0 + 3 * u * u * t * o[2] + 3 * u * t * t * o[4] + t * t * t * o[6]);
        }
        break;
      }
      case 'Z': if (cur) cur.closed = true; break;
    }
  }
  return out;
}

function inPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function shapeHit(a, x, y, tol) {
  const r = tol + a.w / 2, r2 = r * r;
  for (const d of annDrawables(a)) {
    const subs = d.flat || (d.flat = flattenPath(d.path));
    for (const s of subs) {
      const p = s.pts, n = p.length;
      const segs = s.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const q = p[(i + 1) % n];
        if (segDist2(x, y, p[i][0], p[i][1], q[0], q[1]) <= r2) return true;
      }
      if (d.fill && s.closed && n > 2 && inPolygon(x, y, p)) return true;
    }
  }
  return false;
}

export function hitTest(a, x, y, tol) {
  const b = annBBox(a);
  if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) return false;
  if (a.t === 'text') return true;
  if (a.t === 'shape') return shapeHit(a, x, y, tol);
  const r = tol + a.w / 2, r2 = r * r, p = a.p;
  if (p.length === 1) return (p[0][0] - x) ** 2 + (p[0][1] - y) ** 2 <= r2;
  for (let i = 0; i < p.length - 1; i++) {
    if (segDist2(x, y, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]) <= r2) return true;
  }
  return false;
}

/** Cut a freehand stroke where the eraser circle touches it. Returns null if untouched. */
export function splitStroke(a, x, y, r) {
  const b = annBBox(a);
  if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return null;
  const p = a.p, n = p.length, r2 = r * r;
  const bad = new Array(n).fill(false), cut = new Array(Math.max(0, n - 1)).fill(false);
  let touched = false;
  for (let i = 0; i < n; i++) {
    const dx = p[i][0] - x, dy = p[i][1] - y;
    if (dx * dx + dy * dy <= r2) { bad[i] = true; touched = true; }
  }
  for (let i = 0; i < n - 1; i++) {
    if (!bad[i] && !bad[i + 1] && segDist2(x, y, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]) <= r2) { cut[i] = true; touched = true; }
  }
  if (!touched) return null;
  const pieces = [];
  let cur = [];
  const flush = () => { if (cur.length >= 2) pieces.push(cur); cur = []; };
  for (let i = 0; i < n; i++) {
    if (bad[i]) { flush(); continue; }
    cur.push(p[i]);
    if (i < n - 1 && (cut[i] || bad[i + 1])) flush();
  }
  flush();
  return pieces.map((pts) => ({ ...a, p: pts.map((q) => q.slice()) }));
}

/** Returns a copy of annotation `a` with every point mapped through f(x,y)->[x',y'] and sizes scaled by s. */
export function mapAnn(a, f, s = 1) {
  const b = { ...a };
  if (a.t === 'stroke') {
    b.p = a.p.map((q) => { const m = f(q[0], q[1]); return [m[0], m[1], q[2]]; });
    b.w = a.w * s;
  } else if (a.t === 'shape') {
    b.p1 = f(a.p1[0], a.p1[1]); b.p2 = f(a.p2[0], a.p2[1]); b.w = a.w * s;
  } else {
    const m = f(a.x, a.y); b.x = m[0]; b.y = m[1]; b.size = a.size * s;
  }
  return b;
}

// ---------------------------------------------------------------------------
// Small affine-matrix helpers: [a b c d e f] maps (x,y) -> (a x + c y + e, b x + d y + f)
// ---------------------------------------------------------------------------
export const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function mInvert(m) {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
/** result = A ∘ B (apply B first, then A) */
export function mMul(A, B) {
  return [
    A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
  ];
}
