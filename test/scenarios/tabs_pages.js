const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  const info = () => run(`JSON.stringify({ tabs: window.__penpdf.tabs.map(t => [t.name, t.store.dirty, t.viewer.count, t.store.count()]), cur: window.__penpdf.tab.name, pages: window.__penpdf.viewer.count, z: +window.__penpdf.viewer.z.toFixed(2), dirty: window.__penpdf.store.dirty })`);
  const perPage = () => run(`JSON.stringify([...window.__penpdf.store.pages].map(([pi, m]) => [pi, m.size]).sort((a,b)=>a[0]-b[0]))`);

  console.log('start     ', await info());
  // --- draw on tab 1 (page index 1)
  await A(`window.__penpdf.setTool('pen'); window.__penpdf.viewer.goToPage(1); await T.sleep(500); await T.stroke(T.line(0.2, 0.3, 0.7, 0.4), { page: 1 });`);
  console.log('drew      ', await info());

  // --- second document in a new tab
  await A(`await window.__penpdf.openPath('/tmp/second.pdf');`);
  await sleep(1500);
  console.log('2nd tab   ', await info());
  await A(`window.__penpdf.setTool('shape'); window.__penpdf.S.tools.shape.kind = 'star'; await T.stroke([[0.2,0.5],[0.4,0.3]], { page: 0 }); window.__penpdf.viewer.setZoom(0.9, null);`);
  await sleep(400);
  console.log('drew tab 2', await info());
  await shot('60-two-tabs');

  // --- opening the same file again just switches to it
  await A(`await window.__penpdf.openPath('/tmp/work.pdf');`);
  await sleep(500);
  console.log('re-open   ', await info());

  // --- tab 1 kept its own state (annotation, undo history)
  console.log('tab1 undo available:', await run('window.__penpdf.store.canUndo'), ' ink on page1:', await run('window.__penpdf.store.sorted(1).length'));
  await run('window.__penpdf.undo(); 0');
  console.log('after undo in tab1 ->', await info());
  await run('window.__penpdf.redo(); 0');

  // --- closing tab 2 with unsaved changes (dialog stub answers "Don\'t save")
  await A(`await window.__penpdf.closeTab(window.__penpdf.tabs[1]);`);
  await sleep(500);
  console.log('closed 2nd', await info());
  await shot('61-one-tab');

  // =============== page operations on tab 1 ===============
  await A(`window.__penpdf.viewer.goToPage(3); await T.sleep(600); await T.stroke(T.line(0.2, 0.3, 0.6, 0.5), { page: 3 });`);
  console.log('annots/page', await perPage(), await info());

  await A(`await window.__penpdf.duplicatePage(1);`);
  await sleep(1500);
  console.log('dup p2    ', await perPage(), await info());
  await shot('62-duplicated');

  await run('window.__penpdf.undo(); 0'); await sleep(1800);
  console.log('undo dup  ', await perPage(), await info());
  await run('window.__penpdf.redo(); 0'); await sleep(1800);
  console.log('redo dup  ', await perPage(), await info());

  await A(`await window.__penpdf.addPageDirect({ at: 0, width: 841.89, height: 595.28, style: 'lined' });`);
  await sleep(1500);
  console.log('add lined ', await perPage(), await info());
  await A(`await window.__penpdf.addPageDirect({ at: 3, width: 419.53, height: 595.28, style: 'grid' });`);
  await sleep(1500);
  console.log('add grid  ', await perPage(), await info());
  await shot('63-added');

  await run('window.__penpdf.deletePage(2); 0');   // confirm dialog is a DOM modal: click the Delete button
  await sleep(400);
  console.log('modal present:', await run(`!!document.querySelector('.modal')`));
  await run(`document.querySelector('.modal .btns .primary').click(); 0`);
  await sleep(1800);
  console.log('deleted 3 ', await perPage(), await info());
  await run('window.__penpdf.undo(); 0'); await sleep(1800);
  console.log('undo del  ', await perPage(), await info());

  // --- save and look at the result outside the app
  await run('window.__penpdf.save("save")'); await sleep(2000);
  console.log('saved     ', await info());
  // undo everything back to the start
  for (let i = 0; i < 6; i++) { await run('window.__penpdf.undo(); 0'); await sleep(1500); }
  console.log('undo all  ', await perPage(), await info());
};
