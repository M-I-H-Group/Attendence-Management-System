// Office agent -> HTTP -> real migrated database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-agent-'));
process.env.AMS_DB_PATH = path.join(root, 'test.db');
process.env.AGENT_TOKEN = 'a'.repeat(40);
process.env.DEVICE_TRANSPORT = 'push';

const database = require('../src/config/database');
const { runMigrations } = require('../src/services/migrations');
const syncService = require('../src/services/device/syncService');
const { runOnce, syncUsers, checkConfig } = require('../src/officeAgent');

test('the office agent delivers each punch exactly once', async (t) => {
  await database.initDatabase();
  runMigrations();
  const db = database.getDb();
  const deviceId = db.prepare("INSERT INTO device_configs (name, ip_address) VALUES ('Gate', '192.168.1.201')").run().lastInsertRowid;
  db.prepare("INSERT INTO employees (employee_id, first_name, last_name, device_id, device_enroll_id) VALUES ('E1', 'Demo', 'Person', ?, '7')").run(deviceId);

  t.after(() => require('../src/services/device/connectionManager').shutdown());
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/agent', require('../src/routes/agent'));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));

  const env = { AMS_URL: `http://127.0.0.1:${server.address().port}`, AGENT_TOKEN: process.env.AGENT_TOKEN, AMS_DEVICE_ID: String(deviceId), K40_IP: '192.168.1.201' };
  const config = checkConfig(env);
  const logs = [['10:00', 0], ['11:00', 1], ['11:10', 0], ['18:00', 1]].map(([time, state], index) => ({
    enrollId: '7', checkTime: new Date(`2025-08-04T${time}:00+05:45`), state, inOutMode: state,
    checkType: state ? 'check_out' : 'check_in', isOvertime: false, recordId: String(index + 1),
  }));
  const connector = { async pullAttendanceLogsFresh() { return logs.map((log) => ({ ...log })); } };
  const stateFile = path.join(root, 'state.json');
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n;
  const run = (extra = {}) => runOnce({ config, connector, stateFile, ...extra });

  await assert.rejects(run({ config: { ...config, token: 'b'.repeat(40) } }), /401/);
  await assert.rejects(run({ fetchImpl: async () => { throw new Error('offline'); } }), /offline/);
  assert.equal(count(), 0);

  assert.equal((await run()).imported, 4, 'terminal ID from the Employees page links the punches');
  assert.equal(db.prepare('SELECT check_time FROM attendance_records ORDER BY check_time LIMIT 1').get().check_time, '2025-08-04 10:00:00');
  assert.equal((await run()).sent, 0);
  assert.equal(require('../src/services/push/admsService').isOnline(deviceId), true);

  fs.unlinkSync(stateFile); // a reinstalled agent sends everything again
  assert.equal((await run()).imported, 0);
  // The same log read directly by the server must count as the same punch.
  await syncService.processDeviceLogs(logs, db.prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId), { timezone: 'Asia/Kathmandu' });
  assert.equal(count(), 4);

  // A punch from an ID nobody has yet waits, then attaches once the ID is typed in.
  logs.push({ ...logs[0], enrollId: '9', recordId: '9' });
  assert.equal((await run()).unmatched, 1);
  db.prepare("INSERT INTO employees (employee_id, first_name, last_name, device_enroll_id) VALUES ('E2', 'Second', 'Person', '9')").run(); // as the Employees page saves it
  await run();
  assert.equal(count(), 5);

  const terminal = { async connect() {}, async disconnect() {}, async getDeviceUsers() { return { data: [{ userId: '9', name: 'Second Person', role: 0, password: '1234' }] }; } };
  assert.equal(await syncUsers({ config, connector: terminal }), 1);
  assert.equal(db.prepare("SELECT name FROM push_users WHERE user_id = '9'").get().name, 'Second Person');

  assert.throws(() => checkConfig({ ...env, AMS_URL: 'http://example.com' }), /https/);
});
