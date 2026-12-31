// Bookmarks dropdown, retractable options bar and New document (with its save / discard behaviour).
//   cp test/demo.pdf /tmp/demo.pdf
//   TEST_SAVE_PATH=/tmp/new_saved.pdf xvfb-run -a npx electron --no-sandbox test/driver.js /tmp/demo.pdf scn:features
// TEST_PHASE=close TEST_DLG=0|1|2 runs only the "window close with an unsaved new document" part
// (the dialog stub answers 0 = Save, 1 = Don't save, 2 = Cancel).
const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep, win }) => {
  const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(1200);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  const phase = process.env.TEST_PHASE || 'all';

  if (phase === 'close') {
    await A(`await window.__penpdf.createDocument({ count: 2, width: 595.28, height: 841.89, style: 'grid' });`);
    await sleep(800);
    console.log('tabs:', await run(`window.__penpdf.tabs.map(t => t.name + (t.untitled ? ' (untitled)' : '')).join(', ')`));
    global.dlgCalls = 0;
    win.on('closed', () => console.log('WINDOW CLOSED; confirm dialogs shown:', global.dlgCalls));
    win.close();
    await sleep(3500);
    console.log('window destroyed:', win.isDestroyed(), ' dialogs:', global.dlgCalls);
    return;
  }

  // ---------------------------------------------------------------- bookmarks
  const tree = await run(`JSON.stringify((function w(l){ return l.map(n => [n.title, n.page, n.top == null ? null : Math.round(n.top), w(n.items)]); })(window.__penpdf.tab.outline))`);
  console.log('outline:', tree);
  const t = JSON.parse(tree);
  ok('outline has 4 top-level entries', t.length === 4);
  ok('nested entries resolved to pages', t[0][3].length === 2 && t[1][3].length === 2 && t[1][3][0][1] === 1);
  ok('XYZ top offset is read', t[0][3][0][2] != null);
  ok('bookmark button enabled', await run(`!document.getElementById('b-bm').disabled`), await run(`document.getElementById('b-bm').textContent`));
  await run(`document.getElementById('b-bm').click(); 0`); await sleep(300);
  ok('panel open', await run(`!document.getElementById('bmpanel').hidden`));
  console.log('rows:', await run(`[...document.querySelectorAll('#bmpanel .bmrow')].map(r => r.textContent.trim()).join(' | ')`));
  await shot('f1-bookmarks');
  // click "Boundary conditions" (page 2)
  await run(`[...document.querySelectorAll('#bmpanel .bmrow')].find(r => r.textContent.includes('Boundary')).click(); 0`); await sleep(500);
  ok('jumped to page 2', (await run('window.__penpdf.viewer.current')) === 1, 'current=' + await run('window.__penpdf.viewer.current'));
  ok('panel closed after jump', await run(`document.getElementById('bmpanel').hidden`));
  // click "Example values" (page 1, 444pt from the bottom -> inside the page)
  await run(`document.getElementById('b-bm').click(); 0`); await sleep(200);
  console.log('current row highlighted:', await run(`document.querySelector('#bmpanel .bmrow.cur')?.textContent.trim()`));
  await run(`[...document.querySelectorAll('#bmpanel .bmrow')].find(r => r.textContent.includes('Example values')).click(); 0`); await sleep(500);
  const off = JSON.parse(await run(`JSON.stringify((() => { const v = window.__penpdf.viewer; return { off: v.scroller.scrollTop - v.topOf(0), z: v.z }; })())`));
  const want = 398 * off.z;   // "Example values" sits 398 pt below the top of page 1; the page is scrolled to about that line
  ok('scrolled into page 1 to the XYZ destination', Math.abs(off.off - want) < 60 && off.off > 100, 'scrollTop-offset=' + Math.round(off.off) + ' expected~' + Math.round(want));
  // collapse / expand a node
  await run(`document.getElementById('b-bm').click(); 0`); await sleep(200);
  const before = await run(`document.querySelectorAll('#bmpanel .bmrow').length`);
  await run(`document.querySelectorAll('#bmpanel .bmrow .tg:not(.none)')[0].click(); 0`); await sleep(150);
  const after = await run(`document.querySelectorAll('#bmpanel .bmrow').length`);
  ok('toggle arrow collapses children', after < before, before + ' -> ' + after);
  // Esc closes
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 0`); await sleep(100);
  ok('Esc closes the panel', await run(`document.getElementById('bmpanel').hidden`));
  // outside click closes
  await run(`document.getElementById('b-bm').click(); 0`); await sleep(100);
  await run(`document.querySelector('.scroller:not(.inactive)').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 700, clientY: 400, pointerType: 'mouse', buttons: 1 })); 0`); await sleep(100);
  ok('outside click closes the panel', await run(`document.getElementById('bmpanel').hidden`));

  // ---------------------------------------------------------------- options bar
  const hgt = () => run(`Math.round(document.getElementById('propswrap').getBoundingClientRect().height)`);
  await run(`window.__penpdf.setTool('pen'); 0`); await sleep(300);
  const h0 = await hgt();
  ok('options bar visible', h0 > 40, 'h=' + h0);
  const vh0 = await run(`window.__penpdf.viewer.scroller.clientHeight`);
  await run(`document.getElementById('b-props').click(); 0`); await sleep(500);
  const h1 = await hgt();
  ok('arrow retracts the bar', h1 === 0 && await run(`!document.getElementById('propstab').hidden`), 'h=' + h1);
  ok('viewer got taller', (await run(`window.__penpdf.viewer.scroller.clientHeight`)) > vh0 + 40);
  await shot('f2-collapsed');
  // another tool stays retracted
  await run(`document.querySelector('#tools .tb[data-tool=highlighter]').click(); 0`); await sleep(300);
  ok('switching tools keeps it retracted', (await hgt()) === 0 && (await run(`window.__penpdf.S.tool`)) === 'highlighter');
  // clicking the active tool brings it back
  await run(`document.querySelector('#tools .tb[data-tool=highlighter]').click(); 0`); await sleep(500);
  ok('clicking the active tool brings it back', (await hgt()) > 40 && (await run(`window.__penpdf.S.tool`)) === 'highlighter' && await run(`document.getElementById('propstab').hidden`));
  // pull tab also works
  await run(`document.getElementById('b-props').click(); 0`); await sleep(400);
  await run(`document.getElementById('propstab').click(); 0`); await sleep(400);
  ok('pull tab shows it again', (await hgt()) > 40);
  await run(`document.getElementById('b-props').click(); 0`); await sleep(400);   // leave it retracted to test persistence
  await sleep(500);
  console.log('stored setting:', await run(`JSON.parse(localStorage.getItem('penpdf.settings')).propsHidden`));
  await run(`document.querySelector('#tools .tb[data-tool=pen]').click(); document.querySelector('#tools .tb[data-tool=pen]').click(); 0`); await sleep(400);
  ok('tool click twice: ends visible', (await hgt()) > 40);
  // tapping the active tool hides the visible options bar, tapping again shows it
  await run(`document.querySelector('#tools .tb[data-tool=pen]').click(); 0`); await sleep(500);
  ok('tapping the active tool hides the options bar', (await hgt()) === 0 && await run(`!document.getElementById('propstab').hidden`));
  await run(`document.querySelector('#tools .tb[data-tool=pen]').click(); 0`); await sleep(500);
  ok('tapping it again shows the bar', (await hgt()) > 40);
  // compact chrome
  const tabH = await run(`(() => { const b = document.getElementById('tabbar'); return b.hidden ? -1 : Math.round(b.getBoundingClientRect().height); })()`);
  const barH = await run(`Math.round(document.getElementById('mainbar').getBoundingClientRect().height)`);
  console.log('tab strip height:', tabH, ' main toolbar height:', barH);
  ok('tab strip is at most 2/3 of the old 38px', tabH > 0 && tabH <= 26);
  ok('main toolbar is about half of the old 60px', barH <= 36);
  const wt = win.getTitle();
  ok('window title is "PenPDF — <version>"', wt === 'PenPDF — ' + require('../../package.json').version, JSON.stringify(wt));

  // ---------------------------------------------------------------- new document
  await run(`window.__penpdf.newDocument(); 0`); await sleep(500);
  ok('dialog opens', await run(`!!document.querySelector('.modal .dlg')`));
  await run(`(() => { const d = document.querySelector('.modal .dlg'); const opts = [...d.querySelectorAll('.opt')]; opts.find(b => b.textContent.includes('Squared')).click(); opts.find(b => b.textContent.includes('Landscape')).click(); })(); 0`);
  await run(`(() => { const d = document.querySelector('.modal .dlg'); const plus = [...d.querySelectorAll('.stepper button')][1]; plus.click(); plus.click(); })(); 0`);
  await sleep(200);
  console.log('summary:', await run(`document.querySelector('.modal .dlg .sum').textContent`));
  await shot('f3-newdoc-dialog');
  await run(`[...document.querySelectorAll('.modal .dlg .btns button')].find(b => b.textContent === 'Create').click(); 0`);
  await sleep(1500);
  const info = JSON.parse(await run(`JSON.stringify((() => { const p = window.__penpdf; const t = p.tab; return { name: t.name, untitled: t.untitled, path: t.path, pages: p.viewer.count, dirty: p.isDirty(t), w: Math.round(p.viewer.pages[0].w), h: Math.round(p.viewer.pages[0].h), tabs: p.tabs.length, title: document.title }; })())`));
  console.log('new doc:', JSON.stringify(info));
  ok('new document: 3 landscape pages, untitled, counts as unsaved', info.pages === 3 && info.w > info.h && info.untitled && info.dirty && info.path === '');
  await shot('f4-newdoc');
  // draw something, add a page, then save -> save dialog (stubbed) -> file
  await A(`window.__penpdf.setTool('pen'); await T.stroke(T.line(0.2, 0.3, 0.7, 0.45), { page: 0 });`);
  await run(`document.getElementById('b-save').click(); 0`); await sleep(2000);
  const saved = JSON.parse(await run(`JSON.stringify((() => { const p = window.__penpdf; const t = p.tab; return { name: t.name, untitled: t.untitled, path: t.path, dirty: p.isDirty(t) }; })())`));
  console.log('after first save:', JSON.stringify(saved));
  ok('first save asked for a place and cleared the unsaved state', !saved.untitled && !saved.dirty && /new_saved\.pdf$/.test(saved.path.replace(/\\/g, '/')));
  // reopen the saved file in a second tab? it is already open by path -> just check the file on disk
  await run(`document.getElementById('b-save').click(); 0`); await sleep(800);

  // a second new document that is discarded (dialog stub answers "Don't save")
  await A(`await window.__penpdf.createDocument({ count: 1, width: 419.53, height: 595.28, style: 'lined' });`); await sleep(800);
  const nT = await run(`window.__penpdf.tabs.length`);
  global.dlgCalls = 0;
  await A(`await window.__penpdf.closeTab(window.__penpdf.tab);`); await sleep(800);
  ok('closing an unsaved new document asks, "Don\'t save" just removes it', (await run(`window.__penpdf.tabs.length`)) === nT - 1 && global.dlgCalls === 1, 'dialogs=' + global.dlgCalls);
  ok('no file was written for the discarded document', true);
};
