// PenPDF – UI, settings, tabs and document workflow
import { Viewer } from './viewer.js';
import { Store, Ink } from './ink.js';
import { Input } from './input.js';
import { buildPayload, loadAnnotations } from './exporter.js';
import { icons } from './icons.js';
import { annDrawables, paintDrawable, mapAnn } from './geom.js';

const $ = (id) => document.getElementById(id);
const api = window.api;
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const DEFAULTS = {
  tool: 'pen',
  touchDraws: null,   // null = automatic: finger draws until a pen is detected
  penSeen: false,
  sidebar: true,
  propsHidden: false,   // options bar (colours, width, …) retracted
  tipShown: false,
  newDoc: { orient: 'portrait', style: 'blank', size: 'a4', cw: 210, ch: 297 },
  tools: {
    pen: { c: '#111111', w: 2 },
    fountain: { c: '#16399e', w: 3.5 },
    pencil: { c: '#3b3b3b', w: 2.5 },
    highlighter: { c: '#ffe135', w: 16, o: 0.4 },
    eraser: { w: 18, mode: 'stroke' },
    shape: { kind: 'line', c: '#e5262a', w: 2.5, fill: false, dash: false },
    text: { c: '#111111', size: 16, b: false, i: false, u: false },
  },
};
const TOOL_IDS = ['hand', 'select', 'pen', 'fountain', 'pencil', 'highlighter', 'eraser', 'shape', 'text'];
function loadSettings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem('penpdf.settings') || 'null'); } catch { /* ignore */ }
  const out = { ...DEFAULTS, ...(s || {}), tools: {} };
  for (const k of Object.keys(DEFAULTS.tools)) out.tools[k] = { ...DEFAULTS.tools[k], ...((s && s.tools && s.tools[k]) || {}) };
  if (!TOOL_IDS.includes(out.tool)) out.tool = 'pen';
  return out;
}
const S = loadSettings();
let saveTimer = 0;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem('penpdf.settings', JSON.stringify(S)); } catch { /* ignore */ } }, 200); };

const PALETTE = ['#111111', '#555b66', '#1f5eff', '#00a3d9', '#10a050', '#f2a100', '#ff6a00', '#e5262a', '#d6249f', '#7b3ff2'];
const HL_PALETTE = ['#ffe135', '#9cf24a', '#ff9bd3', '#62e0ff', '#ffb04a', '#d2b0ff'];
const RANGE = { pen: [0.5, 12, 0.5], fountain: [1, 16, 0.5], pencil: [0.5, 12, 0.5], highlighter: [6, 48, 1], eraser: [6, 90, 1], shape: [0.5, 14, 0.5], text: [8, 96, 1] };
const SHAPES = [
  ['line', 'Line'], ['arrow', 'Arrow'], ['doubleArrow', 'Double arrow'], ['rect', 'Rectangle'], ['roundRect', 'Rounded rectangle'],
  ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['rtriangle', 'Right triangle'], ['diamond', 'Diamond'], ['parallelogram', 'Parallelogram'],
  ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['heart', 'Heart'], ['bubble', 'Speech bubble'],
  ['brace', 'Curly bracket'], ['check', 'Check mark'], ['xmark', 'Cross mark'], ['plus', 'Plus'],
];
const OPEN_KINDS = new Set(['line', 'arrow', 'doubleArrow', 'check', 'xmark', 'plus', 'brace']);
const TOOLS = [
  { id: 'hand', label: 'Move', icon: 'hand', tip: 'Move / scroll (H)' },
  { id: 'select', label: 'Select', icon: 'select', tip: 'Select, move & resize (V)' },
  { id: 'pen', label: 'Pen', icon: 'pen', tip: 'Ballpoint pen (P)', color: true },
  { id: 'fountain', label: 'Fountain', icon: 'fountain', tip: 'Fountain pen – pressure sensitive (F)', color: true },
  { id: 'pencil', label: 'Pencil', icon: 'pencil', tip: 'Pencil (N)', color: true },
  { id: 'highlighter', label: 'Marker', icon: 'highlighter', tip: 'Highlighter (M)', color: true },
  { id: 'eraser', label: 'Eraser', icon: 'eraser', tip: 'Eraser (E)' },
  { id: 'shape', label: 'Shapes', icon: 'shape', tip: 'Lines, arrows & shapes (S)', color: true },
  { id: 'text', label: 'Text', icon: 'text', tip: 'Text box (T)', color: true },
];
const KEYMAP = { h: 'hand', v: 'select', p: 'pen', f: 'fountain', n: 'pencil', m: 'highlighter', e: 'eraser', s: 'shape', t: 'text' };

// ---------------------------------------------------------------------------
// Tabs: every open document has its own viewer, annotation store, ink controller and input handler.
// `viewer`, `store`, `ink`, `input`, `scroller` below always point at the active tab.
// ---------------------------------------------------------------------------
const touchDraws = () => (S.touchDraws === null ? !S.penSeen : !!S.touchDraws);

class Tab {
  constructor() {
    this.id = null;          // session id in the main process
    this.name = ''; this.path = ''; this.canSave = true;
    this.untitled = false;   // a new document that has never been saved (counts as unsaved)
    this.outline = [];       // bookmarks
    this.bmOpen = new Set(); // expanded bookmark nodes
    this.bmToken = 0;
    this.destroyed = false;
    this.tabEl = null;
    this.scroller = h('div', 'scroller inactive');
    this.scroller.dataset.tool = S.tool;
    this.pagesEl = h('div', 'pages');
    this.scroller.appendChild(this.pagesEl);
    $('viewwrap').insertBefore(this.scroller, $('viewwrap').firstChild);
    this.thumbs = h('div', 'thumbs hidden');
    $('sbscroll').appendChild(this.thumbs);
    this.viewer = new Viewer(this.scroller, this.pagesEl);
    this.store = new Store();
    this.ink = new Ink(this.viewer, this.store);
    this.ink.cfg = S.tools;
    this.ink.setTool(S.tool);
    this.input = new Input({ scroller: this.scroller, viewer: this.viewer, ink: this.ink, getSettings: () => S, touchDraws });
    this.input.attach();
    this._wire();
  }

  _wire() {
    const t = this;
    t.viewer.onZoom = (z) => { if (t === cur) { $('b-zreset').textContent = Math.round(z * 100) + '%'; schedulePush(); } };
    t.scroller.addEventListener('scroll', () => { if (t === cur) schedulePush(); }, { passive: true });
    t.viewer.onPage = (i, n) => {
      t.viewer.markThumb(i);
      if (t !== cur) return;
      if (document.activeElement !== $('pageinput')) $('pageinput').value = i + 1;
      $('pagecount').textContent = '/ ' + n;
      updateUI();
    };
    t.store.subs.add((ev) => { if (ev.type === 'history' || ev.type === 'reset') updateUI(); });
    t.ink.onSelection = () => { if (t === cur && (S.tool === 'select' || S.tool === 'text')) renderProps(); };
    t.ink.onFmtChange = () => { if (t === cur) renderProps(); };
    t.input.onPointerType = handlePointerType;
  }

  async destroy() {
    this.destroyed = true;
    try { this.ink.reset(); } catch { /* ignore */ }
    await this.viewer.destroy();
    this.scroller.remove();
    this.thumbs.remove();
  }
}

const home = new Tab();          // the empty "no document" state; never shown in the tab bar
const tabs = [];                 // open documents
let cur = home;
let viewer = home.viewer, store = home.store, ink = home.ink, input = home.input, scroller = home.scroller;
const allTabs = () => [home, ...tabs];
const isDirty = (t) => t.untitled || t.store.dirty;

// ---------------------------------------------------------------------------
// Little UI helpers
// ---------------------------------------------------------------------------
let toastTimer = 0;
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function busy(msg) { $('busytext').textContent = msg; $('busy').classList.add('show'); }
function unbusy() { $('busy').classList.remove('show'); }
const tick = () => new Promise((r) => setTimeout(r, 30));
const mm = (pt) => (pt * 25.4) / 72;
const fmtMm = (v) => (Math.round(v * 10) / 10).toString();

// ---------------------------------------------------------------------------
// Remembering the open documents and where you are in them (main process: memory.js)
// ---------------------------------------------------------------------------
let restoring = true;     // no reports while the last session is being re-opened
let pushTimer = 0;

