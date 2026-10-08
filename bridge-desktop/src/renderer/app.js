const ui = {
  settingsForm: document.querySelector('#settingsForm'),
  serverUrl: document.querySelector('#serverUrl'),
  bridgeKey: document.querySelector('#bridgeKey'),
  keyHint: document.querySelector('#keyHint'),
  autoConnect: document.querySelector('#autoConnect'),
  startWithWindows: document.querySelector('#startWithWindows'),
  minimizeToTray: document.querySelector('#minimizeToTray'),
  statusPill: document.querySelector('#statusPill'),
  statusText: document.querySelector('#statusText'),
  cloudStatus: document.querySelector('#cloudStatus'),
  serverDisplay: document.querySelector('#serverDisplay'),
  lastConnected: document.querySelector('#lastConnected'),
  lastActivity: document.querySelector('#lastActivity'),
  statusError: document.querySelector('#statusError'),
  connectButton: document.querySelector('#connectButton'),
  reconnectButton: document.querySelector('#reconnectButton'),
  disconnectButton: document.querySelector('#disconnectButton'),
  diagnosticForm: document.querySelector('#diagnosticForm'),
  deviceIp: document.querySelector('#deviceIp'),
  devicePort: document.querySelector('#devicePort'),
  testDeviceButton: document.querySelector('#testDeviceButton'),
  diagnosticResult: document.querySelector('#diagnosticResult'),
  logs: document.querySelector('#logs'),
  openLogsButton: document.querySelector('#openLogsButton'),
  clearLogsButton: document.querySelector('#clearLogsButton'),
  toast: document.querySelector('#toast'),
};

let toastTimer = null;

function showToast(message) {
  ui.toast.textContent = message;
  ui.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.add('hidden'), 3500);
}

function friendlyError(error) {
  return error?.message || String(error || 'Something went wrong.');
}

function timeLabel(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function stateLabel(state) {
  switch (state) {
    case 'connected': return 'Connected';
    case 'connecting': return 'Connecting';
    case 'reconnecting': return 'Reconnecting';
    case 'authorization_error': return 'Authorization failed';
    case 'configuration_error': return 'Configuration required';
    case 'stopping': return 'Stopping';
    case 'stopped': return 'Stopped';
    default: return 'Idle';
  }
}

function stateClass(state) {
  if (state === 'connected') return 'connected';
  if (state === 'connecting') return 'connecting';
  if (state === 'reconnecting') return 'reconnecting';
  if (state === 'authorization_error' || state === 'configuration_error') return 'error';
  return 'idle';
}

function renderStatus(status) {
  const label = stateLabel(status?.state);
  ui.statusText.textContent = label;
  ui.statusPill.className = `status-pill ${stateClass(status?.state)}`;
  ui.cloudStatus.textContent = status?.connected ? 'Connected to AMS' : label;
  ui.lastConnected.textContent = timeLabel(status?.lastConnectedAt);
  ui.lastActivity.textContent = timeLabel(status?.lastActivityAt);

  if (status?.lastError) {
    ui.statusError.textContent = status.lastError;
    ui.statusError.classList.remove('hidden');
  } else {
    ui.statusError.textContent = '';
    ui.statusError.classList.add('hidden');
  }

  const busy = ['connecting', 'reconnecting', 'stopping'].includes(status?.state);
  ui.connectButton.disabled = busy || status?.connected === true;
  ui.reconnectButton.disabled = busy;
  ui.disconnectButton.disabled = status?.state === 'stopped' || status?.state === 'idle';
}

function renderLog(entry) {
  const line = document.createElement('div');
  line.className = `log-line ${entry.level || 'info'}`;
  const at = entry.at ? new Date(entry.at).toLocaleTimeString() : '';
  line.textContent = `[${at}] ${String(entry.level || 'info').toUpperCase()}  ${entry.message}`;
  ui.logs.appendChild(line);
  while (ui.logs.children.length > 200) ui.logs.firstChild.remove();
  ui.logs.scrollTop = ui.logs.scrollHeight;
}

async function loadInitialState() {
  const [settings, status, logs] = await Promise.all([
    window.amsBridge.getSettings(),
    window.amsBridge.getStatus(),
    window.amsBridge.getLogs(),
  ]);

  ui.serverUrl.value = settings.serverUrl || '';
  ui.serverDisplay.textContent = settings.serverUrl || 'Not configured';
  ui.autoConnect.checked = settings.autoConnect !== false;
  ui.startWithWindows.checked = settings.startWithWindows === true;
  ui.minimizeToTray.checked = settings.minimizeToTray !== false;

  if (settings.hasToken) {
    ui.bridgeKey.placeholder = 'Saved securely — enter only to replace';
    ui.keyHint.textContent = 'A bridge key is already saved with Windows protected storage.';
  }

  if (settings.credentialError) {
    showToast(settings.credentialError);
  }

  renderStatus(status);
  ui.logs.replaceChildren();
  logs.forEach(renderLog);
}

ui.settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = ui.settingsForm.querySelector('button[type="submit"]');
  button.disabled = true;

  try {
    const settings = await window.amsBridge.saveSettings({
      serverUrl: ui.serverUrl.value,
      token: ui.bridgeKey.value,
      autoConnect: ui.autoConnect.checked,
      startWithWindows: ui.startWithWindows.checked,
      minimizeToTray: ui.minimizeToTray.checked,
    });

    ui.serverDisplay.textContent = settings.serverUrl;
    ui.bridgeKey.value = '';
    ui.bridgeKey.placeholder = 'Saved securely — enter only to replace';
    ui.keyHint.textContent = 'Bridge key saved with Windows protected storage.';
    showToast('Bridge settings saved.');
  } catch (error) {
    showToast(friendlyError(error));
  } finally {
    button.disabled = false;
  }
});

