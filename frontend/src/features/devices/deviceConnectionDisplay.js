// A manual full-history pull temporarily stops the managed K40 connection.
// This is an expected phase of the operation, not a request to reconnect it.
export function isDevicePulling(device, { operation = null, localPulling = false } = {}) {
  if (!device?.id) return false;
  if (localPulling) return true;
  return Boolean(
    operation?.active &&
    operation.type === 'pull-logs' &&
    Number(operation.deviceId) === Number(device.id)
  );
}

export function deviceConnectionDisplay(device, options = {}) {
  if (isDevicePulling(device, options)) {
    return {
      state: 'pulling',
      label: 'Pulling logs...',
      canConnect: false,
      canPull: false,
      canDisconnect: false,
    };
  }
  const online = !!device?.is_online;
  return {
    state: online ? 'connected' : 'offline',
    label: online ? 'Connected' : 'Offline',
    canConnect: !online,
    canPull: online,
    canDisconnect: online,
  };
}
