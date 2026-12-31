'use strict';
const { app, BrowserWindow, ipcMain, dialog, protocol, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const pdfio = require('./pdfio');
const { Memory } = require('./memory');

// Tests (and anyone who wants a separate profile) can point the app at another data folder.
if (process.env.PENPDF_USERDATA) app.setPath('userData', process.env.PENPDF_USERDATA);

// Remembers the open documents and where you were in them (see memory.js)
let memory = null;
const getMemory = () => memory || (memory = new Memory(path.join(app.getPath('userData'), 'memory.json')).load());
const searchRoots = () => ['desktop', 'documents', 'downloads'].map((n) => { try { return app.getPath(n); } catch { return null; } }).filter(Boolean);

// ---------------------------------------------------------------------------
// Custom app:// protocol so ES modules, web workers and fetch() work reliably
// (file:// has too many restrictions for pdf.js's module worker + wasm).
// ---------------------------------------------------------------------------
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.icc': 'application/octet-stream',
};

function registerProtocol() {
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const base = rel.startsWith('/vendor/') ? __dirname : path.join(__dirname, 'src');
      const full = path.normalize(path.join(base, rel));
      const allowedRoots = [path.join(__dirname, 'src'), path.join(__dirname, 'vendor')];
      if (!allowedRoots.some((r) => full.startsWith(r + path.sep))) return new Response('Forbidden', { status: 403 });
      const data = await fs.promises.readFile(full);
      const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
      return new Response(data, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
    } catch (e) {
      return new Response('Not found', { status: 404 });
    }
  });
}

// ---------------------------------------------------------------------------
// Per-tab document sessions (a window can hold several documents, each in its own tab)
// ---------------------------------------------------------------------------
const sessions = new Map(); // `${webContents.id}:${tab}` -> { path, name, clean, canSave }
const dirty = new Map();    // webContents.id -> boolean (any tab has unsaved changes)
const forceClose = new Set();
let initialFile = null;
let tabCounter = 0;
const skey = (wc, tab) => `${wc.id}:${tab}`;
const getSession = (wc, tab) => sessions.get(skey(wc, tab));

function argFile(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args.find((a) => /\.pdf$/i.test(a) && fs.existsSync(a)) || null;
}