function memSnapshot() {
  const list = tabs.filter((t) => t.path && !t.untitled && t.viewer.doc).map((t) => ({ path: t.path, view: t.viewer.getView() }));
  return { tabs: list, active: cur && cur !== home && cur.path ? cur.path : null };
}
function pushMemory() {
  clearTimeout(pushTimer); pushTimer = 0;
  if (restoring) return;
  try { api.memSnapshot(memSnapshot()); } catch { /* ignore */ }
}
function schedulePush() {
  if (restoring || pushTimer) return;
  pushTimer = setTimeout(pushMemory, 450);
}
// the final report when the window goes away (sendSync, so it is certainly delivered)
window.addEventListener('beforeunload', () => { if (!restoring) { try { api.memFinal(memSnapshot()); } catch { /* ignore */ } } });

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------
function buildToolbar() {
  $('b-sidebar').innerHTML = `<span class="ico">${icons.sidebar}</span>`; $('b-sidebar').classList.add('icononly');
  $('b-more').innerHTML = `<span class="ico">${icons.more}</span>`; $('b-more').classList.add('icononly');
  $('b-open').querySelector('.ico').innerHTML = icons.open;
  $('b-save').querySelector('.ico').innerHTML = icons.save;
  $('b-undo').querySelector('.ico').innerHTML = icons.undo;
  $('b-redo').querySelector('.ico').innerHTML = icons.redo;
  $('b-touch').querySelector('.ico').innerHTML = icons.touch;
  $('b-zin').innerHTML = icons.zoomIn; $('b-zout').innerHTML = icons.zoomOut;
  $('b-fitw').innerHTML = icons.fitWidth; $('b-fitp').innerHTML = icons.fitPage;
  $('b-addpage').innerHTML = icons.addPage; $('b-duppage').innerHTML = icons.dupPage; $('b-delpage').innerHTML = icons.delPage;
  $('b-props').innerHTML = icons.chev; $('propstab').innerHTML = icons.chev;

  const box = $('tools');
  for (const t of TOOLS) {
    const b = h('button', 'tb', `<span class="ico">${icons[t.icon]}</span><span class="lab">${t.label}</span>${t.color ? '<i class="cbar"></i>' : ''}`);
    b.dataset.tool = t.id; b.title = t.tip;
    // clicking the tool that is already active shows / hides its options bar
    b.addEventListener('click', () => { if (S.tool === t.id) setPropsHidden(!S.propsHidden); else setTool(t.id); });
    box.appendChild(b);
    if (t.id === 'select' || t.id === 'highlighter' || t.id === 'eraser') box.appendChild(h('div', 'sep'));
  }
  refreshToolbar();
}

function refreshToolbar() {
  document.querySelectorAll('#tools .tb').forEach((b) => {
    const id = b.dataset.tool;
    b.classList.toggle('on', id === S.tool);
    const bar = b.querySelector('.cbar');
    if (bar) bar.style.background = S.tools[id].c;
    if (id === 'shape') b.querySelector('.ico').innerHTML = icons[S.tools.shape.kind] || icons.shape;
  });
  $('b-touch').classList.toggle('on', touchDraws());
  $('b-touch').title = touchDraws()
    ? 'Finger draws (two fingers scroll & zoom). Click to let the finger scroll instead.'
    : 'Finger scrolls & zooms, pen draws. Click to draw with your finger as well.';
  $('b-sidebar').classList.toggle('on', S.sidebar);
  $('sidebar').classList.toggle('hidden', !S.sidebar);
  for (const t of allTabs()) t.scroller.dataset.tool = S.tool;
  applyPropsHidden();
}

function applyPropsHidden() {
  $('propswrap').classList.toggle('collapsed', !!S.propsHidden);
  $('propstab').hidden = !S.propsHidden;
}
function setPropsHidden(v) { S.propsHidden = !!v; persist(); applyPropsHidden(); }

function setTool(id) {
  S.tool = id;
  for (const t of allTabs()) t.ink.setTool(id);
  persist();
  refreshToolbar();
  renderProps();
}

// ---------------------------------------------------------------------------
// Properties row
// ---------------------------------------------------------------------------
function swatches(palette, getColor, setColor) {
  const g = h('div', 'pgroup');
  const cur0 = (getColor() || '').toLowerCase();
  let matched = false;
  for (const c of palette) {
    const b = h('button', 'sw');
    b.style.background = c; b.title = c;
    if (c === cur0) { b.classList.add('on'); matched = true; }
    b.addEventListener('click', () => { setColor(c); renderProps(); });
    g.appendChild(b);
  }
  const cu = h('div', 'sw custom');
  const inp = document.createElement('input');
  inp.type = 'color'; inp.value = /^#[0-9a-f]{6}$/.test(cur0) ? cur0 : '#000000';
  inp.addEventListener('input', () => setColor(inp.value));
  inp.addEventListener('change', () => renderProps());
  cu.appendChild(inp); cu.title = 'Custom colour…';
  if (!matched && cur0) { cu.classList.add('on'); cu.style.background = cur0; }
  g.appendChild(cu);
  return g;
}

function sizeBox(key, getVal, setVal) {
  const [mn, mx, st] = RANGE[key];
  const box = h('div', 'sizebox');
  const rng = document.createElement('input');
  rng.type = 'range'; rng.min = mn; rng.max = mx; rng.step = st; rng.value = getVal();
  const val = h('span', 'val', fmtSize(getVal()));
  rng.addEventListener('input', () => { const v = +rng.value; setVal(v); val.textContent = fmtSize(v); drawPreview(); });
  box.append(h('span', 'cap', key === 'text' ? 'Size' : key === 'eraser' ? 'Size' : 'Width'), rng, val);
  return box;
}
const fmtSize = (v) => (Number.isInteger(v) ? v + ' pt' : v.toFixed(1) + ' pt');

function seg(items, current, onPick) {
  const s = h('div', 'seg');
  for (const [id, label, icon] of items) {
    const b = h('button', id === current ? 'on' : '', (icon ? icons[icon] : '') + (label ? `<span>${label}</span>` : ''));
    b.title = label || id;
    b.addEventListener('click', () => { onPick(id); renderProps(); });
    s.appendChild(b);
  }
  return s;
}

function pill(icon, label, on, onClick, extra = '') {
  const b = h('button', 'pill ' + (on ? 'on' : '') + ' ' + extra, `${icons[icon]}<span>${label}</span>`);
  b.addEventListener('click', onClick);
  return b;
}

/** Bold / italic / underline buttons. `state` = {b,i,u}; `toggle(k)` flips one of them. */
function fmtGroup(state, toggle) {
  const g = h('div', 'fmt');
  const defs = [['b', '<b>B</b>', 'Bold (Ctrl+B)'], ['i', '<i>I</i>', 'Italic (Ctrl+I)'], ['u', '<u>U</u>', 'Underline (Ctrl+U)']];
  for (const [k, html, tip] of defs) {
    const b = h('button', state[k] ? 'on' : '', html);
    b.title = tip;
    // keep the text box being edited alive while a button is pressed
    b.addEventListener('pointerdown', () => ink.holdEditor());
    b.addEventListener('click', () => { toggle(k); ink.releaseEditor(); });
    g.appendChild(b);
  }
  return g;
}

function onToolChanged() {
  persist(); refreshToolbar(); drawPreview();
}

