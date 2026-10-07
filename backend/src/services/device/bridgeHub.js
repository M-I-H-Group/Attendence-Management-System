const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const DEFAULT_PATH = '/device-bridge';
const DEFAULT_TIMEOUT_MS = 15000;

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

class BridgeHub {
  constructor() {
    this.wss = null;
    this.socket = null;
    this.pending = new Map();
    this.attendanceListeners = new Map();
    this.path = process.env.BRIDGE_PATH || DEFAULT_PATH;
    this.attached = false;
    this.attendanceListeners = new Map();
  }

  attach(httpServer) {
    if (this.attached) return;
    this.attached = true;
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (request, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(request.url, 'http://localhost').pathname;
      } catch (_) {
        return;
      }
      if (pathname !== this.path) return;

      const expectedToken = process.env.BRIDGE_TOKEN || '';
      if (expectedToken.length < 24) {
        try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch (_) {}
        socket.destroy();
        console.error('[BridgeHub] BRIDGE_TOKEN must be at least 24 characters.');
        return;
      }
      const authorization = request.headers.authorization || '';
      const suppliedToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';

      if (!expectedToken || !safeEqual(expectedToken, suppliedToken)) {
        try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch (_) {}
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (ws) => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        try { this.socket.close(4001, 'Replaced by newer bridge connection'); } catch (_) {}
      }
      this.socket = ws;
      console.info('[BridgeHub] Office device bridge connected');

      ws.on('message', (raw) => this._handleMessage(raw));
      ws.on('close', () => {
        if (this.socket === ws) this.socket = null;
        this._rejectPending(new Error('Office device bridge disconnected'));
        console.warn('[BridgeHub] Office device bridge disconnected');
      });
      ws.on('error', (error) => {
        console.warn('[BridgeHub] Bridge socket error:', error.message);
      });
    });
  }

  isConnected() {
    return !!this.socket && this.socket.readyState === WebSocket.OPEN;
  }

  getStatus() {
    return {
      connected: this.isConnected(),
      path: this.path,
      transport: 'websocket',
    };
  }

  async command(action, device, payload = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!this.isConnected()) {
      const error = new Error('Office device bridge is offline');
      error.code = 'BRIDGE_OFFLINE';
      throw error;
    }

    const requestId = crypto.randomUUID();
    const message = {
      type: 'command',
      requestId,
      action,
      device: {
        id: device?.id ?? null,
        name: device?.name || null,
        ip_address: device?.ip_address,
        port: Number(device?.port || 4370),
        model: device?.model || 'ZKTeco',
      },
      payload,
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        const error = new Error(`Bridge command timed out: ${action}`);
        error.code = 'BRIDGE_TIMEOUT';
        reject(error);
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(requestId, { resolve, reject, timer, action });

      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  _handleMessage(raw) {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch (_) {
      return;
    }

    if (message?.type === 'attendance' && message.deviceId != null && message.event) {
      const listeners = this.attendanceListeners.get(String(message.deviceId));
      if (!listeners) return;
      for (const listener of listeners) {
        try { listener(message.event); } catch (error) {
          console.error('[BridgeHub] Realtime attendance listener failed:', error.message);
        }
      }
      return;
    }

    if (message?.type === 'event' && message.event === 'attendance' && message.deviceId != null) {
      const listeners = this.attendanceListeners.get(String(message.deviceId));
      if (listeners) {
        for (const listener of listeners) {
          try { listener(message.data); } catch (error) {
            console.error('[BridgeHub] Attendance listener failed:', error.message);
          }
        }
      }
      return;
    }

    if (message?.type !== 'response' || !message.requestId) return;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pending.delete(message.requestId);

    if (message.ok) {
      pending.resolve(message.result);
    } else {
      const error = new Error(message.error || `Bridge command failed: ${pending.action}`);
      error.code = message.code || 'BRIDGE_COMMAND_FAILED';
      pending.reject(error);
    }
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

  _rejectPending(error) {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(requestId);
    }
  }

  async shutdown() {
    this._rejectPending(new Error('Bridge hub shutting down'));
    this.attendanceListeners.clear();
    if (this.socket) {
      try { this.socket.close(1001, 'Server shutting down'); } catch (_) {}
      this.socket = null;
    }
    if (this.wss) {
      await new Promise((resolve) => this.wss.close(() => resolve()));
      this.wss = null;
    }
  }
}

module.exports = new BridgeHub();
