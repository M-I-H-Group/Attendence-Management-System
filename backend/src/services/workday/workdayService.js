'use strict';

// Loads punches, corrections, leave and holidays, then runs the hours engine.
// Every screen, report and alert goes through here so they can never disagree.

const { getDb } = require('../../config/database');
const employeeRepository = require('../../repositories/employeeRepository');
const { getCachedSettings, isWeekend, todayInTimezone } = require('../settings');
const { holidayDatesInRange } = require('../holidayCalendar');
const { effectiveJoinDate } = require('../employeeEligibility');
const { addDays } = require('../sandwichPolicy');
const { buildPolicy } = require('./workdayPolicy');
const { evaluateDay, parseClock } = require('./workdayEngine');

function clockNow(settings = getCachedSettings(), now = new Date()) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: settings.timezone || 'Asia/Kathmandu', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
  return { today: todayInTimezone(settings.timezone), minute: parseClock(time, 0) };
}

const employeeName = (employee) => `${employee.first_name || ''} ${employee.last_name || ''}`.trim();

function describeEmployee(employee) {
  return {
    employee_id: Number(employee.id),
    emp_code: employee.employee_id,
    emp_name: employeeName(employee),
    email: employee.email || null,
    department_name: employee.department_name || null,
    designation: employee.designation || null,
  };
}

function loadData(from, to, employeeId = null) {
  const db = getDb();
  const one = employeeId ? [employeeId] : [];
  const group = (rows, key) => {
    const map = new Map();
    for (const row of rows) {
      const id = key(row);
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(row);
    }
    return map;
  };

  const punches = db.prepare(
    `SELECT ar.id, ar.employee_id, ar.check_time, ar.check_type, ar.is_overtime, ar.source, ar.notes,
            (SELECT r.raw_state FROM raw_device_events r
              WHERE r.attendance_record_id = ar.id ORDER BY r.id DESC LIMIT 1) AS raw_state
       FROM attendance_records ar
      WHERE ar.check_time >= ? AND ar.check_time < ? ${employeeId ? 'AND ar.employee_id = ?' : ''}
      ORDER BY ar.check_time, ar.id`
  ).all(`${from} 00:00:00`, `${addDays(to, 1)} 00:00:00`, ...one);

  const statuses = db.prepare(
    `SELECT employee_id, date, status, note, half_session FROM attendance_day_status
      WHERE date >= ? AND date <= ? ${employeeId ? 'AND employee_id = ?' : ''}`
  ).all(from, to, ...one);

  const leaves = db.prepare(
    `SELECT employee_id, start_date, end_date, status, is_sandwich, auto_generated FROM leave_requests
      WHERE start_date <= ? AND end_date >= ? ${employeeId ? 'AND employee_id = ?' : ''}`
  ).all(to, from, ...one);

  return {
    settings: getCachedSettings(),
    punches: group(punches, (row) => `${row.employee_id}|${String(row.check_time).slice(0, 10)}`),
    statuses: new Map(statuses.map((row) => [`${row.employee_id}|${row.date}`, row])),
    leaves: group(leaves, (row) => Number(row.employee_id)),
    holidays: holidayDatesInRange(from, to),
  };
}

function toEnginePunches(rows = []) {
  return rows.map((row) => ({
    id: Number(row.id),
    time: row.check_time,
    type: row.check_type,
    overtime: Boolean(Number(row.is_overtime)),
    rawState: row.raw_state === null || row.raw_state === undefined || row.raw_state === '' ? null : Number(row.raw_state),
    source: row.source,
  }));
}

function contextFor(employee, date, data, hasPunches = false) {
  const id = Number(employee.id);
  const covering = (data.leaves.get(id) || []).filter(
    (leave) => String(leave.start_date).slice(0, 10) <= date && String(leave.end_date).slice(0, 10) >= date
  );
  const joined = effectiveJoinDate(employee);
  return {
    // Terminal history can be older than the employee record. Real punches are
    // never hidden just because no hire date was entered.
    joined: hasPunches || !joined || date >= joined,
    weekend: isWeekend(data.settings, new Date(`${date}T00:00:00`).getDay()),
    holiday: data.holidays.has(date),
    sandwich: covering.some((leave) => Number(leave.is_sandwich) === 1),
    onLeave: covering.some(
      (leave) => !Number(leave.is_sandwich) && Number(leave.auto_generated) === 0 && leave.status === 'approved'
    ),
    dayStatus: data.statuses.get(`${id}|${date}`)?.status || null,
    halfSession: data.statuses.get(`${id}|${date}`)?.half_session || null,
  };
}

