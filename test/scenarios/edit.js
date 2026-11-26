const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run('window.__penpdf.viewer.fitPage(); 0');
  await sleep(1000);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  const log = async (label) => console.log(label.padEnd(26), '|', await run('T.info()'));

  await A(`
    const { setTool, S } = window.__penpdf;
    setTool('pen'); S.tools.pen.c = '#1f5eff'; S.tools.pen.w = 3;
    await T.stroke(T.wave(0.10, 0.30, 0.90, 0.03));        // A
    S.tools.pen.c = '#e5262a';
    await T.stroke(T.line(0.50, 0.20, 0.50, 0.45));        // B (vertical, crosses A)
    S.tools.pen.c = '#10a050';
    await T.stroke(T.line(0.10, 0.50, 0.40, 0.50));        // C
    setTool('shape'); S.tools.shape.kind = 'rect'; S.tools.shape.c = '#7b3ff2'; S.tools.shape.fill = true; S.tools.shape.w = 2;
    await T.stroke([[0.55, 0.55], [0.80, 0.68]]);          // D rect
    0;
  `);
  await log('drawn');

  // point eraser through the middle of A (x≈0.30) vertically
  await A(`
    const { setTool, S } = window.__penpdf;
    setTool('eraser'); S.tools.eraser.mode = 'point'; S.tools.eraser.w = 26;
    await T.stroke(T.line(0.30, 0.22, 0.30, 0.38));
    0;
  `);
  await log('point-erased A at x=.30');
  await shot('10-point-erase');

  // stroke eraser on C
  await A(`
    const { S } = window.__penpdf;
    S.tools.eraser.mode = 'stroke'; S.tools.eraser.w = 14;
    await T.stroke(T.line(0.20, 0.47, 0.20, 0.53));
    0;
  `);
  await log('stroke-erased C');

  console.log('undo x2');
  await run('window.__penpdf.undo(); window.__penpdf.undo(); 0');
  await log('after 2 undos');
  await run('window.__penpdf.redo(); 0');
  await log('after 1 redo');
  await run('window.__penpdf.undo(); 0');

  // select tool: marquee around rect D, move it, scale it
  await A(`
    const { setTool } = window.__penpdf;
    setTool('select');
    const [x0, y0] = T.pt(0.52, 0.52), [x1, y1] = T.pt(0.84, 0.72);
    T.ev('pointerdown', x0, y0); T.ev('pointermove', (x0 + x1) / 2, (y0 + y1) / 2); T.ev('pointermove', x1, y1); T.ev('pointerup', x1, y1);
    await T.sleep(100);
    return 0;
  `);
  console.log('selection:', await run('JSON.stringify(window.__penpdf.ink.selectionInfo())'));
  // move: drag from inside the rect
  await A(`
    const [x0, y0] = T.pt(0.67, 0.61), [x1, y1] = T.pt(0.55, 0.80);
    T.ev('pointerdown', x0, y0);
    for (let i = 1; i <= 10; i++) T.ev('pointermove', x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10);
    T.ev('pointerup', x1, y1);
    await T.sleep(100);
    return 0;
  `);
  console.log('rect after move   :', await run('JSON.stringify(window.__penpdf.store.sorted(0).filter(a=>a.t==="shape")[0].p1.map(v=>+v.toFixed(1)))'));
  // scale: drag bottom-right handle outward
  await A(`
    const ink = window.__penpdf.ink;
    const pi = ink.sel.pi; const b = ink._selBox(); const z = window.__penpdf.viewer.z;
    const r = T.page(0);
    const hx = r.left + b[2] * z, hy = r.top + b[3] * z;
    T.ev('pointerdown', hx, hy);
    for (let i = 1; i <= 10; i++) T.ev('pointermove', hx + i * 8, hy + i * 6);
    T.ev('pointerup', hx + 80, hy + 60);
    await T.sleep(100);
    return 0;
  `);
  console.log('rect after scale  :', await run('JSON.stringify(window.__penpdf.store.sorted(0).filter(a=>a.t==="shape")[0].p2.map(v=>+v.toFixed(1)))'));
  await shot('11-selected-scaled');

  // change colour of selection + duplicate + delete
  await run('window.__penpdf.ink.setSelectionProp("c", "#e5262a"); 0');
  await run('window.__penpdf.ink.duplicateSelection(); 0');
  await log('after duplicate');
  await run('window.__penpdf.ink.deleteSelection(); 0');
  await log('after delete dup');
  await shot('12-after-edit');
  console.log('dirty', await run('window.__penpdf.store.dirty'));

  // pen-eraser button override (buttons & 32) with tool=pen
  await A(`
    const { setTool, S } = window.__penpdf;
    setTool('pen');
    S.tools.eraser.mode = 'stroke';
    await T.stroke(T.line(0.9, 0.9, 0.95, 0.9));    // new stroke E
    return 0;
  `);
  await log('stroke E added');
  await A(`
    await T.stroke(T.line(0.92, 0.88, 0.92, 0.92), { ev: { buttons: 32 } });   // eraser end
    return 0;
  `);
  await log('erased by pen eraser end');
};
