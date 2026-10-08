const fs = require('fs');
const envPath = process.env.BRIDGE_ENV_FILE || (fs.existsSync('.env.bridge') ? '.env.bridge' : '.env');
require('dotenv').config({ path: envPath });

const WebSocket = require('ws');
const ZKTecoDevice = require('./services/device/zkteco');

const BRIDGE_URL = process.env.AMS_BRIDGE_URL || 'ws://localhost:5001/device-bridge';
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || '';
const RECONNECT_MIN_MS = 2000;
const RECONNECT_MAX_MS = 30000;

const devices = new Map();
const queues = new Map();
let ws = null;
let shuttingDown = false;
let reconnectAttempt = 0;

if (BRIDGE_TOKEN.length < 24) {
  console.error('BRIDGE_TOKEN must be at least 24 characters for the office device bridge.');
  process.exit(1);
}

function deviceKey(config) {
  return String(config?.id || `${config?.ip_address}:${config?.port || 4370}`);
}

function getOrCreateDevice(config) {
  const key = deviceKey(config);
  if (!devices.has(key)) {
    devices.set(key, new ZKTecoDevice(config.ip_address, Number(config.port || 4370)));
  }
  return devices.get(key);
}

async function ensureConnected(config, timeout = 8000) {
  const device = getOrCreateDevice(config);
  if (!device.connected) await device.connect(timeout, 1);
  return device;
}

function serialize(config, operation) {
  const key = deviceKey(config);
  const previous = queues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  const tracked = next.finally(() => {
    if (queues.get(key) === tracked) queues.delete(key);
  });
  queues.set(key, tracked);
  return tracked;
}

async function safeCall(zk, methodName) {
  try {
    if (!zk || typeof zk[methodName] !== 'function') return null;
    return await zk[methodName]();
  } catch (_) {
    return null;
  }
}


async function restorePersistentDevice(config, wasConnected, wasStreaming) {
  if (!wasConnected || shuttingDown) return;
  const key = deviceKey(config);
  const restored = new ZKTecoDevice(config.ip_address, Number(config.port || 4370));
  try {
    await restored.connect(8000, 1);
    devices.set(key, restored);
    if (wasStreaming) {
      await restored.startRealTimeLogs((event) => sendAttendanceEvent(config, event));
    }
  } catch (error) {
    devices.delete(key);
    console.warn(`[BridgeAgent] unable to restore managed device ${key}: ${error.message}`);
  }
}

async function withIsolatedDeviceCommand(config, operation, { restore = true, timeout = 8000 } = {}) {
  const key = deviceKey(config);
  const persistent = devices.get(key);
  const wasConnected = !!persistent?.connected;
  const wasStreaming = !!persistent?.realTimeActive;

  if (persistent) {
    persistent.stopRealTimeLogs();
    try { await persistent.disconnect(); } catch (_) {}
    devices.delete(key);
  }

  const commandDevice = new ZKTecoDevice(config.ip_address, Number(config.port || 4370));
  try {
    await commandDevice.connect(Number(timeout || 8000), 1);
    return await operation(commandDevice);
  } finally {
    try { await commandDevice.disconnect(); } catch (_) {}
    if (restore) await restorePersistentDevice(config, wasConnected, wasStreaming);
  }
}


function sendAttendanceEvent(config, event) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({
    type: 'attendance',
    deviceId: config?.id ?? deviceKey(config),
    event,
  }));
}

