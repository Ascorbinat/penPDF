// shared in-page helpers
module.exports = `
  window.T = {
    ev(type, x, y, o = {}) {
      const sc = window.__penpdf.viewer.scroller;
      sc.dispatchEvent(new PointerEvent(type, Object.assign({ pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.5,
        buttons: type === 'pointerup' ? 0 : 1, button: 0, bubbles: true, cancelable: true, isPrimary: true, width: 1, height: 1 }, o)));
    },
    page(i = 0) { return window.__penpdf.viewer.pages[i].el.getBoundingClientRect(); },
    pt(fx, fy, i = 0) { const r = this.page(i); return [r.left + fx * r.width, r.top + fy * r.height]; },
    async stroke(pts, o = {}) {
      const P = pts.map(([fx, fy, pr]) => [...this.pt(fx, fy, o.page || 0), pr]);
      this.ev('pointerdown', P[0][0], P[0][1], Object.assign({ pressure: P[0][2] ?? 0.5 }, o.ev));
      for (let i = 1; i < P.length; i++) this.ev('pointermove', P[i][0], P[i][1], Object.assign({ pressure: P[i][2] ?? 0.5 }, o.ev));
      this.ev('pointerup', P[P.length - 1][0], P[P.length - 1][1], Object.assign({ pressure: 0 }, o.ev));
      await new Promise(r => setTimeout(r, 30));
    },
    line(x0, y0, x1, y1, n = 30) { const o = []; for (let i = 0; i <= n; i++) o.push([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]); return o; },
    wave(x0, y0, x1, amp, n = 40) { const o = []; for (let i = 0; i <= n; i++) { const t = i / n; o.push([x0 + (x1 - x0) * t, y0 + Math.sin(t * Math.PI * 3) * amp]); } return o; },
    info() { const s = window.__penpdf.store; return s.sorted(0).map(a => a.t + ':' + (a.k || a.kind || '') + (a.p ? '(' + a.p.length + ')' : '')).join(' '); },
    sleep(ms) { return new Promise(r => setTimeout(r, ms)); },
  };
  0;
`;
