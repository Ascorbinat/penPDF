// Session / position memory. Run in phases against ONE data folder (PENPDF_USERDATA), with file changes in between:
//   TEST_PHASE=a  open 5 PDFs, put each at its own position, close the window
//   (shell)       delete c.pdf, move + rename d.pdf, rename e.pdf
//   TEST_PHASE=b  everything comes back, at the same places; close + re-open a tab; leave f.pdf + g.pdf closed
//   (shell)       delete g.pdf, replace f.pdf by a copy in another folder (new file id)
//   TEST_PHASE=c  closed documents re-open where they were, even after being deleted / copied; the history is cleaned up
const fs = require('fs');
const path = require('path');
const ROOT = '/tmp/mem';
const UD = process.env.PENPDF_USERDATA;
const phase = process.env.TEST_PHASE || 'a';
let bad = 0;
const check = (name, ok, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); if (!ok) bad++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const sameView = (a, b) => !!a && !!b && a.page === b.page && near(a.y, b.y, 0.6) && near(a.x, b.x, 0.6) && near(a.z, b.z, 0.002) && (a.fit || null) === (b.fit || null);

async function makePdf(file, n, w, h) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) {
    const pg = doc.addPage([w, h]);
    pg.drawText(`${path.basename(file)}  page ${i + 1}`, { x: 40, y: h - 60, size: 28, font, color: rgb(0.1, 0.1, 0.4) });
    for (let k = 1; k < 12; k++) pg.drawText(`line ${k} on page ${i + 1}`, { x: 40, y: h - 60 - k * 55, size: 14, font });
  }
  fs.writeFileSync(file, await doc.save());
}

