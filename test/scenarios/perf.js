// Frame time while writing at high zoom (big annotation canvases).
//   xvfb-run -a npx electron --no-sandbox --force-device-scale-factor=2 test/driver.js /tmp/work.pdf scn:perf
const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(1000);
  await run(helpers);
  const zoom = process.env.ZOOM || '2.7';
  await run(`window.__penpdf.viewer.setZoom(${zoom}); 0`); await sleep(1500);
  await run(`window.__penpdf.setTool('pen'); 0`); await sleep(200);
  const res = await run(`(async () => {
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const pv = window.__penpdf.viewer.pages[0];
    const info = { dpr: devicePixelRatio, live: null };
    const r = T.page(0);
    // a long handwriting-like scribble, ~700 samples
    const pts = []; for (let i = 0; i < 700; i++) { const t = i / 700; pts.push([0.1 + t * 0.6, 0.06 + 0.02 * Math.sin(t * 60) + 0.01 * Math.sin(t * 17), 0.5]); }
    const P = pts.map(([fx, fy, p]) => [r.left + fx * r.width, r.top + fy * r.height, p]);
    T.ev('pointerdown', P[0][0], P[0][1]);
    await raf();
    const times = [];
    let t0 = performance.now(), last = t0;
    let js = 0, nmv = 0;
    for (let i = 1; i < P.length; i++) {
      const a0 = performance.now();
      T.ev('pointermove', P[i][0], P[i][1]);
      js += performance.now() - a0; nmv++;
      if (i % 3 === 0) { await raf(); const n = performance.now(); times.push(n - last); last = n; }
    }
    const tu = performance.now();
    T.ev('pointerup', P[P.length - 1][0], P[P.length - 1][1], { pressure: 0 });
    await raf(); await raf();
    info.commit = +(performance.now() - tu).toFixed(1);
    const live = pv.live || pv.ink;
    info.canvas = live ? live.width + 'x' + live.height : null;
    times.sort((a, b) => a - b);
    info.frames = times.length;
    info.median = +times[Math.floor(times.length / 2)].toFixed(1);
    info.p90 = +times[Math.floor(times.length * 0.9)].toFixed(1);
    info.max = +times[times.length - 1].toFixed(1);
    info.jsPerMove = +(js / nmv).toFixed(2);
    info.total = +(performance.now() - t0).toFixed(0);
    return info;
  })()`);
  console.log('PERF', JSON.stringify(res));
};
