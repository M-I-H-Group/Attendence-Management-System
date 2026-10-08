const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('report controller contains no known MySQL-only SQL constructs', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../src/controllers/reportController.js'),
    'utf8'
  );

  for (const forbidden of [
    'CONCAT(',
    'SUBSTRING_INDEX(',
    'HOUR(',
    'MINUTE(',
    "SEPARATOR ', '",
    'WHERE 1=1 date',
    'WHERE 1=1 (is_sandwich',
  ]) {
    assert.equal(source.includes(forbidden), false, 'Found forbidden report SQL: ' + forbidden);
  }
});

test('monthly reports are wired to the shared attendance period service', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../src/controllers/reportController.js'),
    'utf8'
  );
  assert.equal(source.includes("require('../services/attendancePeriodService')"), true);
  assert.equal((source.match(/buildAttendancePeriod\(/g) || []).length >= 2, true);
});


test('report detail sorting keeps employee name and date order deterministic', () => {
  const { sortReportRows } = require('../src/controllers/reportController');
  const rows = [
    { emp_name: 'Zara', date: '2026-10-02', row: { working_hours: 7 } },
    { emp_name: 'Aman', date: '2026-10-03', row: { working_hours: 8 } },
    { emp_name: 'Aman', date: '2026-10-01', row: { working_hours: 6 } },
  ];

  const byEmployee = sortReportRows(rows, { field: 'employee', direction: 'asc', rowType: 'daily' });
  assert.deepEqual(
    byEmployee.map((row) => [row.emp_name, row.date]),
    [
      ['Aman', '2026-10-01'],
      ['Aman', '2026-10-03'],
      ['Zara', '2026-10-02'],
    ]
  );

  const byHoursDesc = sortReportRows(rows, { field: 'hours', direction: 'desc', rowType: 'daily' });
  assert.deepEqual(byHoursDesc.map((row) => row.row.working_hours), [8, 7, 6]);
});
