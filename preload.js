'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  newDoc: (spec) => ipcRenderer.invoke('new-doc', spec),
  initialFile: () => ipcRenderer.invoke('initial-file'),
  restoreSession: () => ipcRenderer.invoke('restore-session'),
  memSnapshot: (s) => ipcRenderer.send('mem-snapshot', s),
  memForget: (p) => ipcRenderer.send('mem-forget', p),
  memFinal: (s) => ipcRenderer.sendSync('mem-final', s),
  closeTab: (tab) => ipcRenderer.send('close-tab', tab),
  pageOp: (tab, op) => ipcRenderer.invoke('page-op', { tab, op }),
  save: (args) => ipcRenderer.invoke('save', args),
  confirmDiscard: (name, untitled) => ipcRenderer.invoke('confirm-discard', { name, untitled: !!untitled }),
  message: (opts) => ipcRenderer.invoke('message', opts),
  setDirty: (d) => ipcRenderer.send('dirty', !!d),
  closeNow: () => ipcRenderer.send('close-now'),
  toggleFullscreen: () => ipcRenderer.send('toggle-fullscreen'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  onMenu: (cb) => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),
  onOpenRequest: (cb) => ipcRenderer.on('open-request', (_e, p) => cb(p)),
  onRequestClose: (cb) => ipcRenderer.on('request-close', () => cb()),
});
