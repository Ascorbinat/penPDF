'use strict';
// Remembers which PDFs were open and where you were in each of them.
//
//   docs     one entry per document: its path, a file identity (volume + file id, size) and the last view
//            { page, y, x, z, fit } so it can be re-opened exactly where you left off
//   session  the paths that were open in the window, in tab order, and the active one
//
// Everything lives in one small JSON file in the app's data folder. Moving / renaming a PDF is tracked through
// the file identity (on the same volume a rename or move keeps the file id); as a fallback a file with the same
// name and size is accepted. A file that cannot be found any more is quietly forgotten.
const fs = require('fs');
const path = require('path');

const MAX_DOCS = 300;
const win = process.platform === 'win32';
const norm = (p) => { const r = path.resolve(String(p)).replace(/\\/g, '/'); return win || process.platform === 'darwin' ? r.toLowerCase() : r; };
const baseKey = (p) => { const b = path.basename(String(p)); return win || process.platform === 'darwin' ? b.toLowerCase() : b; };

/** Identity of the file at p, or null when it cannot be read. dev + ino stay the same when a file is renamed or moved on one volume. */
function idOf(p) {
  try {
    const s = fs.statSync(p, { bigint: true });
    if (!s.isFile()) return null;
    return { dev: s.dev ? String(s.dev) : '', ino: s.ino ? String(s.ino) : '', size: Number(s.size), mtime: Math.round(Number(s.mtimeMs)) };
  } catch { return null; }
}

const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
function cleanView(v) {
  if (!v || typeof v !== 'object') return null;
  const page = Math.floor(num(v.page, 0, 1e6, NaN));
  if (!Number.isFinite(page)) return null;
  return {
    page, y: Math.round(num(v.y, -1e5, 1e5, 0) * 100) / 100, x: Math.round(num(v.x, -1e5, 1e5, 0) * 100) / 100,
    z: Math.round(num(v.z, 0.05, 20, 1) * 10000) / 10000, fit: v.fit === 'width' || v.fit === 'page' ? v.fit : null,
  };
}

