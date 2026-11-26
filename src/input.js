// Pointer input: pen / mouse draw, fingers scroll + pinch-zoom (or draw, if "touch draws" is on).
// Includes palm rejection: touches are ignored while a pen is near the screen or when the
// contact area is palm-sized.
const DRAW_TOOLS = new Set(['pen', 'fountain', 'pencil', 'highlighter', 'eraser', 'shape']);

export class Input {
  constructor({ scroller, viewer, ink, getSettings, touchDraws }) {
    this.scroller = scroller;
    this.v = viewer;
    this.ink = ink;
    this.S = getSettings;
    this.touchDraws = touchDraws || (() => false);
    this.ptrs = new Map();
    this.pinch = null;
    this.drawId = null;
    this.penUntil = 0;
    this.inertia = 0;
    this.lastPointerType = 'mouse';
    this.onPointerType = () => {};
  }

  attach() {
    const s = this.scroller;
    s.addEventListener('pointerdown', (e) => this.down(e));
    s.addEventListener('pointermove', (e) => this.move(e));
    s.addEventListener('pointerup', (e) => this.up(e, false));
    s.addEventListener('pointercancel', (e) => this.up(e, true));
    s.addEventListener('pointerleave', (e) => { if (!this.ptrs.size && e.pointerType !== 'touch') this.ink.hoverAt(null); });
    s.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    s.addEventListener('contextmenu', (e) => e.preventDefault());
    s.addEventListener('dragstart', (e) => e.preventDefault());
    s.addEventListener('lostpointercapture', (e) => { if (this.ptrs.has(e.pointerId)) this.up(e, true); });
  }

