const { contextBridge, ipcRenderer } = require('electron');

let eventHandler = null;

contextBridge.exposeInMainWorld('amsDesktop', Object.freeze({
  isDesktop: true,
  request: (request) => ipcRenderer.invoke('ams:request', request),
  runtime: () => ipcRenderer.invoke('ams:runtime'),
  getDeviceStatuses: () => ipcRenderer.invoke('ams:device-statuses'),
  gatewayStatus: () => ipcRenderer.invoke('ams:gateway-status'),
  updateGatewayConfig: (config) => ipcRenderer.invoke('ams:gateway-config', config),
  cloudRelayStart: (publicUrl) => ipcRenderer.invoke('ams:cloud-relay-start', publicUrl),
  cloudRelayStop: () => ipcRenderer.invoke('ams:cloud-relay-stop'),
  privateRelayStatus: () => ipcRenderer.invoke('ams:private-relay-status'),
  startPrivateRelay: () => ipcRenderer.invoke('ams:private-relay-start'),
  stopPrivateRelay: () => ipcRenderer.invoke('ams:private-relay-stop'),
  openTailscaleDownload: () => ipcRenderer.invoke('ams:open-tailscale-download'),
  createGatewayPairingCode: () => ipcRenderer.invoke('ams:gateway-pairing'),
  gatewayClients: () => ipcRenderer.invoke('ams:gateway-clients'),
  revokeGatewayClient: (clientId) => ipcRenderer.invoke('ams:gateway-revoke', clientId),
  pairRemoteGateway: (code) => ipcRenderer.invoke('ams:remote-pair', code),
  remoteGateways: () => ipcRenderer.invoke('ams:remote-gateways'),
  remoteCommand: (request) => ipcRenderer.invoke('ams:remote-command', request),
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