let previewCanvas = null;
function drawPreview() {
  const c = previewCanvas;
  if (!c || !c.isConnected) return;
  const W = 108, H = 36, dpr = window.devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  const key = S.tool, cfg = S.tools[key];
  let ann = null;
  if (['pen', 'fountain', 'pencil', 'highlighter'].includes(key)) {
    const p = [];
    for (let i = 0; i <= 44; i++) {
      const t = i / 44;
      p.push([10 + t * (W - 20), H / 2 + Math.sin(t * Math.PI * 2) * H * 0.2, key === 'fountain' ? 0.2 + 0.8 * Math.sin(t * Math.PI) : 0.5]);
    }
    ann = { t: 'stroke', k: key, c: cfg.c, w: cfg.w, o: key === 'highlighter' ? (cfg.o ?? 0.4) : 1, sim: false, p };
  } else if (key === 'shape') {
    const m = 7;
    const small = Math.min(cfg.w, 5);
    ann = { t: 'shape', kind: cfg.kind, c: cfg.c, w: small, f: cfg.fill, d: cfg.dash, p1: [W / 2 - 22, H - m], p2: [W / 2 + 22, m] };
    if (['line', 'arrow', 'doubleArrow'].includes(cfg.kind)) { ann.p1 = [m + 6, H - m]; ann.p2 = [W - m - 6, m]; }
  } else if (key === 'text') {
    const sz = Math.min(cfg.size, 24);
    const st = ink.editing ? ink.editor.fmt : cfg;
    ann = { t: 'text', c: cfg.c, size: sz, x: 10, y: H / 2 - sz * 0.62, s: 'Abc 123', b: !!st.b, i: !!st.i, u: !!st.u };
  } else if (key === 'eraser') {
    g.beginPath(); g.arc(W / 2, H / 2, Math.min(cfg.w / 2, H / 2 - 2), 0, Math.PI * 2);
    g.fillStyle = '#ddd'; g.fill(); g.strokeStyle = '#333'; g.lineWidth = 1.2; g.stroke();
    return;
  }
  if (ann) for (const d of annDrawables(ann, true)) paintDrawable(g, d, dpr);
}

function renderProps() {
  const el = $('props');
  el.replaceChildren();
  const hint = (t) => el.appendChild(h('span', 'hint', t));
  if (!viewer.doc) { hint('Open a PDF to start annotating.'); return; }
  const t = S.tool, cfg = S.tools[t];
  previewCanvas = null;
  const withPreview = () => { previewCanvas = h('canvas', 'preview'); el.appendChild(previewCanvas); drawPreview(); };

  if (t === 'hand') {
    hint('Drag with pen, finger or mouse to scroll  ·  pinch or Ctrl + wheel to zoom  ·  switch to a pen to write');
  } else if (t === 'select') {
    const info = ink.selectionInfo();
    if (!info) { hint('Tap an object to select it, or drag a box around several.  Drag to move · use the handles to resize · double-click text to edit.'); return; }
    el.appendChild(h('span', 'hint', info.n === 1 ? '1 object' : info.n + ' objects'));
    el.appendChild(swatches(PALETTE.concat(HL_PALETTE.slice(0, 2)), () => info.c, (c) => { ink.setSelectionProp('c', c); }));
    const key = info.text ? 'text' : 'pen';
    el.appendChild(sizeBox(key, () => info.w, (v) => ink.setSelectionProp('width', v)));
    if (info.hasText) {
      const st = ink.editing ? ink.editor.fmt : info;
      el.appendChild(fmtGroup(st, (k) => { if (ink.editing) ink.toggleEditorFmt(k); else ink.setSelectionProp(k, !info[k]); }));
    }
    el.appendChild(pill('copy', 'Duplicate', false, () => ink.duplicateSelection()));
    el.appendChild(pill('trash', 'Delete', false, () => ink.deleteSelection(), 'danger'));
  } else if (t === 'pen' || t === 'fountain' || t === 'pencil' || t === 'highlighter') {
    el.appendChild(swatches(t === 'highlighter' ? HL_PALETTE : PALETTE, () => cfg.c, (c) => { cfg.c = c; onToolChanged(); }));
    el.appendChild(sizeBox(t, () => cfg.w, (v) => { cfg.w = v; persist(); }));
    withPreview();
    if (t === 'fountain') hint('Pressure sensitive – press harder for thicker lines');
  } else if (t === 'eraser') {
    el.appendChild(seg([['stroke', 'Whole stroke', 'strokeEraser'], ['point', 'Part of stroke', 'pointEraser']], cfg.mode, (m) => { cfg.mode = m; persist(); }));
    el.appendChild(sizeBox('eraser', () => cfg.w, (v) => { cfg.w = v; persist(); }));
    withPreview();
    hint('Tip: the flip side / button of a pen also erases');
  } else if (t === 'shape') {
    const label = (SHAPES.find(([id]) => id === cfg.kind) || SHAPES[0])[1];
    const pick = h('button', 'pill shapepick', `${icons[cfg.kind] || icons.shape}<span>${label}</span>${icons.chev}`);
    pick.dataset.menuanchor = '1';
    pick.title = 'Choose a shape';
    pick.addEventListener('click', () => showShapeMenu(pick));
    el.appendChild(pick);
    el.appendChild(swatches(PALETTE, () => cfg.c, (c) => { cfg.c = c; onToolChanged(); }));
    el.appendChild(sizeBox('shape', () => cfg.w, (v) => { cfg.w = v; persist(); }));
    if (!OPEN_KINDS.has(cfg.kind)) el.appendChild(pill('fill', 'Fill', cfg.fill, () => { cfg.fill = !cfg.fill; onToolChanged(); renderProps(); }));
    el.appendChild(pill('dash', 'Dashed', cfg.dash, () => { cfg.dash = !cfg.dash; onToolChanged(); renderProps(); }));
    withPreview();
  } else if (t === 'text') {
    el.appendChild(swatches(PALETTE, () => cfg.c, (c) => { cfg.c = c; onToolChanged(); }));
    el.appendChild(sizeBox('text', () => cfg.size, (v) => { cfg.size = v; persist(); }));
    const st = ink.editing ? ink.editor.fmt : cfg;
    el.appendChild(fmtGroup(st, (k) => {
      if (ink.editing) ink.toggleEditorFmt(k);
      else { cfg[k] = !cfg[k]; persist(); renderProps(); }
    }));
    withPreview();
    hint('Click on the page to type · Esc or click elsewhere to finish');
  }
}

// ---------------------------------------------------------------------------
// Popup menu (More menu, shape picker, page context menu)
// ---------------------------------------------------------------------------
function placeMenu(m, pos) {
  m.hidden = false;
  if (pos.anchor) {
    const r = pos.anchor.getBoundingClientRect();
    m.style.top = r.bottom + 6 + 'px';
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left)) + 'px';
  } else {
    m.style.top = Math.max(8, Math.min(innerHeight - m.offsetHeight - 8, pos.y)) + 'px';
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, pos.x)) + 'px';
  }
}

/** items: { icon, label, key, fn, off } | { hr: true } | { note: html } */
function openMenu(owner, items, pos) {
  const m = $('menu');
  if (!m.hidden && m.dataset.owner === owner && pos.anchor) { m.hidden = true; return; }
  m.replaceChildren();
  m.className = '';
  m.dataset.owner = owner;
  for (const it of items) {
    if (it.hr) { m.appendChild(h('hr')); continue; }
    if (it.note) { m.appendChild(h('div', 'note', it.note)); continue; }
    const b = h('button', '', `${it.icon ? icons[it.icon] : ''}<span>${it.label}</span><span class="k">${it.key || ''}</span>`);
    if (it.off) b.disabled = true;
    b.addEventListener('click', () => { m.hidden = true; it.fn(); });
    m.appendChild(b);
  }
  placeMenu(m, pos);
}

function showShapeMenu(anchor) {
  const m = $('menu');
  if (!m.hidden && m.dataset.owner === 'shape') { m.hidden = true; return; }
  m.replaceChildren();
  m.className = 'grid';
  m.dataset.owner = 'shape';
  const cfg = S.tools.shape;
  for (const [id, label] of SHAPES) {
    const b = h('button', id === cfg.kind ? 'on' : '', icons[id]);
    b.title = label;
    b.addEventListener('click', () => { cfg.kind = id; m.hidden = true; onToolChanged(); renderProps(); });
    m.appendChild(b);
  }
  placeMenu(m, { anchor });
}

function showMenu(anchor) {
  openMenu('more', [
    { icon: 'addPage', label: 'New document…', key: 'Ctrl+N', fn: newDocument },
    { icon: 'open', label: 'Open…', key: 'Ctrl+O', fn: openDialog },
    { icon: 'save', label: 'Save', key: 'Ctrl+S', fn: () => save('save') },
    { icon: 'save', label: 'Save as…', key: 'Ctrl+Shift+S', fn: () => save('saveAs') },
    { icon: 'doc', label: 'Export flattened PDF…', fn: () => save('export') },
    { icon: 'close', label: 'Close tab', key: 'Ctrl+W', fn: () => closeTab(cur) },
    { hr: true },
    { icon: 'fullscreen', label: 'Full screen', key: 'F11', fn: () => api.toggleFullscreen() },
    { icon: 'info', label: 'Keyboard shortcuts', fn: showShortcuts },
    { note: 'Annotations are saved <b>inside</b> the PDF and stay editable when you re-open it in PenPDF. Other viewers show them as normal annotations. “Export flattened” merges them permanently into the page.' },
  ], { anchor });
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
function openModal(dlg) {
  const wrap = h('div', 'modal');
  wrap.appendChild(dlg);
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) wrap.dispatchEvent(new Event('dismiss')); });
  return { wrap, close };
}

