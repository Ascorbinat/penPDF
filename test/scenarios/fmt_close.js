const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep, win }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  // --- real button flow while editing: pointerdown -> textarea blur -> click
  await A(`
    const { setTool, S, ink } = window.__penpdf;
    S.tools.text.b = false; S.tools.text.i = false; S.tools.text.u = false;
    setTool('text');
    const [tx, ty] = T.pt(0.2, 0.5, 0);
    T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
    await T.sleep(450);
    ink.editor.ta.value = 'Click the B button';
    return 0;
  `);
  console.log('editor open:', await run('!!window.__penpdf.ink.editor'));
  await run(`(()=>{ const b = document.querySelector('#props .fmt button'); b.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true})); document.activeElement.blur(); b.click(); })(); 0`);
  await sleep(200);
  console.log('editor still open after B:', await run('!!window.__penpdf.ink.editor'), 'fmt', await run('JSON.stringify(window.__penpdf.ink.editor && window.__penpdf.ink.editor.fmt)'),
    'focus on textarea:', await run('document.activeElement && document.activeElement.tagName'));
  await run(`window.__penpdf.ink.commitText(); 0`);
  console.log('stored:', await run(`JSON.stringify(window.__penpdf.store.sorted(0).map(a=>[a.s,!!a.b,!!a.i,!!a.u]))`));

  // --- select tool + B / I / U buttons on an existing text box (undoable)
  await run(`window.__penpdf.setTool('select'); 0`); await sleep(200);
  await run(`(()=>{ const { store, ink } = window.__penpdf; const a = store.sorted(0)[0]; ink._select(0, [a.id]); })(); 0`);
  await sleep(200);
  console.log('props buttons:', await run(`[...document.querySelectorAll('#props .fmt button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join(' ')`));
  await run(`document.querySelectorAll('#props .fmt button')[2].click(); 0`); await sleep(200);   // underline
  await run(`document.querySelectorAll('#props .fmt button')[1].click(); 0`); await sleep(200);   // italic
  console.log('after I+U:', await run(`JSON.stringify(window.__penpdf.store.sorted(0).map(a=>[!!a.b,!!a.i,!!a.u]))`));
  await run('window.__penpdf.undo(); 0'); await sleep(100);
  console.log('after undo:', await run(`JSON.stringify(window.__penpdf.store.sorted(0).map(a=>[!!a.b,!!a.i,!!a.u]))`));
  await shot('80-fmt-select');

  // --- window close with two dirty tabs
  await run('window.__penpdf.redo(); 0');
  await run(`window.__penpdf.openPath('/tmp/second.pdf'); 0`); await sleep(1500);
  await A(`window.__penpdf.setTool('pen'); await T.stroke(T.line(0.2,0.3,0.6,0.5), { page: 0 });`);
  console.log('dirty tabs:', await run(`window.__penpdf.tabs.map(t => t.store.dirty).join(',')`));
  global.dlgCalls = 0;
  win.on('closed', () => console.log('WINDOW CLOSED after confirm dialogs:', global.dlgCalls));
  win.close(); await sleep(1500); console.log('still open after Cancel:', !win.isDestroyed());
  await sleep(3000);
  console.log('confirm dialogs shown:', global.dlgCalls, ' window destroyed:', win.isDestroyed());
};
