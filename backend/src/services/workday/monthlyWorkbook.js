'use strict';

// Monthly report as Excel: one summary sheet plus one sheet per employee.

const ExcelJS = require('exceljs');
const { safeExcelCell } = require('../excelExport');
const { formatDuration } = require('./workdayEngine');

const STATUS_TEXT = {
  ok: 'Complete', short: 'Short', needs_fix: 'Needs fix', in_progress: 'In progress', not_in: 'Not in yet',
  absent: 'Absent', leave: 'Leave', off: 'Day off', credited: 'Credited', not_joined: 'Not joined', future: '',
};

const hours = (minutes) => (minutes === null || minutes === undefined ? '' : formatDuration(minutes));

function dayLabel(day) {
  if (day.dayType === 'half' && day.halfSession) {
    return `${STATUS_TEXT[day.status] || day.status} (half day, ${day.halfSession} half)`;
  }
  return STATUS_TEXT[day.status] ?? day.status;
}

function addSheet(workbook, name, columns, rows) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map(([header, width]) => ({ header, width }));
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) sheet.addRow(row.map((value) => (typeof value === 'string' ? safeExcelCell(value) : value)));
  return sheet;
}

function sheetName(person, used) {
  const base = `${person.emp_code} ${person.emp_name}`.replace(/[\\/?*[\]:']/g, ' ').trim().slice(0, 28) || 'Employee';
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i += 1) name = `${base.slice(0, 27)} ${i}`;
  used.add(name.toLowerCase());
  return name;
}

async function buildMonthlyWorkbook(people) {
  const workbook = new ExcelJS.Workbook();
  addSheet(workbook, 'Summary', [
    ['Employee ID', 14], ['Name', 26], ['Department', 18], ['Days counted', 13], ['Required', 12], ['Worked', 12],
    ['Short', 12], ['Overtime', 12], ['Days off worked', 15], ['Late days', 10], ['Half days', 10],
    ['Absent', 9], ['Leave', 8], ['Days to fix', 12],
  ], people.map(({ totals: t, ...p }) => [
    p.emp_code, p.emp_name, p.department_name || '', t.countedDays, hours(t.requiredMinutes), hours(t.workedMinutes),
    hours(t.shortMinutes), hours(t.otMinutes), hours(t.extraMinutes), t.lateDays, t.halfDays,
    t.absentDays, t.leaveDays, t.needsFixDays,
  ]));

  const used = new Set(['summary']);
  for (const person of people) {
    addSheet(workbook, sheetName(person, used), [
      ['Date', 12], ['Result', 34], ['Punches (IN / OUT)', 60], ['Required', 10], ['Worked', 10], ['Short', 10],
      ['Overtime', 10], ['Notes and mistakes', 90],
    ], person.days.filter((day) => !['future', 'not_joined'].includes(day.status)).map((day) => [
      day.date,
      dayLabel(day),
      day.punches.filter((p) => !p.ignored).map((p) => `${p.overtime ? 'OT ' : ''}${p.type === 'check_in' ? 'IN' : 'OUT'} ${p.time}`).join(', '),
      hours(day.requiredMinutes), hours(day.workedMinutes), hours(day.shortMinutes), hours(day.otMinutes),
      [...day.issues.map((i) => i.message), ...day.notes.map((n) => n.message)].join(' '),
    ]));
  }
  return workbook;
}

module.exports = { buildMonthlyWorkbook };
