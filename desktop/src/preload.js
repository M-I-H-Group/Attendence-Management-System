const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('amsDesktop', Object.freeze({
  isDesktop: true,
  request: (request) => ipcRenderer.invoke('ams:request', request),
  runtime: () => ipcRenderer.invoke('ams:runtime'),
  importExistingDatabase: () => ipcRenderer.invoke('ams:import-database'),
}));
