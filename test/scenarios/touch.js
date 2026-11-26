const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  await run(`
    T.tev = (type, id, x, y, o = {}) => window.__penpdf.viewer.scroller.dispatchEvent(new PointerEvent(type, Object.assign({
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y, pressure: 0.5, buttons: type === 'pointerup' ? 0 : 1, button: 0,
      bubbles: true, cancelable: true, isPrimary: id === 10, width: 24, height: 24 }, o)));
    0;`);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  const st = () => run('JSON.stringify({z:+window.__penpdf.viewer.z.toFixed(3), top:Math.round(window.__penpdf.viewer.scroller.scrollTop), left:Math.round(window.__penpdf.viewer.scroller.scrollLeft), n:window.__penpdf.store.count()})');

  await run("window.__penpdf.S.touchDraws = false; window.__penpdf.setTool(\"pen\"); window.__penpdf.viewer.setZoom(1.4); 0");
  await sleep(500);
  console.log('start            ', await st());

  // (a) one finger drag with pen tool -> scrolls
  await A(`for (const [x,y] of [[700,600],[700,560],[700,500],[700,440],[700,380]]) { T.tev(window.__done ? 'pointermove':'pointerdown', 10, x, y); window.__done = true; } T.tev('pointerup', 10, 700, 380); window.__done = false; await T.sleep(50); return 0;`);
  console.log('finger drag up   ', await st(), '(expect top increased, n unchanged)');

  // (b) pinch: two fingers spreading apart
  await A(`
    T.tev('pointerdown', 10, 600, 400); T.tev('pointerdown', 11, 700, 400);
    for (let i = 1; i <= 12; i++) { T.tev('pointermove', 10, 600 - i * 10, 400); T.tev('pointermove', 11, 700 + i * 10, 400); }
    T.tev('pointerup', 10, 480, 400); T.tev('pointerup', 11, 820, 400);
    await T.sleep(400); return 0;`);
  console.log('pinch out        ', await st(), '(expect z up ~3.2x)');
  await A(`
    T.tev('pointerdown', 10, 450, 400); T.tev('pointerdown', 11, 850, 400);
    for (let i = 1; i <= 12; i++) { T.tev('pointermove', 10, 450 + i * 25, 400); T.tev('pointermove', 11, 850 - i * 25, 400); }
    T.tev('pointerup', 10, 750, 400); T.tev('pointerup', 11, 550, 400);
    await T.sleep(400); return 0;`);
  console.log('pinch in         ', await st(), '(expect z down)');
  await run('window.__penpdf.viewer.fitPage(); 0'); await sleep(800);

  // (c) palm rejection: pen hovers, then a touch lands -> ignored
  const before = await st();
  await A(`
    T.ev('pointermove', 600, 300, { buttons: 0 });      // pen hover
    T.tev('pointerdown', 10, 700, 500); T.tev('pointermove', 10, 700, 300); T.tev('pointerup', 10, 700, 300);
    await T.sleep(50); return 0;`);
  console.log('palm rejected    ', before === await st() ? 'OK (nothing moved)' : 'FAIL ' + before + ' vs ' + await st());
  // large contact area (palm) without pen
  await A(`await T.sleep(1700);
    T.tev('pointerdown', 10, 700, 500, { width: 120, height: 120 }); T.tev('pointermove', 10, 700, 300, { width: 120, height: 120 }); T.tev('pointerup', 10, 700, 300);
    await T.sleep(50); return 0;`);
  console.log('big contact      ', before === await st() ? 'OK (ignored)' : 'FAIL');

  // (d) finger-draw mode
  await run('window.__penpdf.S.touchDraws = true; window.__penpdf.S.penSeen = false; 0');
  await A(`
    const [x0,y0] = T.pt(0.2,0.3), [x1,y1] = T.pt(0.6,0.35);
    T.tev('pointerdown', 10, x0, y0);
    for (let i = 1; i <= 10; i++) T.tev('pointermove', 10, x0 + (x1-x0)*i/10, y0 + (y1-y0)*i/10);
    T.tev('pointerup', 10, x1, y1); await T.sleep(50); return 0;`);
  console.log('finger draws     ', await st(), '(expect n=1)');
  // second finger during stroke cancels the stroke
  await A(`
    const [x0,y0] = T.pt(0.2,0.5), [x1,y1] = T.pt(0.6,0.55);
    T.tev('pointerdown', 10, x0, y0);
    for (let i = 1; i <= 4; i++) T.tev('pointermove', 10, x0 + (x1-x0)*i/10, y0 + (y1-y0)*i/10);
    T.tev('pointerdown', 11, x1, y1);   // second finger
    T.tev('pointermove', 11, x1 + 20, y1); T.tev('pointermove', 10, x0 - 20, y0);
    T.tev('pointerup', 10, x0, y0); T.tev('pointerup', 11, x1, y1); await T.sleep(50); return 0;`);
  console.log('2nd finger       ', await st(), '(expect n still 1: stroke cancelled)');
  await shot('20-touch');
};
