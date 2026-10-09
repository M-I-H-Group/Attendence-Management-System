const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const deviceRepository = require('../src/repositories/deviceRepository');
const syncService = require('../src/services/device/syncService');
const { executeRemoteDeviceCommand } = require('../src/services/device/remoteCommandService');

test('remote attendance pull forwards only its device operation progress and unsubscribes', async () => {
  const originalFindById = deviceRepository.findById;
  const originalSubscribeEvents = syncService.subscribeEvents;
  const originalPullLogs = syncService.pullLogsFromDevice;
  let eventHandler = null;
  let unsubscribed = false;
  const progress = [];

  deviceRepository.findById = (id) => ({ id, name: 'Office K40' });
  syncService.subscribeEvents = (handler) => {
    eventHandler = handler;
    return () => { unsubscribed = true; };
  };
  syncService.pullLogsFromDevice = async (id) => {
    eventHandler('device:operation', { deviceId: id + 1, stage: 'reading', fetched: 5 });
    eventHandler('device:operation', { deviceId: id, stage: 'reading', fetched: 25 });
    return { success: true, sync: { imported: 2 } };
  };

  try {
    const result = await executeRemoteDeviceCommand({
      action: 'attendance.pull',
      deviceId: 7,
      onProgress(value) {
        progress.push(value);
      },
    });

    assert.deepEqual(progress, [{ deviceId: 7, stage: 'reading', fetched: 25 }]);
    assert.equal(unsubscribed, true);
    assert.equal(result.result.sync.imported, 2);
  } finally {
    deviceRepository.findById = originalFindById;
    syncService.subscribeEvents = originalSubscribeEvents;
    syncService.pullLogsFromDevice = originalPullLogs;
  }
});

test('bulk device-user synchronization serializes writes to one K40 connection', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-remote-user-sync-'));
  const dbPath = path.join(root, 'ams.db');
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { initDatabase } = require('./src/config/database');

    (async () => {
      const db = await initDatabase();
      require('./src/services/migrations').runMigrations();
      db.prepare('INSERT INTO device_configs (id, name, ip_address) VALUES (?, ?, ?)')
        .run(1, 'Office K40', '192.168.1.20');
      for (let index = 1; index <= 3; index += 1) {
        const employee = db.prepare(
          'INSERT INTO employees (employee_id, first_name, last_name) VALUES (?, ?, ?)'
        ).run('EMP-' + index, 'Employee', String(index));
        db.prepare(
          'INSERT INTO device_user_mapping (device_id, employee_id, device_user_id) VALUES (?, ?, ?)'
        ).run(1, employee.lastInsertRowid, index);
      }

      let activeWrites = 0;
      let maxConcurrentWrites = 0;
      const connector = {
        async getDeviceUsers() { return { data: [] }; },
        async setDeviceUser() {
          activeWrites += 1;
          maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
          await new Promise((resolve) => setTimeout(resolve, 20));
          activeWrites -= 1;
        },
      };
      const connectionManager = require('./src/services/device/connectionManager');
      connectionManager.ensureConnected = async () => connector;
      const deviceMapping = require('./src/services/device/deviceMapping');

      const rows = await deviceMapping.syncAllEmployeesToDevice(1);
      assert.equal(rows.length, 3);
      assert.equal(maxConcurrentWrites, 1);
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      AMS_DB_PATH: dbPath,
      NODE_ENV: 'test',
    },
  });

  try {
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('device-user reads preserve K40 connection failures instead of returning an empty inventory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-remote-user-read-'));
  const dbPath = path.join(root, 'ams.db');
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { initDatabase } = require('./src/config/database');

    (async () => {
      const db = await initDatabase();
      require('./src/services/migrations').runMigrations();
      db.prepare('INSERT INTO device_configs (id, name, ip_address) VALUES (?, ?, ?)')
        .run(1, 'Office K40', '192.168.1.20');

      const connectionManager = require('./src/services/device/connectionManager');
      connectionManager.ensureConnected = async () => {
        const error = new Error('Office K40 is unreachable.');
        error.code = 'DEVICE_OFFLINE';
        throw error;
      };
      const deviceMapping = require('./src/services/device/deviceMapping');
      await assert.rejects(
        () => deviceMapping.getDeviceUsers(1),
        (error) => error.code === 'DEVICE_OFFLINE'
      );
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      AMS_DB_PATH: dbPath,
      NODE_ENV: 'test',
    },
  });

  try {
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