async function openFile(wc, p) {
  try {
    const buf = await fs.promises.readFile(p);
    const x = await pdfio.extract(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    const name = path.basename(p);
    const tab = ++tabCounter;
    sessions.set(skey(wc, tab), { path: p, name, clean: x.bytes, canSave: x.canSave });
    try { app.addRecentDocument(p); } catch { /* ignore */ }
    let view = null;
    try { const e = getMemory().lookup(p); view = e && e.view || null; } catch { /* ignore */ }
    return { ok: true, tab, path: p, name, bytes: x.bytes, annots: x.annots, canSave: x.canSave, warning: x.warning || null, view };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

ipcMain.handle('open-dialog', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    title: 'Open PDF', properties: ['openFile'], filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return r.filePaths[0];
});

ipcMain.handle('open-path', (e, p) => openFile(e.sender, p));

// A new, unsaved document: it only exists in memory until the user saves it (the save dialog then asks where).
ipcMain.handle('new-doc', async (e, spec) => {
  try {
    const sp = spec || {};
    const style = ['blank', 'lined', 'grid'].includes(sp.style) ? sp.style : 'blank';
    const bytes = await pdfio.createBlank({ count: sp.count, width: sp.width, height: sp.height, style });
    const name = String(sp.name || 'Untitled').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) || 'Untitled';
    const tab = ++tabCounter;
    sessions.set(skey(e.sender, tab), { path: '', name, clean: bytes, canSave: true });
    return { ok: true, tab, path: '', name, bytes, annots: {}, canSave: true, warning: null, untitled: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
ipcMain.handle('initial-file', () => { const f = initialFile; initialFile = null; return f; });

// Position memory: the window reports its open documents + views; at start-up it asks which ones to reopen.
ipcMain.on('mem-snapshot', (_e, snap) => { try { getMemory().snapshot(snap); } catch { /* ignore */ } });
ipcMain.on('mem-forget', (_e, p) => { try { getMemory().forgetPath(p); } catch { /* ignore */ } });
ipcMain.on('mem-final', (e, snap) => { try { const m = getMemory(); m.snapshot(snap); m.flush(); } catch { /* ignore */ } e.returnValue = true; });
ipcMain.handle('restore-session', async () => {
  try {
    const m = getMemory();
    const r = await m.restoreSession(searchRoots());
    m.flush();
    setTimeout(() => { m.prune(searchRoots()).then(() => m.flush()).catch(() => {}); }, 5000);
    return r;
  } catch { return { tabs: [], active: null }; }
});
ipcMain.on('close-tab', (e, tab) => { sessions.delete(skey(e.sender, tab)); });

// Page structure changes (duplicate / insert blank / remove): done on the in-memory "clean" copy
ipcMain.handle('page-op', async (e, { tab, op }) => {
  const s = getSession(e.sender, tab);
  if (!s) return { ok: false, error: 'No document is open.' };
  if (!s.canSave) return { ok: false, error: 'Pages cannot be changed in this PDF (it is encrypted or damaged).' };
  try {
    const r = await pdfio.pageOp(s.clean, op);
    s.clean = r.bytes;
    return { ok: true, bytes: r.bytes, trash: r.trash };
  } catch (err) {
    console.error('page-op failed', err);
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle('save', async (e, { tab, payload, mode }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const s = getSession(e.sender, tab);
  if (!s) return { ok: false, error: 'No document is open.' };
  if (!s.canSave && mode === 'save') return { ok: false, error: 'This PDF cannot be saved in place (it is encrypted or damaged). Use "Save a copy" instead.' };
  try {
    let target = s.path;
    if (mode === 'saveAs' || mode === 'export' || !target) {
      const base = path.basename(s.name, '.pdf');
      const fresh = !s.path;   // a new document that has never been saved
      const suggestion = fresh
        ? path.join(app.getPath('documents'), mode === 'export' ? `${base} (flattened).pdf` : `${base}.pdf`)
        : path.join(path.dirname(s.path), mode === 'export' ? `${base} (flattened).pdf` : `${base} (annotated).pdf`);
      const title = mode === 'export' ? 'Export flattened PDF' : fresh ? 'Save document' : 'Save a copy';
      const r = await dialog.showSaveDialog(win, { title, defaultPath: suggestion, filters: [{ name: 'PDF documents', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      target = r.filePath;
    }
    if (!/\.pdf$/i.test(target)) target += '.pdf';
    const bytes = await pdfio.build(s.clean, payload, { flatten: mode === 'export' });
    await pdfio.writeAtomic(target, bytes);
    if (mode === 'save' || mode === 'saveAs') {
      s.path = target; s.name = path.basename(target);
      try { app.addRecentDocument(target); } catch { /* ignore */ }
    }
    return { ok: true, path: target, name: path.basename(target), count: Object.values(payload.pages || {}).reduce((n, l) => n + l.length, 0) };
  } catch (err) {
    console.error('save failed', err);
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle('confirm-discard', async (e, arg) => {
  const { name, untitled } = typeof arg === 'string' ? { name: arg, untitled: false } : (arg || {});
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    title: 'Unsaved changes',
    message: untitled ? `Save "${name}"?` : `Save changes to "${name}"?`,
    detail: untitled ? 'This new document has not been saved yet. It will be deleted if you don\'t save it.' : 'Your annotations will be lost if you don\'t save them.',
  });
  return ['save', 'discard', 'cancel'][r.response];
});

ipcMain.handle('message', async (e, { type, title, message }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  await dialog.showMessageBox(win, { type: type || 'info', title: title || 'PenPDF', message: message || '', buttons: ['OK'] });
});

ipcMain.on('dirty', (e, d) => { dirty.set(e.sender.id, !!d); });
ipcMain.on('close-now', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win) { forceClose.add(win.webContents.id); win.close(); }
});
ipcMain.on('toggle-fullscreen', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win) win.setFullScreen(!win.isFullScreen());
});

// ---------------------------------------------------------------------------
// Window + menu
// ---------------------------------------------------------------------------
function send(win, cmd) { if (win && !win.isDestroyed()) win.webContents.send('menu', cmd); }

function buildMenu() {
  const focused = () => BrowserWindow.getFocusedWindow();
  const t = [
    { label: 'File', submenu: [
      { label: 'New document…\tCtrl+N', click: () => send(focused(), 'newDoc') },
      { label: 'Open…\tCtrl+O', click: () => send(focused(), 'open') },
      { label: 'Save\tCtrl+S', click: () => send(focused(), 'save') },
      { label: 'Save a copy…\tCtrl+Shift+S', click: () => send(focused(), 'saveAs') },
      { label: 'Export flattened PDF…', click: () => send(focused(), 'export') },
      { label: 'Close tab\tCtrl+W', click: () => send(focused(), 'closeTab') },
      { type: 'separator' },
      { label: 'Quit', role: 'quit' },
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo\tCtrl+Z', click: () => send(focused(), 'undo') },
      { label: 'Redo\tCtrl+Y', click: () => send(focused(), 'redo') },
    ] },
    { label: 'View', submenu: [
      { label: 'Zoom in\tCtrl++', click: () => send(focused(), 'zoomIn') },
      { label: 'Zoom out\tCtrl+-', click: () => send(focused(), 'zoomOut') },
      { label: 'Fit width\tCtrl+0', click: () => send(focused(), 'fitWidth') },
      { label: 'Fit page', click: () => send(focused(), 'fitPage') },
      { label: 'Toggle page list\tF4', click: () => send(focused(), 'sidebar') },
      { label: 'Full screen\tF11', click: () => send(focused(), 'fullscreen') },
      { type: 'separator' },
      { label: 'Developer tools', accelerator: 'CmdOrCtrl+Shift+I', click: () => { const w = focused(); if (w) w.webContents.toggleDevTools(); } },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 720, minHeight: 480,
    backgroundColor: '#1b1c1f', title: `PenPDF — ${require("./package.json").version}`, autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  win.on('page-title-updated', (e) => e.preventDefault());   // the window title stays "PenPDF — version" (document names are in the tabs)
  const id = win.webContents.id;
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  win.webContents.on('before-input-event', (event, input) => {
    // Stop Chromium's built-in page zoom shortcuts; the app has its own zoom.
    if (input.type === 'keyDown' && (input.control || input.meta) && ['=', '+', '-', '0'].includes(input.key)) {
      win.webContents.send('menu', input.key === '-' ? 'zoomOut' : input.key === '0' ? 'fitWidth' : 'zoomIn');
      event.preventDefault();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
  win.on('close', (e) => {
    if (forceClose.has(id) || !dirty.get(id)) return;
    e.preventDefault();
    win.webContents.send('request-close');
  });
  win.on('closed', () => { for (const k of [...sessions.keys()]) if (k.startsWith(id + ':')) sessions.delete(k); dirty.delete(id); forceClose.delete(id); });
  win.loadURL('app://local/index.html');
  return win;
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = argFile(argv);
    if (f) win.webContents.send('open-request', f);
  });
  app.on('open-file', (e, p) => { e.preventDefault(); initialFile = p; const w = BrowserWindow.getAllWindows()[0]; if (w) w.webContents.send('open-request', p); });

  app.whenReady().then(() => {
    registerProtocol();
    buildMenu();
    initialFile = argFile(process.argv);
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('before-quit', () => { try { if (memory) memory.flush(); } catch { /* ignore */ } });
  app.on('window-all-closed', () => { app.quit(); });
}
