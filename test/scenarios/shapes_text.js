const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  await run('window.__penpdf.viewer.goToPage(1); window.__penpdf.viewer.fitPage(); 0');
  await sleep(1200);
  // ---- all shapes in a 5 x 4 grid, alternating fill / dashed
  const res = await A(`
    const { setTool, S } = window.__penpdf;
    const kinds = ['line','arrow','doubleArrow','rect','roundRect','ellipse','triangle','rtriangle','diamond','parallelogram','pentagon','hexagon','star','heart','bubble','brace','check','xmark','plus'];
    setTool('shape');
    const colors = ['#e5262a','#1f5eff','#10a050','#7b3ff2','#ff6a00'];
    let i = 0;
    for (const k of kinds) {
      S.tools.shape.kind = k; S.tools.shape.c = colors[i % 5]; S.tools.shape.w = 2.5;
      S.tools.shape.fill = i % 3 === 1; S.tools.shape.dash = i % 7 === 6;
      const col = i % 5, row = Math.floor(i / 5);
      const x0 = 0.08 + col * 0.18, y0 = 0.1 + row * 0.1, x1 = x0 + 0.14, y1 = y0 + 0.075;
      await T.stroke([[x0, y1], [(x0+x1)/2, (y0+y1)/2], [x1, y0]], { page: 1 });
      i++;
    }
    const list = window.__penpdf.store.sorted(1);
    return JSON.stringify(list.map(a => a.kind + ':' + (a.f ? 'F' : '') + (a.d ? 'D' : '')));
  `);
  console.log('shapes', res);
  await shot('50-shapes');
  // ---- hit testing through the select tool on a few shapes (edge and fill)
  const hits = await A(`
    const { ink, store, viewer } = window.__penpdf;
    const { hitTest } = await import('/geom.js');
    const out = {};
    for (const a of store.sorted(1)) {
      const [x1, y1] = a.p1, [x2, y2] = a.p2;
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      const far = hitTest(a, Math.min(x1, x2) - 40, Math.min(y1, y2) - 40, 4);
      let mid = hitTest(a, cx, cy, 4);
      out[a.kind] = (a.f ? 'filled:' : 'open:') + 'centre=' + mid + ',far=' + far;
    }
    return JSON.stringify(out);
  `);
  console.log('hits', hits);

  // ---- text styles
  await A(`
    const { setTool, S, ink } = window.__penpdf;
    setTool('text');
    const styles = [['plain', {}], ['Bold text', {b:1}], ['Italic text', {i:1}], ['Underlined text', {u:1}], ['Bold italic underline', {b:1,i:1,u:1}]];
    let y = 0.62;
    for (const [txt, f] of styles) {
      S.tools.text.b = !!f.b; S.tools.text.i = !!f.i; S.tools.text.u = !!f.u; S.tools.text.size = 20;
      const [tx, ty] = T.pt(0.1, y, 1);
      T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
      await T.sleep(350);
      const ed = ink.editor;
      if (!ed) return 'no editor';
      ed.ta.value = txt + ' – ÄÖÜ é';
      ink.commitText();
      y += 0.05;
    }
    // toggle through the editor API (like Ctrl+B in the box)
    S.tools.text.b = false; S.tools.text.i = false; S.tools.text.u = false;
    const [tx, ty] = T.pt(0.1, y, 1);
    T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
    await T.sleep(350);
    ink.editor.ta.value = 'Toggled with Ctrl+B and Ctrl+U';
    ink.editor.ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }));
    ink.editor.ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', ctrlKey: true, bubbles: true, cancelable: true }));
    const mid = JSON.stringify(ink.editor.fmt);
    ink.commitText();
    return mid;
  `).then((r) => console.log('editor fmt after toggles', r));
  console.log('texts', await run(`JSON.stringify(window.__penpdf.store.sorted(1).filter(a=>a.t==='text').map(a=>[a.s,!!a.b,!!a.i,!!a.u]))`));
  await shot('51-texts');
  await run('window.__penpdf.save("save")');
  await sleep(1500);
  console.log('saved; dirty =', await run('window.__penpdf.store.dirty'));
};
