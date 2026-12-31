'use strict';

const service = require('../services/workday/workdayService');
const editor = require('../services/workday/workdayEditor');
const { buildMonthlyWorkbook } = require('../services/workday/monthlyWorkbook');
const { isValidDateKey } = require('../services/holidayCalendar');
const { daySpan } = require('../services/pagination');
const { parseId } = require('../utils/validate');
const { syncEmployee } = require('../services/sandwichSync');
const { emitEvent } = require('../services/device/syncService');

const MAX_DAYS = 366;

function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function range(query) {
  const { from, to } = query;
  if (!isValidDateKey(from) || !isValidDateKey(to) || from > to) throw fail('Choose a valid From and To date.');
  if (daySpan(from, to) > MAX_DAYS) throw fail(`Choose ${MAX_DAYS} days or fewer.`);
  return { from, to };
}

function optionalId(value, label) {
  if (value === undefined || value === '') return null;
  const id = parseId(value);
  if (!id) throw fail(`Invalid ${label}.`);
  return id;
}

function requiredEmployee(value) {
  const id = optionalId(value, 'employee');
  if (!id) throw fail('Choose an employee.');
  return id;
}

const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (error) {
    if (!error.statusCode) console.error('Workday request failed:', error);
    if (res.headersSent) return res.end();
    res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Internal server error',
      ...(error.code && error.statusCode ? { code: error.code } : {}),
    });
  }
};

const people = (query, extra = {}) => service.evaluateRange({
  ...range(query),
  employee_id: optionalId(query.employee_id, 'employee'),
  department_id: optionalId(query.department_id, 'department'),
  ...extra,
});

const getDate = handle(async (req, res) => {
  const clock = service.clockNow();
  const date = req.query.date || clock.today;
  if (!isValidDateKey(date)) throw fail('Choose a valid date.');
  const days = service.evaluateDate(date, { department_id: optionalId(req.query.department_id, 'department'), clock });
  res.json({ date, today: clock.today, employees: [...days.values()] });
});

const getRange = handle(async (req, res) => {
  requiredEmployee(req.query.employee_id);
  const [person] = people(req.query);
  if (!person) throw fail('Employee not found.', 404);
  res.json(person);
});

const getNeedsFix = handle(async (req, res) => {
  const days = people(req.query)
    .flatMap((person) => person.days)
    .filter((day) => day.issues.length)
    .sort((a, b) => b.date.localeCompare(a.date) || a.emp_code.localeCompare(b.emp_code));
  res.json({ days });
});

const getMonthly = handle(async (req, res) => {
  res.json({ employees: people(req.query) });
});

const exportMonthly = handle(async (req, res) => {
  const { from, to } = range(req.query);
  const workbook = await buildMonthlyWorkbook(people(req.query));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-report-${from}-to-${to}.xlsx"`);
  res.send(Buffer.from(await workbook.xlsx.writeBuffer()));
});

const getDay = handle(async (req, res) => {
  res.json(editor.getDay(requiredEmployee(req.params.employeeId), req.params.date));
});

const previewDay = handle(async (req, res) => {
  res.json(editor.preview(requiredEmployee(req.params.employeeId), req.params.date, req.body));
});

const saveDay = handle(async (req, res) => {
  const employeeId = requiredEmployee(req.params.employeeId);
  const { date } = req.params;
  const result = editor.save(employeeId, date, req.body, {
    userId: req.user?.id ?? null, username: req.user?.username ?? null, sessionId: req.auth?.sessionId ?? null,
  });
  try {
    await syncEmployee(employeeId, { anchorStart: date, anchorEnd: date });
  } catch (error) {
    console.error('Sandwich resync failed:', error.message);
  }
  emitEvent('attendance:changed', { employee_id: employeeId, date });
  res.json(result);
});

module.exports = {
  getDate, getRange, getNeedsFix, getMonthly, exportMonthly, getDay, previewDay, saveDay,
};