/** One employee, one day. `override` replaces stored punches/status for previews. */
function evaluateFrom(employee, date, data, clock, override = {}) {
  const key = `${Number(employee.id)}|${date}`;
  const hasPunches = Boolean((override.punches || data.punches.get(`${Number(employee.id)}|${date}`))?.length);
  const context = contextFor(employee, date, data, hasPunches);
  if (override.dayStatus !== undefined) context.dayStatus = override.dayStatus;
  if (override.halfSession !== undefined) context.halfSession = override.halfSession;
  const result = evaluateDay({
    date,
    punches: override.punches || toEnginePunches(data.punches.get(key)),
    policy: buildPolicy(data.settings, employee),
    context,
    clock,
  });
  return {
    ...result,
    ...describeEmployee(employee),
    dayStatus: context.dayStatus,
    dayStatusNote: data.statuses.get(key)?.note || null,
  };
}

function activeEmployees(department_id) {
  return employeeRepository.list({ department_id, is_active: 1 })
    .sort((a, b) => String(a.employee_id).localeCompare(String(b.employee_id), undefined, { numeric: true }));
}

/** Everyone on one day, keyed by employee id. */
function evaluateDate(date, { department_id, employees, clock } = {}) {
  const data = loadData(date, date);
  const now = clock || clockNow(data.settings);
  const people = employees || activeEmployees(department_id);
  return new Map(people.map((employee) => [Number(employee.id), evaluateFrom(employee, date, data, now)]));
}

function datesBetween(from, to) {
  const dates = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

function summarize(days) {
  const totals = {
    requiredMinutes: 0, workedMinutes: 0, shortMinutes: 0, otMinutes: 0, extraMinutes: 0, lateMinutes: 0,
    awayMinutes: 0, earlyMinutes: 0,
    countedDays: 0, presentDays: 0, halfDays: 0, lateDays: 0, absentDays: 0, leaveDays: 0,
    offDays: 0, needsFixDays: 0, mistakeCount: 0,
  };
  for (const day of days) {
    totals.mistakeCount += day.issues.length;
    totals.otMinutes += day.otMinutes || 0;
    totals.extraMinutes += day.extraMinutes || 0;
    if (day.status === 'needs_fix') totals.needsFixDays += 1;
    if (day.status === 'absent') totals.absentDays += 1;
    if (day.status === 'leave') totals.leaveDays += 1;
    if (day.kind === 'off') totals.offDays += 1;
    if (day.punches.length || day.kind === 'credited') totals.presentDays += 1;
    if (day.dayType === 'half' && day.kind === 'working') totals.halfDays += 1;
    if (!day.countsInTotals) continue;
    totals.countedDays += 1;
    totals.requiredMinutes += day.requiredMinutes;
    totals.workedMinutes += day.workedMinutes;
    totals.shortMinutes += day.shortMinutes;
    totals.awayMinutes += day.awayMinutes || 0;
    totals.earlyMinutes += day.earlyMinutes || 0;
    if (day.isLate) {
      totals.lateDays += 1;
      totals.lateMinutes += day.lateMinutes;
    }
  }
  return totals;
}

/** Day-by-day results and totals for one employee or a whole department. */
function evaluateRange({ from, to, employee_id, department_id, clock } = {}) {
  const data = loadData(from, to, employee_id || null);
  const now = clock || clockNow(data.settings);
  const people = employee_id
    ? [employeeRepository.findById(employee_id)].filter(Boolean)
    : activeEmployees(department_id);
  const dates = datesBetween(from, to);
  return people.map((employee) => {
    const days = dates.map((date) => evaluateFrom(employee, date, data, now));
    return { ...describeEmployee(employee), days, totals: summarize(days) };
  });
}

function evaluateOne(employeeId, date, override = {}, clock) {
  const employee = employeeRepository.findById(employeeId);
  if (!employee) return null;
  const data = loadData(date, date, employee.id);
  return evaluateFrom(employee, date, data, clock || clockNow(data.settings), override);
}

module.exports = {
  clockNow,
  datesBetween,
  describeEmployee,
  evaluateDate,
  evaluateFrom,
  evaluateOne,
  evaluateRange,
  loadData,
  summarize,
  toEnginePunches,
};
