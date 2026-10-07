const { getDb } = require('../config/database');
function db() { return getDb(); }
const attendanceRepository = require('../repositories/attendanceRepository');
const employeeRepository = require('../repositories/employeeRepository');
const deviceRepository = require('../repositories/deviceRepository');
const { getCachedSettings, getEmployeeShift, getPunchSessionPolicy, getDuplicatePunchGapMs, isWeekend, todayInTimezone } = require('../services/settings');
const { isPresentLike, isAwayLike } = require('../services/dayStatus');
const { classifyPunctuality } = require('../services/punctuality');
const { emitEvent } = require('../services/device/syncService');
const { syncEmployee } = require('../services/sandwichSync');
const { parseId, isValidDate } = require('../utils/validate');
const { pairPunchSessions, normalizePunchSequence } = require('../services/punchSession');

async function resyncEmployee(employeeId, anchorStart, anchorEnd) {
  try { await syncEmployee(employeeId, { anchorStart, anchorEnd }); } catch (err) { console.error('Sandwich resync failed:', err.message); }
}

function nextDay(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}

function employeeJoinStr(row) { return String(row.hire_date || row.created_at || '').slice(0, 10) || null; }

function parseCsvDates(value) {
  if (!value || typeof value !== 'string') return [];
  return value.split(',').map((item) => new Date(item.trim())).filter((date) => !Number.isNaN(date.getTime()));
}

