// Annotation store (with undo/redo) and the ink controller that turns pointer input into annotations.
import {
  annDrawables, annBBox, annBBoxFresh, unionBBox, hitTest, splitStroke, mapAnn, paintDrawable, measureText, LINEAR_SHAPES,
} from './geom.js';

// ===========================================================================
// Store
// ===========================================================================
export class Store {
  constructor() { this.subs = new Set(); this.reset(); }

  reset() {
    this.pages = new Map();       // pageIndex -> Map(id -> annotation)
    this.undoStack = []; this.redoStack = [];
    this.nid = 1; this.nz = 1; this.eid = 0; this.cur = 0; this.savedCur = 0;
    this._emit({ type: 'reset' });
  }

  newId() { return 'a' + (this.nid++).toString(36); }
  nextZ() { return this.nz++; }
  page(pi) { let m = this.pages.get(pi); if (!m) { m = new Map(); this.pages.set(pi, m); } return m; }
  sorted(pi) { const m = this.pages.get(pi); return m ? [...m.values()].sort((a, b) => a.z - b.z) : []; }
  count() { let n = 0; for (const m of this.pages.values()) n += m.size; return n; }

  get dirty() { return this.cur !== this.savedCur; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  markSaved() { this.savedCur = this.cur; this._emit({ type: 'history' }); }

  _emit(ev) { for (const f of this.subs) f(ev); }

  _applyOp(op, forward) {
    const from = forward ? op.before : op.after;
    const to = forward ? op.after : op.before;
    const m = this.page(op.pi);
    if (from) m.delete(from.id);
    if (to) m.set(to.id, to);
  }
  _apply(ops, forward) {
    const touched = new Set();
    const seq = forward ? ops : [...ops].reverse();
    for (const op of seq) { this._applyOp(op, forward); touched.add(op.pi); }
    return touched;
  }
  _push(ops) {
    const e = { id: ++this.eid, ops };
    this.undoStack.push(e);
    this.redoStack.length = 0;
    this.cur = e.id;
    if (this.undoStack.length > 1500) this.undoStack.shift();
  }

  /** Apply ops and record them for undo. op = {pi, before, after} (either may be null). */
  commit(ops) {
    if (!ops.length) return;
    const t = this._apply(ops, true);
    this._push(ops);
    this._emit({ type: 'change', pages: t });
    this._emit({ type: 'history' });
  }
  /** Record ops that were already applied directly to the maps. */
  record(ops) {
    if (!ops.length) return;
    this._push(ops);
    this._emit({ type: 'change', pages: new Set(ops.map((o) => o.pi)) });
    this._emit({ type: 'history' });
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return false;
    const t = this._apply(e.ops, false);
    this.redoStack.push(e);
    this.cur = this.undoStack.length ? this.undoStack[this.undoStack.length - 1].id : 0;
    this._emit({ type: 'change', pages: t }); this._emit({ type: 'history' });
    return true;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return false;
    const t = this._apply(e.ops, true);
    this.undoStack.push(e);
    this.cur = e.id;
    this._emit({ type: 'change', pages: t }); this._emit({ type: 'history' });
    return true;
  }
  // ---- page structure changes (the history entries themselves are applied by the app) ----
  topUndo() { return this.undoStack[this.undoStack.length - 1] || null; }
  topRedo() { return this.redoStack[this.redoStack.length - 1] || null; }
  /** Move the newest undo entry to the redo stack without applying it (used for page entries). */
  moveBack() {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    this.cur = this.undoStack.length ? this.undoStack[this.undoStack.length - 1].id : 0;
    this._emit({ type: 'history' });
    return e;
  }
  moveForward() {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    this.cur = e.id;
    this._emit({ type: 'history' });
    return e;
  }
  /** Record a page insertion / removal in the history. */
  pushPageEntry(page) { this._push([]); this.undoStack[this.undoStack.length - 1].page = page; this._emit({ type: 'history' }); }
  /** A page was inserted at `at`: later pages move down. Optionally gives the new page annotations. */
  insertPage(at, anns = []) {
    const np = new Map();
    for (const [pi, m] of this.pages) np.set(pi >= at ? pi + 1 : pi, m);
    this.pages = np;
    if (anns.length) this.pages.set(at, new Map(anns.map((a) => [a.id, a])));
  }
  /** Page `at` was removed. Returns the annotations that were on it. */
  removePage(at) {
    const gone = this.pages.get(at);
    const np = new Map();
    for (const [pi, m] of this.pages) { if (pi === at) continue; np.set(pi > at ? pi - 1 : pi, m); }
    this.pages = np;
    return gone ? [...gone.values()] : [];
  }
  /** Used while loading a file: add without history. */
  load(pi, ann) { ann.id = this.newId(); ann.z = this.nextZ(); this.page(pi).set(ann.id, ann); }
}

// ===========================================================================
// Ink controller
// ===========================================================================
const HANDLE_X = (b) => [b[0], (b[0] + b[2]) / 2, b[2], b[2], b[2], (b[0] + b[2]) / 2, b[0], b[0]];
const HANDLE_Y = (b) => [b[1], b[1], b[1], (b[1] + b[3]) / 2, b[3], b[3], b[3], (b[1] + b[3]) / 2];

export class Ink {
  constructor(viewer, store) {
    this.v = viewer;
    this.s = store;
    this.tool = 'pen';
    this.cfg = {};
    this.sel = null;       // { pi, ids:Set }
    this.act = null;       // active interaction
    this.hover = null;     // { pv, x, y }
    this.skip = null;      // Set of annotation ids hidden from the base layer (being dragged / edited)
    this.editor = null;
    this.onSelection = () => {};
    this.onFmtChange = () => {};
    this.keepEditor = false;
    this._dbl = null;
    store.subs.add((ev) => this._onStore(ev));
    viewer.onPaint = (pv) => this.paint(pv);
  }