function confirmModal(title, text, okLabel) {
  return new Promise((resolve) => {
    const dlg = h('div', 'dlg');
    dlg.append(h('h2', '', title), h('p', '', text));
    const btns = h('div', 'btns');
    const cancel = h('button', '', 'Cancel'), ok = h('button', 'primary', okLabel);
    btns.append(cancel, ok); dlg.appendChild(btns);
    const m = openModal(dlg);
    const done = (v) => { m.close(); resolve(v); };
    cancel.onclick = () => done(false); ok.onclick = () => done(true);
    m.wrap.addEventListener('dismiss', () => done(false));
    m.wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(false); });
    ok.focus();
  });
}

const PAPER_SIZES = {
  a4: ['A4', 210, 297], a5: ['A5', 148, 210], a3: ['A3', 297, 420], letter: ['US Letter', 215.9, 279.4], legal: ['US Legal', 215.9, 355.6],
};

/** "Add page" dialog. Resolves to { at, width, height, style } (points) or null. */
function addPageDialog(index, pos = 'after') {
  return new Promise((resolve) => {
    const n = viewer.count;
    const st = { pos, orient: null, style: 'blank', size: null, cw: 210, ch: 297 };
    const atOf = () => (st.pos === 'before' ? index : index + 1);
    const prevPage = () => viewer.pages[atOf() - 1] || null;
    const nextPage = () => viewer.pages[atOf()] || null;
    st.size = prevPage() ? 'prev' : 'next';   // default: same size as the page before (or after, at the very start)

    const dlg = h('div', 'dlg');
    dlg.appendChild(h('h2', '', 'Add page'));
    const row = (label) => { const r = h('div', 'frow'); r.appendChild(h('div', 'flab', label)); const c = h('div', 'fctl'); r.appendChild(c); dlg.appendChild(r); return c; };
    const opt = (cls, html, onClick) => { const b = h('button', 'opt ' + cls, html); b.type = 'button'; b.addEventListener('click', onClick); return b; };

    const posBtns = [
      ['before', `Before page ${index + 1}`], ['after', `After page ${index + 1}`],
    ].map(([k, l]) => opt('wide', `<span>${l}</span>`, () => { st.pos = k; if (st.size === 'prev' && !prevPage()) st.size = 'next'; if (st.size === 'next' && !nextPage()) st.size = prevPage() ? 'prev' : 'a4'; refresh(); }));
    row('Position').append(...posBtns);

    const oriBtns = [['portrait', 'Portrait'], ['landscape', 'Landscape']].map(([k, l]) => opt('', `${icons[k]}<span>${l}</span>`, () => { st.orient = k; refresh(); }));
    row('Orientation').append(...oriBtns);

    const styBtns = [['blank', 'Blank'], ['lined', 'Lined'], ['grid', 'Squared']].map(([k, l]) => opt('', `<div class="paper ${k}"></div><span>${l}</span>`, () => { st.style = k; refresh(); }));
    row('Paper').append(...styBtns);

    const sizeSel = document.createElement('select');
    const sizeRow = row('Size');
    sizeRow.appendChild(sizeSel);
    const cw = document.createElement('input'), ch = document.createElement('input');
    cw.type = ch.type = 'text'; cw.inputMode = ch.inputMode = 'decimal';
    cw.value = '210'; ch.value = '297';
    const custom = h('div', 'fctl');
    custom.append(cw, h('span', '', '×'), ch, h('span', '', 'mm'));
    dlg.appendChild(Object.assign(h('div', 'frow'), {})).append(h('div', 'flab', ''), custom);
    const sum = h('div', 'sum');
    dlg.appendChild(sum);
    sizeSel.addEventListener('change', () => { st.size = sizeSel.value; refresh(); });
    const num = (el, fallback) => { const v = parseFloat(String(el.value).replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : fallback; };
    cw.addEventListener('input', () => { st.cw = num(cw, 210); refresh(true); });
    ch.addEventListener('input', () => { st.ch = num(ch, 297); refresh(true); });

    const btns = h('div', 'btns');
    const cancel = h('button', '', 'Cancel'), ok = h('button', 'primary', 'Add page');
    btns.append(cancel, ok); dlg.appendChild(btns);

    const dimsOf = (pv) => (pv ? `${fmtMm(mm(pv.w))} × ${fmtMm(mm(pv.h))} mm` : '');
    const compute = () => {
      let w, hh; // points
      const p = prevPage(), nx = nextPage();
      if (st.size === 'prev' && p) { w = p.w; hh = p.h; }
      else if (st.size === 'next' && nx) { w = nx.w; hh = nx.h; }
      else if (PAPER_SIZES[st.size]) { w = (PAPER_SIZES[st.size][1] * 72) / 25.4; hh = (PAPER_SIZES[st.size][2] * 72) / 25.4; }
      else { w = (Math.min(5000, st.cw) * 72) / 25.4; hh = (Math.min(5000, st.ch) * 72) / 25.4; }
      if (st.orient) { const lo = Math.min(w, hh), hi = Math.max(w, hh); [w, hh] = st.orient === 'landscape' ? [hi, lo] : [lo, hi]; }
      return { w, h: hh };
    };
    const refresh = (typing = false) => {
      posBtns.forEach((b, i) => b.classList.toggle('on', (i === 0 ? 'before' : 'after') === st.pos));
      const dim = compute();
      const orient = dim.w > dim.h + 0.5 ? 'landscape' : 'portrait';
      oriBtns.forEach((b, i) => b.classList.toggle('on', (i === 0 ? 'portrait' : 'landscape') === orient));
      styBtns.forEach((b, i) => b.classList.toggle('on', ['blank', 'lined', 'grid'][i] === st.style));
      if (!typing) {
        const p = prevPage(), nx = nextPage();
        sizeSel.replaceChildren();
        const add = (v, label, off) => { const o = document.createElement('option'); o.value = v; o.textContent = label; o.disabled = !!off; sizeSel.appendChild(o); };
        add('prev', `Same as previous page${p ? ` (${dimsOf(p)})` : ''}`, !p);
        add('next', `Same as next page${nx ? ` (${dimsOf(nx)})` : ''}`, !nx);
        for (const [k, [label, a, b]] of Object.entries(PAPER_SIZES)) add(k, `${label} (${fmtMm(a)} × ${fmtMm(b)} mm)`);
        add('custom', 'Custom size…');
        sizeSel.value = st.size;
        custom.parentElement.style.display = st.size === 'custom' ? '' : 'none';
      }
      sum.textContent = `New page: ${fmtMm(mm(dim.w))} × ${fmtMm(mm(dim.h))} mm, ${orient}`;
    };

    const m = openModal(dlg);
    const done = (v) => { m.close(); resolve(v); };
    cancel.onclick = () => done(null);
    ok.onclick = () => { const d = compute(); done({ at: atOf(), width: d.w, height: d.h, style: st.style }); };
    m.wrap.addEventListener('dismiss', () => done(null));
    m.wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') done(null);
      else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') ok.click();
    });
    refresh();
    ok.focus();
  });
}

// ---------------------------------------------------------------------------
// Document workflow
// ---------------------------------------------------------------------------
function updateUI() {
  const hasDoc = !!viewer.doc;
  $('b-undo').disabled = !store.canUndo;
  $('b-redo').disabled = !store.canRedo;
  $('b-save').disabled = !hasDoc;
  $('b-save').classList.toggle('dirty', isDirty(cur));
  $('b-addpage').disabled = !hasDoc;
  $('b-duppage').disabled = !hasDoc;
  $('b-delpage').disabled = !hasDoc || viewer.count <= 1;
  for (const t of tabs) if (t.tabEl) t.tabEl.classList.toggle('dirty', isDirty(t));
  api.setDirty(tabs.some(isDirty));
}

