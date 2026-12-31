// Plain-node tests for memory.js:  node test/memory.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Memory } = require('../memory');

let bad = 0;
const check = (n, ok, x) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!ok) bad++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'penpdf-mem-'));
const mk = (rel, body = 'x'.repeat(100)) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
const V = (page, y = 0) => ({ page, y, x: 0, z: 1.5, fit: null });

(async () => {
  const store = path.join(tmp, 'ud', 'memory.json');
  let m = new Memory(store).load();

  // persistence
  const a = mk('docs/a.pdf', 'A'.repeat(300)), b = mk('docs/b.pdf', 'B'.repeat(310)), far = mk('docs/far.pdf', 'F'.repeat(320)), gone = mk('docs/gone.pdf', 'G'.repeat(330));
  m.snapshot({ tabs: [a, b, far, gone].map((p, i) => ({ path: p, view: V(i + 1, 10 * i) })), active: b });
  m.flush();
  m = new Memory(store).load();
  check('session survives a restart', JSON.stringify(m.session.tabs) === JSON.stringify([a, b, far, gone]) && m.session.active === b);
  check('view survives a restart', m.byPath(b).view.page === 2 && m.byPath(b).view.y === 10);

  // moves: one the scan can reach, one it can not, one deleted
  const b2 = path.join(tmp, 'docs/sub/deeper/b_renamed.pdf');
  fs.mkdirSync(path.dirname(b2), { recursive: true }); fs.renameSync(b, b2);
  const farDir = fs.mkdtempSync(path.join(os.tmpdir(), 'penpdf-far-'));
  const far2 = path.join(farDir, 'far.pdf'); fs.renameSync(far, far2);
  fs.unlinkSync(gone);
  const r = await m.restoreSession([]);
  check('renamed + moved (one folder level down) is followed', r.tabs.includes(b2) && !r.tabs.includes(b), r.tabs.map((p) => path.relative(tmp, p)));
  check('active tab follows the move', r.active === b2, r.active);
  check('a file that is nowhere to be found is dropped silently', r.tabs.length === 2 && !r.tabs.includes(far2));
  check('...and removed from the history', !m.docs.some((d) => /gone\.pdf|far\.pdf/.test(d.path)));
  check('position stays with the moved file', m.byPath(b2) && m.byPath(b2).view.page === 2);

  // a moved file is also recognised when it is opened by hand (lookup by identity / name + size)
  const c = mk('docs/c.pdf', 'C'.repeat(350));
  m.snapshot({ tabs: [{ path: c, view: V(7, 3) }], active: c });
  const c2 = path.join(tmp, 'elsewhere/c_new_name.pdf'); fs.mkdirSync(path.dirname(c2), { recursive: true }); fs.renameSync(c, c2);
  check('open by hand after rename: found by file id', m.lookup(c2) && m.lookup(c2).view.page === 7);
  const d = mk('docs/d.pdf', 'D'.repeat(360));
  m.snapshot({ tabs: [{ path: d, view: V(4, 1) }], active: d });
  const d2 = path.join(tmp, 'copy/d.pdf'); fs.mkdirSync(path.dirname(d2), { recursive: true }); fs.copyFileSync(d, d2); fs.unlinkSync(d);
  check('copy with the same name + size (new file id) is recognised', m.lookup(d2) && m.lookup(d2).view.page === 4);

  // file ids are re-used by file systems: a different file that got a deleted file's id must NOT inherit its position
  const e = mk('docs/e.pdf', 'E'.repeat(370));
  m.snapshot({ tabs: [{ path: e, view: V(9, 9) }], active: e });
  const ent = m.byPath(e);
  const stranger = mk('docs/stranger_name.pdf', 'S'.repeat(111));
  fs.utimesSync(stranger, new Date(Date.now() - 86400000), new Date(Date.now() - 86400000));   // created on another day (the file system clock is coarse)
  const st = fs.statSync(stranger, { bigint: true });
  ent.dev = String(st.dev); ent.ino = String(st.ino);   // pretend e.pdf once had this file id
  fs.unlinkSync(e);
  check('a recycled file id with other size + date does not match', m.lookup(stranger) === null);

  // robustness
  fs.writeFileSync(store, '{ not json');
  check('a damaged data file just starts empty', new Memory(store).load().docs.length === 0);
  const big = new Memory(path.join(tmp, 'big.json'));
  for (let i = 0; i < 450; i++) big.snapshot({ tabs: [{ path: path.join(tmp, `n${i}.pdf`), view: V(i) }], active: null });
  check('history is capped', big.docs.length <= 300, big.docs.length);

  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(farDir, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
