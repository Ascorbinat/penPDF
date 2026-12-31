// Headless smoke-test driver:  xvfb-run electron --no-sandbox test/driver.js /tmp/work.pdf <scenario>
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
app.disableHardwareAcceleration();
// stub native dialogs for headless tests
dialog.showSaveDialog = async () => ({ canceled: false, filePath: process.env.TEST_SAVE_PATH });
dialog.showMessageBox = async () => { global.dlgCalls = (global.dlgCalls || 0) + 1; return { response: +(process.env.TEST_DLG || 1) }; };
process.env.PENPDF_USERDATA = process.env.PENPDF_USERDATA || fs.mkdtempSync(path.join(require('os').tmpdir(), 'penpdf-ud-'));
require(process.env.PENPDF_MAIN || '../main.js');

const SHOTS = process.env.SHOTS || '/tmp/shots';
const scenario = process.argv.find((a) => /^scn:/.test(a))?.slice(4) || 'basic';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 100 && !win; i++) { win = BrowserWindow.getAllWindows()[0]; await sleep(100); }
  const wc = win.webContents;
  wc.on('console-message', (...a) => {
    const ev = a[0];
    const msg = ev && ev.message !== undefined ? ev.message : a[2];
    const lvl = ev && ev.level !== undefined ? ev.level : a[1];
    console.log('[renderer]', lvl, msg);
  });
  wc.on('render-process-gone', (_e, d) => console.log('RENDERER GONE', d));
  const run = (js) => wc.executeJavaScript(js, true);
  const shot = async (name) => {
    await sleep(400);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
    console.log('shot', name);
  };
  win.setSize(1360, 860);
  await sleep(500);
  try {
    const scn = require('./scenarios/' + scenario + '.js');
    await scn({ run, shot, sleep, win, wc });
  } catch (e) {
    console.log('SCENARIO ERROR', e);
  }
  setTimeout(() => app.exit(0), 300);
});