ui.connectButton.addEventListener('click', async () => {
  try {
    renderStatus({ state: 'connecting' });
    renderStatus(await window.amsBridge.connect());
  } catch (error) {
    showToast(friendlyError(error));
    renderStatus(await window.amsBridge.getStatus());
  }
});

ui.reconnectButton.addEventListener('click', async () => {
  try {
    renderStatus({ state: 'reconnecting' });
    renderStatus(await window.amsBridge.reconnect());
  } catch (error) {
    showToast(friendlyError(error));
    renderStatus(await window.amsBridge.getStatus());
  }
});

ui.disconnectButton.addEventListener('click', async () => {
  try {
    renderStatus(await window.amsBridge.disconnect());
  } catch (error) {
    showToast(friendlyError(error));
  }
});

ui.diagnosticForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  ui.testDeviceButton.disabled = true;
  ui.diagnosticResult.className = 'diagnostic-result muted';
  ui.diagnosticResult.textContent = 'Testing device…';

  try {
    const result = await window.amsBridge.testDevice({
      ip_address: ui.deviceIp.value,
      port: Number(ui.devicePort.value || 4370),
    });

    ui.diagnosticResult.className = 'diagnostic-result success';
    ui.diagnosticResult.textContent = [
      '✓ Device reachable',
      '✓ ZKTeco handshake successful',
      `Latency: ${result.latency_ms} ms`,
      result.device_name ? `Device: ${result.device_name}` : null,
      result.version ? `Version: ${result.version}` : null,
      result.device_time ? `Device time: ${result.device_time}` : null,
    ].filter(Boolean).join('\n');
  } catch (error) {
    ui.diagnosticResult.className = 'diagnostic-result failure';
    ui.diagnosticResult.textContent = `Device test failed:\n${friendlyError(error)}`;
  } finally {
    ui.testDeviceButton.disabled = false;
  }
});

ui.openLogsButton.addEventListener('click', () => window.amsBridge.openLogFolder());

ui.clearLogsButton.addEventListener('click', async () => {
  await window.amsBridge.clearLogs();
  ui.logs.replaceChildren();
  showToast('Local bridge logs cleared.');
});

window.amsBridge.onStatus(renderStatus);
window.amsBridge.onLog(renderLog);

loadInitialState().catch((error) => showToast(friendlyError(error)));
