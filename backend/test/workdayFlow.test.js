// Whole chain on a real migrated database: terminal pull -> hours -> email over
// SMTP -> admin correction -> second pull.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-flow-'));
process.env.AMS_DB_PATH = path.join(root, 'test.db');
process.env.AMS_SECRET_KEY = 'test-only-key';

const DATE = '2025-08-04';
const CLOCK = { today: '2025-08-06', minute: 600 };

// Terminal log: [time, state]. 0 In, 1 Out, 2 Break Out, 3 Break In.
const LOG = [['10:00', 0], ['11:00', 1], ['11:05', 0], ['11:06', 0], ['13:00', 2], ['13:30', 3], ['15:00', 0], ['18:00', 1]];

function fakeConnector() {
  const records = LOG.map(([time, state], index) => ({
    enrollId: '7', checkTime: `${DATE}T${time}:00+05:45`, state, inOutMode: state,
    checkType: [0, 3, 4].includes(state) ? 'check_in' : 'check_out',
    isOvertime: false, recordId: String(index + 1),
  }));
  return {
    connected: false,
    async connect() { this.connected = true; return {}; },
    async disconnect() { this.connected = false; },
    async getStatus() { return { connected: this.connected }; },
    getSocket() { return null; },
    async ping() { return true; },
    async getAttendanceSize() { return records.length; },
    async getDeviceInfo() { return { attendance_size: records.length }; },
    async pullAttendanceLogs() { return records.map((record) => ({ ...record })); },
    async pullAttendanceLogsFresh() { return this.pullAttendanceLogs(); },
    async startRealTimeLogs() {},
    stopRealTimeLogs() {},
    on() {},
  };
}