  // ------------------------------------------------------------------ down
  down(e) {
    if (e.target.closest && e.target.closest('.text-editor')) return;
    this.stopInertia();
    this.ink.commitText();
    const now = performance.now();
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();
    if (e.pointerType === 'pen') this.penUntil = now + 1500;
    if (e.pointerType !== this.lastPointerType) { this.lastPointerType = e.pointerType; this.onPointerType(e.pointerType); }
    const rec = {
      id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY,
      t0: now, role: null, moved: false, samples: [{ t: now, x: e.clientX, y: e.clientY }],
    };
    this.ptrs.set(rec.id, rec);
    e.preventDefault();
    try { this.scroller.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (rec.type === 'touch') return this.touchDown(rec, e, now);
    if (rec.type === 'mouse' && e.button === 1) { rec.role = 'pan'; return; }
    if (rec.type === 'mouse' && e.button !== 0) { rec.role = 'ignore'; return; }
    if (this.S().tool === 'hand') { rec.role = 'pan'; return; }
    if (!this.beginInk(rec, e)) rec.role = 'ignore';
  }

  beginInk(rec, e) {
    const pv = this.v.pageAtPoint(e.clientX, e.clientY);
    if (!pv) return false;
    const override = rec.type === 'pen' && ((e.buttons & 32) || (e.buttons & 2)) ? 'eraser' : null;
    const ok = this.ink.down(pv, {
      type: rec.type, points: [{ x: e.clientX, y: e.clientY, p: e.pressure }], shift: e.shiftKey, override,
    });
    if (ok) { rec.role = 'draw'; this.drawId = rec.id; return true; }
    return false;
  }

  touchDown(rec, e, now) {
    if (now < this.penUntil || Math.max(e.width || 0, e.height || 0) > 72) { rec.role = 'ignore'; return; }
    if (this.pinch) { rec.role = 'ignore'; return; }
    const active = [...this.ptrs.values()].filter((r) => r.type === 'touch' && r.role !== 'ignore');
    if (active.length >= 2) {
      for (const r of active) {
        if (r.role === 'draw') { this.ink.cancel(); this.drawId = null; }
        r.role = 'pinch';
      }
      this.startPinch(active[0], active[1]);
      return;
    }
    const S = this.S();
    const wantInk = (this.touchDraws() && DRAW_TOOLS.has(S.tool)) || S.tool === 'select';
    if (wantInk && this.beginInk(rec, e)) return;
    rec.role = 'pan';
  }

  // ------------------------------------------------------------------ move
  move(e) {
    const now = performance.now();
    if (e.pointerType === 'pen') this.penUntil = now + 1500;
    const rec = this.ptrs.get(e.pointerId);
    if (!rec) {
      if (e.pointerType !== 'touch') {
        if (e.pointerType !== this.lastPointerType) { this.lastPointerType = e.pointerType; this.onPointerType(e.pointerType); }
        const pv = this.v.pageAtPoint(e.clientX, e.clientY);
        this.ink.hoverAt(pv, e.clientX, e.clientY);
      }
      return;
    }
    if (rec.role === 'ignore') return;
    if (!rec.moved && Math.hypot(e.clientX - rec.sx, e.clientY - rec.sy) > 7) rec.moved = true;

    if (rec.role === 'draw') {
      const co = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      const list = co.length ? co : [e];
      this.ink.move({ points: list.map((c) => ({ x: c.clientX, y: c.clientY, p: c.pressure })), shift: e.shiftKey });
    } else if (rec.role === 'pan') {
      const dx = e.clientX - rec.x, dy = e.clientY - rec.y;
      this.scroller.scrollLeft -= dx;
      this.scroller.scrollTop -= dy;
      rec.samples.push({ t: now, x: e.clientX, y: e.clientY });
      if (rec.samples.length > 8) rec.samples.shift();
    } else if (rec.role === 'pinch') {
      rec.x = e.clientX; rec.y = e.clientY;
      this.updatePinch();
      return;
    }
    rec.x = e.clientX; rec.y = e.clientY;
  }

  // -------------------------------------------------------------------- up
  up(e, cancelled) {
    const rec = this.ptrs.get(e.pointerId);
    if (!rec) return;
    this.ptrs.delete(rec.id);
    try { this.scroller.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const now = performance.now();
    switch (rec.role) {
      case 'draw':
        this.drawId = null;
        if (cancelled) this.ink.cancel();
        else this.ink.up({ points: [{ x: e.clientX, y: e.clientY, p: e.pressure }] });
        break;
      case 'pan':
        if (!cancelled && !rec.moved && now - rec.t0 < 450) {
          const pv = this.v.pageAtPoint(rec.x, rec.y);
          this.ink.tap(pv, rec.x, rec.y);
        } else if (!cancelled) this.startInertia(rec, now);
        break;
      case 'pinch': this.endPinch(rec); break;
    }
  }

  // ----------------------------------------------------------------- pinch
  startPinch(a, b) {
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    this.pinch = { a, b, d, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  }
  updatePinch() {
    const p = this.pinch;
    if (!p) return;
    const { a, b } = p;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    this.scroller.scrollLeft -= cx - p.cx;
    this.scroller.scrollTop -= cy - p.cy;
    this.v.setZoom(this.v.z * (d / p.d), { x: cx, y: cy });
    p.d = d; p.cx = cx; p.cy = cy;
  }
  endPinch(rec) {
    const p = this.pinch;
    this.pinch = null;
    if (!p) return;
    const other = rec === p.a ? p.b : p.a;
    if (this.ptrs.has(other.id)) { other.role = 'pan'; other.moved = true; other.samples = []; }
  }

  // --------------------------------------------------------------- inertia
  startInertia(rec, now) {
    const s = rec.samples.filter((q) => now - q.t < 110);
    if (s.length < 2) return;
    const f = s[0], l = s[s.length - 1], dt = l.t - f.t;
    if (dt < 8) return;
    let vx = (l.x - f.x) / dt, vy = (l.y - f.y) / dt; // px per ms
    if (Math.hypot(vx, vy) < 0.25) return;
    let last = now;
    const step = (t) => {
      const dtt = Math.min(48, t - last); last = t;
      this.scroller.scrollLeft -= vx * dtt;
      this.scroller.scrollTop -= vy * dtt;
      const k = Math.pow(0.0025, dtt / 1000); // decay
      vx *= k; vy *= k;
      this.inertia = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
    };
    this.inertia = requestAnimationFrame(step);
  }
  stopInertia() { if (this.inertia) { cancelAnimationFrame(this.inertia); this.inertia = 0; } }

  // ----------------------------------------------------------------- wheel
  wheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
      this.v.setZoom(this.v.z * f, { x: e.clientX, y: e.clientY });
    }
  }
}