function renderTabs() {
  const bar = $('tabbar');
  bar.hidden = tabs.length === 0;
  bar.replaceChildren();
  for (const t of tabs) {
    const el = h('div', 'tab' + (t === cur ? ' on' : '') + (isDirty(t) ? ' dirty' : ''));
    el.title = t.path || t.name;
    const name = h('span', 'tname'); name.textContent = t.name;
    const x = h('button', 'tx', icons.close);
    x.title = 'Close (Ctrl+W)';
    x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(t); });
    x.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.append(name, h('i', 'tdot'), x);
    el.addEventListener('click', () => activate(t));
    el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t); } });
    el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    t.tabEl = el;
    bar.appendChild(el);
  }
  const plus = h('button', 'newtab', icons.plusTab);
  plus.title = 'Open another PDF (Ctrl+O)';
  plus.addEventListener('click', openDialog);
  bar.appendChild(plus);
  const on = bar.querySelector('.tab.on');
  if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function activate(t) {
  if (cur !== t) { try { cur.ink.commitText(); } catch { /* ignore */ } }
  cur = t;
  viewer = t.viewer; store = t.store; ink = t.ink; input = t.input; scroller = t.scroller;
  for (const x of allTabs()) {
    x.scroller.classList.toggle('inactive', x !== t);
    x.thumbs.classList.toggle('hidden', x !== t);
  }
  $('empty').classList.toggle('gone', t !== home);
  $('b-zreset').textContent = Math.round(viewer.z * 100) + '%';
  $('pageinput').value = viewer.current + 1;
  $('pagecount').textContent = '/ ' + Math.max(1, viewer.count);
  closeBookmarks();
  updateBookmarkButton();
  renderTabs();
  updateUI();
  renderProps();
  requestAnimationFrame(() => { if (cur === t) viewer.markThumb(viewer.current); });
  schedulePush();
}

const samePath = (a, b) => !!a && !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

async function openDialog() {
  const p = await api.openDialog();
  if (p) await openPath(p);
}

function buildThumbsFor(t) {
  t.viewer.buildThumbs(t.thumbs, (i) => t.viewer.goToPage(i), (i, e) => pageContextMenu(t, i, e));
  t.viewer.markThumb(t.viewer.current);
}

let opening = 0;
/** Open a document in a new tab. `getInfo` asks the main process for it (open a file or create a new one). */
async function openTabFrom(getInfo, label, errTitle, opts = {}) {
  opening++;
  busy(label);
  await tick();
  const t = new Tab();
  let info = null;
  try {
    info = await getInfo();
    if (!info.ok) throw new Error(info.error || 'Unknown error');
    t.id = info.tab; t.name = info.name; t.path = info.path; t.canSave = info.canSave; t.untitled = !!info.untitled;
    await t.viewer.load(info.bytes, (d, n) => { if (n > 80) busy(`${info.untitled ? 'Creating' : 'Opening'}… ${d} / ${n} pages`); }, info.view || null);
    const n = loadAnnotations(t.store, t.viewer, info.annots);
    for (const pv of t.viewer.alive) t.ink.paint(pv);
    buildThumbsFor(t);
    tabs.push(t);
    if (opts.background) renderTabs(); else activate(t);
    loadOutline(t);
    if (opts.background) { /* restoring the last session: no messages */ }
    else if (info.warning) toast(info.warning, 6000);
    else if (info.untitled) toast(`Created “${t.name}” · it is not saved yet`, 3000);
    else if (n) toast(`Loaded ${n} existing annotation${n === 1 ? '' : 's'} – still editable`, 2600);
    schedulePush();
    return true;
  } catch (e) {
    console.error(e);
    if (info && info.ok) api.closeTab(info.tab);
    await t.destroy();
    if (opts.quiet) return false;   // re-opening the last session: a file that does not work is simply forgotten, no message
    const pw = e && (e.name === 'PasswordException' || /password/i.test(e.message || ''));
    await api.message({
      type: 'error', title: errTitle,
      message: pw ? 'This PDF is password protected. Password-protected PDFs are not supported yet.' : `${errTitle}.\n\n${e.message || e}`,
    });
    return false;
  } finally {
    opening--;
    if (!opening) unbusy();
    updateUI();
    renderProps();
  }
}

async function openPath(p, opts = {}) {
  const existing = tabs.find((t) => samePath(t.path, p));
  if (existing) { if (!opts.background) { activate(existing); if (!opts.quiet) toast(`“${existing.name}” is already open`); } return true; }
  return openTabFrom(() => api.openPath(p), opts.label || 'Opening PDF…', 'Could not open PDF', opts);
}

// ---------------------------------------------------------------------------
// New document
// ---------------------------------------------------------------------------
let untitledN = 0;

async function createDocument(spec) {
  return openTabFrom(() => api.newDoc({ ...spec, name: `Untitled ${++untitledN}` }), 'Creating document…', 'Could not create the document');
}

async function newDocument() {
  const spec = await newDocDialog();
  if (spec) await createDocument(spec);
}

/** "New document" dialog. Resolves to { count, width, height, style } (points) or null. */
function newDocDialog() {
  return new Promise((resolve) => {
    const st = { ...DEFAULTS.newDoc, ...(S.newDoc || {}), count: 1 };
    if (!PAPER_SIZES[st.size] && st.size !== 'custom') st.size = 'a4';
    const dlg = h('div', 'dlg');
    dlg.appendChild(h('h2', '', 'New document'));
    const row = (label) => { const r = h('div', 'frow'); r.appendChild(h('div', 'flab', label)); const c = h('div', 'fctl'); r.appendChild(c); dlg.appendChild(r); return c; };
    const opt = (cls, html, onClick) => { const b = h('button', 'opt ' + cls, html); b.type = 'button'; b.addEventListener('click', onClick); return b; };

    const styBtns = [['blank', 'Blank'], ['lined', 'Lined'], ['grid', 'Squared']].map(([k, l]) => opt('', `<div class="paper ${k}"></div><span>${l}</span>`, () => { st.style = k; refresh(); }));
    row('Paper').append(...styBtns);

    const oriBtns = [['portrait', 'Portrait'], ['landscape', 'Landscape']].map(([k, l]) => opt('', `${icons[k]}<span>${l}</span>`, () => { st.orient = k; refresh(); }));
    row('Orientation').append(...oriBtns);

    const sizeSel = document.createElement('select');
    for (const [k, [label, a, b]] of Object.entries(PAPER_SIZES)) { const o = document.createElement('option'); o.value = k; o.textContent = `${label} (${fmtMm(a)} × ${fmtMm(b)} mm)`; sizeSel.appendChild(o); }
    const oc = document.createElement('option'); oc.value = 'custom'; oc.textContent = 'Custom size…'; sizeSel.appendChild(oc);
    row('Size').appendChild(sizeSel);
    const cw = document.createElement('input'), ch = document.createElement('input');
    cw.type = ch.type = 'text'; cw.inputMode = ch.inputMode = 'decimal';
    cw.value = fmtMm(st.cw); ch.value = fmtMm(st.ch);
    const custom = h('div', 'fctl');
    custom.append(cw, h('span', '', '×'), ch, h('span', '', 'mm'));
    const customRow = h('div', 'frow'); customRow.append(h('div', 'flab', ''), custom);
    dlg.appendChild(customRow);

    const cnt = document.createElement('input');
    cnt.type = 'text'; cnt.inputMode = 'numeric'; cnt.value = '1';
    const minus = h('button', '', '−'), plus = h('button', '', '+');
    minus.type = plus.type = 'button';
    const stepper = h('div', 'stepper'); stepper.append(minus, cnt, plus);
    row('Pages').appendChild(stepper);

    const sum = h('div', 'sum');
    dlg.appendChild(sum);
    const btns = h('div', 'btns');
    const cancel = h('button', '', 'Cancel'), ok = h('button', 'primary', 'Create');
    btns.append(cancel, ok); dlg.appendChild(btns);

    const num = (el, fallback) => { const v = parseFloat(String(el.value).replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : fallback; };
    const setCount = (n) => { st.count = Math.max(1, Math.min(500, Math.round(n) || 1)); };
    sizeSel.addEventListener('change', () => { st.size = sizeSel.value; refresh(); });
    cw.addEventListener('input', () => { st.cw = num(cw, 210); refresh(true); });
    ch.addEventListener('input', () => { st.ch = num(ch, 297); refresh(true); });
    cnt.addEventListener('input', () => { const v = parseInt(cnt.value, 10); if (Number.isFinite(v)) { setCount(v); refresh(true); } });
    cnt.addEventListener('blur', () => { cnt.value = String(st.count); });
    minus.addEventListener('click', () => { setCount(st.count - 1); cnt.value = String(st.count); refresh(true); });
    plus.addEventListener('click', () => { setCount(st.count + 1); cnt.value = String(st.count); refresh(true); });

    const compute = () => {
      let w, hh;
      if (PAPER_SIZES[st.size]) { w = (PAPER_SIZES[st.size][1] * 72) / 25.4; hh = (PAPER_SIZES[st.size][2] * 72) / 25.4; }
      else { w = (Math.min(5000, st.cw) * 72) / 25.4; hh = (Math.min(5000, st.ch) * 72) / 25.4; }
      const lo = Math.min(w, hh), hi = Math.max(w, hh);
      [w, hh] = st.orient === 'landscape' ? [hi, lo] : [lo, hi];
      return { w, h: hh };
    };
    const refresh = () => {
      styBtns.forEach((b, i) => b.classList.toggle('on', ['blank', 'lined', 'grid'][i] === st.style));
      oriBtns.forEach((b, i) => b.classList.toggle('on', ['portrait', 'landscape'][i] === st.orient));
      sizeSel.value = st.size;
      customRow.style.display = st.size === 'custom' ? '' : 'none';
      const d = compute();
      sum.textContent = `${st.count} ${st.count === 1 ? 'page' : 'pages'} · ${fmtMm(mm(d.w))} × ${fmtMm(mm(d.h))} mm · ${st.orient}`;
    };

    const m = openModal(dlg);
    const done = (v) => { m.close(); resolve(v); };
    cancel.onclick = () => done(null);
    ok.onclick = () => {
      const d = compute();
      S.newDoc = { orient: st.orient, style: st.style, size: st.size, cw: st.cw, ch: st.ch }; persist();
      done({ count: st.count, width: d.w, height: d.h, style: st.style });
    };
    m.wrap.addEventListener('dismiss', () => done(null));
    m.wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') done(null);
      else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON') ok.click();
    });
    refresh();
    ok.focus();
  });
}

