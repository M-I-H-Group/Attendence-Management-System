const crypto = require('crypto');

const DEFAULT_BRIDGE_ID = 'office-main';

class BridgeGateway {
  constructor() {
    this.io = null;
    this.namespace = null;
    this.bridges = new Map();
    this.attendanceListeners = new Map();
    this.enabled = false;
  }

  initialize(io) {
    this.io = io;
    this.enabled = String(process.env.DEVICE_CONNECTION_MODE || 'direct').toLowerCase() === 'bridge';
    if (!this.enabled) return;

    const expectedToken = String(process.env.DEVICE_BRIDGE_TOKEN || '');
    if (expectedToken.length < 24) {
      throw new Error('DEVICE_BRIDGE_TOKEN must be set to at least 24 characters when DEVICE_CONNECTION_MODE=bridge.');
    }

    const namespace = io.of('/bridge');
    this.namespace = namespace;

    namespace.use((socket, next) => {
      const supplied = String(socket.handshake.auth?.token || '');
      const bridgeId = String(socket.handshake.auth?.bridgeId || '').trim() || DEFAULT_BRIDGE_ID;
      if (!this._safeEqual(expectedToken, supplied)) {
        return next(new Error('Unauthorized bridge connection'));
      }
      socket.data.bridgeId = bridgeId;
      return next();
    });

    namespace.on('connection', (socket) => {
      const bridgeId = socket.data.bridgeId;
      const existing = this.bridges.get(bridgeId);
      if (existing && existing.id !== socket.id) {
        try { existing.disconnect(true); } catch (_) {}
      }

      this.bridges.set(bridgeId, socket);
      console.info(`[BridgeGateway] Bridge connected id=${bridgeId} socket=${socket.id}`);
      this._emitBrowserStatus(bridgeId, true);

      socket.on('bridge:attendance', (payload = {}) => {
        if (payload.bridgeId && String(payload.bridgeId) !== bridgeId) return;
        const deviceId = String(payload.deviceId ?? '');
        if (!deviceId) return;
        const listeners = this.attendanceListeners.get(deviceId);
        if (!listeners) return;
        for (const listener of listeners) {
          try { listener(payload.event); } catch (error) {
            console.error('[BridgeGateway] Attendance listener failed:', error.message);
          }
        }
      });

      socket.on('disconnect', (reason) => {
        if (this.bridges.get(bridgeId)?.id === socket.id) {
          this.bridges.delete(bridgeId);
        }
        console.warn(`[BridgeGateway] Bridge disconnected id=${bridgeId}: ${reason}`);
        this._emitBrowserStatus(bridgeId, false, reason);
      });
    });
  }

  _safeEqual(expected, supplied) {
    const a = Buffer.from(String(expected));
    const b = Buffer.from(String(supplied));
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  }

  _emitBrowserStatus(bridgeId, online, reason = null) {
    if (!this.io) return;
    this.io.to('company').emit('bridge:status', {
      bridgeId,
      online,
      reason,
      at: new Date().toISOString(),
    });
  }

  getBridgeId() {
    return String(process.env.DEVICE_BRIDGE_ID || '').trim() || DEFAULT_BRIDGE_ID;
  }

  isOnline(bridgeId = this.getBridgeId()) {
    return !!this.bridges.get(String(bridgeId))?.connected;
  }

  async call(action, payload = {}, { bridgeId = this.getBridgeId(), timeoutMs = 15000 } = {}) {
    if (!this.enabled) throw new Error('Device bridge mode is not enabled.');
    const socket = this.bridges.get(String(bridgeId));
    if (!socket?.connected) {
      const error = new Error(`Device bridge "${bridgeId}" is offline.`);
      error.code = 'BRIDGE_OFFLINE';
      throw error;
    }

    return new Promise((resolve, reject) => {
      socket.timeout(timeoutMs).emit('bridge:rpc', { action, payload }, (timeoutError, response) => {
        if (timeoutError) {
          const error = new Error(`Bridge operation "${action}" timed out.`);
          error.code = 'BRIDGE_TIMEOUT';
          reject(error);
          return;
        }
        if (!response?.ok) {
          const error = new Error(response?.error || `Bridge operation "${action}" failed.`);
          error.code = response?.code || 'BRIDGE_OPERATION_FAILED';
          reject(error);
          return;
        }
        resolve(response.data);
      });
    });
  }

  onAttendance(deviceId, listener) {
    const key = String(deviceId);
    if (!this.attendanceListeners.has(key)) this.attendanceListeners.set(key, new Set());
    this.attendanceListeners.get(key).add(listener);
  }

  offAttendance(deviceId, listener) {
    const key = String(deviceId);
    const listeners = this.attendanceListeners.get(key);
    if (!listeners) return;
    listeners.delete(listener);
    if (listeners.size === 0) this.attendanceListeners.delete(key);
  }
}

module.exports = new BridgeGateway();
