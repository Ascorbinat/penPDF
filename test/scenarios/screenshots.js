// Produces the screenshots used in the README (docs/screenshots/*.png) from test/demo.pdf.
//   cp test/demo.pdf /tmp/shot_demo.pdf
//   SHOTS=docs/screenshots xvfb-run -a npx electron --no-sandbox test/driver.js /tmp/shot_demo.pdf scn:screenshots
const path = require('path');
const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep, win }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  win.setSize(1400, 900);
  await sleep(500);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  const second = path.join(__dirname, '..', 'sample.pdf');

  // a second tab, then back to the first one so the tab bar shows both
  await A(`await window.__penpdf.openPath(${JSON.stringify(second)});`);
  await sleep(1500);
  await A(`window.__penpdf.activate(window.__penpdf.tabs[0]);`);
  await sleep(800);
  await run('window.__penpdf.viewer.goToPage(0); window.__penpdf.viewer.fitPage(); 0');
  await sleep(1200);
  await run(helpers);

  // PDF point (origin bottom-left) -> page fraction
  const body = `
    const P = (x, y) => [x / 595.28, (841.89 - y) / 841.89];
    const { setTool, S, ink } = window.__penpdf;
    const drag = async (a, b, n = 24) => { const pts = []; for (let i = 0; i <= n; i++) pts.push([a[0] + (b[0]-a[0]) * i / n, a[1] + (b[1]-a[1]) * i / n]); await T.stroke(pts, { page: 0 }); };
    const text = async (x, y, txt, f) => {
      setTool('text'); Object.assign(S.tools.text, f);
      const [fx, fy] = P(x, y); const [tx, ty] = T.pt(fx, fy, 0);
      T.ev('pointerdown', tx, ty); T.ev('pointerup', tx, ty, { buttons: 0 });
      await T.sleep(350);
      if (!ink.editor) return;
      ink.editor.ta.value = txt; ink.commitText();
    };
  `;

  // 1. highlighter over the formula
  await A(`${body}
    setTool('highlighter'); S.tools.highlighter.c = '#ffe135'; S.tools.highlighter.w = 15;
    await drag(P(257, 599), P(348, 599));
  `);
  // 2. fountain pen: wavy underline under the first note
  await A(`${body}
    setTool('fountain'); S.tools.fountain.c = '#16399e'; S.tools.fountain.w = 3;
    const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60; pts.push([...P(56 + t * 292, 262.5 + Math.sin(t * Math.PI * 6) * 1.3), 0.35 + 0.4 * Math.sin(t * Math.PI)]); }
    await T.stroke(pts, { page: 0 });
  `);
  // 3. shapes: ellipse around the value, arrow, check mark, star
  await A(`${body}
    setTool('shape');
    Object.assign(S.tools.shape, { kind: 'ellipse', c: '#e5262a', w: 2.5, fill: false, dash: false });
    await drag(P(189, 376), P(236, 398), 8);
    Object.assign(S.tools.shape, { kind: 'arrow', c: '#1f5eff', w: 2.5 });
    await drag(P(410, 342), P(330, 342), 12);
    Object.assign(S.tools.shape, { kind: 'check', c: '#10a050', w: 3 });
    await drag(P(372, 247), P(392, 267), 8);
    Object.assign(S.tools.shape, { kind: 'star', c: '#ff6a00', w: 2.5, fill: true });
    await drag(P(440, 758), P(486, 800), 8);
  `);
  // 4. text boxes with the three styles
  await A(`${body}
    await text(414, 336, 'Pa, not GPa!', { c: '#e5262a', size: 15, b: true, i: false, u: true });
    await text(62, 474, 'pinned', { c: '#555b66', size: 12, b: false, i: true, u: false });
    await text(452, 482, 'roller', { c: '#555b66', size: 12, b: false, i: true, u: false });
    await text(396, 241, 'done', { c: '#10a050', size: 13, b: true, i: true, u: false });
    S.tools.text.b = false; S.tools.text.i = false; S.tools.text.u = false;
    setTool('select');
  `);
  await sleep(500);
  await shot('main');

  // 5. shape picker
  await run('window.__penpdf.setTool("shape"); 0'); await sleep(300);
  await run('document.querySelector("#props .shapepick").click(); 0'); await sleep(400);
  await shot('shapes');
  await run('document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true})); 0');
  await sleep(300);

  // 6. add-page dialog
  await run('window.__penpdf.setTool("select"); window.__penpdf.viewer.goToPage(1); 0'); await sleep(600);
  await run('document.querySelector("#b-addpage").click(); 0'); await sleep(500);
  await run(`[...document.querySelectorAll('.dlg .opt')].find(b => b.textContent.trim() === 'Landscape').click(); 0`);
  await run(`[...document.querySelectorAll('.dlg .opt')].find(b => b.textContent.trim() === 'Kariert' || b.textContent.trim() === 'Squared' || /grid|kariert|squared/i.test(b.textContent)) ?.click(); 0`);
  await sleep(300);
  await shot('add-page');

  // 7. bookmarks dropdown (test/demo.pdf has an outline)
  await run('document.querySelector(".modal .dlg .btns button")?.click(); 0'); await sleep(300);
  await run('window.__penpdf.viewer.goToPage(0); 0'); await sleep(600);
  await run('document.getElementById("b-bm").click(); 0'); await sleep(500);
  await shot('bookmarks');
  await run('document.getElementById("b-bm").click(); 0'); await sleep(200);

  // 8. new-document dialog
  await run('window.__penpdf.newDocument(); 0'); await sleep(500);
  await shot('new-document');
  await run('[...document.querySelectorAll(".modal .dlg .btns button")].find(b => b.textContent === "Cancel")?.click(); 0'); await sleep(300);
};