// ---------------------------------------------------------------------------
// Bookmarks (the PDF's outline), shown as a dropdown at the top of the page list
// ---------------------------------------------------------------------------
const bmCount = (list) => (list || []).reduce((n, x) => n + 1 + bmCount(x.items), 0);

async function loadOutline(t) {
  const token = ++t.bmToken;
  let list = [];
  try { list = await t.viewer.getBookmarks(); } catch (e) { console.warn('bookmarks failed', e); }
  if (token !== t.bmToken || t.destroyed) return;
  t.outline = list;
  t.bmOpen = new Set();
  if (bmCount(list) <= 30) {   // short outlines start fully expanded
    const all = (l) => { for (const n of l) { if (n.items.length) t.bmOpen.add(n); all(n.items); } };
    all(list);
  }
  if (t === cur) { updateBookmarkButton(); if (!$('bmpanel').hidden) renderBookmarkPanel(); }
}

function updateBookmarkButton() {
  const b = $('b-bm');
  const n = bmCount(cur.outline);
  b.disabled = !viewer.doc || !n;
  b.innerHTML = `${icons.bookmark}<span class="bmlab">${n ? 'Bookmarks' : 'No bookmarks'}</span>${n ? `<span class="bmcount">${n}</span><span class="chv">${icons.chev}</span>` : ''}`;
  b.title = n ? 'Bookmarks of this PDF' : 'This PDF has no bookmarks';
  if (!n) closeBookmarks();
}

function closeBookmarks() {
  const p = $('bmpanel');
  if (p) p.hidden = true;
  const b = $('b-bm');
  if (b) b.classList.remove('open');
}

/** The last bookmark, in reading order, that starts on or before the page in view. */
function currentBookmark(list) {
  let best = null;
  const page = viewer.current;
  const walk = (l) => { for (const n of l) { if (n.page != null && n.page <= page) best = n; walk(n.items); } };
  walk(list);
  return best;
}

function expandTo(t, target) {
  const path = [];
  const dfs = (l) => { for (const n of l) { path.push(n); if (n === target || dfs(n.items)) return true; path.pop(); } return false; };
  if (dfs(t.outline)) for (const n of path.slice(0, -1)) t.bmOpen.add(n);
}

function gotoBookmark(n) {
  if (n.page != null) { viewer.goToDest(n.page, n.top); closeBookmarks(); }
  else if (n.url) { window.open(n.url, '_blank'); closeBookmarks(); }
  else toast('This bookmark points to a page that no longer exists.', 3000);
}

function renderBookmarkPanel() {
  const panel = $('bmpanel');
  const t = cur;
  panel.replaceChildren();
  if (!bmCount(t.outline)) { panel.appendChild(h('div', 'empty', 'This PDF has no bookmarks.')); return; }
  const here = currentBookmark(t.outline);
  const add = (list, depth) => {
    for (const n of list) {
      const open = t.bmOpen.has(n);
      const el = h('div', 'bmrow' + (n === here ? ' cur' : '') + (n.bold ? ' b' : '') + (n.italic ? ' it' : '') + (n.page == null && !n.url ? ' off' : ''));
      el.style.paddingLeft = 2 + depth * 14 + 'px';
      const tg = h('button', 'tg' + (n.items.length ? (open ? ' open' : '') : ' none'), icons.chevR);
      tg.tabIndex = -1;
      tg.addEventListener('click', (e) => {
        e.stopPropagation();
        if (open) t.bmOpen.delete(n); else t.bmOpen.add(n);
        const keep = panel.scrollTop;
        renderBookmarkPanel();
        panel.scrollTop = keep;
      });
      const tt = h('span', 'tt'); tt.textContent = n.title;
      el.append(tg, tt);
      if (n.page != null) { const pg = h('span', 'pg'); pg.textContent = String(n.page + 1); el.appendChild(pg); }
      else if (n.url) el.appendChild(h('span', 'pg', icons.link));
      el.title = n.title + (n.page != null ? `  ·  page ${n.page + 1}` : '');
      el.addEventListener('click', () => gotoBookmark(n));
      panel.appendChild(el);
      if (n.items.length && open) add(n.items, depth + 1);
    }
  };
  add(t.outline, 0);
}

function toggleBookmarks() {
  const panel = $('bmpanel');
  if (!panel.hidden) { closeBookmarks(); return; }
  if (!bmCount(cur.outline)) return;
  const here = currentBookmark(cur.outline);
  if (here) expandTo(cur, here);
  renderBookmarkPanel();
  panel.hidden = false;
  $('b-bm').classList.add('open');
  const el = panel.querySelector('.bmrow.cur');
  if (el) el.scrollIntoView({ block: 'center' });
}

async function closeTab(t) {
  if (!t || t === home || !tabs.includes(t)) return false;
  if (isDirty(t)) {
    activate(t);
    const r = await api.confirmDiscard(t.name, t.untitled);
    if (r === 'cancel') return false;
    if (r === 'save' && !(await save('save'))) return false;
  }
  pushMemory();   // its last position is remembered for when it is opened again
  const i = tabs.indexOf(t);
  tabs.splice(i, 1);
  if (t.id != null) api.closeTab(t.id);
  if (cur === t) activate(tabs[Math.min(i, tabs.length - 1)] || home);
  else renderTabs();
  await t.destroy();
  updateUI();
  return true;
}

function nextTab(dir) {
  if (tabs.length < 2) return;
  const i = tabs.indexOf(cur);
  activate(tabs[(i + dir + tabs.length) % tabs.length]);
}

