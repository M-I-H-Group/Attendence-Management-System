'use strict';

// Admin correction of one employee-day: the whole day is edited at once, so a
// missed punch can be put in its exact slot and the result checked before save.

const { getDb } = require('../../config/database');
const attendanceRepository = require('../../repositories/attendanceRepository');
const auditRepository = require('../../repositories/attendanceAuditRepository');
const changeRepository = require('../../repositories/attendanceChangeRepository');
const { releaseAttendanceRecordSelection } = require('../formattedAttendanceService');
const { STATUS_OPTIONS } = require('../dayStatus');
const { isValidDateKey } = require('../holidayCalendar');
const service = require('./workdayService');
const { secondsOfDay } = require('./workdayEngine');

const STATUSES = new Set(STATUS_OPTIONS.map((option) => option.value));

function fail(message, statusCode = 400, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

function storedState(employeeId, date) {
  const rows = service.loadData(date, date, employeeId).punches.get(`${employeeId}|${date}`) || [];
  const status = getDb().prepare('SELECT * FROM attendance_day_status WHERE employee_id = ? AND date = ?')
    .get(employeeId, date) || null;
  return { rows, status };
}

const snapshotOf = ({ rows, status }) => ({
  punches: rows.map((row) => ({
    id: Number(row.id), time: row.check_time, type: row.check_type, overtime: Boolean(Number(row.is_overtime)),
  })),
  day_status: status?.status || null,
  half_session: status?.half_session || null,
});

function getDay(employeeId, date) {
  if (!isValidDateKey(date)) throw fail('A valid date is required.');
  const day = service.evaluateOne(employeeId, date);
  if (!day) throw fail('Employee not found.', 404);
  return { day, expected: snapshotOf(storedState(day.employee_id, date)) };
}

// Turns the editor's slots into full punches, keeping what did not change.
function propose(date, body, state) {
  if (!Array.isArray(body.punches) || body.punches.length > 1000) throw fail('Punch list is missing or too long.');
  const stored = new Map(toEngine(state.rows).map((punch) => [punch.id, punch]));
  const used = new Set();
  return body.punches.map((input) => {
    const time = String(input.time || '');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail('Every punch needs a time (HH:MM).');
    if (!['check_in', 'check_out'].includes(input.type)) throw fail('Every punch must be Check In or Check Out.');
    const overtime = Boolean(input.overtime);
    if (input.id === undefined || input.id === null) {
      return { id: null, time: `${date} ${time}:00`, type: input.type, overtime, rawState: null, source: 'manual', isNew: true };
    }
    const existing = stored.get(Number(input.id));
    if (!existing || used.has(existing.id)) throw fail('A punch does not belong to this day. Reload and try again.', 409, 'PUNCH_CONFLICT');
    used.add(existing.id);
    const sameTime = existing.time.slice(11, 16) === time;
    const changed = !sameTime || existing.type !== input.type || existing.overtime !== overtime;
    return {
      ...existing,
      time: sameTime ? existing.time : `${date} ${time}:00`,
      type: input.type,
      overtime,
      source: changed ? 'override' : existing.source,
      changed,
    };
  });
}

const toEngine = (rows) => service.toEnginePunches(rows);

function chosenStatus(body, state) {
  if (body.day_status === undefined) {
    return { status: state.status?.status || null, half: state.status?.half_session || null };
  }
  const status = body.day_status || null;
  if (status && !STATUSES.has(status)) throw fail('Unknown day type.');
  const half = status === 'half_day' && ['first', 'second'].includes(body.half_session) ? body.half_session : null;
  return { status, half };
}

function prepare(employeeId, date, body) {
  if (!isValidDateKey(date)) throw fail('A valid date is required.');
  const state = storedState(employeeId, date);
  const punches = propose(date, body || {}, state);
  // Order in which the engine must read them (new punches sort by time).
  punches.sort((a, b) => secondsOfDay(a.time) - secondsOfDay(b.time));
  const enginePunches = punches.map((punch, index) => ({ ...punch, id: punch.id ?? -(index + 1) }));
  return { state, punches, enginePunches, ...chosenStatus(body || {}, state) };
}

function preview(employeeId, date, body) {
  const plan = prepare(employeeId, date, body);
  const day = service.evaluateOne(employeeId, date, {
    punches: plan.enginePunches, dayStatus: plan.status, halfSession: plan.half,
  });
  if (!day) throw fail('Employee not found.', 404);
  return { day };
}

function save(employeeId, date, body, actor) {
  const reason = String(body?.reason || '').trim();
  if (reason.length < 3 || reason.length > 500) throw fail('Write a short reason for this change (3 to 500 characters).');
  const clock = service.clockNow();
  if (date > clock.today) throw fail('A future day cannot be edited.');
  const plan = prepare(employeeId, date, body);
  const current = snapshotOf(plan.state);
  if (JSON.stringify(body.expected) !== JSON.stringify(current)) {
    throw fail('This day changed while you were editing (a new punch or another admin). Reload and try again.', 409, 'DAY_CONFLICT');
  }

  const keptIds = new Set(plan.punches.map((punch) => punch.id).filter(Boolean));
  const removed = current.punches.filter((punch) => !keptIds.has(punch.id));
  const added = plan.punches.filter((punch) => punch.isNew);
  const changed = plan.punches.filter((punch) => punch.changed);
  const statusChanged = plan.status !== current.day_status || plan.half !== current.half_session;

  // A saved set of punches must be complete and alternate properly.
  if (removed.length || added.length || changed.length) {
    const checked = service.evaluateOne(employeeId, date, { punches: plan.enginePunches, dayStatus: null });
    if (!checked) throw fail('Employee not found.', 404);
    const problem = checked.issues.find((item) => item.blocking);
    if (problem) throw fail(problem.message, 400, 'INVALID_SEQUENCE');
  } else if (!statusChanged) {
    return getDay(employeeId, date);
  }

  const db = getDb();
  const metadata = { source: 'day-editor' };
  db.exec('BEGIN');
  try {
    for (const punch of removed) {
      const before = attendanceRepository.findById(punch.id);
      auditRepository.recordMutation({
        attendance_record_id: punch.id, employee_id: employeeId, action: 'delete', reason, before, after: null, metadata, actor,
      });
      attendanceRepository.remove(punch.id);
      releaseAttendanceRecordSelection(punch.id, actor);
    }
    for (const punch of changed) {
      const before = attendanceRepository.findById(punch.id);
      attendanceRepository.update(punch.id, {
        check_time: punch.time, check_type: punch.type, is_overtime: punch.overtime, notes: before.notes,
      });
      auditRepository.recordMutation({
        attendance_record_id: punch.id, employee_id: employeeId, action: 'update', reason,
        before, after: attendanceRepository.findById(punch.id), metadata, actor,
      });
      releaseAttendanceRecordSelection(punch.id, actor);
    }
    for (const punch of added) {
      const { lastInsertRowid } = attendanceRepository.create({
        employee_id: employeeId, check_time: punch.time, check_type: punch.type, is_overtime: punch.overtime, notes: reason,
      });
      if (!lastInsertRowid) throw fail('That punch already exists.', 409);
      changeRepository.appendEvent({
        entityType: 'attendance_record', entityKey: `record:${lastInsertRowid}`,
        employeeId, recordId: Number(lastInsertRowid), action: 'create', reason,
        after: auditRepository.snapshot(attendanceRepository.findById(lastInsertRowid)), metadata, actor,
      });
    }
    if (statusChanged) {
      if (plan.status) {
        db.prepare(
          `INSERT INTO attendance_day_status (employee_id, date, status, note, half_session) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(employee_id, date) DO UPDATE SET status = excluded.status, note = excluded.note,
             half_session = excluded.half_session, updated_at = datetime('now')`
        ).run(employeeId, date, plan.status, reason, plan.half);
      } else {
        db.prepare('DELETE FROM attendance_day_status WHERE employee_id = ? AND date = ?').run(employeeId, date);
      }
      const after = storedState(employeeId, date).status;
      changeRepository.appendEvent({
        entityType: 'day_status', entityKey: `day:${employeeId}:${date}`, employeeId,
        action: plan.state.status ? (after ? 'update' : 'clear') : 'set', reason,
        before: plan.state.status, after, metadata, actor,
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw error;
  }
  return getDay(employeeId, date);
}

module.exports = { getDay, preview, save };
