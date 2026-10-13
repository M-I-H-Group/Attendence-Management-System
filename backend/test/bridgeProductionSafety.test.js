const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  BridgeRuntime, assertSecureBridgeUrl, assertOfficeDeviceTarget, BRIDGE_MAX_MESSAGE_BYTES,
} = require('../src/services/device/bridgeRuntime');
const BridgeZktecoAdapter = require('../src/services/device/connectors/bridgeZktecoAdapter');

class FakeK40 {
  static writes = 0;
  constructor(ip, port) {
    this.ip = ip;
    this.port = port;
    this.connected = false;
    this.zk = {
      getUsers: async () => ({ data: [{ userId: '17' }] }),
      setUser: async () => { FakeK40.writes++; return true; },
      restart: async () => { FakeK40.writes++; return true; },
    };
  }
  async connect() { this.connected = true; return { sessionId: 1 }; }
  async disconnect() { this.connected = false; }
}

const urlCases = [
  'ws://ams.example.com/device-bridge',
  'ws://192.168.1.201/device-bridge',
  'ws://10.0.0.55/device-bridge',
  'http://ams.example.com/device-bridge',
  'wss://admin:password@ams.example.com/device-bridge',
];

test('office bridge rejects bearer-token transport over unencrypted non-loopback links', () => {
  for (const value of urlCases) {
    assert.throws(() => assertSecureBridgeUrl(value), /wss|ws:|credential|valid/i, value);
  }
  for (const value of [
    'wss://ams.example.com/device-bridge',
    'ws://localhost:5001/device-bridge',
    'ws://127.0.0.1:5001/device-bridge',
  ]) assert.doesNotThrow(() => assertSecureBridgeUrl(value), value);
  const runtime = new BridgeRuntime({ token: 'a'.repeat(32), url: 'ws://ams.example.com/device-bridge' });
  assert.throws(() => runtime.validateConfiguration(), /wss/i);
});

test('hosted Bridge command interface refuses physical K40 writes unless explicitly enabled', async () => {
  FakeK40.writes = 0;
  const runtime = new BridgeRuntime({
    token: 'a'.repeat(32),
    url: 'wss://ams.example.com/device-bridge',
    DeviceClass: FakeK40,
    allowDeviceWrites: false,
  });
  const device = { id: 10, ip_address: '192.168.1.201', port: 4370 };
  for (const action of ['setDeviceUser', 'restartDevice']) {
    await assert.rejects(() => runtime._executeCommand({ action, device, payload: {} }),
      (error) => error.code === 'BRIDGE_DEVICE_WRITES_DISABLED');
  }
  for (const action of ['deleteDeviceUser', 'clearAttendanceLog']) {
    await assert.rejects(
      () => runtime._executeCommand({ action, device, payload: {} }),
      /Unsupported bridge action/,
      'Physical deletion and log clearing must not exist in the bridge protocol'
    );
  }
  assert.equal(FakeK40.writes, 0);
  const inventory = await runtime._executeCommand({ action: 'getDeviceUsers', device, payload: {} });
  assert.deepEqual(inventory, { data: [{ userId: '17' }] });
  assert.equal(runtime.getStatus().deviceWritesAllowed, false);
});

test('office Bridge can opt into K40 write commands only with explicit startup authorization', async () => {
  FakeK40.writes = 0;
  const runtime = new BridgeRuntime({
    token: 'a'.repeat(32),
    url: 'wss://ams.example.com/device-bridge',
    DeviceClass: FakeK40,
    allowDeviceWrites: true,
  });
  await runtime._executeCommand({
    action: 'setDeviceUser',
    device: { id: 10, ip_address: '192.168.1.201', port: 4370 },
    payload: { uid: 1, userId: '17', name: 'Sample' },
  });
  assert.equal(FakeK40.writes, 1, 'only a fake device was called');
  for (const action of ['deleteDeviceUser', 'clearAttendanceLog']) {
    await assert.rejects(
      () => runtime._executeCommand({
        action, device: { id: 10, ip_address: '192.168.1.201', port: 4370 }, payload: {},
      }),
      /Unsupported bridge action/,
      'Even an explicitly write-enabled bridge has NO physical delete command'
    );
  }
  assert.equal(runtime.getStatus().deviceWritesAllowed, true);
});

