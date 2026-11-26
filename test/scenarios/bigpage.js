const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  for (let i = 0; i < 300; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(100); }
  await sleep(1500);
  await run(helpers);
  console.log('pages', await run('window.__penpdf.viewer.count'), 'alive', await run('window.__penpdf.viewer.alive.size'));
  await run('window.__penpdf.viewer.goToPage(200); 0'); await sleep(800);
  const t0 = Date.now();
  await run('window.__penpdf.duplicatePage(window.__penpdf.viewer.current); 0');
  for (let i = 0; i < 200; i++) { if (await run('window.__penpdf.viewer.count') === 401) break; await sleep(100); }
  console.log('duplicate took', Date.now() - t0, 'ms; pages', await run('window.__penpdf.viewer.count'), 'current', await run('window.__penpdf.viewer.current'));
  const t1 = Date.now();
  await run('window.__penpdf.undo(); 0');
  for (let i = 0; i < 200; i++) { if (await run('window.__penpdf.viewer.count') === 400) break; await sleep(100); }
  console.log('undo took', Date.now() - t1, 'ms; pages', await run('window.__penpdf.viewer.count'), 'dirty', await run('window.__penpdf.store.dirty'));
  console.log('alive', await run('window.__penpdf.viewer.alive.size'), 'canvases', await run('document.querySelectorAll(".pages canvas").length'));
};