async function save(mode = 'save') {
  const t = cur;
  if (!t.viewer.doc) return false;
  t.ink.commitText();
  busy(mode === 'export' ? 'Exporting…' : 'Saving…');
  try {
    await tick();
    const payload = await buildPayload(t.store, t.viewer);
    const r = await api.save({ tab: t.id, payload, mode });
    if (r.canceled) return false;
    if (!r.ok) { await api.message({ type: 'error', title: 'Could not save', message: r.error || 'Unknown error' }); return false; }
    if (mode === 'export') toast(`Exported “${r.name}” (annotations merged into the page)`, 3500);
    else {
      t.store.markSaved();
      t.untitled = false;
      t.name = r.name; t.path = r.path; t.canSave = true;
      renderTabs();
      updateUI();
      schedulePush();
      toast(`Saved “${r.name}”`);
    }
    return true;
  } catch (e) {
    console.error(e);
    await api.message({ type: 'error', title: 'Could not save', message: String(e.message || e) });
    return false;
  } finally { unbusy(); }
}

// ---------------------------------------------------------------------------
// Pages: duplicate / add / delete (all undoable until saved)
// ---------------------------------------------------------------------------
let pageBusy = false;

async function reloadTab(t, bytes, page) {
  const v = t.viewer;
  await v.load(bytes, null, { z: v.z, fit: v.fit, page });
  for (const pv of v.alive) t.ink.paint(pv);
  buildThumbsFor(t);
  loadOutline(t);
}

async function callPageOp(t, op) {
  const r = await api.pageOp(t.id, op);
  if (!r.ok) throw new Error(r.error || 'The page could not be changed.');
  return r;
}

async function insertPageDo(t, e) {
  const r = await callPageOp(t, e.op);
  t.ink.reset();
  t.store.insertPage(e.at, e.annots || []);
  await reloadTab(t, r.bytes, e.at);
}
async function removePageDo(t, at) {
  const r = await callPageOp(t, { kind: 'remove', index: at });
  t.ink.reset();
  const annots = t.store.removePage(at);
  await reloadTab(t, r.bytes, at);
  return { annots, trash: r.trash };
}
async function restorePageDo(t, e) {
  const r = await callPageOp(t, { kind: 'restore', at: e.at, page: e.trash });
  t.ink.reset();
  t.store.insertPage(e.at, e.annots || []);
  await reloadTab(t, r.bytes, e.at);
}

/** Run one page change with a busy overlay; errors are reported and leave the document unchanged. */
async function pageJob(label, fn) {
  if (pageBusy || !viewer.doc) return false;
  const t = cur;
  pageBusy = true;
  busy(label);
  try {
    await tick();
    await fn(t);
    return true;
  } catch (e) {
    console.error(e);
    await api.message({ type: 'error', title: 'Page change failed', message: String(e.message || e) });
    return false;
  } finally {
    pageBusy = false;
    unbusy();
    updateUI();
    renderProps();
  }
}

async function duplicatePage(i) {
  await pageJob('Duplicating page…', async (t) => {
    const at = i + 1;
    const annots = t.store.sorted(i).map((a) => ({ ...mapAnn(a, (x, y) => [x, y], 1), id: t.store.newId(), z: t.store.nextZ() }));
    const e = { kind: 'insert', at, op: { kind: 'dup', index: i }, annots };
    await insertPageDo(t, e);
    t.store.pushPageEntry(e);
  });
}

async function addPage(i, pos = 'after') {
  const spec = await addPageDialog(i, pos);
  if (!spec) return;
  await pageJob('Adding page…', async (t) => {
    const e = { kind: 'insert', at: spec.at, op: { kind: 'blank', at: spec.at, width: spec.width, height: spec.height, style: spec.style }, annots: [] };
    await insertPageDo(t, e);
    t.store.pushPageEntry(e);
  });
}

async function deletePage(i) {
  if (viewer.count <= 1) { toast('A PDF needs at least one page'); return; }
  const ok = await confirmModal(`Delete page ${i + 1}?`, 'You can undo this until you save the file.', 'Delete');
  if (!ok) return;
  await pageJob('Deleting page…', async (t) => {
    const r = await removePageDo(t, i);
    t.store.pushPageEntry({ kind: 'delete', at: i, trash: r.trash, annots: r.annots });
  });
}

function pageContextMenu(t, i, ev) {
  if (t !== cur) return;
  const only = t.viewer.count <= 1;
  openMenu('page', [
    { icon: 'dupPage', label: 'Duplicate page', fn: () => duplicatePage(i) },
    { icon: 'addPage', label: 'Add page before…', fn: () => addPage(i, 'before') },
    { icon: 'addPage', label: 'Add page after…', fn: () => addPage(i, 'after') },
    { hr: true },
    { icon: 'trash', label: 'Delete page', off: only, fn: () => deletePage(i) },
  ], { x: ev.clientX, y: ev.clientY });
}

// ---------------------------------------------------------------------------
// Undo / redo (pages are part of the history)
// ---------------------------------------------------------------------------
async function undo() {
  ink.commitText();
  if (ink.busy || pageBusy) return;
  const top = store.topUndo();
  if (top && top.page) {
    const e = top.page;
    const ok = await pageJob('Undoing…', async (t) => {
      if (e.kind === 'insert') { const r = await removePageDo(t, e.at); e.annots = r.annots; }
      else await restorePageDo(t, e);
    });
    if (ok) store.moveBack();
    return;
  }
  store.undo();
}