// Minimal SMTP server with AUTH LOGIN/PLAIN, enough to receive real messages.
function smtpServer(inbox) {
  return net.createServer((socket) => {
    let inData = false;
    let buffer = '';
    let message = { to: [], data: '' };
    let authStep = 0;
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            inbox.push(message);
            message = { to: [], data: '' };
            socket.write('250 queued\r\n');
          } else message.data += `${line}\n`;
        } else if (authStep) {
          authStep -= 1;
          socket.write(authStep ? '334 UGFzc3dvcmQ6\r\n' : '235 ok\r\n');
        } else if (/^EHLO|^HELO/i.test(line)) socket.write('250-test\r\n250 AUTH LOGIN PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 ok\r\n');
        else if (/^AUTH LOGIN/i.test(line)) {
          authStep = line.split(' ').length > 2 ? 1 : 2;
          socket.write(authStep === 2 ? '334 VXNlcm5hbWU6\r\n' : '334 UGFzc3dvcmQ6\r\n');
        } else if (/^RCPT TO/i.test(line)) { message.to.push(line.match(/<(.*)>/)[1]); socket.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { inData = true; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
}

test('pull, calculate, email, correct, pull again', async (t) => {
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { initDatabase } = require('../src/config/database');
  const db = await initDatabase();
  require('../src/services/migrations').runMigrations();
  require('../src/services/device/connectors/registry').createConnector = fakeConnector;
  const manager = require('../src/services/device/connectionManager');
  const sync = require('../src/services/device/syncService');
  const workdays = require('../src/services/workday/workdayService');
  const editor = require('../src/services/workday/workdayEditor');
  const alerts = require('../src/services/alerts/emailAlerts');
  const { buildMonthlyWorkbook } = require('../src/services/workday/monthlyWorkbook');

  const employee = Number(db.prepare(
    "INSERT INTO employees (employee_id, first_name, last_name, email, hire_date) VALUES ('MIH-007', 'Sita', 'Rai', 'sita@example.com', '2025-08-01')"
  ).run().lastInsertRowid);
  const device = Number(db.prepare(
    "INSERT INTO device_configs (name, ip_address, port, auto_sync_enabled) VALUES ('Door', '192.0.2.10', 4370, 0)"
  ).run().lastInsertRowid);
  db.prepare('INSERT INTO device_user_mapping (device_id, employee_id, device_user_id) VALUES (?, ?, 7)').run(device, employee);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM attendance_records').get().n;

  // 1. Pull from the terminal. The 11:06 repeat press is dropped.
  const first = await sync.pullLogsFromDevice(device);
  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(count(), 7);
  await sync.pullLogsFromDevice(device);
  assert.equal(count(), 7, 'pulling again adds nothing');
  await manager.shutdown?.();

  // 2. 13:30 Break In then 15:00 Check In is a wrong punch.
  let day = workdays.evaluateOne(employee, DATE, {}, CLOCK);
  assert.equal(day.status, 'needs_fix');
  assert.deepEqual(day.issues.map((item) => item.code), ['repeated_check_in']);

  // 3. The mistake is emailed once, through a real SMTP conversation.
  const inbox = [];
  const server = smtpServer(inbox);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const smtp = {
    enabled: true, host: '127.0.0.1', port: server.address().port, security: 'none',
    username: 'mailer', password: 'secret-pass', from_email: 'ams@example.com', admin_emails: 'hr@example.com',
  };
  const saved = alerts.saveSettings(smtp);
  assert.equal(saved.has_password, true);
  assert.equal(JSON.stringify(saved).includes('secret-pass'), false);
  assert.equal(db.prepare('SELECT password_enc FROM notification_settings').get().password_enc.includes('secret'), false);
  assert.throws(() => alerts.saveSettings({ ...smtp, password: '', host: 'other.example.com' }), /password again/);
  db.prepare("UPDATE notification_settings SET enabled_since = ?").run(DATE);

  await alerts.sendTest('owner@example.com');
  assert.equal(inbox.length, 1);
  const now = Date.now();
  await alerts.runOnce({ now, clock: CLOCK });
  assert.equal(inbox.length, 1, 'waits for the settle time');
  await alerts.runOnce({ now: now + 3 * 60 * 1000, clock: CLOCK });
  await alerts.runOnce({ now: now + 9 * 60 * 1000, clock: CLOCK });
  const log = alerts.recentLog();
  const mistake = log.find((entry) => entry.date === DATE);
  assert.equal(mistake.status, 'sent', mistake.last_error);
  assert.equal(inbox.length, 2, 'sent exactly once');
  assert.deepEqual(inbox[1].to.sort(), ['hr@example.com', 'sita@example.com']);
  for (const expected of ['MIH-007', 'Sita Rai', 'Suggestion']) assert.ok(inbox[1].data.includes(expected), expected);

  // 4. Admin puts the missing Check Out in its slot.
  const before = editor.getDay(employee, DATE);
  const slots = before.expected.punches.map((punch) => ({
    id: punch.id, time: punch.time.slice(11, 16), type: punch.type, overtime: punch.overtime,
  }));
  assert.throws(() => editor.save(employee, DATE, { expected: before.expected, punches: slots, day_status: 'half_day', reason: '' }), /reason/);
  assert.throws(
    () => editor.save(employee, DATE, { expected: before.expected, punches: [...slots, { time: '16:00', type: 'check_in' }], reason: 'bad order' }),
    /Check Ins in a row/
  );
  const fixedSlots = [...slots, { time: '14:40', type: 'check_out' }];
  assert.equal(editor.preview(employee, DATE, { punches: fixedSlots }).day.status, 'short');
  const fixed = editor.save(employee, DATE, { expected: before.expected, punches: fixedSlots, reason: 'Forgot to punch out' });
  // 11:00-11:05 (5m) and 14:40-15:00 (20m) are subtracted; lunch 13:00-13:30 is free.
  assert.equal(fixed.day.workedMinutes, 425);
  assert.equal(fixed.day.shortMinutes, 25);
  assert.equal(count(), 8);
  assert.throws(
    () => editor.save(employee, DATE, { expected: before.expected, punches: slots, reason: 'stale page' }),
    (error) => error.statusCode === 409
  );

  // 5. Retiming and removing punches must survive the next pull.
  const current = editor.getDay(employee, DATE);
  const retimed = current.expected.punches
    .map((punch) => ({ id: punch.id, time: punch.time.slice(11, 16), type: punch.type }))
    .filter((punch) => !['11:00', '11:05'].includes(punch.time))
    .map((punch) => (punch.time === '18:00' ? { ...punch, time: '17:45' } : punch));
  editor.save(employee, DATE, { expected: current.expected, punches: retimed, reason: 'Confirmed with employee' });
  assert.equal(count(), 6);
  await sync.pullLogsFromDevice(device);
  await manager.shutdown?.();
  assert.equal(count(), 6, 'removed and retimed punches are not imported again');

  // 6. Half day chosen by the admin, and the monthly workbook.
  const state = editor.getDay(employee, DATE);
  const half = editor.save(employee, DATE, {
    expected: state.expected, day_status: 'half_day', half_session: 'first', reason: 'Approved half day',
    punches: state.expected.punches.map((punch) => ({ id: punch.id, time: punch.time.slice(11, 16), type: punch.type })),
  });
  assert.equal(half.day.halfSession, 'first');
  assert.equal(half.day.requiredMinutes, 210);

  const people = workdays.evaluateRange({ from: '2025-08-01', to: '2025-08-31', clock: CLOCK });
  assert.equal(people[0].totals.halfDays, 1);
  assert.equal(people[0].totals.absentDays, 2);
  const workbook = await buildMonthlyWorkbook(people);
  assert.equal(workbook.worksheets.length, 2);
  assert.ok((await workbook.xlsx.writeBuffer()).byteLength > 4000);
});
