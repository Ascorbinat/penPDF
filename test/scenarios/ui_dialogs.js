const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep, wc }) => {
  for (let i = 0; i < 100; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(200); }
  await sleep(800);
  await run(helpers);
  const click = (sel) => run(`document.querySelector(${JSON.stringify(sel)}).click(); 0`);
  // shape picker
  await run('window.__penpdf.setTool("shape"); 0'); await sleep(300);
  await click('#props .shapepick'); await sleep(300);
  await shot('70-shape-picker');
  await run('document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true})); 0');
  // text tool props
  await run('window.__penpdf.setTool("text"); 0'); await sleep(300);
  // Add page dialog from the 2nd page
  await run('window.__penpdf.viewer.goToPage(1); 0'); await sleep(600);
  await click('#b-addpage'); await sleep(400);
  await shot('71-add-dialog');
  // pick landscape + lined + A5
  const btns = await run(`[...document.querySelectorAll('.dlg .opt')].map(b => b.textContent.trim())`);
  console.log('options', JSON.stringify(btns));
  await run(`[...document.querySelectorAll('.dlg .opt')].find(b => b.textContent.trim() === 'Landscape').click(); 0`);
  await run(`[...document.querySelectorAll('.dlg .opt')].find(b => b.textContent.trim() === 'Lined').click(); 0`);
  await run(`(()=>{const s=document.querySelector('.dlg select'); s.value='a5'; s.dispatchEvent(new Event('change')); })(); 0`);
  await sleep(200);
  console.log('summary:', await run(`document.querySelector('.dlg .sum').textContent`));
  await shot('72-add-dialog-a5');
  await run(`(()=>{const s=document.querySelector('.dlg select'); s.value='custom'; s.dispatchEvent(new Event('change')); })(); 0`);
  await run(`(()=>{const i=document.querySelectorAll('.dlg input[type=text]'); i[0].value='100'; i[0].dispatchEvent(new Event('input')); i[1].value='150'; i[1].dispatchEvent(new Event('input')); })(); 0`);
  await sleep(200);
  console.log('summary custom:', await run(`document.querySelector('.dlg .sum').textContent`));
  await shot('73-add-dialog-custom');
  await click('.dlg .btns .primary'); await sleep(2000);
  const pv = await run(`JSON.stringify(window.__penpdf.viewer.pages.map(p => [Math.round(p.w), Math.round(p.h)]))`);
  console.log('pages now', pv, 'current', await run('window.__penpdf.viewer.current'));
  // context menu on thumbnail
  await run(`(()=>{const t=document.querySelectorAll('.thumbs:not(.hidden) .thumb')[2]; const r=t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+40})); })(); 0`);
  await sleep(300);
  await shot('74-thumb-menu');
};
