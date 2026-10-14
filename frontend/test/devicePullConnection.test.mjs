import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { deviceConnectionDisplay, isDevicePulling } from '../src/features/devices/deviceConnectionDisplay.js';

const device = { id: 9, is_online: true };
const pausedDevice = { ...device, is_online: false, connection_status: 'disconnected' };
const activePull = { active: true, deviceId: 9, type: 'pull-logs', stage: 'reading' };

test('a K40 full-history pull must never expose Connect during its intentional disconnect', () => {
  assert.equal(isDevicePulling(pausedDevice, { operation: activePull }), true);
  assert.deepEqual(deviceConnectionDisplay(pausedDevice, { operation: activePull }), {
    state: 'pulling',
    label: 'Pulling logs...',
    canConnect: false,
    canPull: false,
    canDisconnect: false,
  });
  assert.equal(deviceConnectionDisplay(device, { operation: activePull }).state, 'pulling');
});

test('local pull request keeps progress during socket delays, even when status went offline', () => {
  const display = deviceConnectionDisplay(pausedDevice, { localPulling: true });
  assert.equal(display.state, 'pulling');
  assert.equal(display.canConnect, false);
});

test('other device operations and inactive pulls do not disguise a real disconnected device', () => {
  for (const operation of [
    null,
    { ...activePull, active: false },
    { ...activePull, deviceId: 10 },
    { ...activePull, type: 'import-users' },
  ]) {
    const display = deviceConnectionDisplay(pausedDevice, { operation });
    assert.equal(display.state, 'offline');
    assert.equal(display.canConnect, true);
  }
});

test('after successful restore Pull Logs becomes available; failed restore still exposes Connect', () => {
  assert.equal(deviceConnectionDisplay(device).canPull, true);
  assert.equal(deviceConnectionDisplay(device).canConnect, false);
  const failedRestore = deviceConnectionDisplay(pausedDevice, { operation: { ...activePull, active: false } });
  assert.equal(failedRestore.state, 'offline');
  assert.equal(failedRestore.canConnect, true);
});

test('Devices and Overview use the pull-specific display state and reconcile final backend status', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const devices = readFileSync(path.resolve(dir, '../src/pages/Devices.jsx'), 'utf8');
  const overview = readFileSync(path.resolve(dir, '../src/features/devices/DeviceOverviewPanel.jsx'), 'utf8');
  assert.match(devices, /deviceConnectionDisplay\(activeDevice/);
  assert.match(devices, /activeConnection\.state === 'pulling'/);
  assert.match(devices, /if \(!data\.active && data\.type === 'pull-logs'\) void loadDevices\(\)/);
  assert.match(devices, /await loadDevices\(\)/);
  assert.match(devices, /res\.data\.restore_warning/);
  assert.match(overview, /if \(pullInProgress\)/);
});
