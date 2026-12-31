// PDF viewer: continuous scrolling, zoom, lazy page rendering (pdf.js) and page thumbnails.
import * as pdfjs from '/vendor/pdfjs/pdf.mjs';

const BASE = new URL('/vendor/pdfjs/', location.href).href;
pdfjs.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.mjs';

export const PAD = 22;       // padding around the page column
export const GAP = 14;       // gap between pages
export const MIN_Z = 0.2;
export const MAX_Z = 6;
const NAMES = ['hl', 'ink', 'live']; // annotation canvases, bottom → top
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Viewer {
  constructor(scroller, pagesEl) {
    this.scroller = scroller;
    this.pagesEl = pagesEl;
    this.doc = null;
    this.pages = [];
    this.prefix = [0];
    this.z = 1;
    this.fit = 'width';
    this.current = 0;
    this.alive = new Set();
    this.queue = [];
    this.running = 0;
    this.thumbObserver = null;
    // callbacks (assigned by the app)
    this.onPaint = () => {};
    this.onPage = () => {};
    this.onZoom = () => {};
    this.onResizeAnn = () => {};

    this._raf = 0;
    scroller.addEventListener('scroll', () => this._scheduleScroll(), { passive: true });
    this.ro = new ResizeObserver(() => this._onResize());
    this.ro.observe(scroller);
    this.pagesEl.style.setProperty('--z', this.z);
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------
  /** view = { z, fit, page } keeps zoom / fit mode and jumps to a page after loading (used after page changes). */
  async load(bytes, onProgress, view = null) {
    await this.close();
    const task = pdfjs.getDocument({
      data: bytes, cMapUrl: BASE + 'cmaps/', cMapPacked: true, standardFontDataUrl: BASE + 'standard_fonts/',
      wasmUrl: BASE + 'wasm/', iccUrl: BASE + 'iccs/', isEvalSupported: false, enableXfa: false,
    });
    const doc = await task.promise;
    this.doc = doc;
    const n = doc.numPages;
    const pages = new Array(n);
    const CH = 40;
    for (let s = 0; s < n; s += CH) {
      const idx = Array.from({ length: Math.min(CH, n - s) }, (_, i) => s + i);
      const got = await Promise.all(idx.map((i) => doc.getPage(i + 1)));
      got.forEach((p, j) => {
        const vp = p.getViewport({ scale: 1 });
        pages[idx[j]] = this._makePage(idx[j], p, vp.width, vp.height);
      });
      if (onProgress) onProgress(Math.min(n, s + CH), n);
    }
    this.pages = pages;
    this.prefix = [0];
    for (const pv of pages) this.prefix.push(this.prefix[this.prefix.length - 1] + pv.h);
    const frag = document.createDocumentFragment();
    pages.forEach((pv) => frag.appendChild(pv.el));
    this.pagesEl.replaceChildren(frag);
    this.current = view && view.page != null ? Math.max(0, Math.min(n - 1, view.page)) : 0;
    this.scroller.scrollTop = 0;
    this.scroller.scrollLeft = 0;
    if (view) {
      this.fit = view.fit || null;
      // "fit width" is re-computed for the current window (never beyond the 175% a freshly opened PDF starts at, unless it was already wider)
      this.z = view.fit === 'width' ? Math.min(this.fitWidthZoom(), Math.max(view.z || 0, 1.75))
        : view.fit === 'page' ? this.fitPageZoom() : clamp(view.z || 1, MIN_Z, MAX_Z);
    } else {
      this.fit = 'width';
      this.z = Math.min(this.fitWidthZoom(), 1.75);
    }
    this.pagesEl.style.setProperty('--z', this.z);
    this.onZoom(this.z);
    const exact = !!view && view.page != null && Number.isFinite(view.y);   // a remembered position (see getView)
    if (exact) this.setView(view);
    else if (view && view.page != null) this.goToPage(this.current);
    this.updateVisible();
    if (!exact || this.fit) this.centerHorizontally();
    this.current = this._indexAt(this.scroller.scrollTop + this.scroller.clientHeight * 0.4);
    this.onPage(this.current, n);
    return n;
  }

  /** Remove everything (the tab is being closed). */
  async destroy() {
    this.ro.disconnect();
    clearTimeout(this._zt);
    await this.close();
  }

  async close() {
    for (const pv of this.pages) this._release(pv);
    this.queue = [];
    this.alive.clear();
    if (this.thumbObserver) { this.thumbObserver.disconnect(); this.thumbObserver = null; }
    this.pagesEl.replaceChildren();
    this.pages = [];
    this.prefix = [0];
    if (this.doc) { try { await this.doc.destroy(); } catch { /* ignore */ } this.doc = null; }
  }

  _makePage(index, pdfPage, w, h) {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.i = index;
    el.style.setProperty('--pw', w + 'px');
    el.style.setProperty('--ph', h + 'px');
    return { index, pdfPage, w, h, el, pdfCanvas: null, hl: null, ink: null, live: null, alive: false, pdfRatio: 0, task: null, token: 0, annSig: '' };
  }

  get count() { return this.pages.length; }

  // -------------------------------------------------------------------------
  // Layout maths
  // -------------------------------------------------------------------------
  topOf(i) { return PAD + this.prefix[i] * this.z + i * GAP; }
  contentHeight() { const n = this.pages.length; return n ? this.topOf(n - 1) + this.pages[n - 1].h * this.z + PAD : 0; }

  _indexAt(y) {
    const n = this.pages.length;
    if (!n) return 0;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.topOf(m) <= y) lo = m; else hi = m - 1;
    }
    return lo;
  }

  pageAtPoint(clientX, clientY) {
    if (!this.pages.length) return null;
    const r = this.scroller.getBoundingClientRect();
    const y = this.scroller.scrollTop + clientY - r.top;
    const i = this._indexAt(y);
    for (const k of [i, i + 1, i - 1]) {
      const pv = this.pages[k];
      if (!pv) continue;
      const b = pv.el.getBoundingClientRect();
      if (clientX >= b.left && clientX <= b.right && clientY >= b.top && clientY <= b.bottom) return pv;
    }
    return null;
  }

  fitWidthZoom() {
    const pv = this.pages[this.current] || this.pages[0];
    if (!pv) return 1;
    return clamp((this.scroller.clientWidth - 2 * PAD) / pv.w, MIN_Z, MAX_Z);
  }
  fitPageZoom() {
    const pv = this.pages[this.current] || this.pages[0];
    if (!pv) return 1;
    return clamp(Math.min((this.scroller.clientWidth - 2 * PAD) / pv.w, (this.scroller.clientHeight - 2 * PAD) / pv.h), MIN_Z, MAX_Z);
  }

  // -------------------------------------------------------------------------
  // Zoom / navigation
  // -------------------------------------------------------------------------
  /** Zoom to z, keeping the point under (anchor.x, anchor.y) (client coords) fixed. */
  setZoom(z, anchor, keepFit = false) {
    z = clamp(z, MIN_Z, MAX_Z);
    if (Math.abs(z - this.z) < 1e-4) return;
    if (!keepFit) this.fit = null;
    const old = this.z;
    let ref = null, ux = 0, uy = 0;
    if (anchor && this.pages.length) {
      const sr = this.scroller.getBoundingClientRect();
      ref = this.pages[this._indexAt(this.scroller.scrollTop + anchor.y - sr.top)];
      const r = ref.el.getBoundingClientRect();
      ux = (anchor.x - r.left) / old;
      uy = (anchor.y - r.top) / old;
    } else if (this.pages.length) {
      // anchor on the centre of the view
      const sr = this.scroller.getBoundingClientRect();
      const ax = sr.left + sr.width / 2, ay = sr.top + sr.height / 2;
      ref = this.pages[this._indexAt(this.scroller.scrollTop + sr.height / 2)];
      const r = ref.el.getBoundingClientRect();
      ux = (ax - r.left) / old; uy = (ay - r.top) / old;
      anchor = { x: ax, y: ay };
    }
    this.z = z;
    this.pagesEl.style.setProperty('--z', z);
    if (ref) {
      const r2 = ref.el.getBoundingClientRect();
      this.scroller.scrollLeft += (r2.left + ux * z) - anchor.x;
      this.scroller.scrollTop += (r2.top + uy * z) - anchor.y;
    }
    this.onZoom(z);
    this.updateVisible({ render: false });
    clearTimeout(this._zt);
    this._zt = setTimeout(() => this.refresh(), 130);
  }

  zoomBy(f, anchor) { this.setZoom(this.z * f, anchor); }

  fitWidth() { this.fit = 'width'; this.setZoom(this.fitWidthZoom(), null, true); this.fit = 'width'; this.centerHorizontally(); }
  fitPage() {
    this.fit = 'page';
    this.setZoom(this.fitPageZoom(), null, true);
    this.fit = 'page';
    this.goToPage(this.current);
    this.centerHorizontally();
  }

  /** If the page column is wider than the view (e.g. mixed landscape pages), centre the current page. */
  centerHorizontally() {
    const pv = this.pages[this.current];
    if (!pv) return;
    const el = this.scroller;
    if (el.scrollWidth <= el.clientWidth + 1) { el.scrollLeft = 0; return; }
    el.scrollLeft = pv.el.offsetLeft + pv.el.offsetWidth / 2 - el.clientWidth / 2;
  }

  goToPage(i, smooth = false) {
    i = clamp(i, 0, this.pages.length - 1);
    this.scroller.scrollTo({ top: Math.max(0, this.topOf(i) - PAD * 0.5), behavior: smooth ? 'smooth' : 'auto' });
  }

  /**
   * The position the view is at, in a form that survives a restart: the page at the top edge of the view, how far
   * below that page's top edge (y) and right of its left edge (x) the view's top-left corner is - in PDF points, so it
   * does not depend on the zoom - plus the zoom and the fit mode.
   */
  getView() {
    if (!this.pages.length) return null;
    const st = this.scroller.scrollTop;
    const i = this._indexAt(st + PAD * 0.5);
    const pv = this.pages[i];
    const r = (v, k) => Math.round(v * k) / k;
    return {
      page: i, y: r((st + PAD * 0.5 - this.topOf(i)) / this.z, 100), x: r((this.scroller.scrollLeft - pv.el.offsetLeft) / this.z, 100),
      z: r(this.z, 10000), fit: this.fit || null,
    };
  }

  /** Scroll to a position from getView() (the zoom has to be set already). */
  setView(v) {
    const n = this.pages.length;
    if (!n || !v || !Number.isFinite(v.page)) return;
    const i = clamp(Math.floor(v.page), 0, n - 1);
    const pv = this.pages[i];
    const y = Number.isFinite(v.y) ? clamp(v.y, -GAP, pv.h) : 0;
    this.scroller.scrollTop = Math.max(0, this.topOf(i) + y * this.z - PAD * 0.5);
    if (!this.fit && Number.isFinite(v.x)) this.scroller.scrollLeft = Math.max(0, pv.el.offsetLeft + v.x * this.z);
  }

  /** Scroll to a position on a page. `top` is the distance from the top of the page in PDF points (optional). */
  goToDest(i, top = null, smooth = false) {
    const pv = this.pages[i];
    if (!pv) return;
    let y = this.topOf(i);
    if (top != null && Number.isFinite(top) && pv.pdfPage.rotate === 0) y += Math.max(0, Math.min(pv.h, top)) * this.z;
    this.scroller.scrollTo({ top: Math.max(0, y - PAD * 0.5), behavior: smooth ? 'smooth' : 'auto' });
  }

  // -------------------------------------------------------------------------
  // Bookmarks (the PDF outline)
  // -------------------------------------------------------------------------
  /**
   * The PDF's bookmarks as a tree: [{ title, page, top, url, bold, italic, items: [...] }].
   * `page` is a 0-based page index (null when the target does not exist), `top` the distance from the top of that page in points.
   */
  async getBookmarks() {
    const doc = this.doc;
    if (!doc) return [];
    let raw = null;
    try { raw = await doc.getOutline(); } catch { return []; }
    if (!raw || !raw.length) return [];
    let budget = 5000;
    const jobs = [];
    const resolve = async (dest, node) => {
      try {
        let d = dest;
        if (typeof d === 'string') d = await doc.getDestination(d);
        if (!Array.isArray(d) || !d.length) return;
        const first = d[0];
        let idx = null;
        if (Number.isInteger(first)) idx = first;
        else if (first && typeof first === 'object') idx = await doc.getPageIndex(first);
        if (!(idx >= 0 && idx < doc.numPages)) return;
        node.page = idx;
        const kind = d[1] && d[1].name;
        const t = kind === 'XYZ' ? d[3] : kind === 'FitH' || kind === 'FitBH' ? d[2] : kind === 'FitR' ? d[5] : null;
        if (typeof t === 'number' && Number.isFinite(t)) {
          const pg = await doc.getPage(idx + 1);
          const v = pg.view; // [x0, y0, x1, y1] in user space; the top edge of the page is v[3]
          if (pg.rotate === 0 && v) node.top = Math.max(0, v[3] - t);
        }
      } catch { /* the target page no longer exists */ }
    };
    const conv = (list) => {
      const out = [];
      for (const o of list || []) {
        if (budget-- <= 0) break;
        const node = {
          title: String(o.title || '').replace(/\s+/g, ' ').trim() || '(untitled)',
          page: null, top: null, bold: !!o.bold, italic: !!o.italic,
          url: o.url && /^https?:/i.test(o.url) ? o.url : null, items: [],
        };
        jobs.push(resolve(o.dest, node));
        node.items = conv(o.items);
        out.push(node);
      }
      return out;
    };
    const tree = conv(raw);
    await Promise.all(jobs);
    return tree;
  }

  _onResize() {
    if (!this.pages.length || !this.scroller.clientWidth) return;
    if (this.fit === 'width') { this.setZoom(this.fitWidthZoom(), null, true); this.fit = 'width'; this.centerHorizontally(); }
    else if (this.fit === 'page') { this.setZoom(this.fitPageZoom(), null, true); this.fit = 'page'; this.centerHorizontally(); }
    this.updateVisible();
  }

  // -------------------------------------------------------------------------
  // Visibility + rendering
  // -------------------------------------------------------------------------
  _scheduleScroll() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.updateVisible(); });
  }

  updateVisible({ render = true } = {}) {
    const n = this.pages.length;
    if (!n) return;
    const st = this.scroller.scrollTop, vh = this.scroller.clientHeight;
    const first = this._indexAt(st - vh * 0.3), last = this._indexAt(st + vh * 1.3);
    for (let i = Math.max(0, first - 1); i <= Math.min(n - 1, last + 1); i++) this._ensure(this.pages[i], render);
    for (const pv of [...this.alive]) if (pv.index < first - 2 || pv.index > last + 2) this._release(pv);
    // "current" page = page under the middle of the view (or the one most visible)
    const mid = this._indexAt(st + vh * 0.4);
    if (mid !== this.current) { this.current = mid; this.onPage(mid, n); }
  }

  refresh() {
    for (const pv of this.alive) { this._syncAnn(pv); this._queueRender(pv); }
    this.updateVisible();
  }

  _annSize(pv) {
    const dpr = window.devicePixelRatio || 1;
    let r = this.z * dpr;
    const a = pv.w * pv.h * r * r, MAX = 12e6;
    if (a > MAX) r *= Math.sqrt(MAX / a);
    return { cw: Math.max(1, Math.round(pv.w * r)), ch: Math.max(1, Math.round(pv.h * r)) };
  }

  makeAnnCanvas(pv, name) {
    if (pv[name]) return pv[name];
    const { cw, ch } = this._annSize(pv);
    const c = document.createElement('canvas');
    c.className = 'ann ' + name;
    c.width = cw; c.height = ch;
    let ref = null;
    for (const n of NAMES.slice(NAMES.indexOf(name) + 1)) if (pv[n]) { ref = pv[n]; break; }
    pv.el.insertBefore(c, ref);
    pv[name] = c;
    return c;
  }

  dropAnnCanvas(pv, name) {
    const c = pv[name];
    if (!c) return;
    c.width = 0; c.remove(); pv[name] = null;
  }

  _syncAnn(pv) {
    const { cw, ch } = this._annSize(pv);
    const sig = cw + 'x' + ch;
    if (pv.annSig === sig && pv.ink) return false;
    pv.annSig = sig;
    for (const n of NAMES) { const c = pv[n]; if (c && (c.width !== cw || c.height !== ch)) { c.width = cw; c.height = ch; } }
    this.onPaint(pv);
    return true;
  }

  _ensure(pv, render) {
    if (!pv.alive) { pv.alive = true; this.alive.add(pv); }
    if (!pv.ink) this.makeAnnCanvas(pv, 'ink');
    if (render || !pv.annSig) this._syncAnn(pv);
    if (render) this._queueRender(pv);
  }

  _release(pv) {
    if (!pv.alive && !pv.pdfCanvas) return;
    pv.alive = false;
    this.alive.delete(pv);
    pv.token++;
    if (pv.task) { try { pv.task.cancel(); } catch { /* ignore */ } pv.task = null; }
    if (pv.pdfCanvas) { pv.pdfCanvas.width = 0; pv.pdfCanvas.remove(); pv.pdfCanvas = null; }
    for (const n of NAMES) this.dropAnnCanvas(pv, n);
    pv.pdfRatio = 0; pv.annSig = '';
    const k = this.queue.indexOf(pv);
    if (k >= 0) this.queue.splice(k, 1);
  }

  _wantedRatio(pv) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let r = this.z * dpr;
    const a = pv.w * pv.h * r * r, MAX = 22e6;
    if (a > MAX) r *= Math.sqrt(MAX / a);
    return Math.round(r * 1000) / 1000;
  }

  _queueRender(pv) {
    if (!pv.alive) return;
    if (Math.abs(pv.pdfRatio - this._wantedRatio(pv)) < 0.002 && pv.pdfCanvas) return;
    if (!this.queue.includes(pv)) this.queue.push(pv);
    this._pump();
  }

  _pump() {
    while (this.running < 2 && this.queue.length) {
      const mid = this.scroller.scrollTop + this.scroller.clientHeight / 2;
      let bi = 0, bd = Infinity;
      this.queue.forEach((pv, i) => {
        const c = this.topOf(pv.index) + (pv.h * this.z) / 2;
        const d = Math.abs(c - mid);
        if (d < bd) { bd = d; bi = i; }
      });
      const pv = this.queue.splice(bi, 1)[0];
      this.running++;
      this._renderPdf(pv).catch((e) => console.warn('render failed', e)).finally(() => { this.running--; this._pump(); });
    }
  }

  async _renderPdf(pv) {
    if (!pv.alive) return;
    const ratio = this._wantedRatio(pv);
    if (pv.task) { try { pv.task.cancel(); } catch { /* ignore */ } }
    const token = ++pv.token;
    const canvas = document.createElement('canvas');
    const vp = pv.pdfPage.getViewport({ scale: ratio });
    canvas.width = Math.max(1, Math.ceil(vp.width));
    canvas.height = Math.max(1, Math.ceil(vp.height));
    canvas.className = 'pdf';
    const task = pv.pdfPage.render({
      canvasContext: canvas.getContext('2d', { alpha: false }), viewport: vp,
      annotationMode: pdfjs.AnnotationMode.ENABLE, background: 'rgb(255,255,255)',
    });
    pv.task = task;
    try { await task.promise; } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      throw e;
    }
    if (token !== pv.token || !pv.alive) { canvas.width = 0; return; }
    pv.task = null;
    const old = pv.pdfCanvas;
    pv.el.insertBefore(canvas, pv.el.firstChild);
    pv.pdfCanvas = canvas;
    pv.pdfRatio = ratio;
    if (old) { old.width = 0; old.remove(); }
  }

  // -------------------------------------------------------------------------
  // Thumbnails
  // -------------------------------------------------------------------------
  buildThumbs(container, onClick, onContext = null) {
    container.replaceChildren();
    if (this.thumbObserver) this.thumbObserver.disconnect();
    this.thumbs = [];
    const W = 150;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const todo = [];
    let busy = false;
    const pump = async () => {
      if (busy) return;
      busy = true;
      while (todo.length) {
        const t = todo.shift();
        if (!t.el.isConnected || t.done) continue;
        try {
          const pv = this.pages[t.i];
          if (!pv) continue;
          const vp = pv.pdfPage.getViewport({ scale: (W * dpr) / pv.w });
          const c = document.createElement('canvas');
          c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          await pv.pdfPage.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, background: 'rgb(255,255,255)' }).promise;
          t.box.replaceChildren(c);
          t.done = true;
        } catch { /* page may be gone */ }
      }
      busy = false;
    };
    this.thumbObserver = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { const t = this.thumbs[+en.target.dataset.i]; if (t && !t.done && !todo.includes(t)) todo.push(t); }
      pump();
    }, { root: container.parentElement || container, rootMargin: '300px' });
    this.pages.forEach((pv, i) => {
      const el = document.createElement('div');
      el.className = 'thumb'; el.dataset.i = i;
      const box = document.createElement('div');
      box.className = 'tbox';
      box.style.aspectRatio = `${pv.w} / ${pv.h}`;
      const lab = document.createElement('span');
      lab.textContent = i + 1;
      el.append(box, lab);
      el.addEventListener('click', () => onClick(i));
      if (onContext) el.addEventListener('contextmenu', (e) => { e.preventDefault(); onContext(i, e); });
      container.appendChild(el);
      this.thumbs.push({ i, el, box, done: false });
      this.thumbObserver.observe(el);
    });
  }

  markThumb(i) {
    if (!this.thumbs) return;
    this.thumbs.forEach((t) => t.el.classList.toggle('on', t.i === i));
    const t = this.thumbs[i];
    if (t && t.el.offsetParent) t.el.scrollIntoView({ block: 'nearest' });
  }
}
