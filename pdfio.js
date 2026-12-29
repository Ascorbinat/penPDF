'use strict';
/**
 * PDF reading/writing for PenPDF (runs in the main process, uses pdf-lib).
 *
 * How annotations are stored in the PDF
 * -------------------------------------
 * Every pen stroke / shape / text box becomes one standard PDF "Stamp" annotation whose
 * appearance stream contains the vector drawing. That makes the ink visible in *every* PDF
 * viewer (Edge, Chrome, Acrobat, Foxit, ...). In addition each annotation carries a private
 * key (/PenPDFData) with a compressed JSON description of the stroke, so PenPDF can re-open
 * the file and keep every stroke editable (erase, move, recolor, ...).
 *
 * On open, PenPDF strips its own annotations out of the PDF it hands to the renderer
 * (so they are not drawn twice) and keeps that "clean" copy in memory. On save, all
 * annotations are written fresh into the clean copy. Original page content is never touched.
 */
const fs = require('fs');
const zlib = require('zlib');
const {
  PDFDocument, PDFPage, PDFName, PDFDict, PDFArray, PDFStream, PDFRef, PDFString, PDFHexString, PDFRawStream, StandardFonts,
  pushGraphicsState, popGraphicsState, drawObject, rgb: pdfRgb,
} = require('pdf-lib');

const KEY = 'PenPDFData';
const LOAD_OPTS = { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false };

async function extract(input) {
  const res = { bytes: input, annots: {}, canSave: true, warning: null };
  let doc;
  try {
    doc = await PDFDocument.load(input, LOAD_OPTS);
  } catch (e) {
    return { ...res, canSave: false, warning: 'This PDF could be displayed but not prepared for saving: ' + e.message };
  }
  if (doc.isEncrypted) {
    return { ...res, canSave: false, warning: 'This PDF is encrypted, so annotations cannot be written into it. You can still view it.' };
  }
  const ctx = doc.context;
  const KEYN = PDFName.of(KEY);
  let removed = 0;
  doc.getPages().forEach((page, pi) => {
    const arr = page.node.Annots();
    if (!arr) return;
    const keep = [];
    let changed = false;
    for (let i = 0; i < arr.size(); i++) {
      const entry = arr.get(i);
      const dict = arr.lookupMaybe(i, PDFDict);
      const data = dict ? dict.lookupMaybe(KEYN, PDFRawStream) : undefined;
      let json = null;
      if (data) {
        try { json = zlib.inflateSync(Buffer.from(data.contents)).toString('utf8'); } catch { json = null; }
      }
      if (json === null) { keep.push(entry); continue; }
      (res.annots[pi] || (res.annots[pi] = [])).push(json);
      changed = true; removed++;
      const dataRef = dict.get(KEYN);
      if (dataRef instanceof PDFRef) ctx.delete(dataRef);
      const ap = dict.lookupMaybe(PDFName.of('AP'), PDFDict);
      if (ap) { const n = ap.get(PDFName.of('N')); if (n instanceof PDFRef) ctx.delete(n); }
      if (entry instanceof PDFRef) ctx.delete(entry);
    }
    if (changed) {
      if (keep.length) page.node.set(PDFName.of('Annots'), ctx.obj(keep));
      else page.node.delete(PDFName.of('Annots'));
    }
  });
  if (removed > 0) res.bytes = new Uint8Array(await doc.save());
  return res;
}

const num = (v) => { const r = +(+v).toFixed(3); return Number.isFinite(r) ? String(r) : '0'; };
const rgb = (hex) => {
  const h = String(hex || '#000000').replace('#', '');
  const f = (i) => num(parseInt(h.slice(i, i + 2), 16) / 255);
  return `${f(0)} ${f(2)} ${f(4)}`;
};

function encodeSafe(font, str) {
  try { return font.encodeText(str).toString(); } catch { /* fall through */ }
  let out = '';
  for (const ch of str) { try { font.encodeText(ch); out += ch; } catch { out += '?'; } }
  return font.encodeText(out).toString();
}

