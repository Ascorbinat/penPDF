const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  await run('window.__penpdf.viewer.goToPage(2); window.__penpdf.viewer.fitPage(); 0');
  await sleep(1500);
  console.log('current page', await run('window.__penpdf.viewer.current'));
  await A(`
    const { setTool, S } = window.__penpdf;
    // page index 2 is rotated by 90 degrees. Draw shapes in *view* space.
    setTool('shape'); S.tools.shape.kind = 'rect'; S.tools.shape.c = '#e5262a'; S.tools.shape.fill = false; S.tools.shape.w = 3;
    await T.stroke([[0.02, 0.05], [0.25, 0.45]], { page: 2 });      // should surround the blue content rectangle (top-left of rotated view)
    S.tools.shape.kind = 'arrow'; S.tools.shape.c = '#10a050';
    await T.stroke([[0.45, 0.8], [0.8, 0.5]], { page: 2 });
    setTool('highlighter'); S.tools.highlighter.c = '#ffe135';
    await T.stroke([[0.30, 0.12], [0.30, 0.70]], { page: 2 });
    setTool('text');
    const [tx, ty] = T.pt(0.45, 0.2, 2);
    T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
    await T.sleep(400);
    const ta = document.querySelector('.text-editor'); ta.value = 'Rotated page note'; window.__penpdf.ink.commitText();
    return 0;
  `);
  await sleep(300);
  await shot('40-rotated-app');
  // save in place twice (check no duplication / bloat), then export flattened
  console.log('save 1', await run('window.__penpdf.save("save")'));
  console.log('save 2', await run('window.__penpdf.save("save")'));
  console.log('export', await run('window.__penpdf.save("export")'));
};
