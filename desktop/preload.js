// The only doors between the page and Windows.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('klang', {
  win: (what) => ipcRenderer.invoke('win', what),
  allow: (list) => ipcRenderer.invoke('allow', list),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  rescan: (dirs) => ipcRenderer.invoke('rescan', dirs),
  addDropped: (files) => ipcRenderer.invoke('add-dropped', Array.from(files || []).map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  onScan: (fn) => ipcRenderer.on('scan-progress', (_e, d, n) => fn(d, n)),
  onWinState: (fn) => ipcRenderer.on('win-state', (_e, max) => fn(max)),
});