/**
 * payload = { pages: { [pageIndex]: [ { id, bbox:[x0,y0,x1,y1], prims:[...], data:string, contents?:string } ] } }
 * all coordinates are in PDF user space.
 */
async function build(cleanBytes, payload, { flatten = false } = {}) {
  const doc = await PDFDocument.load(cleanBytes, LOAD_OPTS);
  const ctx = doc.context;
  const pageCount = doc.getPageCount();
  const helvs = {};
  const fontFor = async (bold, italic) => {
    const key = (bold ? 'b' : '') + (italic ? 'i' : '') || 'r';
    if (!helvs[key]) {
      const std = bold && italic ? StandardFonts.HelveticaBoldOblique : bold ? StandardFonts.HelveticaBold : italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica;
      helvs[key] = { font: await doc.embedFont(std), name: 'F' + (Object.keys(helvs).length + 1) };
    }
    return helvs[key];
  };

  for (const [piStr, list] of Object.entries(payload.pages || {})) {
    const pi = Number(piStr);
    if (!(pi >= 0 && pi < pageCount)) continue;
    const page = doc.getPage(pi);

    for (const a of list) {
      const gs = {}; const gsKeys = new Map(); let gsN = 0;
      const fonts = {}; const xobjs = {}; let imN = 0;
      const gsFor = (alpha, blend) => {
        if ((alpha == null || alpha >= 0.999) && !blend) return null;
        const al = alpha == null ? 1 : alpha;
        const key = al.toFixed(3) + '|' + (blend || '');
        if (!gsKeys.has(key)) {
          const name = 'G' + (++gsN);
          gsKeys.set(key, name);
          gs[name] = { Type: 'ExtGState', CA: al, ca: al, BM: blend || 'Normal' };
        }
        return gsKeys.get(key);
      };

      let content = '';
      for (const p of a.prims) {
        if (p.k === 'path') {
          if (!p.fill && !p.stroke) continue;
          let s = 'q\n';
          const g = gsFor(p.alpha, p.blend);
          if (g) s += `/${g} gs\n`;
          if (p.fill) s += `${rgb(p.fill)} rg\n`;
          if (p.stroke) {
            s += `${rgb(p.stroke)} RG\n${num(p.lw)} w\n${p.cap | 0} J\n${p.join | 0} j\n`;
            if (p.dash && p.dash.length) s += `[${p.dash.map(num).join(' ')}] 0 d\n`;
          }
          s += p.ops + '\n';
          s += p.fill && p.stroke ? 'B\n' : p.fill ? 'f\n' : 'S\n';
          content += s + 'Q\n';
        } else if (p.k === 'text') {
          const hf = await fontFor(p.bold, p.italic);
          fonts[hf.name] = hf.font.ref;
          const g = gsFor(p.alpha, null);
          content += `q\n${g ? `/${g} gs\n` : ''}BT\n/${hf.name} ${num(p.size)} Tf\n${rgb(p.color)} rg\n${p.m.map(num).join(' ')} Tm\n${encodeSafe(hf.font, p.str)} Tj\nET\nQ\n`;
        } else if (p.k === 'img') {
          const img = await doc.embedPng(Buffer.from(p.png, 'base64'));
          const name = 'Im' + (++imN);
          xobjs[name] = img.ref;
          content += `q\n${p.m.map(num).join(' ')} cm\n/${name} Do\nQ\n`;
        }
      }
      if (!content) continue;

      const resources = {};
      if (gsN) resources.ExtGState = gs;
      if (Object.keys(fonts).length) resources.Font = fonts;
      if (Object.keys(xobjs).length) resources.XObject = xobjs;
      const ap = ctx.flateStream(content, {
        Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: a.bbox, Resources: resources,
      });
      const apRef = ctx.register(ap);

      if (flatten) {
        const key = page.node.newXObject('PenInk', apRef);
        page.pushOperators(pushGraphicsState(), drawObject(key), popGraphicsState());
        continue;
      }

      const dataRef = ctx.register(ctx.stream(zlib.deflateSync(Buffer.from(a.data, 'utf8'))));
      const annot = {
        Type: 'Annot', Subtype: 'Stamp', Rect: a.bbox, F: 4,
        NM: PDFString.of(String(a.id)), AP: { N: apRef }, [KEY]: dataRef,
      };
      if (a.contents) annot.Contents = PDFHexString.fromText(a.contents);
      page.node.addAnnot(ctx.register(ctx.obj(annot)));
    }
  }
  return new Uint8Array(await doc.save());
}