module.exports = async ({ run, sleep, win }) => {
  const P = (code) => run(`(async()=>{ const P = window.__penpdf; ${code} })()`);
  const waitTabs = async (n) => { for (let i = 0; i < 80; i++) { if (await run(`!!window.__penpdf && window.__penpdf.tabs.length >= ${n}`)) break; await sleep(250); } await sleep(1500); };
  const views = () => P(`return JSON.stringify(P.tabs.map(t => ({ path: t.path, view: t.viewer.getView() })))`).then(JSON.parse);
  const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  const mem = () => read(path.join(UD, 'memory.json'));
  const closeWindow = async () => { const closed = new Promise((r) => win.once('closed', r)); win.close(); await closed; await sleep(500); };

  if (phase === 'a') {
    fs.rmSync(ROOT, { recursive: true, force: true });
    fs.mkdirSync(ROOT + '/docs', { recursive: true });
    await makePdf(ROOT + '/docs/a.pdf', 12, 612, 792);
    await makePdf(ROOT + '/docs/b.pdf', 8, 595, 842);
    await makePdf(ROOT + '/docs/c.pdf', 6, 612, 792);
    await makePdf(ROOT + '/docs/d.pdf', 5, 842, 595);
    await makePdf(ROOT + '/docs/e.pdf', 4, 612, 792);
    await makePdf(ROOT + '/docs/f.pdf', 7, 612, 792);
    await makePdf(ROOT + '/docs/g.pdf', 3, 612, 792);
    await sleep(1500);
    check('fresh profile: nothing to restore', (await run('window.__penpdf.tabs.length')) === 0);
    for (const n of ['a', 'b', 'c', 'd', 'e']) await P(`await P.openPath('${ROOT}/docs/${n}.pdf')`);
    check('five tabs open', (await run('window.__penpdf.tabs.length')) === 5);
    const tabAt = (n) => P(`P.activate(P.tabs.find(t => t.path.endsWith('/${n}.pdf')))`);
    const place = async (n, js) => { await tabAt(n); await sleep(400); await P(js); await sleep(300); };
    await place('a', `P.viewer.setZoom(1.4); P.viewer.scroller.scrollTop = P.viewer.topOf(6) + 137.5 * 1.4 - 11;`);
    await place('b', `P.viewer.fitWidth(); P.viewer.goToPage(4); P.viewer.scroller.scrollTop += 85;`);
    await place('c', `P.viewer.setZoom(0.8); P.viewer.goToPage(3);`);
    await place('d', `P.viewer.setZoom(3); P.viewer.scroller.scrollTop = P.viewer.topOf(2) + 40 * 3; P.viewer.scroller.scrollLeft = 260;`);
    await place('e', `P.viewer.fitPage(); P.viewer.goToPage(2);`);
    await tabAt('b');
    await sleep(1200);   // lets the debounced report go out; the last move below is only caught by the final report
    await P(`P.viewer.scroller.scrollTop += 61`);
    const exp = await views();
    exp.forEach((t) => console.log('  saved', path.basename(t.path), JSON.stringify(t.view)));
    fs.writeFileSync(ROOT + '/expected.json', JSON.stringify({ exp, active: await run('window.__penpdf.tab.path') }));
    check('views differ per document', new Set(exp.map((t) => JSON.stringify(t.view))).size === 5);
    await closeWindow();
    return process.exitCode = bad ? 1 : 0;
  }

  const { exp, active } = read(ROOT + '/expected.json');
  const E = (n) => (exp.find((t) => path.basename(t.path) === n) || {}).view;

  if (phase === 'b') {
    await waitTabs(4);
    const got = await views();
    console.log('  restored:', got.map((t) => path.basename(t.path)).join(', '));
    check('c.pdf (deleted) was dropped silently, others restored in order', JSON.stringify(got.map((t) => path.basename(t.path))) === JSON.stringify(['a.pdf', 'b.pdf', 'dd_new.pdf', 'e_renamed.pdf']));
    check('moved + renamed file found at its new place', got.some((t) => t.path === ROOT + '/other/sub/dd_new.pdf'));
    check('renamed file found', got.some((t) => t.path === ROOT + '/docs/e_renamed.pdf'));
    const byName = (n) => (got.find((t) => path.basename(t.path) === n) || {}).view;
    const pairs = [['a.pdf', 'a.pdf'], ['b.pdf', 'b.pdf'], ['dd_new.pdf', 'd.pdf'], ['e_renamed.pdf', 'e.pdf']];
    for (const [now, was] of pairs) check(`position of ${was} (${now}) is exactly where it was`, sameView(byName(now), E(was)), [byName(now), E(was)]);
    check('the tab that was active is active again', (await run('window.__penpdf.tab.path')) === active, await run('window.__penpdf.tab.path'));
    check('no dialog / error shown while restoring', (await run('!document.querySelector(".busy:not(.hidden)")')));
    check('c.pdf is gone from the history', !mem().docs.some((d) => /\/c\.pdf$/.test(d.path)));

    // close a document, move elsewhere in another one, re-open the closed one: it comes back to its place
    await P(`P.activate(P.tabs.find(t => t.path.endsWith('/a.pdf'))); await new Promise(r => setTimeout(r, 300)); P.viewer.setZoom(2.1); P.viewer.scroller.scrollTop = P.viewer.topOf(9) + 222 * 2.1 - 11; P.viewer.scroller.scrollLeft = 55;`);
    await sleep(300);
    const aView = await P(`return JSON.stringify(P.viewer.getView())`).then(JSON.parse);
    await P(`await P.closeTab(P.tab)`);
    check('tab closed', (await run('window.__penpdf.tabs.length')) === 3);
    await P(`await P.openPath('${ROOT}/docs/a.pdf')`);
    await sleep(600);
    const aBack = await P(`return JSON.stringify(P.viewer.getView())`).then(JSON.parse);
    check('closed + re-opened document is at the same position', sameView(aBack, aView), [aBack, aView]);
    check('...also when opened through the same path again after a 2nd close', await (async () => {
      await P(`await P.closeTab(P.tab); await P.openPath('${ROOT}/docs/a.pdf')`); await sleep(500);
      return sameView(await P(`return JSON.stringify(P.viewer.getView())`).then(JSON.parse), aView);
    })());

    // f and g: opened, positioned, closed. They only live in the history from here on
    for (const n of ['f', 'g']) {
      await P(`await P.openPath('${ROOT}/docs/${n}.pdf')`);
      await sleep(400);
      await P(`P.viewer.setZoom(${n === 'f' ? 1.25 : 0.9}); P.viewer.scroller.scrollTop = P.viewer.topOf(${n === 'f' ? 4 : 1}) + 90;`);
      await sleep(400);
      fs.writeFileSync(`${ROOT}/${n}.view.json`, JSON.stringify(await P(`return JSON.stringify(P.viewer.getView())`).then(JSON.parse)));
      await P(`await P.closeTab(P.tab)`);
    }
    // an edit + save must not lose the position (the file id changes on every save)
    await P(`P.activate(P.tabs.find(t => t.path.endsWith('/a.pdf')))`);
    await sleep(300);
    await P(`P.setTool('fountain'); `);
    await sleep(200);
    const ino0 = fs.statSync(ROOT + '/docs/a.pdf').ino;
    const sv = await P(`await P.save('save'); return JSON.stringify(P.viewer.getView())`).then(JSON.parse);
    console.log('  a.pdf file id changed by the save:', fs.statSync(ROOT + '/docs/a.pdf').ino !== ino0);
    fs.writeFileSync(ROOT + '/a.after.json', JSON.stringify(sv));
    await sleep(1500);
    await closeWindow();
    const m = mem();
    check('history keeps f and g after closing their tabs', m.docs.some((d) => /\/f\.pdf$/.test(d.path)) && m.docs.some((d) => /\/g\.pdf$/.test(d.path)));
    return process.exitCode = bad ? 1 : 0;
  }

  if (phase === 'd' || phase === 'e') {   // started with a file on the command line (double-click in Explorer)
    await waitTabs(phase === 'd' ? 6 : 5);
    const got = await views();
    const names = got.map((t) => path.basename(t.path));
    console.log('  tabs:', names.join(', '));
    const want = phase === 'd' ? '/tmp/second.pdf' : ROOT + '/docs/a.pdf';
    check('the file from the command line is the active tab', (await run('window.__penpdf.tab.path')) === want, await run('window.__penpdf.tab.path'));
    check('the restored tabs are still there', ['b.pdf', 'dd_new.pdf', 'e_renamed.pdf', 'a.pdf', 'f.pdf'].every((n) => names.includes(n)), names);
    check('no duplicate tab', new Set(names).size === names.length, names);
    if (phase === 'e') {
      const aExp = read(ROOT + '/a.after.json');
      check('an already-open file keeps its position', sameView(got.find((t) => /\/a\.pdf$/.test(t.path)).view, aExp));
    }
    await closeWindow();
    return process.exitCode = bad ? 1 : 0;
  }

  if (phase === 'c') {
    await waitTabs(4);
    const open = (await views()).map((t) => path.basename(t.path));
    console.log('  restored:', open.join(', '));
    check('last session restored again, in the same order', JSON.stringify(open) === JSON.stringify(['b.pdf', 'dd_new.pdf', 'e_renamed.pdf', 'a.pdf']), open);
    const aNow = (await views()).find((t) => /\/a\.pdf$/.test(t.path));
    const aExp = read(ROOT + '/a.after.json');
    check('a.pdf is at the same position after it was saved', !!aNow && sameView(aNow.view, aExp), [aNow && aNow.view, aExp]);

    await P(`await P.openPath('${ROOT}/docs2/f.pdf')`);   // a copy of f.pdf (new file id, same name + size)
    await sleep(600);
    const fv = read(ROOT + '/f.view.json');
    check('copy of a closed document picks up its position (same name + size)', sameView(await P(`return JSON.stringify(P.viewer.getView())`).then(JSON.parse), fv));
    await sleep(7500);   // the background clean-up runs a few seconds after start
    const m = mem();
    check('deleted g.pdf is no longer in the history', !m.docs.some((d) => /\/g\.pdf$/.test(d.path)), m.docs.map((d) => path.basename(d.path)));
    check('history entries all point to files that exist', m.docs.every((d) => fs.existsSync(d.path)), m.docs.map((d) => d.path));
    await closeWindow();
    return process.exitCode = bad ? 1 : 0;
  }
};
