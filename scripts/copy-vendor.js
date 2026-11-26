// Copies the browser-side libraries (pdf.js, perfect-freehand) into ./vendor so the
// packaged app does not need node_modules for the renderer.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'vendor');

function find(mod) {
  const dir = path.join(root, 'node_modules', mod);
  return fs.existsSync(path.join(dir, 'package.json')) ? dir : null;
}

const pdfjs = find('pdfjs-dist');
const pf = find('perfect-freehand');
if (!pdfjs || !pf) {
  if (fs.existsSync(path.join(out, 'pdfjs', 'pdf.mjs'))) {
    console.log('[copy-vendor] dev dependencies not installed, using existing ./vendor');
    process.exit(0);
  }
  console.error('[copy-vendor] pdfjs-dist / perfect-freehand not found. Run "npm install" first.');
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'pdfjs'), { recursive: true });

const noMaps = { recursive: true, filter: (src) => !src.endsWith('.map') };
fs.copyFileSync(path.join(pdfjs, 'build', 'pdf.mjs'), path.join(out, 'pdfjs', 'pdf.mjs'));
fs.copyFileSync(path.join(pdfjs, 'build', 'pdf.worker.mjs'), path.join(out, 'pdfjs', 'pdf.worker.mjs'));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (fs.existsSync(path.join(pdfjs, d))) fs.cpSync(path.join(pdfjs, d), path.join(out, 'pdfjs', d), noMaps);
}
fs.copyFileSync(path.join(pf, 'dist', 'esm', 'index.mjs'), path.join(out, 'perfect-freehand.mjs'));
// licence texts travel with the copied code (Apache-2.0 for pdf.js, MIT for perfect-freehand)
if (fs.existsSync(path.join(pdfjs, 'LICENSE'))) fs.copyFileSync(path.join(pdfjs, 'LICENSE'), path.join(out, 'pdfjs', 'LICENSE'));
if (fs.existsSync(path.join(pf, 'LICENSE'))) fs.copyFileSync(path.join(pf, 'LICENSE'), path.join(out, 'LICENSE-perfect-freehand'));
console.log('[copy-vendor] done ->', out);
