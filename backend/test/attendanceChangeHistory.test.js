const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-changes-'));
process.env.AMS_DB_PATH = path.join(directory, 'history-test.db');

const { initDatabase, getDb } = require('../src/config/database');
const { runMigrations } = require('../src/services/migrations');
const change = require('../src/repositories/attendanceChangeRepository');

test('Phase 12 ledger migrates legacy audit without rewriting evidence or duplicating events', async () => {
  await initDatabase();
  runMigrations();
  const db = getDb();
  db.prepare("INSERT INTO departments (name, code) VALUES ('History Testing', 'HST')").run();
  const employee = db.prepare("INSERT INTO employees (employee_id, first_name, last_name) VALUES ('HT-001', 'Test', 'Employee')").run().lastInsertRowid;
  const record = db.prepare("INSERT INTO attendance_records (employee_id, check_time, check_type, source) VALUES (?, ?, 'check_in', 'manual')").run(employee, '2026-10-09 09:00:00').lastInsertRowid;
  const oldAudit = db.prepare(`
    INSERT INTO attendance_audit_log (attendance_record_id, employee_id, action, reason, before_json, after_json,
      actor_user_id, actor_username, actor_session_id, created_at)
    VALUES (?, ?, 'update', 'Legacy correction',
      ?, ?, 4, 'legacy_operator', 7, '2026-10-09 10:00:00')
  `).run(record, employee,
    JSON.stringify({ check_time: '2026-10-09 09:00:00' }),
    JSON.stringify({ check_time: '2026-10-10 09:00:00' })).lastInsertRowid;

  assert.equal(change.backfillLegacyAudit(), 1);
  assert.equal(change.backfillLegacyAudit(), 0);
  runMigrations();
  const result = change.listByRecord(record);
  assert.equal(result.pagination.total, 1);
  assert.equal(result.events[0].event_uid, `legacy-audit:${oldAudit}`);
  assert.equal(result.events[0].actor.username, 'legacy_operator');
  assert.equal(change.listByEmployeeDate(employee, '2026-10-09').pagination.total, 1);
  assert.equal(change.listByEmployeeDate(employee, '2026-10-10').pagination.total, 1);

  assert.throws(() => db.prepare('DELETE FROM attendance_audit_log WHERE id = ?').run(oldAudit), /immutable/);
  assert.throws(() => db.prepare('UPDATE attendance_change_events SET action = ? WHERE id = ?').run('forged', result.events[0].id), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM attendance_change_events WHERE id = ?').run(result.events[0].id), /immutable/);
});

test('Phase 12 rows accept only bounded history queries and preserve imported provenance as metadata', () => {
  const db = getDb();
  const employee = db.prepare("SELECT id FROM employees WHERE employee_id = 'HT-001'").get().id;
  const record = db.prepare("SELECT id FROM attendance_records WHERE employee_id = ?").get(employee).id;
  db.exec('BEGIN');
  try {
    change.appendEvent({
      entityType: 'attendance_record', entityKey: `record:${record}`,
      employeeId: employee, recordId: record, action: 'create',
      reason: 'Operator added missing attendance',
      after: { date: '2026-10-11', source: 'manual' },
      metadata: { sourceActor: { userId: 999, username: 'outside' } },
      actor: { userId: 2, username: 'destination', sessionId: 42 },
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const row = change.listByEmployeeDate(employee, '2026-10-11').events[0];
  assert.equal(row.actor.user_id, 2);
  assert.equal(row.actor.username, 'destination');
  assert.equal(row.metadata.sourceActor.userId, 999);
  assert.throws(() => change.listByRecord(record, { limit: 101 }), /limit/);
  assert.throws(() => change.listByRecord(record, { page: -1 }), /limit/);
  assert.throws(() => change.listByEmployeeDate(employee, '2026-02-30'), /calendar/);
});
