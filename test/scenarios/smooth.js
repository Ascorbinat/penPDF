// Draws sparse, slightly noisy "handwriting-like" strokes so the stroke smoothing can be judged by eye.
//   SHOTS=/tmp/shots_smooth xvfb-run -a npx electron --no-sandbox test/driver.js /tmp/work.pdf scn:smooth
const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(1000);
  await run(helpers);
  await run('window.__penpdf.viewer.fitWidth && window.__penpdf.viewer.fitWidth(); 0');
  await run('window.__penpdf.viewer.setZoom(2.0); 0'); await sleep(900);
  await run(`window.__penpdf.setTool('pen'); 0`); await sleep(200);
  const out = await run(`(async () => {
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const J = (pts, a) => pts.map(([x, y, p]) => [x + rnd() * a, y + rnd() * a, p]);
    // circle with few samples (fast stroke)
    const circle = []; for (let i = 0; i <= 26; i++) { const t = i / 26 * Math.PI * 2.1; circle.push([0.12 + Math.cos(t) * 0.04, 0.07 + Math.sin(t) * 0.022, 0.5]); }
    await T.stroke(J(circle, 0.0012));
    // "N" with sharp corners, sparse
    const N = [[0.28, 0.09], [0.281, 0.08], [0.283, 0.065], [0.285, 0.05], [0.288, 0.04], [0.291, 0.05], [0.296, 0.065], [0.301, 0.08], [0.306, 0.09], [0.309, 0.075], [0.311, 0.06], [0.312, 0.045], [0.313, 0.035]];
    await T.stroke(J(N, 0.001));
    // wave, 22 points
    await T.stroke(J(T.wave(0.40, 0.07, 0.90, 0.02, 22).map(([x, y]) => [x, y, 0.5]), 0.0012));
    // varying pressure
    await T.stroke(J(T.wave(0.10, 0.18, 0.55, 0.012, 30).map(([x, y], i, a) => [x, y, 0.2 + 0.7 * Math.sin(i / a.length * Math.PI)]), 0.0012));
    // a mouse-like stroke (simulated pressure)
    const m = T.wave(0.10, 0.26, 0.55, 0.014, 24).map(([x, y]) => [x, y]);
    const r = T.page(0);
    T.ev('pointerdown', r.left + m[0][0] * r.width, r.top + m[0][1] * r.height, { pointerType: 'mouse', pointerId: 5, pressure: 0.5 });
    for (let i = 1; i < m.length; i++) T.ev('pointermove', r.left + (m[i][0] + rnd() * 0.001) * r.width, r.top + (m[i][1] + rnd() * 0.001) * r.height, { pointerType: 'mouse', pointerId: 5, pressure: 0.5 });
    T.ev('pointerup', r.left + m[m.length - 1][0] * r.width, r.top + m[m.length - 1][1] * r.height, { pointerType: 'mouse', pointerId: 5, pressure: 0 });
    await T.sleep(100);
    return T.info();
  })()`);
  console.log('strokes:', out);
  await sleep(300);
  await shot('smooth');
};