test('Bridge timeout covers the K40 reader and its retry instead of dropping at 45 seconds', () => {
  const calc = BridgeZktecoAdapter.bridgeAttendanceReadTimeoutMs;
  assert.equal(calc('180'), 385000);
  assert.equal(calc('30'), 85000);
  assert.equal(calc('600'), 1225000);
  assert.equal(calc('bad'), 385000);
  const source = fs.readFileSync(
    path.resolve(__dirname, '../src/services/device/connectors/bridgeZktecoAdapter.js'), 'utf8');
  assert.match(source, /pullAttendanceLogs.*bridgeAttendanceReadTimeoutMs\(\)/);
  assert.match(source, /pullAttendanceLogsFresh.*bridgeAttendanceReadTimeoutMs\(\)/);
  assert.doesNotMatch(source, /pullAttendanceLogs.*45000/);
  assert.equal(BRIDGE_MAX_MESSAGE_BYTES, 32 * 1024 * 1024);
});

test('Windows Bridge settings reject plain HTTP to remote server', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../bridge-desktop/src/main.js'), 'utf8');
  assert.match(source, /parsed\.protocol === 'http:' && !isLocal/);
  assert.match(source, /requires HTTPS for any remote AMS server/);
});

test('hosted Bridge only accesses RFC1918 office LAN addresses and can pin the K40 IP', async () => {
  for (const ip of ['192.168.1.201', '10.1.2.3', '172.16.0.1', '172.31.255.254']) {
    assert.doesNotThrow(() => assertOfficeDeviceTarget({ ip_address: ip, port: 4370 }), ip);
  }
  for (const ip of ['127.0.0.1', '169.254.2.1', '8.8.8.8', '172.32.0.1',
    '0.0.0.0', '255.255.255.255', '::1', 'office-router.local', '192.168.1.999']) {
    assert.throws(() => assertOfficeDeviceTarget({ ip_address: ip, port: 4370 }),
      /office|IPv4|public|link-local/i, ip);
  }
  assert.deepEqual(assertOfficeDeviceTarget(
    { ip_address: '192.168.1.201', port: 4370 }, '192.168.1.201'),
    { ip: '192.168.1.201', port: 4370 });
  assert.throws(() => assertOfficeDeviceTarget(
    { ip_address: '192.168.1.202', port: 4370 }, '192.168.1.201'),
    /allowlist/);
  assert.throws(() => assertOfficeDeviceTarget({ ip_address: '192.168.1.201', port: 99999 }),
    /port/);
  assert.throws(() => assertOfficeDeviceTarget({ ip_address: '192.168.1.201', port: 22 }),
    /port.*allowlist/);
  assert.doesNotThrow(() => assertOfficeDeviceTarget(
    { ip_address: '192.168.1.201', port: 4371 }, '192.168.1.201', '4370,4371'));


  const runtime = new BridgeRuntime({
    token: 'a'.repeat(32),
    url: 'wss://ams.example.com/device-bridge',
    DeviceClass: FakeK40,
    allowedDeviceIps: '192.168.1.201',
  });
  assert.equal(runtime.getStatus().deviceIpAllowlistConfigured, true);
  await assert.rejects(() => runtime._executeCommand({
    action: 'getDeviceUsers',
    device: { ip_address: '192.168.1.202', port: 4370 },
  }), /allowlist/);
  await assert.rejects(() => runtime.testDevice({
    ip_address: '192.168.1.202',
    port: 4370,
  }), /allowlist/);
});
