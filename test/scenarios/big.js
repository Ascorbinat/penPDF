const helpers = require('./_helpers.js');
module.exports = async ({ run, shot, sleep }) => {
  const t0 = Date.now();
  for (let i = 0; i < 300; i++) { if (await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)')) break; await sleep(100); }
  console.log('opened in', Date.now() - t0, 'ms; pages', await run('window.__penpdf.viewer.count'));
  await sleep(1500);
  await run(helpers);
  // jump around quickly
  const t1 = Date.now();
  await run('window.__penpdf.viewer.goToPage(250); 0'); await sleep(600);
  await run('window.__penpdf.viewer.goToPage(399); 0'); await sleep(600);
  await run('window.__penpdf.viewer.goToPage(0); 0'); await sleep(600);
  console.log('alive pages:', await run('window.__penpdf.viewer.alive.size'), 'queue', await run('window.__penpdf.viewer.queue.length'));
  console.log('canvas count in DOM:', await run('document.querySelectorAll(".pages canvas").length'));
  // zoom to 300% and wait for re-render, then shot
  await run('window.__penpdf.viewer.setZoom(3, {x: 700, y: 300}); 0');
  await sleep(2500);
  await shot('30-zoom300');
  const mem = await run('JSON.stringify(performance.memory ? {used: Math.round(performance.memory.usedJSHeapSize/1e6)} : {})');
  console.log('js heap MB', mem);
  console.log('page-tops sanity', await run('JSON.stringify([window.__penpdf.viewer.topOf(10), document.querySelectorAll(".page")[10].offsetTop])'));
};
