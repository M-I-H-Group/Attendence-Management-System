import { io } from 'socket.io-client';

let socket = null;
export const POLLING_MODE = import.meta.env?.VITE_REALTIME === 'polling';
let desktopBridgeReady = false;
const desktopHandlers = new Map();

function isDesktopRuntime() {
  return typeof window !== 'undefined' && !!window.amsDesktop?.isDesktop;
}

function emitDesktopEvent(event, data) {
  const handlers = desktopHandlers.get(event);
  if (!handlers) return;
  for (const handler of handlers) {
    try { handler(data); } catch (error) {
      console.error('[Desktop Events] Handler failed:', error);
    }
  }
}

function createPollingSocket() {
  const handlers = new Map();
  return {
    connected: false,
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(handler);
      return this;
    },
    off(event, handler) {
      const listeners = handlers.get(event);
      if (!listeners) return this;
      if (handler) listeners.delete(handler);
      else listeners.clear();
      if (listeners.size === 0) handlers.delete(event);
      return this;
    },
    connect() { return this; },
    disconnect() { return this; },
  };
}

function createDesktopSocket() {
  return {
    connected: true,
    on(event, handler) {
      if (!desktopHandlers.has(event)) desktopHandlers.set(event, new Set());
      desktopHandlers.get(event).add(handler);
      return this;
    },
    off(event, handler) {
      const handlers = desktopHandlers.get(event);
      if (!handlers) return this;
      if (handler) handlers.delete(handler);
      else handlers.clear();
      if (handlers.size === 0) desktopHandlers.delete(event);
      return this;
    },
    connect() {
      this.connected = true;
      return this;
    },
    disconnect() {
      this.connected = false;
      return this;
    },
  };
}

function ensureDesktopEventBridge() {
  if (desktopBridgeReady || !window.amsDesktop?.onEvent) return;
  desktopBridgeReady = true;

  window.amsDesktop.onEvent((payload) => {
    if (!payload?.event) return;
    emitDesktopEvent(payload.event, payload.data);
  });

  window.amsDesktop.getDeviceStatuses?.().then((statuses) => {
    for (const [deviceId, state] of Object.entries(statuses || {})) {
      emitDesktopEvent('device:status', {
        deviceId: Number(deviceId),
        deviceName: state?.deviceName || null,
        status: state?.status || 'disconnected',
        error: state?.lastError || null,
      });
    }
  }).catch(() => {});
}

export function connectSocket() {
  if (isDesktopRuntime()) {
    if (!socket) socket = createDesktopSocket();
    socket.connect();
    ensureDesktopEventBridge();
    return socket;
  }

  if (POLLING_MODE) {
    if (!socket) socket = createPollingSocket();
    return socket;
  }

  if (socket) {
    if (!socket.connected) socket.connect();
    return socket;
  }

  const apiBaseUrl = String(import.meta.env?.VITE_API_BASE_URL || window.location.origin).trim() || window.location.origin;
  const apiUrl = new URL(apiBaseUrl, window.location.origin);
  const sameOriginApi = apiUrl.origin === window.location.origin;
  socket = io(apiUrl.origin, {
    // Use long-polling through the same-origin Vercel proxy; direct API hosts
    // continue using their native Socket.IO route.
    path: sameOriginApi ? '/api/socket.io' : '/socket.io',
    transports: ['polling'],
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 30000,
  });

  socket.on('connect', () => console.log('[Socket] Connected'));
  socket.on('disconnect', (reason) => {
    console.log('[Socket] Disconnected:', reason);
    if (reason === 'io server disconnect') {
      window.dispatchEvent(new Event('ams:auth-required'));
    }
  });
  socket.on('connect_error', (err) => {
    console.warn('[Socket] Connection error:', err.message);
    if (err?.data?.code === 'AUTH_REQUIRED') {
      window.dispatchEvent(new Event('ams:auth-required'));
    }
  });

  return socket;
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  if (!socket) return;
  socket.disconnect();

  if (isDesktopRuntime()) {
    desktopHandlers.clear();
    window.amsDesktop?.clearEventListener?.();
    desktopBridgeReady = false;
  }
  socket = null;
}

export default { connectSocket, getSocket, disconnectSocket };