async function redo() {
  ink.commitText();
  if (ink.busy || pageBusy) return;
  const top = store.topRedo();
  if (top && top.page) {
    const e = top.page;
    const ok = await pageJob('Redoing…', async (t) => {
      if (e.kind === 'insert') await insertPageDo(t, e);
      else { const r = await removePageDo(t, e.at); e.annots = r.annots; e.trash = r.trash; }
    });
    if (ok) store.moveForward();
    return;
  }
  store.redo();
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function toggleSidebar() { S.sidebar = !S.sidebar; persist(); refreshToolbar(); setTimeout(() => viewer._onResize(), 0); }
function toggleTouch() {
  S.touchDraws = !touchDraws(); persist(); refreshToolbar();
  toast(S.touchDraws ? 'Finger draws · use two fingers to scroll and zoom' : 'Finger scrolls and zooms · pen draws', 2600);
}

function showShortcuts() {
  api.message({
    type: 'info', title: 'Keyboard shortcuts',
    message: [
      'P Pen · F Fountain · N Pencil · M Marker · E Eraser · S Shapes · T Text · V Select · H Move',
      '[  ]  smaller / bigger pen',
      'Ctrl+Z / Ctrl+Y  undo / redo',
      'Ctrl+N new document · Ctrl+O / Ctrl+S / Ctrl+Shift+S  open / save / save as',
      'Ctrl+W close tab · Ctrl+Tab / Ctrl+Shift+Tab next / previous tab',
      'Ctrl+B / I / U  bold / italic / underline while typing text',
      'Ctrl + wheel, pinch, Ctrl +/-  zoom   ·   Ctrl+0 fit width',
      'Delete  remove selection · Ctrl+D duplicate · Ctrl+A select all on page',
      'Shift while drawing a shape: straight / square / circle',
      'Pen eraser end or barrel button: erase',
      'F4 page list · F11 full screen',
      'Page list: right-click (or long-press) a page for duplicate / add / delete · Bookmarks dropdown above the pages',
      'Options bar: arrow at its right edge hides it, click the active tool again to show it',
    ].join('\n'),
  });
}

function handlePointerType(t) {
  if (t === 'pen' && !S.penSeen) {
    S.penSeen = true; persist(); refreshToolbar();
    if (S.touchDraws === null) toast('Pen detected – your finger now scrolls & zooms. Tap “Finger” (top right) to draw with it too.', 5500);
  } else if (t === 'touch' && !S.tipShown && touchDraws() && ['pen', 'fountain', 'pencil', 'highlighter', 'eraser', 'shape'].includes(S.tool)) {
    S.tipShown = true; persist();
    toast('Finger drawing is on · use two fingers to scroll and zoom (or the Move tool).', 5500);
  }
}

async function requestWindowClose() {
  const was = cur;   // the prompts below show each unsaved tab; afterwards the one you were looking at is the active one again
  const back = () => { if (was && (was === home || tabs.includes(was)) && cur !== was) activate(was); };
  for (const t of tabs.filter(isDirty)) {
    activate(t);
    const r = await api.confirmDiscard(t.name, t.untitled);
    if (r === 'cancel') { back(); return; }
    if (r === 'save' && !(await save('save'))) { back(); return; }
  }
  back();
  api.closeNow();
}

function bindUI() {
  $('b-open').onclick = openDialog;
  $('b-open2').onclick = openDialog;
  $('b-new2').onclick = newDocument;
  $('b-props').onclick = () => setPropsHidden(true);
  $('propstab').onclick = () => setPropsHidden(false);
  $('b-bm').onclick = toggleBookmarks;
  $('b-save').onclick = () => save('save');
  $('b-undo').onclick = undo;
  $('b-redo').onclick = redo;
  $('b-sidebar').onclick = toggleSidebar;
  $('b-touch').onclick = toggleTouch;
  $('b-more').dataset.menuanchor = '1';
  $('b-more').onclick = () => showMenu($('b-more'));
  document.addEventListener('pointerdown', (e) => {
    const m = $('menu');
    if (!m.hidden && !m.contains(e.target) && !(e.target.closest && e.target.closest('[data-menuanchor]'))) m.hidden = true;
  }, true);

  document.addEventListener('pointerdown', (e) => {
    if (!$('bmpanel').hidden && !(e.target.closest && e.target.closest('#bmwrap'))) closeBookmarks();
  }, true);

  $('b-addpage').onclick = () => addPage(viewer.current);
  $('b-duppage').onclick = () => duplicatePage(viewer.current);
  $('b-delpage').onclick = () => deletePage(viewer.current);

  $('b-zin').onclick = () => viewer.zoomBy(1.2);
  $('b-zout').onclick = () => viewer.zoomBy(1 / 1.2);
  $('b-zreset').onclick = () => viewer.fitWidth();
  $('b-fitw').onclick = () => viewer.fitWidth();
  $('b-fitp').onclick = () => viewer.fitPage();

  const pi = $('pageinput');
  pi.addEventListener('focus', () => pi.select());
  pi.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { const n = parseInt(pi.value, 10); if (n >= 1) viewer.goToPage(Math.min(n, viewer.count) - 1); pi.blur(); }
    if (e.key === 'Escape') pi.blur();
  });
  pi.addEventListener('blur', () => { pi.value = viewer.current + 1; });

  // drag & drop PDFs onto the window: each one opens in its own tab
  let dragDepth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('drag'); });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('drag'); } });
  addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('drag');
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter((f) => /\.pdf$/i.test(f.name));
    for (const f of files) { const p = api.pathForFile(f); if (p) await openPath(p); }
  });

  api.onMenu((cmd) => {
    switch (cmd) {
      case 'newDoc': newDocument(); break;
      case 'open': openDialog(); break;
      case 'save': save('save'); break;
      case 'saveAs': save('saveAs'); break;
      case 'export': save('export'); break;
      case 'closeTab': closeTab(cur); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'zoomIn': viewer.zoomBy(1.2); break;
      case 'zoomOut': viewer.zoomBy(1 / 1.2); break;
      case 'fitWidth': viewer.fitWidth(); break;
      case 'fitPage': viewer.fitPage(); break;
      case 'sidebar': toggleSidebar(); break;
      case 'fullscreen': api.toggleFullscreen(); break;
    }
  });
  api.onOpenRequest((p) => openPath(p));
  api.onRequestClose(requestWindowClose);
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------
function onKey(e) {
  if (document.querySelector('.modal')) return;   // dialogs handle their own keys
  const tag = e.target && e.target.tagName;
  const typing = tag === 'TEXTAREA' || (tag === 'INPUT' && e.target.type === 'text');
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === 's') { e.preventDefault(); save(e.shiftKey ? 'saveAs' : 'save'); return; }
  if (ctrl && k === 'n') { e.preventDefault(); newDocument(); return; }
  if (ctrl && k === 'o') { e.preventDefault(); openDialog(); return; }
  if (ctrl && k === 'w') { e.preventDefault(); closeTab(cur); return; }
  if (ctrl && k === 'tab') { e.preventDefault(); nextTab(e.shiftKey ? -1 : 1); return; }
  if (ctrl && k === 'pagedown') { e.preventDefault(); nextTab(1); return; }
  if (ctrl && k === 'pageup') { e.preventDefault(); nextTab(-1); return; }
  if (typing) return;
  if (ctrl && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (ctrl && k === 'y') { e.preventDefault(); redo(); return; }
  if (ctrl && k === 'a') { e.preventDefault(); if (S.tool !== 'select') setTool('select'); ink.selectAll(); return; }
  if (ctrl && k === 'd') { e.preventDefault(); ink.duplicateSelection(); return; }
  if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); viewer.zoomBy(1.2); return; }
  if (ctrl && k === '-') { e.preventDefault(); viewer.zoomBy(1 / 1.2); return; }
  if (ctrl && k === '0') { e.preventDefault(); viewer.fitWidth(); return; }
  if (ctrl || e.altKey) return;
  if (k === 'f4') { toggleSidebar(); return; }
  if (k === 'f11') { e.preventDefault(); api.toggleFullscreen(); return; }
  if (k === 'delete' || k === 'backspace') { if (ink.deleteSelection()) e.preventDefault(); return; }
  if (k === 'escape') { ink.clearSelection(); $('menu').hidden = true; closeBookmarks(); return; }
  if (KEYMAP[k] && !e.shiftKey) { setTool(KEYMAP[k]); return; }
  if (k === '[' || k === ']') {
    const key = S.tool;
    const rg = RANGE[key];
    if (rg && S.tools[key] && key !== 'text') { const c = S.tools[key]; c.w = Math.max(rg[0], Math.min(rg[1], c.w + (k === ']' ? rg[2] * 2 : -rg[2] * 2))); persist(); renderProps(); }
    return;
  }
  const vh = scroller.clientHeight;
  switch (k) {
    case 'pagedown': scroller.scrollBy({ top: vh * 0.9 }); e.preventDefault(); break;
    case 'pageup': scroller.scrollBy({ top: -vh * 0.9 }); e.preventDefault(); break;
    case 'home': viewer.goToPage(0); e.preventDefault(); break;
    case 'end': viewer.goToPage(viewer.count - 1); e.preventDefault(); break;
    case 'arrowdown': scroller.scrollBy({ top: 70 }); e.preventDefault(); break;
    case 'arrowup': scroller.scrollBy({ top: -70 }); e.preventDefault(); break;
    case 'arrowleft': scroller.scrollBy({ left: -70 }); e.preventDefault(); break;
    case 'arrowright': scroller.scrollBy({ left: 70 }); e.preventDefault(); break;
  }
}
addEventListener('keydown', onKey, true);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
buildToolbar();
bindUI();
renderProps();
updateUI();
refreshToolbar();
updateBookmarkButton();
// Start-up: re-open the documents of the last session (at the position they were left at), then a file given on the command line.
(async () => {
  let f = null;
  try { f = await api.initialFile(); } catch { /* ignore */ }
  let active = null;
  try {
    const r = await api.restoreSession();
    for (const p of r.tabs || []) {
      const ok = await openPath(p, { background: true, quiet: true, label: 'Restoring your documents…' });
      if (!ok) api.memForget(p);
    }
    active = (r.active && tabs.find((t) => samePath(t.path, r.active))) || null;
  } catch (e) { console.error(e); }
  restoring = false;
  if (f) await openPath(f, { quiet: true });
  else if (active) activate(active);
  else if (tabs.length) activate(tabs[tabs.length - 1]);
  pushMemory();
})();

// handle used by the automated tests
window.__penpdf = {
  get viewer() { return viewer; }, get store() { return store; }, get ink() { return ink; }, get input() { return input; },
  get tab() { return cur; }, get tabs() { return tabs; }, S, save, openPath, setTool, buildPayload, undo, redo, renderProps,
  activate, closeTab, duplicatePage, deletePage, createDocument, newDocument, loadOutline, toggleBookmarks, gotoBookmark, setPropsHidden, isDirty,
  requestWindowClose, addPageDirect: (spec) => pageJob('Adding page…', async (t) => {
    const e = { kind: 'insert', at: spec.at, op: { kind: 'blank', at: spec.at, width: spec.width, height: spec.height, style: spec.style }, annots: [] };
    await insertPageDo(t, e); t.store.pushPageEntry(e);
  }),
};