// ---------------------------------------------------------------------------
// Page structure: duplicate / insert blank page / remove page
// ---------------------------------------------------------------------------
const KEEP_ANNOTS = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Text', 'FreeText', 'Ink', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Stamp', 'Caret']);
const PAPER_MM = { lined: 8, grid: 5 };   // line spacing of lined paper / square size of grid paper
const MM = 72 / 25.4;

function drawPaper(page, style, w, h) {
  if (style !== 'lined' && style !== 'grid') return;
  const step = PAPER_MM[style] * MM;
  const color = style === 'lined' ? pdfRgb(0.62, 0.73, 0.88) : pdfRgb(0.7, 0.79, 0.9);
  const thickness = style === 'lined' ? 0.6 : 0.45;
  if (style === 'lined') {
    // first line two rows below the top edge, lines repeat down the page
    for (let y = h - step * 2.5; y > step * 0.4; y -= step) {
      page.drawLine({ start: { x: 0, y }, end: { x: w, y }, thickness, color });
    }
  } else {
    // squares centred on the page so the margins left and right (and top and bottom) match
    const ox = (w % step) / 2, oy = (h % step) / 2;
    for (let x = ox; x <= w + 0.01; x += step) page.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness, color });
    for (let y = oy; y <= h + 0.01; y += step) page.drawLine({ start: { x: 0, y }, end: { x: w, y }, thickness, color });
  }
}

/** Drop objects that are no longer reachable from the document (e.g. the content of a deleted page). */
function collectGarbage(doc) {
  const ctx = doc.context;
  const seen = new Set();
  const todo = [];
  const ti = ctx.trailerInfo || {};
  for (const k of ['Root', 'Info', 'Encrypt']) if (ti[k]) todo.push(ti[k]);
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) {
      const k = o.toString();
      if (seen.has(k)) continue;
      seen.add(k);
      const t = ctx.lookup(o);
      if (t) todo.push(t);
    } else if (o instanceof PDFStream) {
      todo.push(o.dict);
    } else if (o instanceof PDFDict) {
      for (const v of o.values()) todo.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) todo.push(o.get(i));
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}

/** Replace a page's /Annots by copies of the visible markup annotations only (links / form fields are dropped). */
function keepMarkupOnly(ctx, node, ref, copy) {
  const arr = node.Annots();
  node.delete(PDFName.of('Annots'));
  if (!arr) return;
  const out = [];
  for (let i = 0; i < arr.size(); i++) {
    const d = arr.lookupMaybe(i, PDFDict);
    const sub = d && d.lookupMaybe(PDFName.of('Subtype'), PDFName);
    if (!d || !sub || !KEEP_ANNOTS.has(sub.decodeText())) continue;
    if (!copy) { out.push(arr.get(i)); continue; }
    const c = d.clone(ctx);
    c.delete(PDFName.of('Popup'));
    c.set(PDFName.of('P'), ref);
    out.push(ctx.register(c));
  }
  if (out.length) node.set(PDFName.of('Annots'), ctx.obj(out));
}

