const { contextBridge, ipcRenderer } = require('electron');

let eventHandler = null;

contextBridge.exposeInMainWorld('amsDesktop', Object.freeze({
  isDesktop: true,
  request: (request) => ipcRenderer.invoke('ams:request', request),
  runtime: () => ipcRenderer.invoke('ams:runtime'),
  getDeviceStatuses: () => ipcRenderer.invoke('ams:device-statuses'),
  importExistingDatabase: () => ipcRenderer.invoke('ams:import-database'),
  onEvent: (listener) => {
    if (typeof listener !== 'function') return;
    if (eventHandler) ipcRenderer.removeListener('ams:event', eventHandler);
    eventHandler = (_event, payload) => listener(payload);
    ipcRenderer.on('ams:event', eventHandler);
  },
  clearEventListener: () => {
    if (eventHandler) ipcRenderer.removeListener('ams:event', eventHandler);
    eventHandler = null;
  },
}));
