const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  await run('window.__penpdf.viewer.goToPage(2); window.__penpdf.viewer.fitPage(); 0');
  await sleep(1200);
  await A(`
    const { setTool, S } = window.__penpdf;
    setTool('fountain'); S.tools.fountain.w = 4;
    await T.stroke(T.wave(0.1, 0.5, 0.8, 0.05, 50), { page: 2 });
    setTool('shape'); S.tools.shape.kind = 'ellipse'; await T.stroke([[0.2, 0.2], [0.5, 0.4]], { page: 2 });
    setTool('text');
    const [tx, ty] = T.pt(0.3, 0.7, 2);
    T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
    await T.sleep(300);
    document.querySelector('.text-editor').value = 'first line\\nsecond line'; window.__penpdf.ink.commitText();
    return 0;
  `);
  const snap = () => run(`JSON.stringify(window.__penpdf.store.sorted(2).map(a => a.t === 'stroke' ? [a.k, a.p.length, +a.p[3][0].toFixed(1), +a.p[3][1].toFixed(1)] : a.t === 'shape' ? [a.kind, +a.p1[0].toFixed(1), +a.p1[1].toFixed(1), +a.p2[0].toFixed(1), +a.p2[1].toFixed(1)] : [a.t, +a.x.toFixed(1), +a.y.toFixed(1), a.s]))`);
  const before = await snap();
  console.log('before', before);
  await run('window.__penpdf.save("save")');
  await run('window.__penpdf.openPath("/tmp/work.pdf")');
  await sleep(2500);
  const after = await snap();
  console.log('after ', after);
  console.log('coords identical after reload (rotated page):', before === after);

  // edit the text: select tool, double click on it
  await run('window.__penpdf.viewer.goToPage(2); window.__penpdf.viewer.fitPage(); window.__penpdf.setTool("select"); 0');
  await sleep(800);
  await A(`
    const a = window.__penpdf.store.sorted(2).find(x => x.t === 'text');
    const z = window.__penpdf.viewer.z, r = T.page(2);
    const x = r.left + (a.x + 10) * z, y = r.top + (a.y + 8) * z;
    T.ev('pointerdown', x, y); T.ev('pointerup', x, y, { buttons: 0 });
    await T.sleep(120);
    T.ev('pointerdown', x, y); T.ev('pointerup', x, y, { buttons: 0 });
    await T.sleep(300);
    const ta = document.querySelector('.text-editor');
    if (!ta) return 'no editor opened';
    ta.value = ta.value + '\\nthird line (edited)';
    window.__penpdf.ink.commitText();
    return 0;
  `);
  console.log('text after edit:', await run('JSON.stringify(window.__penpdf.store.sorted(2).find(x => x.t === "text").s)'));
  await run('window.__penpdf.undo(); 0');
  console.log('text after undo:', await run('JSON.stringify(window.__penpdf.store.sorted(2).find(x => x.t === "text").s)'));
};