class Memory {
  constructor(file) {
    this.file = file;
    this.docs = [];
    this.session = { tabs: [], active: null };
    this._timer = null;
    this._dirty = false;
  }

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && j.v === 1) {
        this.docs = (Array.isArray(j.docs) ? j.docs : []).filter((d) => d && typeof d.path === 'string' && d.path).map((d) => ({
          path: d.path, name: String(d.name || path.basename(d.path)), dev: String(d.dev || ''), ino: String(d.ino || ''),
          size: Number(d.size) || 0, mtime: Number(d.mtime) || 0, view: cleanView(d.view), t: Number(d.t) || 0, idT: 0,
        }));
        const s = j.session || {};
        this.session = {
          tabs: (Array.isArray(s.tabs) ? s.tabs : []).filter((p) => typeof p === 'string' && p),
          active: typeof s.active === 'string' ? s.active : null,
        };
      }
    } catch { /* no file yet, or unreadable: start empty */ }
    return this;
  }

  // ------------------------------------------------------------------ persistence
  _write() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const out = {
        v: 1,
        docs: this.docs.map(({ path: p, name, dev, ino, size, mtime, view, t }) => ({ path: p, name, dev, ino, size, mtime, view, t })),
        session: this.session,
      };
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(out));
      fs.renameSync(tmp, this.file);
    } catch { /* not critical */ }
  }
  schedule() {
    this._dirty = true;
    if (!this._timer) this._timer = setTimeout(() => { this._timer = null; this.flush(); }, 1200);
  }
  flush() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (!this._dirty) return;
    this._dirty = false;
    this._write();
  }

  // ------------------------------------------------------------------ lookup
  /**
   * Is the file with identity `id` the one this entry was made for? A file id alone is not enough: file systems hand out
   * the ids of deleted files again. Renaming / moving keeps the modification time, saving here refreshes both numbers.
   */
  static same(e, id) {
    return !!(e.dev && e.ino && id.dev === e.dev && id.ino === e.ino && (id.size === e.size || (id.mtime && id.mtime === e.mtime)));
  }

  byPath(p) { const k = norm(p); return this.docs.find((d) => norm(d.path) === k) || null; }

  /** Entry for a file that is not stored under this path (moved / renamed / copied): same file id first, then same name + size. */
  byIdentity(p, id) {
    id = id || idOf(p);
    if (!id) return null;
    const e = this.docs.find((d) => Memory.same(d, id) && !fs.existsSync(d.path));
    if (e) return e;
    const k = baseKey(p);
    return this.docs.find((d) => baseKey(d.path) === k && d.size === id.size && norm(d.path) !== norm(p) && !fs.existsSync(d.path)) || null;
  }

  /** The stored entry for p (following a move), or null. Does not create anything. */
  lookup(p) {
    const e = this.byPath(p);
    if (e) return e;
    const id = idOf(p);
    const m = id && this.byIdentity(p, id);
    if (m) { this._moved(m, p, id); return m; }
    return null;
  }

  _moved(e, p, id) {
    // another entry may already sit at the new path: the moved one wins (it carries the history), the other is dropped
    const old = e.path;
    this.docs = this.docs.filter((d) => d === e || norm(d.path) !== norm(p));
    e.path = p; e.name = path.basename(p);
    if (id) { e.dev = id.dev; e.ino = id.ino; e.size = id.size; e.mtime = id.mtime; e.idT = Date.now(); }
    this.session.tabs = this.session.tabs.map((t) => (norm(t) === norm(old) ? p : t));
    if (this.session.active && norm(this.session.active) === norm(old)) this.session.active = p;
    this.schedule();
  }

  /** Entry for p, created if needed, with a fresh file identity. */
  upsert(p) {
    let e = this.lookup(p);
    const now = Date.now();
    if (!e) {
      e = { path: p, name: path.basename(p), dev: '', ino: '', size: 0, mtime: 0, view: null, t: now, idT: 0 };
      this.docs.push(e);
    }
    if (now - (e.idT || 0) > 1500) {
      const id = idOf(p);
      if (id) { e.dev = id.dev; e.ino = id.ino; e.size = id.size; e.mtime = id.mtime; }
      e.idT = now;
    }
    return e;
  }

  /** What the window reports: the open documents (with their view) in tab order. */
  snapshot(snap) {
    if (!snap || !Array.isArray(snap.tabs)) return;
    const now = Date.now();
    const tabs = [];
    for (const t of snap.tabs) {
      if (!t || typeof t.path !== 'string' || !t.path) continue;
      const e = this.upsert(t.path);
      const v = cleanView(t.view);
      if (v) e.view = v;
      e.t = now;
      tabs.push(t.path);
    }
    this.session = { tabs, active: typeof snap.active === 'string' ? snap.active : null };
    if (this.docs.length > MAX_DOCS) {
      const keep = new Set(tabs.map(norm));
      this.docs.sort((a, b) => b.t - a.t);
      this.docs = this.docs.filter((d, i) => i < MAX_DOCS || keep.has(norm(d.path)));
    }
    this.schedule();
  }

  forget(e) {
    this.docs = this.docs.filter((d) => d !== e);
    this.session.tabs = this.session.tabs.filter((t) => norm(t) !== norm(e.path));
    if (this.session.active && norm(this.session.active) === norm(e.path)) this.session.active = null;
    this.schedule();
  }

  forgetPath(p) { const e = this.byPath(p); if (e) this.forget(e); else { this.session.tabs = this.session.tabs.filter((t) => norm(t) !== norm(p)); this.schedule(); } }

  // ------------------------------------------------------------------ finding files that moved
  /**
   * Looks for files that are no longer where they were. Searches the old folder and its parent first, then the usual
   * places (Desktop, Documents, Downloads). Returns Map(entry -> new path) for the ones it found.
   */
  async locate(entries, extraRoots = [], budgetMs = 2500) {
    const found = new Map();
    if (!entries.length) return found;
    const deadline = Date.now() + budgetMs;
    const want = entries.map((e) => ({ e, key: baseKey(e.path), exact: null, weak: null }));
    const skip = /^(\.|node_modules$|\$recycle\.bin$|appdata$|windows$|program files|programdata$|system volume information$)/i;
    let visited = 0;

    const scan = async (root, maxDepth) => {
      const queue = [[root, 0]];
      while (queue.length) {
        if (Date.now() > deadline || visited > 40000) return;
        const [dir, depth] = queue.shift();
        let list;
        try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
        visited += list.length;
        for (const d of list) {
          const full = path.join(dir, d.name);
          if (d.isDirectory()) { if (depth < maxDepth && !skip.test(d.name)) queue.push([full, depth + 1]); continue; }
          if (!/\.pdf$/i.test(d.name)) continue;
          let st = null;
          for (const w of want) {
            if (w.exact) continue;
            const sameName = baseKey(full) === w.key;
            if (!sameName && !(w.e.dev && w.e.ino)) continue;
            if (!st) { try { st = await fs.promises.stat(full, { bigint: true }); } catch { break; } }
            if (Memory.same(w.e, { dev: String(st.dev), ino: String(st.ino), size: Number(st.size), mtime: Math.round(Number(st.mtimeMs)) })) w.exact = full;
            else if (sameName && Number(st.size) === w.e.size && !w.weak) w.weak = full;
          }
          if (want.every((w) => w.exact)) return;
        }
      }
    };

    const near = [];
    for (const e of entries) { const d = path.dirname(e.path); near.push([d, 3], [path.dirname(d), 2]); }
    const phases = [near, [...extraRoots.map((r) => [r, 4])]];
    for (const roots of phases) {
      const seen = new Set();
      for (const [r, depth] of roots) {
        const k = norm(r);
        if (!r || seen.has(k)) continue;
        seen.add(k);
        try { if (!fs.statSync(r).isDirectory()) continue; } catch { continue; }
        await scan(r, depth);
        if (want.every((w) => w.exact) || Date.now() > deadline) break;
      }
      if (want.every((w) => w.exact || w.weak) || Date.now() > deadline) break;
    }
    for (const w of want) { const p = w.exact || w.weak; if (p) found.set(w.e, p); }
    return found;
  }

  /** The drive / share the file was on is not there right now (unplugged USB stick, VPN off): do not forget its documents. */
  _offline(p) {
    try { const root = path.parse(path.resolve(p)).root; return !!root && !fs.existsSync(root); } catch { return false; }
  }

  /**
   * Start-up: the open documents of the last session. Files that were moved or renamed are followed; files that
   * are gone are dropped without any message.
   */
  async restoreSession(extraRoots) {
    const out = [];
    const missing = [];
    for (const p of this.session.tabs) {
      if (fs.existsSync(p)) { out.push({ path: p }); continue; }
      const e = this.byPath(p);
      if (e && !this._offline(p)) missing.push({ p, e });
      else if (e) out.push({ path: p, offline: true });
    }
    let moved = new Map();
    if (missing.length) moved = await this.locate(missing.map((m) => m.e), extraRoots);
    const tabs = [];
    for (const p of this.session.tabs) {
      const hit = out.find((o) => o.path === p);
      if (hit) { if (!hit.offline) tabs.push(p); continue; }
      const m = missing.find((x) => x.p === p);
      const np = m && moved.get(m.e);
      if (np) { this._moved(m.e, np, idOf(np)); tabs.push(np); }
      else if (m) this.forget(m.e);
    }
    let active = this.session.active;
    const hitActive = active && missing.find((x) => x.p === active);
    if (hitActive) active = moved.get(hitActive.e) || null;
    this.session = { tabs: [...tabs], active: active && tabs.some((t) => norm(t) === norm(active)) ? active : null };
    this.schedule();
    return { tabs, active: this.session.active };
  }

  /** Background clean-up: documents whose file has disappeared are followed if they moved, otherwise forgotten. */
  async prune(extraRoots) {
    const gone = this.docs.filter((d) => !fs.existsSync(d.path) && !this._offline(d.path));
    if (!gone.length) return 0;
    const moved = await this.locate(gone, extraRoots, 3000);
    for (const e of gone) {
      const np = moved.get(e);
      if (np && !this.byPath(np)) this._moved(e, np, idOf(np));
      else this.forget(e);
    }
    return gone.length;
  }
}

module.exports = { Memory, idOf, cleanView, norm };