async function executeCommand(message) {
  const config = message.device || {};
  const payload = message.payload || {};

  if (!config.ip_address) throw new Error('Device IP is required');

  if (message.action === 'testConnection') {
    const temp = new ZKTecoDevice(config.ip_address, Number(config.port || 4370));
    const startedAt = Date.now();
    try {
      const connected = await temp.connect(Number(payload.timeout || 5000), 1);
      await temp.ping();
      let deviceTime = null;
      try { deviceTime = await temp.zk.getTime(); } catch (_) {}
      return {
        reachable: true,
        handshake: true,
        ip_address: config.ip_address,
        port: Number(config.port || 4370),
        latency_ms: Date.now() - startedAt,
        session_id: connected.sessionId || 0,
        device_time: deviceTime,
      };
    } finally {
      try { await temp.disconnect(); } catch (_) {}
    }
  }

  return serialize(config, async () => {
    switch (message.action) {
      case 'connect': {
        const device = await ensureConnected(config, Number(payload.timeout || 8000));
        return device.getStatus();
      }
      case 'disconnect': {
        const key = deviceKey(config);
        const device = devices.get(key);
        if (device) {
          await device.disconnect();
          devices.delete(key);
        }
        return { connected: false };
      }
      case 'connectionStatus': {
        const device = devices.get(deviceKey(config));
        return { connected: !!device?.connected, streaming: !!device?.realTimeActive };
      }
      case 'ping': {
        const device = devices.get(deviceKey(config));
        return !!device?.connected;
      }
      case 'getAttendanceSize': {
        return withIsolatedDeviceCommand(config, async (device) => {
          const capacity = await safeCall(device.zk, 'getInfo');
          return capacity?.logCounts ?? capacity?.logCount ?? capacity?.attendanceCount ?? null;
        });
      }
      case 'pullAttendanceLogs':
      case 'pullAttendanceLogsFresh': {
        return withIsolatedDeviceCommand(
          config,
          (device) => device.pullAttendanceLogs(),
          { timeout: Number(payload.timeout || 8000) }
        );
      }
      case 'getDeviceUsers': {
        return withIsolatedDeviceCommand(config, (device) => device.zk.getUsers());
      }
      case 'setDeviceUser': {
        return withIsolatedDeviceCommand(config, (device) => device.zk.setUser(
          Number(payload.uid),
          String(payload.userId),
          String(payload.name || ''),
          String(payload.password || ''),
          Number(payload.role || 0),
          Number(payload.cardNo || 0)
        ));
      }
      case 'deleteDeviceUser': {
        return withIsolatedDeviceCommand(config, (device) => device.zk.deleteUser(Number(payload.uid)));
      }
      case 'startRealTimeLogs': {
        const device = await ensureConnected(config);
        device.stopRealTimeLogs();
        await device.startRealTimeLogs((event) => sendAttendanceEvent(config, event));
        return { streaming: true };
      }
      case 'stopRealTimeLogs': {
        const device = devices.get(deviceKey(config));
        if (device) device.stopRealTimeLogs();
        return { streaming: false };
      }
      case 'getDeviceInfo': {
        return withIsolatedDeviceCommand(config, async (device) => {
          const zk = device.zk;
          const capacity = await safeCall(zk, 'getInfo');
          const version = await safeCall(zk, 'getDeviceVersion');
          const deviceName = await safeCall(zk, 'getDeviceName');
          const platform = await safeCall(zk, 'getPlatform');
          const os = await safeCall(zk, 'getOS');
          const deviceTime = await safeCall(zk, 'getTime');
          const attendanceSize =
            capacity?.logCounts ??
            capacity?.logCount ??
            capacity?.attendanceCount ??
            null;
          const vendor = await safeCall(zk, 'getVendor');
          const macAddress = await safeCall(zk, 'getMacAddress');
          return {
            capacity,
            version,
            device_name: deviceName,
            platform,
            os,
            device_time: deviceTime,
            attendance_size: attendanceSize,
            vendor,
            mac_address: macAddress,
            ip_address: config.ip_address,
            port: Number(config.port || 4370),
            model: config.model || null,
          };
        });
      }
      case 'restartDevice': {
        return withIsolatedDeviceCommand(
          config,
          (device) => device.zk.restart(),
          { restore: false }
        );
      }
      case 'clearAttendanceLog': {
        return withIsolatedDeviceCommand(config, (device) => device.zk.clearAttendanceLog());
      }
      default:
        throw new Error(`Unsupported bridge action: ${message.action}`);
    }
  });
}

function sendResponse(requestId, ok, result, error) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({
    type: 'response',
    requestId,
    ok,
    result: ok ? result : undefined,
    error: ok ? undefined : error?.message || String(error || 'Unknown bridge error'),
    code: ok ? undefined : error?.code || 'BRIDGE_AGENT_ERROR',
  }));
}

async function disconnectDevices() {
  const active = Array.from(devices.values());
  devices.clear();
  for (const device of active) {
    try { await device.disconnect(); } catch (_) {}
  }
}

function scheduleReconnect() {
  if (shuttingDown) return;
  reconnectAttempt += 1;
  const delay = Math.min(RECONNECT_MIN_MS * Math.pow(2, reconnectAttempt - 1), RECONNECT_MAX_MS);
  console.warn(`[BridgeAgent] reconnecting in ${delay}ms`);
  setTimeout(connect, delay).unref?.();
}

function connect() {
  if (shuttingDown) return;

  console.info(`[BridgeAgent] connecting to ${BRIDGE_URL}`);
  ws = new WebSocket(BRIDGE_URL, {
    headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
  });

  ws.on('open', () => {
    reconnectAttempt = 0;
    console.info('[BridgeAgent] connected to AMS cloud bridge endpoint');
  });

  ws.on('message', async (raw) => {
    let message;
    try { message = JSON.parse(String(raw)); } catch (_) { return; }
    if (message?.type !== 'command' || !message.requestId) return;

    try {
      const result = await executeCommand(message);
      sendResponse(message.requestId, true, result);
    } catch (error) {
      console.error(`[BridgeAgent] ${message.action} failed:`, error.message);
      sendResponse(message.requestId, false, null, error);
    }
  });

  ws.on('close', async () => {
    console.warn('[BridgeAgent] disconnected from AMS cloud');
    await disconnectDevices();
    scheduleReconnect();
  });

  ws.on('error', (error) => {
    console.warn('[BridgeAgent] websocket error:', error.message);
  });
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[BridgeAgent] received ${signal}, shutting down`);
  await disconnectDevices();
  if (ws) {
    try { ws.close(1000, 'Bridge shutting down'); } catch (_) {}
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

connect();