  get busy() { return !!this.act; }
  get editing() { return !!this.editor; }

  reset() {
    this.cancel();
    this.commitText();
    this.sel = null; this.hover = null; this.skip = null;
    this.onSelection();
  }

  setTool(t) {
    this.commitText();
    if (this.act) this.cancel();
    if (t !== 'select') this.clearSelection();
    const prev = this.hover; this.hover = null;
    this.tool = t;
    if (prev) this._drawLive(prev.pv);
  }

  _onStore(ev) {
    if (ev.type !== 'change') return;
    for (const pi of ev.pages) { const pv = this.v.pages[pi]; if (pv && pv.alive) this.paint(pv); }
    if (this.sel) {
      const m = this.s.page(this.sel.pi);
      for (const id of [...this.sel.ids]) if (!m.has(id)) this.sel.ids.delete(id);
      if (!this.sel.ids.size) this.sel = null;
      this.onSelection();
    }
  }

  // -------------------------------------------------------------------------
  // Painting
  // -------------------------------------------------------------------------
  paint(pv) {
    if (!pv.ink) return;
    const list = this.s.sorted(pv.index).filter((a) => !(this.skip && this.skip.has(a.id)));
    const needHl = list.some((a) => a.t === 'stroke' && a.k === 'highlighter');
    if (needHl) this.v.makeAnnCanvas(pv, 'hl'); else this.v.dropAnnCanvas(pv, 'hl');
    const draw = (canvas, layer) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const kx = canvas.width / pv.w, ky = canvas.height / pv.h;
      ctx.setTransform(kx, 0, 0, ky, 0, 0);
      for (const a of list) for (const d of annDrawables(a)) if ((d.layer || 'ink') === layer) paintDrawable(ctx, d, kx);
    };
    draw(pv.hl, 'hl');
    draw(pv.ink, 'ink');
    this._drawLive(pv);
  }

  _queuePaint(pv) {
    if (this._pq) return;
    this._pq = requestAnimationFrame(() => { this._pq = 0; this.paint(pv); });
  }

  _selBox() {
    if (!this.sel) return null;
    const m = this.s.page(this.sel.pi);
    const list = [...this.sel.ids].map((id) => m.get(id)).filter(Boolean);
    return list.length ? unionBBox(list) : null;
  }

