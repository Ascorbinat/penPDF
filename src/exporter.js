// Converts annotations <-> the data stored in the PDF.
//   buildPayload(): annotations -> { pages: { [index]: [{ id, bbox, prims, data, contents }] } }  (sent to main process)
//   loadAnnotations(): JSON strings found in the PDF -> annotations in the store
import { annDrawables, mapAnn, mApply, mInvert, mMul, isWinAnsi, measureText, fontCss, FONT, LINE_H, BASELINE, UL_OFFSET, UL_THICK } from './geom.js';

const r2 = (n) => Math.round(n * 100) / 100;
const CAP = { butt: 0, round: 1, square: 2 };
const JOIN = { miter: 0, round: 1, bevel: 2 };

// ---------------------------------------------------------------------------
// JSON (de)serialisation of a single annotation, in PDF user space
// ---------------------------------------------------------------------------
function serialize(a, f) {
  switch (a.t) {
    case 'stroke': {
      const p = [];
      for (const q of a.p) { const m = f(q[0], q[1]); p.push(r2(m[0]), r2(m[1]), Math.round(q[2] * 100) / 100); }
      return { t: 's', k: a.k, c: a.c, w: a.w, o: a.o, m: a.sim ? 1 : 0, p };
    }
    case 'shape': {
      const m1 = f(a.p1[0], a.p1[1]), m2 = f(a.p2[0], a.p2[1]);
      return { t: 'h', kind: a.kind, c: a.c, w: a.w, f: a.f ? 1 : 0, d: a.d ? 1 : 0, a: [r2(m1[0]), r2(m1[1]), r2(m2[0]), r2(m2[1])] };
    }
    default: {
      const m = f(a.x, a.y);
      const o = { t: 'x', c: a.c, size: a.size, a: [r2(m[0]), r2(m[1])], s: a.s };
      if (a.b) o.b = 1;
      if (a.i) o.i = 1;
      if (a.u) o.u = 1;
      return o;
    }
  }
}