function toDbDateTime(date) {
  const pad = n => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function toTimeStr(date) { return String(date).split(' ')[1] || String(date).split('T')[1]?.slice(0, 8) || ''; }

function hoursBetween(timeA, timeB) {
  const [aH, aM, aS] = timeA.split(':').map(Number);
  const [bH, bM, bS] = timeB.split(':').map(Number);
  const msA = ((aH || 0) * 3600 + (aM || 0) * 60 + (aS || 0)) * 1000;
  const msB = ((bH || 0) * 3600 + (bM || 0) * 60 + (bS || 0)) * 1000;
  return (msB - msA) / (1000 * 60 * 60);
}

function roundToNearest(value, roundingRule) {
  const n = parseInt(roundingRule, 10);
  if (!Number.isFinite(n) || n <= 0) return value;
  return Math.round(value * (60 / n)) * (n / 60);
}

const STATUS_FLAGS = { present: 1, half_day: 2, official_duty: 3, work_from_home: 4, training: 5, business_trip: 6, absent: 7, leave: 8 };

function buildAbsentReasonForDate(settings, dateKey, isWeekendDay, isHolidayDay) {
  if (isHolidayDay) return 'holiday';
  if (isWeekendDay) return 'weekend';
  if (settings.require_check_out === 'true') return 'missing_check_out';
  return 'absent';
}

async function buildDaySummary(targetDate, department_id) {
  const globalSettings = getCachedSettings();
  const rows = attendanceRepository.dailySummary({ date: targetDate, department_id });

  const holidayRow = db().prepare('SELECT id FROM holidays WHERE date = ? LIMIT 1').get(targetDate);
  const isHoliday = !!holidayRow;
  const isWeekendDay = isWeekend(globalSettings, new Date(targetDate + 'T00:00:00').getDay());

  const dayStatusRows = db().prepare('SELECT employee_id, status, note FROM attendance_day_status WHERE date = ?').all(targetDate);
  const dayStatusByEmp = new Map(dayStatusRows.map(r => [r.employee_id, r]));

  const summary = rows.map((row) => {
    const joinStr = employeeJoinStr(row);
    if (joinStr && targetDate < joinStr) {
      return { ...row, check_ins: null, check_outs: null, ot_check_ins: null, ot_check_outs: null, sessions: null, ot_sessions: null, regular_hours: null, ot_hours: null, working_hours: null, status: 'not_joined', is_late: false };
    }

    const shift = getEmployeeShift(row, globalSettings);
    const manualStatus = dayStatusByEmp.get(row.employee_id);
    const correctionStatus = manualStatus ? manualStatus.status : null;

    const hasCheckedIn = !!row.first_check_in;
    const isAbsent = !hasCheckedIn && !manualStatus;

    if (isAbsent && !isHoliday && !isWeekendDay) {
      return { ...row, check_ins: null, check_outs: null, sessions: null, ot_sessions: null, regular_hours: 0, ot_hours: 0, working_hours: 0, is_absent: true, absent_reason: buildAbsentReasonForDate(globalSettings, targetDate, false, false), status: 'absent', is_late: false };
    }

    const dayStatus = manualStatus ? manualStatus.status : 'present';

    const minGapMs = getDuplicatePunchGapMs(globalSettings);
    const normalized = normalizePunchSequence({
      checkIns: parseCsvDates(row.check_ins),
      checkOuts: parseCsvDates(row.check_outs),
      otCheckIns: parseCsvDates(row.ot_check_ins),
      otCheckOuts: parseCsvDates(row.ot_check_outs),
      minGapMs,
      shiftEnd: shift.shift_end,
    });
    const sessions = pairPunchSessions(normalized.checkIns, normalized.checkOuts, minGapMs);
    const otSessions = pairPunchSessions(normalized.otCheckIns, normalized.otCheckOuts, minGapMs);

    let totalRegularHours = 0;
    for (const s of sessions) {
      if (!s.out) continue;
      const durationHours = (s.out.getTime() - s.in.getTime()) / 3600000;
      if (durationHours > 0) totalRegularHours += durationHours;
    }
    let totalOtHours = 0;
    for (const s of otSessions) {
      if (!s.out) continue;
      const durationHours = (s.out.getTime() - s.in.getTime()) / 3600000;
      if (durationHours > 0) totalOtHours += durationHours;
    }

    const expectedFullHours = shift.working_hours_full_day || parseFloat(globalSettings.working_hours_full_day) || 8;
    const expectedHalfHours = shift.working_hours_half_day || parseFloat(globalSettings.working_hours_half_day) || 4;
    let status = dayStatus;
    if (correctionStatus && STATUS_FLAGS[correctionStatus]) status = correctionStatus;
    else if (hasCheckedIn && totalRegularHours >= expectedFullHours) status = 'present';
    else if (hasCheckedIn && totalRegularHours >= expectedHalfHours) status = 'half_day';
    else if (hasCheckedIn) status = 'present';

    const firstCheckInStr = row.first_check_in ? toTimeStr(row.first_check_in) : null;
    const shiftStartStr = shift.shift_start;
    const is_late = !!(firstCheckInStr && shiftStartStr && firstCheckInStr > shiftStartStr);
    const lateByMinutes = is_late ? Math.round(hoursBetween(shiftStartStr, firstCheckInStr) * 60) : 0;

    const checkInPunctuality = firstCheckInStr ? classifyPunctuality(firstCheckInStr, shiftStartStr, shift.grace_period_minutes || 0) : null;
    const lastCheckOutStr = row.last_check_out ? toTimeStr(row.last_check_out) : null;
    const checkOutPunctuality = lastCheckOutStr ? classifyPunctuality(lastCheckOutStr, shift.shift_end, 0) : null;
    const punctuality = checkInPunctuality ? { check_in: checkInPunctuality, check_out: checkOutPunctuality } : null;

    return {
      ...row, sessions, ot_sessions: otSessions, repairs: normalized.repairs,
      regular_hours: Math.round(totalRegularHours * 100) / 100,
      ot_hours: Math.round(totalOtHours * 100) / 100,
      working_hours: Math.round((totalRegularHours + totalOtHours) * 100) / 100,
      status, is_late, late_by_minutes: lateByMinutes, punctuality,
    };
  });

  return { summary, is_weekend: isWeekendDay, is_holiday: isHoliday };
}

async function listAttendance(req, res) {
  try {
    const { employee_id, date, from, to, department_id } = req.query;
    const records = attendanceRepository.list({ employee_id, date, from, to, department_id });
    res.json({ records });
  } catch (error) {
    console.error('List attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function getDailySummary(req, res) {
  try {
    const settings2 = getCachedSettings();
    const { date, department_id } = req.query;
    const targetDate = date || todayInTimezone(settings2.timezone);
    if (!isValidDate(targetDate)) return res.status(400).json({ error: 'Invalid date.' });
    const { summary, is_weekend, is_holiday } = await buildDaySummary(targetDate, department_id);
    res.json({ date: targetDate, is_weekend, is_holiday, summary });
  } catch (error) {
    console.error('Daily summary error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function getPunctualitySummary(req, res) {
  try {
    const { from, to, department_id } = req.query;
    if (!isValidDate(from) || !isValidDate(to) || from > to) return res.status(400).json({ error: 'Invalid date range.' });

    const agg = new Map();
    let day = from;
    let guard = 0;
    while (day <= to && guard < 93) {
      const { summary } = await buildDaySummary(day, department_id);
      for (const s of summary) {
        const p = s.punctuality;
        if (!p) continue;
        const ci = p.check_in;
        let a = agg.get(s.employee_id);
        if (!a) {
          a = { employee_id: s.employee_id, emp_code: s.emp_code, emp_name: s.emp_name, department_name: s.department_name, days_tracked: 0, counts: {}, total_early_minutes: 0, total_late_minutes: 0, total_working_hours: 0, sum_check_in_diff: 0, check_in_days: 0, statuses: {} };
          agg.set(s.employee_id, a);
        }
        a.days_tracked++;
        if (ci.verdict) a.counts[ci.verdict] = (a.counts[ci.verdict] || 0) + 1;
        if (ci.diffMinutes < 0) a.total_early_minutes += Math.abs(ci.diffMinutes); else a.total_late_minutes += ci.diffMinutes;
        a.sum_check_in_diff += ci.diffMinutes;
        a.check_in_days++;
        if (s.status) a.statuses[s.status] = (a.statuses[s.status] || 0) + 1;
        if (s.working_hours) a.total_working_hours += s.working_hours;
      }
      day = nextDay(day);
      guard++;
    }

    const result = Array.from(agg.values()).map(a => ({
      ...a,
      avg_check_in_diff: a.check_in_days > 0 ? Math.round(a.sum_check_in_diff / a.check_in_days) : 0,
      avg_working_hours: a.days_tracked > 0 ? Math.round((a.total_working_hours / a.days_tracked) * 100) / 100 : 0,
    }));

    res.json({ summary: result });
  } catch (error) {
    console.error('Punctuality summary error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function listDayStatuses(req, res) {
  try {
    const { date, from, to } = req.query;
    let statuses;
    if (date) {
      if (!isValidDate(date)) return res.status(400).json({ error: 'Invalid date.' });
      statuses = db().prepare('SELECT * FROM attendance_day_status WHERE date = ?').all(date);
    } else if (from && to) {
      if (!isValidDate(from) || !isValidDate(to) || from > to) return res.status(400).json({ error: 'Invalid date range.' });
      statuses = db().prepare('SELECT * FROM attendance_day_status WHERE date >= ? AND date <= ?').all(from, to);
    } else {
      return res.status(400).json({ error: 'Provide date or from/to.' });
    }
    res.json({ statuses });
  } catch (error) {
    console.error('List day statuses error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function setDayStatus(req, res) {
  try {
    const { employee_id, date, status, note } = req.body;
    const employeeId = parseId(employee_id);
    if (!employeeId || !date) return res.status(400).json({ error: 'A valid employee_id and date are required.' });
    if (!isValidDate(date)) return res.status(400).json({ error: 'Invalid date.' });

    if (status) {
      db().prepare(`INSERT INTO attendance_day_status (employee_id, date, status, note) VALUES (?, ?, ?, ?)
        ON CONFLICT(employee_id, date) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = datetime('now')`
      ).run(employeeId, date, status, note || null);
    } else {
      db().prepare('DELETE FROM attendance_day_status WHERE employee_id = ? AND date = ?').run(employeeId, date);
    }

    const day = date;
    resyncEmployee(employeeId, day, day);
    res.json({ message: status ? 'Day status set' : 'Day status correction cleared' });
  } catch (error) {
    console.error('Set day status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function addAttendance(req, res) {
  try {
    const { employee_id, check_time, check_type, notes, is_overtime } = req.body;
    if (!employee_id || !check_time || !check_type) return res.status(400).json({ error: 'employee_id, check_time, and check_type are required.' });

    const result = attendanceRepository.create({ employee_id, check_time, check_type, notes, is_overtime });
    if (result.changes === 0) return res.status(409).json({ error: 'Duplicate attendance record.' });

    const rec = attendanceRepository.findById(result.lastInsertRowid);
    emitEvent('attendance:new', { record: rec });
    const d = String(check_time).split(' ')[0].split('T')[0];
    resyncEmployee(employee_id, d, d);
    res.status(201).json({ message: 'Attendance added', record: rec });
  } catch (error) {
    console.error('Add attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function updateAttendance(req, res) {
  try {
    const { id } = req.params;
    const { check_time, check_type, notes, is_overtime } = req.body;
    const existing = attendanceRepository.findById(id);
    if (!existing) return res.status(404).json({ error: 'Record not found.' });

    const oldCheckTime = check_time || existing.check_time;
    const newCheckType = check_type || existing.check_type;

    if (attendanceRepository.findExactDuplicate(existing.employee_id, oldCheckTime, newCheckType, id)) {
      return res.status(409).json({ error: 'Duplicate record.' });
    }

    attendanceRepository.update(id, { check_time: oldCheckTime, check_type: newCheckType, notes: notes !== undefined ? notes : existing.notes, is_overtime: is_overtime !== undefined ? (is_overtime ? 1 : 0) : existing.is_overtime });

    const d = String(oldCheckTime).split(' ')[0].split('T')[0];
    resyncEmployee(existing.employee_id, d, d);
    const updated = attendanceRepository.findById(id);
    res.json({ message: 'Attendance updated', record: updated });
  } catch (error) {
    console.error('Update attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function deleteAttendance(req, res) {
  try {
    const { id } = req.params;
    const existing = attendanceRepository.findById(id);
    if (!existing) return res.status(404).json({ error: 'Record not found.' });
    attendanceRepository.remove(id);
    const d = String(existing.check_time).split(' ')[0].split('T')[0];
    resyncEmployee(existing.employee_id, d, d);
    res.json({ message: 'Record deleted' });
  } catch (error) {
    console.error('Delete attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function bulkMarkAttendance(req, res) {
  try {
    const { employee_ids, date, check_type, notes } = req.body;
    if (!employee_ids?.length || !date || !check_type) return res.status(400).json({ error: 'employee_ids, date, and check_type are required.' });
    const time = date + ' ' + (check_type === 'check_in' ? '09:00:00' : '17:00:00');
    const rows = employee_ids.map(eid => [eid, time, check_type, 0]);
    const inserted = attendanceRepository.bulkInsertManual(rows, notes);
    for (const eid of employee_ids) resyncEmployee(eid, date, date);
    res.json({ message: `${inserted} records created` });
  } catch (error) {
    console.error('Bulk mark attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function bulkDeleteAttendance(req, res) {
  try {
    const { employee_ids, from, to } = req.body;
    if (!employee_ids?.length || !from || !to) return res.status(400).json({ error: 'employee_ids, from, and to are required.' });
    let deleted = 0;
    for (const eid of employee_ids) {
      const records = attendanceRepository.list({ employee_id: eid, from, to });
      for (const r of records) { attendanceRepository.remove(r.id); deleted++; }
    }
    const affected = new Set();
    for (const eid of employee_ids) {
      let d = from;
      while (d <= to) { affected.add(`${eid}|${d}`); d = nextDay(d); }
    }
    for (const key of affected) {
      const [empId, d] = key.split('|');
      resyncEmployee(parseInt(empId, 10), d, d);
    }
    res.json({ message: `${deleted} records deleted` });
  } catch (error) {
    console.error('Bulk delete attendance error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function getDailyStats(req, res) {
  try {
    const settings2 = getCachedSettings();
    const { date } = req.query;
    const targetDate = date || todayInTimezone(settings2.timezone);
    const stats = attendanceRepository.dailyStats(targetDate);
    const { summary, is_weekend, is_holiday } = await buildDaySummary(targetDate);
    const absentCount = summary.filter((employee) => employee.status === 'absent').length;
    const lateCount = summary.filter((employee) => employee.is_late).length;
    const onTimeCount = summary.filter((employee) => employee.first_check_in && !employee.is_late).length;
    res.json({
      date: targetDate,
      ...stats,
      absentCount,
      lateCount,
      onTimeCount,
      is_weekend,
      is_holiday,
    });
  } catch (error) {
    console.error('Daily stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function syncFromDevice(req, res) {
  try {
    const { deviceId } = req.body;
    if (!deviceId) return res.status(400).json({ error: 'deviceId is required.' });
    const { pullLogsFromDevice } = require('../services/device/syncService');
    const result = await pullLogsFromDevice(deviceId);
    res.json({ message: 'Sync completed', result });
  } catch (error) {
    console.error('Sync from device error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = {
  listAttendance, getDailySummary, getPunctualitySummary,
  listDayStatuses, setDayStatus, addAttendance, updateAttendance,
  deleteAttendance, bulkMarkAttendance, bulkDeleteAttendance,
  getDailyStats, syncFromDevice,
};