  _drawLive(pv) {
    if (!pv) return;
    const a = this.act, z = this.v.z;
    const mine = !!(a && a.pv === pv);
    let previews = null, box = null, rect = null, ring = null, blend = '';
    if (mine) {
      if (a.kind === 'stroke' || a.kind === 'shape') { previews = [a.ann]; if (a.ann.k === 'highlighter') blend = 'multiply'; }
      else if (a.kind === 'move' || a.kind === 'scale') { previews = a.preview || []; box = a.box; }
      else if (a.kind === 'marquee') rect = [a.x0, a.y0, a.x1, a.y1];
    } else if (this.sel && this.sel.pi === pv.index) box = this._selBox();
    if (this.hover && this.hover.pv === pv && (this.tool === 'eraser' || (mine && a.kind === 'erase'))) ring = this.hover;
    if (!previews && !box && !rect && !ring) { this.v.dropAnnCanvas(pv, 'live'); return; }
    if (!pv.alive) return;

    const c = this.v.makeAnnCanvas(pv, 'live');
    const ctx = c.getContext('2d');
    const kx = c.width / pv.w, ky = c.height / pv.h;
    // While writing / drawing a shape, only the area around the stroke changes. At high zoom the canvas is
    // many megapixels, and clearing + recompositing all of it on every pointer move made writing laggy,
    // so just the union of the previous and the new bounding box is cleared and redrawn.
    const hot = !!previews && !box && !rect && !ring && mine && (a.kind === 'stroke' || a.kind === 'shape');
    let clipped = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (hot) {
      const nb = annBBoxFresh(a.ann), grow = a.ann.w * 2 + 3;
      const cur = [nb[0] - grow, nb[1] - grow, nb[2] + grow, nb[3] + grow];
      const prev = Array.isArray(c._live) ? c._live : null;   // what the previous frame covered (page units)
      c._live = cur;
      if (prev) {
        const rx = Math.max(0, Math.floor(Math.min(prev[0], cur[0]) * kx) - 2), ry = Math.max(0, Math.floor(Math.min(prev[1], cur[1]) * ky) - 2);
        const rw = Math.min(c.width, Math.ceil(Math.max(prev[2], cur[2]) * kx) + 2) - rx, rh = Math.min(c.height, Math.ceil(Math.max(prev[3], cur[3]) * ky) + 2) - ry;
        ctx.save();
        ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
        ctx.clearRect(rx, ry, rw, rh);
        clipped = true;
      } else ctx.clearRect(0, 0, c.width, c.height);
    } else {
      c._live = 'all';
      ctx.clearRect(0, 0, c.width, c.height);
    }
    ctx.setTransform(kx, 0, 0, ky, 0, 0);
    c.style.mixBlendMode = blend;

    if (previews) for (const p of previews) for (const d of annDrawables(p, true)) paintDrawable(ctx, d, kx);
    if (rect) {
      ctx.save();
      ctx.fillStyle = 'rgba(79,140,255,.12)'; ctx.strokeStyle = '#4f8cff'; ctx.lineWidth = 1.2 / z;
      ctx.setLineDash([5 / z, 4 / z]);
      const x = Math.min(rect[0], rect[2]), y = Math.min(rect[1], rect[3]), w = Math.abs(rect[2] - rect[0]), h = Math.abs(rect[3] - rect[1]);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }
    if (box) this._drawSelectionBox(ctx, box, z);
    if (ring) {
      const r = this.cfg.eraser.w / 2;
      ctx.save();
      ctx.beginPath(); ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fill();
      ctx.lineWidth = 1.6 / z; ctx.strokeStyle = 'rgba(20,20,20,.75)'; ctx.stroke();
      ctx.lineWidth = 0.8 / z; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
      ctx.restore();
    }
    if (clipped) ctx.restore();
  }