function deserialize(j, f) {
  switch (j.t) {
    case 's': {
      const p = [];
      for (let i = 0; i + 2 < j.p.length; i += 3) { const m = f(j.p[i], j.p[i + 1]); p.push([m[0], m[1], j.p[i + 2]]); }
      return { t: 'stroke', k: j.k, c: j.c, w: j.w, o: j.o ?? 1, sim: !!j.m, p };
    }
    case 'h': {
      const m1 = f(j.a[0], j.a[1]), m2 = f(j.a[2], j.a[3]);
      return { t: 'shape', kind: j.kind, c: j.c, w: j.w, f: !!j.f, d: !!j.d, p1: m1, p2: m2 };
    }
    case 'x': {
      const m = f(j.a[0], j.a[1]);
      return { t: 'text', c: j.c, size: j.size, x: m[0], y: m[1], s: j.s, b: !!j.b, i: !!j.i, u: !!j.u };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Drawables -> PDF primitives
// ---------------------------------------------------------------------------
const n3 = (v) => String(+v.toFixed(3));

function pathToPdf(ops, P, bb) {
  let s = '';
  let cur = null;
  const pt = (x, y) => { const q = P(x, y); bb.add(q[0], q[1]); return q; };
  for (const o of ops) {
    switch (o[0]) {
      case 'M': { const q = pt(o[1], o[2]); s += `${n3(q[0])} ${n3(q[1])} m `; cur = q; break; }
      case 'L': { const q = pt(o[1], o[2]); s += `${n3(q[0])} ${n3(q[1])} l `; cur = q; break; }
      case 'Q': {
        const c = pt(o[1], o[2]), e = pt(o[3], o[4]);
        const c1 = [cur[0] + (2 / 3) * (c[0] - cur[0]), cur[1] + (2 / 3) * (c[1] - cur[1])];
        const c2 = [e[0] + (2 / 3) * (c[0] - e[0]), e[1] + (2 / 3) * (c[1] - e[1])];
        s += `${n3(c1[0])} ${n3(c1[1])} ${n3(c2[0])} ${n3(c2[1])} ${n3(e[0])} ${n3(e[1])} c `;
        cur = e; break;
      }
      case 'C': {
        const a = pt(o[1], o[2]), b = pt(o[3], o[4]), e = pt(o[5], o[6]);
        s += `${n3(a[0])} ${n3(a[1])} ${n3(b[0])} ${n3(b[1])} ${n3(e[0])} ${n3(e[1])} c `;
        cur = e; break;
      }
      case 'Z': s += 'h '; break;
    }
  }
  return s.trim();
}

class BBox {
  constructor() { this.x0 = Infinity; this.y0 = Infinity; this.x1 = -Infinity; this.y1 = -Infinity; }
  add(x, y) { if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x; if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y; }
  get ok() { return this.x1 >= this.x0 && this.y1 >= this.y0; }
}

function textToPrims(d, P, V2P, bb) {
  const t = d.text;
  const prims = [];
  const corners = [[t.x, t.y], [t.x + t.w, t.y], [t.x, t.y + t.h], [t.x + t.w, t.y + t.h]];
  for (const c of corners) { const q = P(c[0], c[1]); bb.add(q[0], q[1]); }
  const all = t.lines.join('\n');
  const underline = (ln, i, w) => {
    const base = t.y + BASELINE * t.size + i * t.size * LINE_H;
    const y0 = base + UL_OFFSET * t.size, th = Math.max(0.5, UL_THICK * t.size);
    const ops = pathToPdf([['M', t.x, y0], ['L', t.x + w, y0], ['L', t.x + w, y0 + th], ['L', t.x, y0 + th], ['Z']], P, bb);
    prims.push({ k: 'path', ops, fill: t.color, stroke: null, lw: 0, cap: 1, join: 1, dash: null, alpha: d.alpha ?? 1, blend: null });
  };
  if (isWinAnsi(all)) {
    t.lines.forEach((ln, i) => {
      if (!ln) return;
      const base = t.y + BASELINE * t.size + i * t.size * LINE_H;
      prims.push({ k: 'text', str: ln, size: t.size, color: t.color, alpha: d.alpha ?? 1, bold: !!t.b, italic: !!t.i, m: mMul(V2P, [1, 0, 0, -1, t.x, base]) });
      if (t.u) underline(ln, i, t.widths[i]);
    });
  } else {
    // contains characters outside WinAnsi (Greek, maths symbols, ...): embed as a hi-res image
    const S = 4;
    const c = document.createElement('canvas');
    c.width = Math.ceil((t.w + 4) * S); c.height = Math.ceil((t.h + 2) * S);
    const g = c.getContext('2d');
    g.scale(S, S);
    g.font = fontCss(t, t.size); g.fillStyle = t.color; g.textBaseline = 'alphabetic';
    t.lines.forEach((ln, i) => {
      if (!ln) return;
      const base = BASELINE * t.size + i * t.size * LINE_H + 1;
      g.fillText(ln, 2, base);
      if (t.u) g.fillRect(2, base + UL_OFFSET * t.size, t.widths[i], Math.max(0.5, UL_THICK * t.size));
    });
    const w = c.width / S, h = c.height / S;
    prims.push({ k: 'img', png: c.toDataURL('image/png').split(',')[1], m: mMul(V2P, [w, 0, 0, -h, t.x - 2, t.y - 1 + h]) });
    bb.add(...P(t.x - 2, t.y - 1)); bb.add(...P(t.x + w, t.y - 1 + h));
  }
  return prims;
}

function buildAnn(a, P, V2P) {
  const bb = new BBox();
  const prims = [];
  let maxLw = 0;
  for (const d of annDrawables(a)) {
    if (d.text) { prims.push(...textToPrims(d, P, V2P, bb)); continue; }
    const ops = pathToPdf(d.path, P, bb);
    if (!ops) continue;
    if (d.stroke) maxLw = Math.max(maxLw, d.lw || 0);
    prims.push({
      k: 'path', ops, fill: d.fill || null, stroke: d.stroke || null, lw: d.lw || 0,
      cap: CAP[d.cap] ?? 1, join: JOIN[d.join] ?? 1, dash: d.dash || null, alpha: d.alpha ?? 1,
      blend: d.blend === 'multiply' ? 'Multiply' : null,
    });
  }
  if (!prims.length || !bb.ok) return null;
  const pad = maxLw * 0.75 + 1.5;
  const f = (x, y) => P(x, y);
  return {
    id: a.id,
    bbox: [bb.x0 - pad, bb.y0 - pad, bb.x1 + pad, bb.y1 + pad].map((v) => +v.toFixed(3)),
    prims,
    data: JSON.stringify(serialize(a, f)),
    contents: a.t === 'text' ? a.s : undefined,
  };
}

export async function buildPayload(store, viewer) {
  const pages = {};
  for (const [pi, m] of store.pages) {
    if (!m.size) continue;
    const pv = viewer.pages[pi];
    if (!pv) continue;
    const vp = pv.pdfPage.getViewport({ scale: 1 });
    const V2P = mInvert(vp.transform);
    const P = (x, y) => mApply(V2P, x, y);
    const list = [];
    for (const a of [...m.values()].sort((p, q) => p.z - q.z)) {
      const out = buildAnn(a, P, V2P);
      if (out) list.push(out);
    }
    if (list.length) pages[pi] = list;
  }
  return { pages };
}

export function loadAnnotations(store, viewer, annots) {
  let n = 0;
  for (const [piStr, list] of Object.entries(annots || {})) {
    const pi = Number(piStr);
    const pv = viewer.pages[pi];
    if (!pv) continue;
    const vp = pv.pdfPage.getViewport({ scale: 1 });
    const f = (x, y) => vp.convertToViewportPoint(x, y);
    for (const json of list) {
      try {
        const a = deserialize(JSON.parse(json), f);
        if (a) { store.load(pi, a); n++; }
      } catch (e) { console.warn('skipping unreadable annotation', e); }
    }
  }
  return n;
}

export { mapAnn, measureText };
