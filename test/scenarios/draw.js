module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(1000);
  await run('window.__penpdf.viewer.fitPage(); 0');
  await sleep(1200);
  await run(`
    window.T = {
      pid: 1,
      ev(type, x, y, o = {}) {
        const sc = window.__penpdf.viewer.scroller;
        sc.dispatchEvent(new PointerEvent(type, Object.assign({ pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.5,
          buttons: type === 'pointerup' ? 0 : 1, button: 0, bubbles: true, cancelable: true, isPrimary: true, width: 1, height: 1 }, o)));
      },
      page(i = 0) { const r = window.__penpdf.viewer.pages[i].el.getBoundingClientRect(); return r; },
      // draw a polyline given in page-fraction coords
      async stroke(pts, o = {}) {
        const r = this.page(o.page || 0);
        const P = pts.map(([fx, fy, pr]) => [r.left + fx * r.width, r.top + fy * r.height, pr]);
        this.ev('pointerdown', P[0][0], P[0][1], Object.assign({ pressure: P[0][2] ?? 0.5 }, o.ev));
        for (let i = 1; i < P.length; i++) { this.ev('pointermove', P[i][0], P[i][1], Object.assign({ pressure: P[i][2] ?? 0.5 }, o.ev)); }
        this.ev('pointerup', P[P.length - 1][0], P[P.length - 1][1], Object.assign({ pressure: 0 }, o.ev));
        await new Promise(r => setTimeout(r, 30));
      },
      wave(x0, y0, x1, amp, n = 40, pressure) {
        const out = [];
        for (let i = 0; i <= n; i++) { const t = i / n; out.push([x0 + (x1 - x0) * t, y0 + Math.sin(t * Math.PI * 3) * amp, pressure ? pressure(t) : 0.5]); }
        return out;
      },
    };
    0;
  `);
  const A = (code) => run(`(async()=>{ ${code} })()`);
  await A(`
    const { setTool, S } = window.__penpdf;
    setTool('pen'); S.tools.pen.c = '#1f5eff'; S.tools.pen.w = 2.5;
    await T.stroke(T.wave(0.12, 0.30, 0.62, 0.012));
    setTool('fountain'); S.tools.fountain.c = '#16399e'; S.tools.fountain.w = 5;
    await T.stroke(T.wave(0.12, 0.36, 0.62, 0.014, 60, t => 0.15 + 0.85 * Math.sin(t * Math.PI)));
    setTool('pencil'); S.tools.pencil.c = '#333333'; S.tools.pencil.w = 3;
    await T.stroke(T.wave(0.12, 0.42, 0.62, 0.012));
    setTool('highlighter');
    await T.stroke([[0.1, 0.205, 0.5], [0.52, 0.205, 0.5]]);
    S.tools.highlighter.c = '#9cf24a';
    await T.stroke([[0.1, 0.245, 0.5], [0.40, 0.249, 0.5]]);
    S.tools.highlighter.c = '#ffe135';
    setTool('shape');
    S.tools.shape.c = '#e5262a'; S.tools.shape.w = 2.5;
    S.tools.shape.kind = 'line';   await T.stroke([[0.70, 0.30], [0.92, 0.40]]);
    S.tools.shape.kind = 'arrow';  await T.stroke([[0.70, 0.46], [0.92, 0.54]]);
    S.tools.shape.kind = 'rect';   S.tools.shape.fill = true;  await T.stroke([[0.12, 0.55], [0.34, 0.65]]);
    S.tools.shape.kind = 'ellipse'; S.tools.shape.fill = false; S.tools.shape.c = '#10a050'; await T.stroke([[0.40, 0.55], [0.62, 0.65]]);
    S.tools.shape.kind = 'triangle'; S.tools.shape.dash = true; S.tools.shape.c = '#7b3ff2'; await T.stroke([[0.70, 0.58], [0.90, 0.70]]);
    S.tools.shape.dash = false;
    // text
    setTool('text');
    const r = T.page(0);
    T.ev('pointerdown', r.left + r.width * 0.14, r.top + r.height * 0.75);
    T.ev('pointerup', r.left + r.width * 0.14, r.top + r.height * 0.75, { buttons: 0 });
    await new Promise(r => setTimeout(r, 400));
    const ta = document.querySelector('.text-editor');
    ta.value = 'Hello PenPDF – Größe σ = F/A';
    ta.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 100));
    window.__penpdf.ink.commitText();
  `);
  console.log('annotations:', await run('window.__penpdf.store.count()'), 'undo?', await run('window.__penpdf.store.canUndo'), 'dirty', await run('window.__penpdf.store.dirty'));
  await shot('02-drawn');
  const before = JSON.parse(await run('JSON.stringify(window.__penpdf.store.sorted(0).map(a => [a.t, a.k || a.kind, a.p ? a.p.length : 0]))'));
  console.log('before save', JSON.stringify(before));
  const ok = await run('window.__penpdf.save("save")');
  console.log('saved ok =', ok, 'dirty after save =', await run('window.__penpdf.store.dirty'));
  // reopen the saved file
  await run('window.__penpdf.openPath("/tmp/work.pdf")');
  await sleep(2500);
  const after = JSON.parse(await run('JSON.stringify(window.__penpdf.store.sorted(0).map(a => [a.t, a.k || a.kind, a.p ? a.p.length : 0]))'));
  console.log('after reopen', JSON.stringify(after));
  console.log('same:', JSON.stringify(before) === JSON.stringify(after));
  await run('window.__penpdf.viewer.fitPage(); 0');
  await sleep(1200);
  await shot('03-reopened');
};
