const { getDb } = require('../../config/database');
function db() { return getDb(); }
const { getOrCreateConnector, removeConnector } = require('./connectors/registry');
const { getCachedSettings } = require('../settings');
const { deviceErrorMessage } = require('./deviceErrors');

const HEARTBEAT_INTERVAL_MS = 30000;
const RECONNECT_BASE_DELAY_MS = 2000;
const RECONNECT_MAX_DELAY_MS = 60000;
const MAX_FAILED_PINGS = 2;
const STATUS_EVENT = 'device:status';

class ConnectionManager {
  constructor() {
    this.io = null;
    this.connections = new Map();
    this.connectPromises = new Map();
    this.reconnectHandlers = new Map();
    this.eventListeners = new Set();
    this.shuttingDown = false;
  }

  setSocketIO(io) {
    this.io = io;
  }

  _emit(event, data) {
    if (this.io) this.io.to('company').emit(event, data);
    for (const listener of this.eventListeners) {
      try { listener(event, data); } catch (error) {
        console.error('[ConnectionManager] Event listener failed:', error.message);
      }
    }
  }

  subscribeEvents(listener) {
    if (typeof listener !== 'function') throw new Error('Device event listener must be a function.');
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  get(deviceId) {
    return this.connections.get(deviceId);
  }

  emitEvent(event, data) {
    this._emit(event, data);
  }

  getStatus(deviceId) {
    const c = this.connections.get(deviceId);
    if (!c) {
      return { online: false, status: 'disconnected', reconnectAttempts: 0, lastPingAt: null, lastError: null };
    }
    return {
      online: c.status === 'connected',
      status: c.status,
      reconnectAttempts: c.reconnectAttempts,
      lastPingAt: c.lastPingAt,
      lastError: c.lastError || null,
      deviceName: c.config?.name || null,
    };
  }

  getAllStatuses() {
    const result = {};
    for (const [deviceId] of this.connections) {
      result[deviceId] = this.getStatus(deviceId);
    }
    return result;
  }

  _assertActiveDevice(deviceId) {
    const config = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
    if (!config) {
      const error = new Error('Device not found.');
      error.code = 'DEVICE_NOT_FOUND';
      throw error;
    }
    if (Number(config.is_active) !== 1) {
      const error = new Error('Device is deactivated in AMS. No K40 connection was opened.');
      error.code = 'DEVICE_INACTIVE';
      throw error;
    }
    return config;
  }

  async connect(deviceId) {
    this._assertActiveDevice(deviceId);
    if (this.shuttingDown) throw new Error('Server is shutting down');
    if (this.connectPromises.has(deviceId)) {
      return this.connectPromises.get(deviceId);
    }
    const promise = this._doConnect(deviceId).finally(() => {
      this.connectPromises.delete(deviceId);
    });
    this.connectPromises.set(deviceId, promise);
    return promise;
  }

  async _doConnect(deviceId) {
    const config = this._assertActiveDevice(deviceId);
    const existing = this.connections.get(deviceId);
    if (existing && existing.status === 'connected' && existing.connector) {
      return this.getStatus(deviceId);
    }
    if (existing) {
      this._clearTimers(deviceId);
    }

    const entry = {
      connector: null,
      config,
      status: 'connecting',
      heartbeatTimer: null,
      reconnectTimer: null,
      reconnectAttempts: existing?.reconnectAttempts || 0,
      lastPingAt: null,
      lastError: null,
      failedPings: 0,
      streaming: false,
    };
    this.connections.set(deviceId, entry);

    this._emit(STATUS_EVENT, { deviceId, deviceName: config.name, status: 'connecting' });

    try {
      const connector = getOrCreateConnector(config);
      const runtimeSettings = getCachedSettings();
      const timeout = Math.max(1000, (parseInt(runtimeSettings.connection_timeout_seconds || '8', 10) || 8) * 1000);
      await connector.connect(timeout, 1);
      // Deactivation may have occurred while the handshake was in progress.
      try {
        this._assertActiveDevice(deviceId);
      } catch (error) {
        await connector.disconnect().catch(() => {});
        throw error;
      }
      entry.connector = connector;
      entry.status = 'connected';
      entry.reconnectAttempts = 0;
      entry.lastPingAt = new Date();
      entry.lastError = null;
      entry.failedPings = 0;
      this._attachSocketWatchers(deviceId);
      this._startHeartbeat(deviceId);
      console.info(`[ConnectionManager] Connected device=${deviceId} ${config.name} (${config.ip_address}:${config.port})`);
      this._emit(STATUS_EVENT, { deviceId, deviceName: config.name, status: 'connected' });
      return this.getStatus(deviceId);
    } catch (err) {
      if (err.code === 'DEVICE_INACTIVE' || err.code === 'DEVICE_NOT_FOUND') {
        // A deactivation during an async handshake must not schedule a retry.
        this._clearTimers(deviceId);
        this.connections.delete(deviceId);
        removeConnector(deviceId, { disconnect: false });
        this._emit(STATUS_EVENT, { deviceId, deviceName: config.name, status: 'disconnected' });
        throw err;
      }
      const message = deviceErrorMessage(
        err,
        `The biometric device at ${config.ip_address}:${config.port || 4370} did not respond. Confirm it is powered on and reachable from the office PC.`
      );
      entry.status = 'offline';
      entry.lastError = message;
      console.warn(`[ConnectionManager] Connect failed device=${deviceId}: ${message}`);
      this._emit(STATUS_EVENT, { deviceId, deviceName: config.name, status: 'offline', error: message });
      this._scheduleReconnect(deviceId);
      throw new Error(`Connection failed: ${message}`);
    }
  }

  async ensureConnected(deviceId, config) {
    this._assertActiveDevice(deviceId);
    const entry = this.connections.get(deviceId);
    if (entry && entry.connector && entry.status === 'connected') {
      return entry.connector;
    }
    await this.connect(deviceId);
    const connected = this.connections.get(deviceId);
    if (!connected || connected.status !== 'connected' || !connected.connector) {
      throw new Error('Device is offline');
    }
    return connected.connector;
  }

  async disconnect(deviceId) {
    const entry = this.connections.get(deviceId);
    const name = entry?.config?.name || null;
    this._clearTimers(deviceId);
    this.connections.delete(deviceId);
    if (entry?.connector) {
      try { await entry.connector.disconnect(); } catch (_) {}
    }
    removeConnector(deviceId, { disconnect: false });
    this._emit(STATUS_EVENT, { deviceId, deviceName: name, status: 'disconnected' });
    console.info(`[ConnectionManager] Disconnected device=${deviceId}`);
  }

  setStreaming(deviceId, streaming) {
    const entry = this.connections.get(deviceId);
    if (entry) entry.streaming = !!streaming;
  }

  onReconnected(deviceId, handler) {
    if (!this.reconnectHandlers.has(deviceId)) {
      this.reconnectHandlers.set(deviceId, []);
    }
    this.reconnectHandlers.get(deviceId).push(handler);
  }

  async shutdown() {
    this.shuttingDown = true;
    const ids = Array.from(this.connections.keys());
    for (const id of ids) {
      try { await this.disconnect(id); } catch (err) { console.warn(`[ConnectionManager] Shutdown disconnect failed device=${id}:`, err.message); }
    }
    this.connections.clear();
    console.info('[ConnectionManager] All connections closed');
  }

  _attachSocketWatchers(deviceId) {
    const entry = this.connections.get(deviceId);
    const socket = entry?.connector?.getSocket?.();
    if (!socket || socket.listenerCount('close') > 0) return;
    const onClose = () => {
      if (this.shuttingDown) return;
      const e = this.connections.get(deviceId);
      if (!e || e.status === 'offline' || e.status === 'reconnecting') return;
      console.warn(`[ConnectionManager] Socket closed device=${deviceId}, reconnecting...`);
      this._handleDisconnect(deviceId, 'Socket closed');
    };
    const onError = (err) => {
      const e = this.connections.get(deviceId);
      if (!e || e.status === 'offline' || e.status === 'reconnecting') return;
      this._handleDisconnect(deviceId, err?.message || 'Socket error');
    };
    socket.on('close', onClose);
    socket.on('error', onError);
    if (!entry._watchers) entry._watchers = [];
    entry._watchers.push(onClose, onError);
  }

  _startHeartbeat(deviceId) {
    const entry = this.connections.get(deviceId);
    if (!entry || entry.heartbeatTimer) return;
    entry.heartbeatTimer = setInterval(() => this._heartbeat(deviceId), HEARTBEAT_INTERVAL_MS);
    entry.heartbeatTimer.unref?.();
  }

  async _heartbeat(deviceId) {
    const entry = this.connections.get(deviceId);
    if (!entry || entry.status !== 'connected' || !entry.connector) return;

    if (entry.streaming) {
      const socket = entry.connector.getSocket?.();
      if (socket) {
        if (socket.readyState !== 'open') {
          await this._handleDisconnect(deviceId, 'Socket not open during real-time streaming');
        } else {
          entry.failedPings = 0;
          entry.lastPingAt = new Date();
        }
        return;
      }
      // Bridge connectors have no raw ZKTeco socket on the cloud server.
      // Fall through to the connector ping so bridge availability is still monitored.
    }

    try {
      await entry.connector.ping();
      entry.failedPings = 0;
      entry.lastPingAt = new Date();
    } catch (err) {
      entry.failedPings = (entry.failedPings || 0) + 1;
      console.warn(`[ConnectionManager] Heartbeat ping failed device=${deviceId} (${entry.failedPings}/${MAX_FAILED_PINGS}): ${err.message}`);
      if (entry.failedPings >= MAX_FAILED_PINGS) {
        await this._handleDisconnect(deviceId, `Heartbeat failed: ${err.message}`);
      }
    }
  }

  async _handleDisconnect(deviceId, reason) {
    const entry = this.connections.get(deviceId);
    if (!entry || this.shuttingDown) return;
    this._clearTimers(deviceId);
    const connector = entry.connector;
    entry.connector = null;
    entry.streaming = false;
    entry.status = 'offline';
    entry.lastError = reason || 'Connection lost';
    if (connector) {
      try { await connector.disconnect(); } catch (_) {}
    }
    removeConnector(deviceId, { disconnect: false });
    this._emit(STATUS_EVENT, { deviceId, deviceName: entry.config?.name || null, status: 'offline', error: entry.lastError });
    this._scheduleReconnect(deviceId);
  }

  _scheduleReconnect(deviceId) {
    const entry = this.connections.get(deviceId);
    if (!entry || entry.reconnectTimer || this.shuttingDown) return;
    const runtimeSettings = getCachedSettings();
    const maxRetries = Math.max(0, parseInt(runtimeSettings.device_retry_attempts || '2', 10) || 0);
    if (maxRetries === 0 || entry.reconnectAttempts >= maxRetries) {
      entry.status = 'offline';
      this._emit(STATUS_EVENT, {
        deviceId,
        deviceName: entry.config?.name || null,
        status: 'offline',
        error: entry.lastError || 'Reconnect attempts exhausted',
        retryExhausted: true,
      });
      return;
    }
    entry.reconnectAttempts += 1;
    const delay = Math.min(RECONNECT_BASE_DELAY_MS * Math.pow(2, entry.reconnectAttempts - 1), RECONNECT_MAX_DELAY_MS);
    entry.status = 'reconnecting';
    console.warn(`[ConnectionManager] Reconnect scheduled device=${deviceId} attempt=${entry.reconnectAttempts} in ${delay}ms`);
    this._emit(STATUS_EVENT, { deviceId, deviceName: entry.config?.name || null, status: 'reconnecting', attempt: entry.reconnectAttempts, delay });
    entry.reconnectTimer = setTimeout(async () => {
      entry.reconnectTimer = null;
      const e = this.connections.get(deviceId);
      if (!e || this.shuttingDown) return;
      try {
        // Cancel scheduled reconnects when AMS has since deactivated the device.
        this._assertActiveDevice(deviceId);
        const connector = getOrCreateConnector(e.config);
        const runtimeSettings = getCachedSettings();
        const timeout = Math.max(1000, (parseInt(runtimeSettings.connection_timeout_seconds || '8', 10) || 8) * 1000);
        await connector.connect(timeout, 1);
        try {
          this._assertActiveDevice(deviceId);
        } catch (error) {
          await connector.disconnect().catch(() => {});
          throw error;
        }
        e.connector = connector;
        e.status = 'connected';
        e.reconnectAttempts = 0;
        e.lastPingAt = new Date();
        e.lastError = null;
        e.failedPings = 0;
        this._attachSocketWatchers(deviceId);
        this._startHeartbeat(deviceId);
        console.info(`[ConnectionManager] Reconnected device=${deviceId} ${e.config?.name || ''}`);
        this._emit(STATUS_EVENT, { deviceId, deviceName: e.config?.name || null, status: 'connected' });
        this._notifyReconnected(deviceId);
      } catch (err) {
        const message = deviceErrorMessage(
          err,
          `The biometric device at ${e.config?.ip_address}:${e.config?.port || 4370} did not respond.`
        );
        e.status = 'offline';
        e.lastError = message;
        if (err.code === 'DEVICE_INACTIVE' || err.code === 'DEVICE_NOT_FOUND') {
          await this.disconnect(deviceId);
          return;
        }
        console.warn(`[ConnectionManager] Reconnect attempt failed device=${deviceId}: ${message}`);
        this._emit(STATUS_EVENT, { deviceId, deviceName: e.config?.name || null, status: 'offline', error: message });
        this._scheduleReconnect(deviceId);
      }
    }, delay);
    entry.reconnectTimer.unref?.();
  }

  _notifyReconnected(deviceId) {
    const handlers = this.reconnectHandlers.get(deviceId) || [];
    for (const handler of handlers) {
      try { handler(deviceId); } catch (err) { console.error('[ConnectionManager] Reconnect handler error:', err.message); }
    }
  }

  _clearTimers(deviceId) {
    const entry = this.connections.get(deviceId);
    if (entry) {
      if (entry.heartbeatTimer) clearInterval(entry.heartbeatTimer);
      if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
      entry.heartbeatTimer = null;
      entry.reconnectTimer = null;
    }
  }
}

module.exports = new ConnectionManager();
