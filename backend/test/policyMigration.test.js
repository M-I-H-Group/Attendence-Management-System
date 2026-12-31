const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { migrateAttendancePolicy } = require('../src/services/workday/policyMigration');
const { validateSettingsUpdate } = require('../src/services/validateSettings');

async function database(rows) {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  sqlite.run("CREATE TABLE system_settings (setting_key TEXT UNIQUE, setting_value TEXT, updated_at TEXT)");
  for (const row of Object.entries(rows)) sqlite.run('INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)', row);
  const all = (sql, params = []) => {
    const statement = sqlite.prepare(sql);
    statement.bind(params);
    const found = [];
    while (statement.step()) found.push(statement.getAsObject());
    statement.free();
    return found;
  };
  const db = {
    exec: (sql) => sqlite.run(sql),
    prepare: (sql) => ({ get: (...params) => all(sql, params)[0], run: (...params) => sqlite.run(sql, params) }),
  };
  const read = (key) => db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(key)?.setting_value;
  return { db, read };
}

test('factory 9-5 database is upgraded to the real office rules, once', async () => {
  const { db, read } = await database({
    shift_start: '09:00', shift_end: '17:00', working_hours_full_day: '8', working_hours_half_day: '4',
    duplicate_punch_interval_minutes: '0', formatted_standard_check_in: '10:00', formatted_standard_check_out: '18:00',
  });
  assert.equal(migrateAttendancePolicy(db), true);
  assert.equal(read('shift_start'), '10:00');
  assert.equal(read('shift_end'), '18:00');
  assert.equal(read('working_hours_full_day'), '7.5');
  assert.equal(read('duplicate_punch_interval_minutes'), '2');
  db.prepare("UPDATE system_settings SET setting_value = '09:00' WHERE setting_key = 'shift_start'").run();
  assert.equal(migrateAttendancePolicy(db), false);
  assert.equal(read('shift_start'), '09:00');
});

test('hours an organisation chose itself are kept', async () => {
  const { db, read } = await database({ shift_start: '08:00', shift_end: '16:00', duplicate_punch_interval_minutes: '5' });
  migrateAttendancePolicy(db);
  assert.equal(read('shift_start'), '08:00');
  assert.equal(read('shift_end'), '16:00');
  assert.equal(read('duplicate_punch_interval_minutes'), '5');
});

test('impossible time combinations are rejected', () => {
  const current = { shift_start: '10:00', shift_end: '18:00', half_day_start_time: '14:00', half_day_auto_after: '13:00' };
  assert.equal(validateSettingsUpdate({ shift_end: '09:00' }, current).valid, false);
  assert.equal(validateSettingsUpdate({ half_day_start_time: '12:00' }, current).valid, false);
  assert.equal(validateSettingsUpdate({ half_day_start_time: '14:30' }, current).valid, true);
});