/**
 * op = { kind:'dup', index }                       copy page `index` right after itself
 *    | { kind:'blank', at, width, height, style }  new page at position `at` (style: blank | lined | grid)
 *    | { kind:'remove', index }                    delete a page; also returns `trash` (a one-page PDF to undo with)
 *    | { kind:'restore', at, page }                put a page from `trash` back at position `at`
 * Returns { bytes, trash? }.
 */
async function pageOp(cleanBytes, op) {
  const doc = await PDFDocument.load(cleanBytes, LOAD_OPTS);
  const ctx = doc.context;
  const n = doc.getPageCount();
  let trash = null;
  if (op.kind === 'remove') {
    if (n <= 1) throw new Error('A PDF needs at least one page.');
    if (!(op.index >= 0 && op.index < n)) throw new Error('No such page.');
    const gone = doc.getPage(op.index);
    keepMarkupOnly(ctx, gone.node, null, false);
    const one = await PDFDocument.create();
    const [cp] = await one.copyPages(doc, [op.index]);
    one.addPage(cp);
    trash = new Uint8Array(await one.save());
    doc.removePage(op.index);
    // Bookmarks, links and named destinations can still point at the removed page object. Empty it so its
    // content does not stay reachable (and therefore in the file) through them.
    for (const k of ['Contents', 'Resources', 'Annots', 'Thumb', 'Metadata', 'PieceInfo']) gone.node.delete(PDFName.of(k));
    collectGarbage(doc);
  } else if (op.kind === 'restore') {
    const src = await PDFDocument.load(op.page);
    const [cp] = await doc.copyPages(src, [0]);
    doc.insertPage(Math.max(0, Math.min(n, op.at | 0)), cp);
  } else if (op.kind === 'dup') {
    if (!(op.index >= 0 && op.index < n)) throw new Error('No such page.');
    const src = doc.getPage(op.index).node;
    // The copy shares the content streams and resources of the original (no size growth).
    const node = src.clone();
    for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
      const k = PDFName.of(key);
      const v = src.getInheritableAttribute(k);
      if (v !== undefined && !node.has(k)) node.set(k, v);
    }
    node.delete(PDFName.of('Parent'));
    const ref = ctx.register(node);
    // Carry over drawn-on markup from other programs (not links / form fields, which would clash).
    keepMarkupOnly(ctx, node, ref, true);
    doc.insertPage(op.index + 1, PDFPage.of(node, ref, doc));
  } else if (op.kind === 'blank') {
    const w = Math.min(14400, Math.max(10, +op.width || 595.28)), h = Math.min(14400, Math.max(10, +op.height || 841.89));
    const at = Math.max(0, Math.min(n, op.at | 0));
    const page = doc.insertPage(at, [w, h]);
    drawPaper(page, op.style, w, h);
  } else {
    throw new Error('Unknown page operation.');
  }
  return { bytes: new Uint8Array(await doc.save()), trash };
}

/** A new PDF with `count` identical pages (style: blank | lined | grid). Sizes are in points. */
async function createBlank({ count, width, height, style }) {
  const n = Math.max(1, Math.min(500, Math.floor(+count) || 1));
  const w = Math.min(14400, Math.max(10, +width || 595.28)), h = Math.min(14400, Math.max(10, +height || 841.89));
  const doc = await PDFDocument.create();
  doc.setProducer('PenPDF'); doc.setCreator('PenPDF');
  for (let i = 0; i < n; i++) drawPaper(doc.addPage([w, h]), style, w, h);
  return new Uint8Array(await doc.save());
}

async function writeAtomic(target, bytes) {
  const tmp = target + '.penpdf-tmp';
  try {
    await fs.promises.writeFile(tmp, bytes);
    await fs.promises.rename(tmp, target);
  } catch (e) {
    try { await fs.promises.unlink(tmp); } catch { /* ignore */ }
    throw e;
  }
}

module.exports = { extract, build, pageOp, createBlank, writeAtomic };
