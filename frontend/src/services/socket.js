import { io } from 'socket.io-client';

let socket = null;

function isDesktopRuntime() {
  return typeof window !== 'undefined' && !!window.amsDesktop?.isDesktop;
}

export function connectSocket() {
  // Phase 1 Desktop uses IPC requests and intentionally does not open any
  // localhost/network socket. Realtime events move to IPC in a later phase.
  if (isDesktopRuntime()) return null;

  if (socket) {
    if (!socket.connected) socket.connect();
    return socket;
  }

  socket = io(window.location.origin, {
    transports: ['websocket', 'polling'],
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
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export default { connectSocket, getSocket, disconnectSocket };