  _drawSelectionBox(ctx, b, z) {
    ctx.save();
    ctx.lineWidth = 1.4 / z; ctx.strokeStyle = '#4f8cff';
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    ctx.setLineDash([]);
    const hx = HANDLE_X(b), hy = HANDLE_Y(b);
    const big = (b[2] - b[0]) * z > 24 && (b[3] - b[1]) * z > 24;
    for (let i = 0; i < 8; i++) {
      if (!big && i % 2) continue;
      ctx.beginPath(); ctx.arc(hx[i], hy[i], 6.5 / z, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.6 / z; ctx.stroke();
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Pointer interaction
  // -------------------------------------------------------------------------
  _pt(pv, cx, cy) {
    const r = pv.el.getBoundingClientRect(), z = this.v.z;
    return { x: (cx - r.left) / z, y: (cy - r.top) / z };
  }

  /** returns true when the ink layer takes over this pointer */
  down(pv, ev) {
    this.commitText();
    const tool = ev.override || this.tool;
    const p0 = ev.points[0];
    const { x, y } = this._pt(pv, p0.x, p0.y);
    const isPen = ev.type === 'pen';
    switch (tool) {
      case 'pen': case 'fountain': case 'pencil': case 'highlighter': {
        const c = this.cfg[tool];
        const ann = { t: 'stroke', k: tool, c: c.c, w: c.w, o: tool === 'highlighter' ? (c.o ?? 0.4) : 1, sim: !isPen, p: [[x, y, isPen ? (p0.p || 0.5) : 0.5]] };
        this.act = { kind: 'stroke', pv, ann, type: ev.type };
        this._drawLive(pv);
        return true;
      }
      case 'shape': {
        const c = this.cfg.shape;
        const ann = { t: 'shape', kind: c.kind, c: c.c, w: c.w, f: !!c.fill, d: !!c.dash, p1: [x, y], p2: [x, y] };
        this.act = { kind: 'shape', pv, ann, type: ev.type };
        return true;
      }
      case 'eraser': {
        this.hover = { pv, x, y };
        this.act = { kind: 'erase', pv, snap: new Map(this.s.page(pv.index)), lx: x, ly: y, type: ev.type };
        this._erase(this.act, x, y, x, y);
        this._drawLive(pv);
        return true;
      }
      case 'text':
        this.act = { kind: 'text', pv, x, y, cx: p0.x, cy: p0.y, moved: false, type: ev.type };
        return true;
      case 'select': return this._selDown(pv, x, y, ev);
    }
    return false;
  }

  move(ev) {
    const a = this.act;
    if (!a) return;
    const pv = a.pv;
    const r = pv.el.getBoundingClientRect(), z = this.v.z;
    for (const p of ev.points) {
      const x = (p.x - r.left) / z, y = (p.y - r.top) / z;
      switch (a.kind) {
        case 'stroke': {
          const last = a.ann.p[a.ann.p.length - 1];
          const minD = 0.45 / z;
          if ((x - last[0]) ** 2 + (y - last[1]) ** 2 >= minD * minD) a.ann.p.push([x, y, a.type === 'pen' ? (p.p || last[2]) : 0.5]);
          break;
        }
        case 'shape': this._shapeMove(a, x, y, ev.shift); break;
        case 'erase': this.hover = { pv, x, y }; this._erase(a, a.lx, a.ly, x, y); a.lx = x; a.ly = y; break;
        case 'text': if (Math.hypot(p.x - a.cx, p.y - a.cy) > 6) a.moved = true; break;
        case 'move': this._moveTo(a, x, y); break;
        case 'scale': this._scaleTo(a, x, y); break;
        case 'marquee': a.x1 = x; a.y1 = y; break;
      }
    }
    if (a.kind === 'erase') { this._queuePaint(pv); this._drawLive(pv); } else this._drawLive(pv);
  }

  up(ev) {
    const a = this.act;
    if (!a) return;
    const pv = a.pv, pi = pv.index;
    switch (a.kind) {
      case 'stroke': {
        this.act = null;
        const ann = { ...a.ann, id: this.s.newId(), z: this.s.nextZ() };
        this.s.commit([{ pi, before: null, after: ann }]);
        this._drawLive(pv);
        break;
      }
      case 'shape': {
        this.act = null;
        const ann = a.ann;
        if (Math.hypot(ann.p2[0] - ann.p1[0], ann.p2[1] - ann.p1[1]) >= 3) {
          this.s.commit([{ pi, before: null, after: { ...ann, id: this.s.newId(), z: this.s.nextZ() } }]);
        }
        this._drawLive(pv);
        break;
      }
      case 'erase': {
        this.act = null;
        const cur = this.s.page(pi);
        const ops = [];
        for (const [id, before] of a.snap) if (!cur.has(id)) ops.push({ pi, before, after: null });
        for (const [id, after] of cur) if (!a.snap.has(id)) ops.push({ pi, before: null, after });
        this.s.record(ops);
        this.paint(pv);
        break;
      }
      case 'text': {
        this.act = null;
        if (!a.moved) this._textAt(pv, a.x, a.y);
        break;
      }
      case 'move': case 'scale': this._finishTransform(a); break;
      case 'marquee': {
        this.act = null;
        const x0 = Math.min(a.x0, a.x1), x1 = Math.max(a.x0, a.x1), y0 = Math.min(a.y0, a.y1), y1 = Math.max(a.y0, a.y1);
        if (x1 - x0 > 2 || y1 - y0 > 2) {
          const ids = this.s.sorted(pi).filter((s) => { const b = annBBox(s); return b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0; }).map((s) => s.id);
          if (ids.length) this._select(pi, ids); else this.clearSelection();
        }
        this._drawLive(pv);
        break;
      }
      default: this.act = null;
    }
  }

  cancel() {
    const a = this.act;
    if (!a) return;
    this.act = null;
    if (a.kind === 'erase') this.s.pages.set(a.pv.index, a.snap);
    if (a.kind === 'move' || a.kind === 'scale') this.skip = null;
    this.paint(a.pv);
  }

  hoverAt(pv, cx, cy) {
    const prev = this.hover;
    if (!pv || this.tool !== 'eraser') {
      if (prev) { this.hover = null; this._drawLive(prev.pv); }
      return;
    }
    const { x, y } = this._pt(pv, cx, cy);
    this.hover = { pv, x, y };
    if (prev && prev.pv !== pv) this._drawLive(prev.pv);
    this._drawLive(pv);
  }

  /** a touch tap that was handled as a pan gesture */
  tap(pv, cx, cy) {
    if (this.tool === 'select') {
      if (!pv) { this.clearSelection(); return; }
      const { x, y } = this._pt(pv, cx, cy);
      const hit = this._hitAnn(pv.index, x, y, 14 / this.v.z);
      if (hit) this._select(pv.index, [hit.id]); else this.clearSelection();
    } else if (this.tool === 'text' && pv) {
      const { x, y } = this._pt(pv, cx, cy);
      this._textAt(pv, x, y);
    }
  }

  // -------------------------------------------------------------------------
  // Shapes
  // -------------------------------------------------------------------------
  _shapeMove(a, x, y, shift) {
    const ann = a.ann, [x1, y1] = ann.p1;
    let dx = x - x1, dy = y - y1;
    if (shift) {
      if (LINEAR_SHAPES.has(ann.kind)) {
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12), len = Math.hypot(dx, dy);
        dx = Math.cos(ang) * len; dy = Math.sin(ang) * len;
      } else {
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m;
      }
    }
    a.ann = { ...ann, p2: [x1 + dx, y1 + dy] };
  }

  // -------------------------------------------------------------------------
  // Eraser
  // -------------------------------------------------------------------------
  _erase(a, x0, y0, x1, y1) {
    const r = this.cfg.eraser.w / 2;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / (r * 0.5)));
    const m = this.s.page(a.pv.index);
    const pointMode = this.cfg.eraser.mode === 'point';
    for (let i = 1; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps, y = y0 + ((y1 - y0) * i) / steps;
      for (const ann of [...m.values()]) {
        if (pointMode && ann.t === 'stroke') {
          const pieces = splitStroke(ann, x, y, r + ann.w * 0.2);
          if (!pieces) continue;
          m.delete(ann.id);
          for (const pc of pieces) { pc.id = this.s.newId(); pc.z = ann.z; m.set(pc.id, pc); }
        } else if (hitTest(ann, x, y, r)) {
          m.delete(ann.id);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------
  _hitAnn(pi, x, y, tol) {
    const list = this.s.sorted(pi);
    for (let i = list.length - 1; i >= 0; i--) if (hitTest(list[i], x, y, tol)) return list[i];
    return null;
  }

  _select(pi, ids) {
    const prev = this.sel && this.sel.pi;
    this.sel = { pi, ids: new Set(ids) };
    if (prev !== undefined && prev !== null && prev !== pi) this._drawLive(this.v.pages[prev]);
    this._drawLive(this.v.pages[pi]);
    this.onSelection();
  }

  clearSelection() {
    if (!this.sel) return;
    const pv = this.v.pages[this.sel.pi];
    this.sel = null;
    this._drawLive(pv);
    this.onSelection();
  }

  selectAll() {
    const pv = this.v.pages[this.v.current];
    if (!pv) return;
    const ids = this.s.sorted(pv.index).map((a) => a.id);
    if (ids.length) this._select(pv.index, ids);
  }

  selected() {
    if (!this.sel) return [];
    const m = this.s.page(this.sel.pi);
    return [...this.sel.ids].map((id) => m.get(id)).filter(Boolean);
  }

  _handleAt(box, x, y, tol) {
    const hx = HANDLE_X(box), hy = HANDLE_Y(box);
    const big = (box[2] - box[0]) * this.v.z > 24 && (box[3] - box[1]) * this.v.z > 24;
    let best = -1, bd = tol;
    for (let i = 0; i < 8; i++) {
      if (!big && i % 2) continue;
      const d = Math.hypot(x - hx[i], y - hy[i]);
      if (d <= bd) { bd = d; best = i; }
    }
    return best;
  }

  _selDown(pv, x, y, ev) {
    const z = this.v.z, touch = ev.type === 'touch';
    const tolPx = touch ? 16 : 8;
    const pi = pv.index;
    const box = this.sel && this.sel.pi === pi ? this._selBox() : null;
    if (box) {
      const h = this._handleAt(box, x, y, (tolPx + 6) / z);
      if (h >= 0) { this._startTransform('scale', pv, x, y, h); return true; }
    }
    const hit = this._hitAnn(pi, x, y, tolPx / z);
    if (hit) {
      const now = performance.now();
      if (hit.t === 'text' && this._dbl && this._dbl.id === hit.id && now - this._dbl.t < 450) {
        this._dbl = null;
        this.act = { kind: 'noop', pv };
        this.openText(pv, hit.x, hit.y, hit);
        return true;
      }
      this._dbl = { id: hit.id, t: now };
      if (ev.shift && this.sel && this.sel.pi === pi) {
        const ids = new Set(this.sel.ids);
        if (ids.has(hit.id)) ids.delete(hit.id); else ids.add(hit.id);
        if (ids.size) this._select(pi, [...ids]); else this.clearSelection();
      } else if (!(this.sel && this.sel.pi === pi && this.sel.ids.has(hit.id))) this._select(pi, [hit.id]);
      this._startTransform('move', pv, x, y);
      return true;
    }
    if (box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) { this._startTransform('move', pv, x, y); return true; }
    if (touch) return false; // empty space: let the finger scroll
    if (!ev.shift) this.clearSelection();
    this.act = { kind: 'marquee', pv, x0: x, y0: y, x1: x, y1: y };
    return true;
  }

  _startTransform(kind, pv, x, y, handle = -1) {
    const m = this.s.page(pv.index);
    const orig = [...this.sel.ids].map((id) => m.get(id)).filter(Boolean);
    const box = unionBBox(orig);
    this.act = { kind, pv, sx: x, sy: y, orig, box0: box, box, handle, preview: orig, moved: false };
    this.skip = new Set(orig.map((o) => o.id));
    this.paint(pv);
  }

  _moveTo(a, x, y) {
    const dx = x - a.sx, dy = y - a.sy;
    if (!a.moved && Math.hypot(dx, dy) * this.v.z < 3) return;
    a.moved = true;
    const f = (px, py) => [px + dx, py + dy];
    a.preview = a.orig.map((o) => mapAnn(o, f, 1));
    a.box = [a.box0[0] + dx, a.box0[1] + dy, a.box0[2] + dx, a.box0[3] + dy];
  }

  _scaleTo(a, x, y) {
    const b = a.box0, hx = HANDLE_X(b), hy = HANDLE_Y(b), h = a.handle, o = (h + 4) % 8;
    const ax = hx[o], ay = hy[o];
    let sx = 1, sy = 1;
    if (h % 2 === 0) {
      const vx = hx[h] - ax, vy = hy[h] - ay, den = vx * vx + vy * vy;
      if (den > 1e-6) sx = sy = ((x - ax) * vx + (y - ay) * vy) / den;
    } else if (h === 1 || h === 5) {
      const d = hy[h] - ay; if (Math.abs(d) > 1e-6) sy = (y - ay) / d;
    } else {
      const d = hx[h] - ax; if (Math.abs(d) > 1e-6) sx = (x - ax) / d;
    }
    sx = Math.max(0.05, sx); sy = Math.max(0.05, sy);
    a.moved = true;
    const f = (px, py) => [ax + (px - ax) * sx, ay + (py - ay) * sy];
    const s = Math.sqrt(sx * sy);
    a.preview = a.orig.map((ann) => mapAnn(ann, f, s));
    const c1 = f(b[0], b[1]), c2 = f(b[2], b[3]);
    a.box = [Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]), Math.max(c1[0], c2[0]), Math.max(c1[1], c2[1])];
  }

  _finishTransform(a) {
    this.act = null;
    this.skip = null;
    const pi = a.pv.index;
    if (a.moved) {
      const ops = a.orig.map((o, i) => ({ pi, before: o, after: { ...a.preview[i], id: o.id, z: o.z } }));
      this.s.commit(ops);
    } else this.paint(a.pv);
  }

  deleteSelection() {
    const s = this.sel;
    if (!s) return false;
    const m = this.s.page(s.pi);
    const ops = [...s.ids].map((id) => ({ pi: s.pi, before: m.get(id), after: null })).filter((o) => o.before);
    this.sel = null;
    this.s.commit(ops);
    this.onSelection();
    return true;
  }

  duplicateSelection() {
    const s = this.sel;
    if (!s) return;
    const pi = s.pi, list = this.selected().sort((p, q) => p.z - q.z);
    const f = (x, y) => [x + 14, y + 14];
    const clones = list.map((a) => ({ ...mapAnn(a, f, 1), id: this.s.newId(), z: this.s.nextZ() }));
    this.s.commit(clones.map((after) => ({ pi, before: null, after })));
    this._select(pi, clones.map((c) => c.id));
  }

  setSelectionProp(key, val) {
    const s = this.sel;
    if (!s) return;
    const ops = [];
    for (const a of this.selected()) {
      let k = key;
      if (key === 'width') k = a.t === 'text' ? 'size' : 'w';
      if ((key === 'b' || key === 'i' || key === 'u') && a.t !== 'text') continue;
      if (a[k] === val) continue;
      ops.push({ pi: s.pi, before: a, after: { ...a, [k]: val } });
    }
    this.s.commit(ops);
  }

  /** Summary of the selection for the properties bar. */
  selectionInfo() {
    const list = this.selected();
    if (!list.length) return null;
    const first = list[0];
    const texts = list.filter((a) => a.t === 'text');
    return {
      n: list.length, c: first.c, w: first.t === 'text' ? first.size : first.w, text: texts.length === list.length, pi: this.sel.pi,
      hasText: texts.length > 0, b: texts.length > 0 && texts.every((a) => a.b), i: texts.length > 0 && texts.every((a) => a.i), u: texts.length > 0 && texts.every((a) => a.u),
    };
  }

  // -------------------------------------------------------------------------
  // Text
  // -------------------------------------------------------------------------
  _textAt(pv, x, y) {
    const hit = this._hitAnn(pv.index, x, y, 4 / this.v.z);
    if (hit && hit.t === 'text') this.openText(pv, hit.x, hit.y, hit);
    else this.openText(pv, x, y, null);
  }

  openText(pv, x, y, existing) {
    this.commitText();
    const cfg = this.cfg.text;
    const size = existing ? existing.size : cfg.size, color = existing ? existing.c : cfg.c;
    const fmt = existing ? { b: !!existing.b, i: !!existing.i, u: !!existing.u } : { b: !!cfg.b, i: !!cfg.i, u: !!cfg.u };
    const ta = document.createElement('textarea');
    ta.className = 'text-editor';
    ta.wrap = 'off'; ta.rows = 1; ta.spellcheck = false;
    ta.value = existing ? existing.s : '';
    ta.style.left = `calc(var(--z) * ${x}px)`;
    ta.style.top = `calc(var(--z) * ${y}px)`;
    ta.style.fontSize = `calc(var(--z) * ${size}px)`;
    ta.style.color = color;
    pv.el.appendChild(ta);
    const t0 = performance.now();
    this.editor = { ta, pv, x, y, existing, size, color, fmt };
    this._applyFmt();
    if (existing) { this.skip = new Set([existing.id]); this.paint(pv); }
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
    ta.addEventListener('blur', () => {
      if (performance.now() - t0 < 300 && this.editor && this.editor.ta === ta) { setTimeout(() => ta.focus(), 0); return; }
      // Clicking a toolbar button (Bold / Italic / ...) must not end the edit.
      if (this.editor && this.editor.ta === ta && !this.keepEditor) this.commitText();
    });
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.commitText(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        this.toggleEditorFmt(e.key.toLowerCase());
      }
    });
    ta.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.onSelection();
  }

