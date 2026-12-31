// A simulated terminal talking the push protocol to a real migrated database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-push-'));
process.env.AMS_DB_PATH = path.join(root, 'test.db');
process.env.DEVICE_TRANSPORT = 'push';
process.env.ZK_PUSH_SERIALS = 'TESTSN1';

const database = require('../src/config/database');
const { runMigrations } = require('../src/services/migrations');
const connectionManager = require('../src/services/device/connectionManager');
const deviceUsers = require('../src/services/device/deviceMapping');
const push = require('../src/services/push/admsService');

test('terminal pushes punches and users; people can be linked later', async (t) => {
  await database.initDatabase();
  runMigrations();
  const db = database.getDb();
  const app = express();
  app.use('/iclock', require('../src/routes/iclock'));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => { await connectionManager.shutdown(); server.close(); });
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/iclock`;
  const call = async (url, body) => {
    const response = await fetch(base + url, body === undefined ? {} : { method: 'POST', body });
    return { status: response.status, text: await response.text() };
  };
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n;

  assert.equal((await call('/cdata?SN=STRANGER&options=all')).status, 403);
  const hello = await call('/cdata?SN=TESTSN1&options=all');
  assert.match(hello.text, /GET OPTION FROM: TESTSN1/);
  assert.match(hello.text, /TimeZone=345/);
  const device = db.prepare('SELECT * FROM device_configs').get();
  assert.equal(device.ip_address, '192.168.1.201');
  assert.equal(device.port, 4370);
  assert.match((await call('/getrequest?SN=TESTSN1')).text, /^C:\d+:DATA QUERY USERINFO/);

  const punches = '7\t2025-08-04 10:00:00\t0\t1\t0\n7\t2025-08-04 18:00:00\t1\t1\t0\nbad line\n';
  assert.equal((await call('/cdata?SN=TESTSN1&table=ATTLOG&Stamp=55', punches)).status, 200);
  assert.equal(count(), 0, 'nobody is linked yet, so punches wait');
  await call('/cdata?SN=TESTSN1&table=ATTLOG&Stamp=55', punches); // repeat upload
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM raw_device_events').get().n, 2);
  assert.match((await call('/cdata?SN=TESTSN1&options=all')).text, /ATTLOGStamp=55/);

  await call('/cdata?SN=TESTSN1&table=OPERLOG', 'USER PIN=7\tName=Demo Person\tPri=0\tPasswd=1234\tCard=0\nFP PIN=7\tTMP=secret\n');
  const users = await deviceUsers.getDeviceUsers(device.id);
  assert.deepEqual([users.length, users[0].device_user_id, users[0].name], [1, '7', 'Demo Person']);

  const imported = await deviceUsers.importDeviceUsersAsEmployees(device.id);
  assert.equal(imported.created, 1);
  await require('../src/services/device/syncService').reprocessUnmatchedEventsForDeviceUser(device.id, '7');
  assert.equal(count(), 2, 'waiting punches attach after import');
  assert.equal(db.prepare('SELECT check_time FROM attendance_records ORDER BY check_time').get().check_time, '2025-08-04 10:00:00');
  assert.equal(push.isOnline(device.id), true);
  assert.equal(connectionManager.getStatus(device.id).online, true, 'no Connect click needed');
});
