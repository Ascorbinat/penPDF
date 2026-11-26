module.exports = async ({ run, shot, sleep }) => {
  // wait for doc
  for (let i = 0; i < 100; i++) {
    const ok = await run('!!(window.__penpdf && window.__penpdf.viewer.doc && window.__penpdf.viewer.pages.length)');
    if (ok) break;
    await sleep(200);
  }
  await sleep(1200);
  console.log('pages', await run('window.__penpdf.viewer.count'), 'zoom', await run('window.__penpdf.viewer.z'));
  await shot('01-loaded');
};