  /** Called by toolbar buttons on pointerdown so the text box is not committed when it loses focus. */
  holdEditor() {
    if (!this.editor) return;
    this.keepEditor = true;
    clearTimeout(this._hold);
    this._hold = setTimeout(() => { this.keepEditor = false; }, 700);
  }
  releaseEditor() {
    clearTimeout(this._hold);
    this.keepEditor = false;
    if (this.editor) this.editor.ta.focus();
  }

  _applyFmt() {
    const ed = this.editor;
    if (!ed) return;
    ed.ta.style.fontWeight = ed.fmt.b ? '700' : '400';
    ed.ta.style.fontStyle = ed.fmt.i ? 'italic' : 'normal';
    ed.ta.style.textDecoration = ed.fmt.u ? 'underline' : 'none';
    ed.ta.style.textUnderlineOffset = '0.12em';
    ed.ta.style.textDecorationThickness = '0.07em';
  }

  /** Toggle bold / italic / underline of the text box being edited. Returns the new value (or null if not editing). */
  toggleEditorFmt(k) {
    const ed = this.editor;
    if (!ed) return null;
    ed.fmt[k] = !ed.fmt[k];
    if (!ed.existing) this.cfg.text[k] = ed.fmt[k];   // a new text box also sets the default for the next ones
    this._applyFmt();
    this.onFmtChange();
    return ed.fmt[k];
  }

  commitText() {
    const ed = this.editor;
    if (!ed) return;
    this.editor = null;
    const text = ed.ta.value.replace(/\s+$/, '');
    ed.ta.remove();
    this.skip = null;
    const pi = ed.pv.index;
    const f = ed.fmt;
    let changed = false;
    if (ed.existing) {
      const ex = ed.existing;
      const fmtChanged = !!ex.b !== f.b || !!ex.i !== f.i || !!ex.u !== f.u;
      if (!text.trim()) { this.s.commit([{ pi, before: ex, after: null }]); changed = true; }
      else if (text !== ex.s || fmtChanged) { this.s.commit([{ pi, before: ex, after: { ...ex, s: text, b: f.b, i: f.i, u: f.u } }]); changed = true; }
    } else if (text.trim()) {
      const a = { t: 'text', id: this.s.newId(), z: this.s.nextZ(), c: ed.color, size: ed.size, x: ed.x, y: ed.y, s: text, b: f.b, i: f.i, u: f.u };
      this.s.commit([{ pi, before: null, after: a }]);
      changed = true;
    }
    if (!changed) this.paint(ed.pv);
    this.onSelection();
  }
}

export { measureText };
