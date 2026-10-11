const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function runIsolated(script, dbPath) {
  return spawnSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      AMS_DB_PATH: dbPath,
      NODE_ENV: 'test',
    },
  });
}

test('device transfer packages reject checksum tampering and never export terminal secrets', () => {
  const {
    buildDeviceDataPackage,
    validateDeviceDataPackage,
  } = require('../src/services/device/deviceDataTransferService');

  const packageData = buildDeviceDataPackage({
    source: {
      transfer_key: '6c30fcfe-58ee-4cf8-b2b1-5c2738d6050e',
      name: 'Front Door',
      ip_address: '192.168.1.201',
      port: 4370,
      model: 'ZKTeco K40 Pro',
    },
    users: [{
      uid: 1,
      device_user_id: '17',
      name: 'Example User',
      privilege: 0,
      card_no: '55',
      password: 'must-not-leave-device',
      mapping: { employee_code: 'EMP017', employee_name: 'Example User' },
    }],
    attendance: [{
      enrollId: '17',
      deviceRecordId: 91,
      verifyMode: 1,
      inOutMode: 0,
      checkTime: '2026-10-10T03:15:00.000Z',
      checkType: 'check_in',
      isOvertime: false,
    }],
    timezone: 'Asia/Kathmandu',
  });

  assert.equal(packageData.format, 'mih-ams-device-data');
  assert.equal(packageData.version, 1);
  assert.equal(packageData.data.users[0].password, undefined);
  assert.equal(packageData.data.users[0].employee.employee_code, 'EMP017');
  assert.doesNotThrow(() => validateDeviceDataPackage(packageData));

  packageData.data.attendance[0].enroll_id = '999';
  assert.throws(
    () => validateDeviceDataPackage(packageData),
    /checksum/i
  );
});

test('offline device-data import is idempotent and preserves unmapped punches for review', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-device-transfer-'));
  const dbPath = path.join(dir, 'ams.db');
  const result = runIsolated(`
    const assert = require('node:assert/strict');
    const { initDatabase, getDb } = require('./src/config/database');
    const { runMigrations } = require('./src/services/migrations');
    const {
      buildDeviceDataPackage,
      importDeviceDataPackage,
    } = require('./src/services/device/deviceDataTransferService');

    (async () => {
      await initDatabase();
      runMigrations();
      const db = getDb();
      const packageData = buildDeviceDataPackage({
        source: {
          transfer_key: '42df27a8-9145-4e52-b751-588c3c1c92d8',
          name: 'Office K40',
          ip_address: '192.168.1.201',
          port: 4370,
          model: 'ZKTeco K40 Pro',
          location: 'Office',
        },
        users: [
          {
            uid: 1,
            device_user_id: '17',
            name: 'Mapped Person',
            privilege: 0,
            mapping: { employee_code: 'EMP017', employee_name: 'Mapped Person' },
          },
          {
            uid: 2,
            device_user_id: '18',
            name: 'Needs Review',
            privilege: 0,
          },
        ],
        attendance: [
          {
            enrollId: '17',
            deviceRecordId: 91,
            verifyMode: 1,
            inOutMode: 0,
            checkTime: '2026-10-10T03:15:00.000Z',
            checkType: 'check_in',
            isOvertime: false,
          },
          {
            enrollId: '18',
            deviceRecordId: 92,
            verifyMode: 1,
            inOutMode: 1,
            checkTime: '2026-10-10T11:15:00.000Z',
            checkType: 'check_out',
            isOvertime: false,
          },
        ],
        timezone: 'Asia/Kathmandu',
      });

      const first = await importDeviceDataPackage(packageData, { createUnmappedEmployees: false });
      assert.equal(first.users.created, 1);
      assert.equal(first.users.needs_review, 1);
      assert.equal(first.attendance.imported, 1);
      assert.equal(first.attendance.unmatched, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM device_configs WHERE connection_mode = ?').get('offline').n, 1);
      assert.equal(require('./src/repositories/deviceRepository').list().length, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM employees').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM raw_device_events WHERE ingest_status = 'unmatched'").get().n, 1);

      const second = await importDeviceDataPackage(packageData, { createUnmappedEmployees: false });
      assert.equal(second.users.created, 0);
      assert.equal(second.users.linked_existing, 1);
      assert.equal(second.attendance.imported, 0);
      assert.equal(second.attendance.duplicate, 1);
      assert.equal(second.attendance.unmatched, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM employees').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM device_transfer_imports').get().n, 2);
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `, dbPath);

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});
