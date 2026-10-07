const test = require('node:test');
const assert = require('node:assert/strict');
const ZKTecoAdapter = require('../src/services/device/connectors/zktecoAdapter');

test('ZKTeco device information commands run sequentially on the shared socket', async () => {
  const adapter = new ZKTecoAdapter({
    id: 1,
    ip_address: '192.168.1.72',
    port: 4370,
    model: 'ZKTeco K40 Pro',
  });
  const methods = [
    'getInfo',
    'getDeviceVersion',
    'getDeviceName',
    'getPlatform',
    'getOS',
    'getTime',
    'getAttendanceSize',
    'getVendor',
    'getMacAddress',
  ];
  const called = [];
  let activeCalls = 0;
  let maxConcurrentCalls = 0;
  const zk = Object.fromEntries(methods.map((method) => [method, async () => {
    called.push(method);
    activeCalls += 1;
    maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls);
    await new Promise((resolve) => setTimeout(resolve, 1));
    activeCalls -= 1;
    return method;
  }]));
  adapter._device = { zk };
  adapter.connected = true;

  const info = await adapter.getDeviceInfo();

  assert.deepEqual(called, methods);
  assert.equal(maxConcurrentCalls, 1);
  assert.equal(info.version, 'getDeviceVersion');
  assert.equal(info.device_name, 'getDeviceName');
  assert.equal(info.mac_address, 'getMacAddress');
});
