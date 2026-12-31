const { getDb } = require('../config/database');
const attendanceRepository = require('../repositories/attendanceRepository');
const {
  getCachedSettings,
  getEmployeeShift,
  getDuplicatePunchGapMs,
  isWeekend,
} = require('./settings');
const { evaluateDate } = require('./workday/workdayService');
const { classifyPunctuality } = require('./punctuality');
const { pairPunchSessions, normalizePunchSequence } = require('./punchSession');
const { isHolidayDate } = require('./holidayCalendar');
const { assessRegularPunches, regularRecordsFromDailyRow } = require('./attendanceEvidence');

function db() {
  return getDb();
}

function employeeJoinStr(row) {
  return String(row.hire_date || row.created_at || '').slice(0, 10) || null;
}

function parseCsvDates(value) {
  if (!value || typeof value !== 'string') return [];
  return value
    .split(',')
    .map((item) => new Date(item.trim()))
    .filter((date) => !Number.isNaN(date.getTime()));
}

function toTimeStr(value) {
  const str = String(value || '');
  return str.split(' ')[1] || str.split('T')[1]?.slice(0, 8) || '';
}

function timeStringToDate(timeStr) {
  if (!timeStr) return null;
  const [hour, minute, second = 0] = String(timeStr).split(':').map(Number);
  if (![hour, minute, second].every(Number.isFinite)) return null;
  return new Date(2000, 0, 1, hour, minute, second, 0);
}

function sumSessionHours(sessions = []) {
  let total = 0;
  for (const session of sessions) {
    if (!session?.in || !session?.out) continue;
    const hours = (session.out.getTime() - session.in.getTime()) / 3600000;
    if (hours > 0) total += hours;
  }
  return total;
}

const roundTwo = (value) => Math.round(value * 100) / 100;

const STATUS_FLAGS = {
  present: 1,
  half_day: 2,
  official_duty: 3,
  work_from_home: 4,
  training: 5,
  business_trip: 6,
  absent: 7,
  leave: 8,
};

function buildAbsentReasonForDate(settings, isWeekendDay, isHolidayDay) {
  if (isHolidayDay) return 'holiday';
  if (isWeekendDay) return 'weekend';
  if (settings.require_check_out === 'true') return 'missing_check_out';
  return 'absent';
}

async function buildDaySummary(targetDate, department_id) {
  const globalSettings = getCachedSettings();
  const rows = attendanceRepository.dailySummary({ date: targetDate, department_id });

  const isHoliday = isHolidayDate(targetDate);
  const isWeekendDay = isWeekend(globalSettings, new Date(targetDate + 'T00:00:00').getDay());

  const dayStatusRows = db()
    .prepare('SELECT employee_id, status, note FROM attendance_day_status WHERE date = ?')
    .all(targetDate);
  const dayStatusByEmp = new Map(dayStatusRows.map((row) => [row.employee_id, row]));
  // Hours, lateness and mistakes come from the one shared calculation.
  const workdays = evaluateDate(targetDate, {
    employees: rows.map((row) => ({ ...row, id: row.employee_id, employee_id: row.emp_code, first_name: row.emp_name })),
  });

  const summary = rows.map((rawRow) => {
    const manualStatus = dayStatusByEmp.get(rawRow.employee_id);
    const correctionStatus = manualStatus ? manualStatus.status : null;
    const shift = getEmployeeShift(rawRow, globalSettings);
    const minGapMs = getDuplicatePunchGapMs(globalSettings);
    const row = {
      ...rawRow,
      // Preserve the documented correction contract for period classification.
      day_status_correction: correctionStatus,
      day_status_note: manualStatus?.note || null,
      expected_half_day_hours: shift.working_hours_half_day || parseFloat(globalSettings.working_hours_half_day) || 4,
      // Compute before absence/holiday branches hide incomplete raw punches.
      regular_evidence: assessRegularPunches(regularRecordsFromDailyRow(rawRow), { date: targetDate, minGapMs }),
      workday: workdays.get(Number(rawRow.employee_id)),
    };
    const joinStr = employeeJoinStr(row);
    if (joinStr && targetDate < joinStr) {
      return {
        ...row,
        check_ins: null,
        check_outs: null,
        ot_check_ins: null,
        ot_check_outs: null,
        sessions: null,
        ot_sessions: null,
        regular_hours: null,
        ot_hours: null,
        working_hours: null,
        status: 'not_joined',
        is_late: false,
      };
    }

    const hasCheckedIn = !!row.first_check_in;
    const isAbsent = !hasCheckedIn && !manualStatus;

    if (isAbsent && isHoliday) {
      return {
        ...row,
        check_ins: null,
        check_outs: null,
        ot_check_ins: null,
        ot_check_outs: null,
        sessions: [],
        ot_sessions: [],
        regular_hours: 0,
        ot_hours: 0,
        working_hours: 0,
        status: 'holiday',
        is_absent: false,
        is_late: false,
      };
    }

    if (isAbsent && isWeekendDay) {
      return {
        ...row,
        check_ins: null,
        check_outs: null,
        ot_check_ins: null,
        ot_check_outs: null,
        sessions: [],
        ot_sessions: [],
        regular_hours: 0,
        ot_hours: 0,
        working_hours: 0,
        status: 'weekend',
        is_absent: false,
        is_late: false,
      };
    }

    if (isAbsent && !isHoliday && !isWeekendDay) {
      return {
        ...row,
        check_ins: null,
        check_outs: null,
        sessions: null,
        ot_sessions: null,
        regular_hours: 0,
        ot_hours: 0,
        working_hours: 0,
        is_absent: true,
        absent_reason: buildAbsentReasonForDate(globalSettings, false, false),
        status: 'absent',
        is_late: false,
      };
    }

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
    const { workday } = row;
    const regularMinutes = workday.kind === 'off' ? workday.extraMinutes : (workday.workedMinutes || 0);
    const regularHours = roundTwo(regularMinutes / 60);
    const otHours = roundTwo(workday.otMinutes / 60);

    let status = 'present';
    if (correctionStatus && STATUS_FLAGS[correctionStatus]) status = correctionStatus;
    else if (hasCheckedIn && workday.kind === 'working' && workday.dayType === 'half') status = 'half_day';

    const firstCheckInStr = row.first_check_in ? toTimeStr(row.first_check_in) : null;
    const lastCheckOutStr = row.last_check_out ? toTimeStr(row.last_check_out) : null;
    const punctuality =
      firstCheckInStr || lastCheckOutStr
        ? classifyPunctuality({
            firstCheckIn: timeStringToDate(firstCheckInStr),
            lastCheckOut: timeStringToDate(lastCheckOutStr),
            shiftStart: workday.window?.start || shift.shift_start,
            shiftEnd: workday.window?.end || shift.shift_end,
            lateThresholdMinutes:
              shift.late_threshold_minutes ?? globalSettings.late_threshold_minutes,
          })
        : null;

    return {
      ...row,
      sessions,
      ot_sessions: otSessions,
      repairs: normalized.repairs,
      regular_hours: regularHours,
      ot_hours: otHours,
      working_hours: roundTwo(regularHours + otHours),
      short_hours: roundTwo((workday.shortMinutes || 0) / 60),
      status,
      is_late: workday.isLate,
      late_by_minutes: workday.isLate ? workday.lateMinutes : 0,
      punctuality,
    };
  });

  return {
    summary,
    is_weekend: isWeekendDay,
    is_holiday: isHoliday,
  };
}

module.exports = {
  buildDaySummary,
  parseCsvDates,
  timeStringToDate,
  sumSessionHours,
};
