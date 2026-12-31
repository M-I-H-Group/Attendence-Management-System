const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanPunches,
  calculateDiffs,
  halfDayCalc,
  computeTotals,
  projectFormattedAttendanceRow,
  sortFormattedRecords,
  classifyFormattedReview,
  validateFormattedRange,
} = require('../src/services/formattedAttendanceService');

function punch(id, check_time, check_type) {
  return { id, check_time, check_type, source: 'device' };
}

test('formatted attendance reproduces D1/D2/D3/E reference formula', () => {
  const result = calculateDiffs({
    checkIn: '2026-08-24 09:39:00',
    out1: '2026-08-24 14:06:00',
    in2: '2026-08-24 15:22:00',
    out2: '2026-08-24 19:40:00',
    shiftStart: '10:00',
    shiftEnd: '18:00',
    standardLunchMinutes: 30,
  });

  assert.equal(result.d1, '0h 00m');
  assert.equal(result.d2, '-0h 46m');
  assert.equal(result.d3, '0h 00m');
  assert.equal(result.e, '2h 01m');
  assert.equal(result.working_hour_excl, '6h 44m');
  assert.equal(result.working_hour_incl, '7h 14m');
  assert.equal(result.total_diff, '-0h 46m');
});

test('formatted attendance auto mapping fills four chronological typed slots', () => {
  const records = [
    punch(1, '2026-08-24 09:39:00', 'check_in'),
    punch(2, '2026-08-24 14:06:00', 'check_out'),
    punch(3, '2026-08-24 15:22:00', 'check_in'),
    punch(4, '2026-08-24 19:40:00', 'check_out'),
  ];
  const result = cleanPunches(records, 10);

  assert.equal(result.slots.check_in.id, 1);
  assert.equal(result.slots.out1.id, 2);
  assert.equal(result.slots.in2.id, 3);
  assert.equal(result.slots.out2.id, 4);
  assert.equal(result.exceptions.length, 0);
});

test('formatted attendance describes unexpected typed punches without claiming operator mistake', () => {
  const records = [
    punch(1, '2026-08-24 09:39:00', 'check_in'),
    punch(2, '2026-08-24 14:00:00', 'check_in'),
    punch(3, '2026-08-24 14:05:00', 'check_out'),
    punch(4, '2026-08-24 15:22:00', 'check_in'),
    punch(5, '2026-08-24 19:40:00', 'check_out'),
  ];
  const result = cleanPunches(records, 10);

  assert.equal(result.slots.out1.id, 3);
  assert.equal(result.exceptions.some((item) => item.reason.includes('Mis-press')), false);
  assert.equal(result.exceptions.some((item) => item.reason.includes('Unexpected check_in')), true);
});


test('a K40 raw Check In at 14:08 remains a stored Check In, but anomaly reveals device state', () => {
  const result = cleanPunches([
    punch(10, '2026-10-13 10:00:00', 'check_in'),
    { ...punch(11, '2026-10-13 14:08:00', 'check_in'), device_raw_state: '0' },
  ], 10);
  const issue = result.exceptions.find((entry) => entry.slot === 'out1');
  assert.ok(issue);
  assert.equal(issue.device_raw_state, '0');
  assert.equal(issue.type, 'check_in');
  assert.match(issue.reason, /Stored check_in where check_out was expected/);
  assert.doesNotMatch(issue.reason, /Mis-press/);
  assert.equal(result.slots.out1, null, 'Never fabricate a checkout based on chronological order');
});

test('an anomaly carries raw Check Out state as evidence without rewriting saved punch type', () => {
  const result = cleanPunches([
    punch(20, '2026-10-13 10:00:00', 'check_in'),
    { ...punch(21, '2026-10-13 14:08:00', 'check_in'), device_raw_state: '1' },
  ], 10);
  assert.equal(result.exceptions[0].device_raw_state, '1');
  assert.equal(result.exceptions[0].type, 'check_in');
  assert.equal(result.slots.out1, null);
});

test('formatted anomaly query loads original raw_device_events state for diagnosis', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../src/services/formattedAttendanceService.js'), 'utf8');
  assert.match(source, /SELECT rde\.raw_state/);
  assert.match(source, /AS device_raw_state/);
  // The daily screens get their diagnosis from the same original terminal state.
  const workday = fs.readFileSync(path.join(__dirname, '../src/services/workday/workdayService.js'), 'utf8');
  assert.match(workday, /raw_state/);
});

test('formatted attendance sorting keeps employee rows grouped by date', () => {
  const rows = [
    { employee_id: 2, employee_name: 'Zara', date: '2026-10-02' },
    { employee_id: 1, employee_name: 'Aman', date: '2026-10-03' },
    { employee_id: 1, employee_name: 'Aman', date: '2026-10-01' },
  ];
  const sorted = sortFormattedRecords(rows, { field: 'employee', direction: 'asc' });
  assert.deepEqual(
    sorted.map((row) => [row.employee_name, row.date]),
    [
      ['Aman', '2026-10-01'],
      ['Aman', '2026-10-03'],
      ['Zara', '2026-10-02'],
    ]
  );
});

test('open business day partial punches are in progress, never needs review', () => {
  const partial = { date: '2026-10-12', incomplete: true, selection_note: 'Needs review', punches: [{ id: 7 }] };
  const today = classifyFormattedReview(partial, '2026-10-12');
  assert.equal(today.needs_review, false);
  assert.equal(today.in_progress, true);
  assert.equal(today.selection_note, 'In progress');
  assert.equal(today.incomplete, true);
  assert.deepEqual(today.punches, partial.punches);
  assert.equal(partial.selection_note, 'Needs review');
  assert.equal(classifyFormattedReview(partial, '2026-10-11').selection_note, 'Upcoming');
});

test('past incomplete days need review; completed or approved-half-day rows do not', () => {
  const old = classifyFormattedReview({ date: '2026-10-11', incomplete: true }, '2026-10-12');
  assert.equal(old.needs_review, true);
  assert.equal(old.selection_note, 'Needs review');
  const full = classifyFormattedReview({ date: '2026-10-12', incomplete: false, selection_note: 'Full day' }, '2026-10-12');
  assert.equal(full.needs_review, false);
  assert.equal(full.in_progress, false);
  assert.equal(full.selection_note, 'Full day');
  const half = classifyFormattedReview({ date: '2026-10-12', incomplete: false, selection_note: 'Half day · starts at Check-In' }, '2026-10-12');
  assert.equal(half.needs_review, false);
  assert.equal(half.selection_note, 'Half day · starts at Check-In');
});

test('formatted attendance rejects unsafe wide date ranges', () => {
  assert.deepEqual(validateFormattedRange('2026-09-01', '2026-10-01'), { valid: true });
  assert.equal(validateFormattedRange('2026-01-01', '2026-10-01').valid, false);
});


test('formatted attendance reproduces reference second-half-day duration', () => {
  const result = halfDayCalc(
    '2026-08-24 15:22:00',
    '2026-08-24 19:40:00',
    '10:00',
    '18:00',
    30
  );

  assert.equal(result.working_hour_incl, '4h 18m');
  assert.equal(result.working_hour_excl, '4h 18m');
  assert.equal(result.total_diff, '0h 33m');
  assert.equal(result.e, '0h 33m');
});


test('formatted attendance keeps a perfect standard day at 7h30 excl and 8h incl lunch', () => {
  const result = calculateDiffs({
    checkIn: '2026-09-08 10:00:00',
    out1: '2026-09-08 14:00:00',
    in2: '2026-09-08 14:30:00',
    out2: '2026-09-08 18:00:00',
    shiftStart: '10:00',
    shiftEnd: '18:00',
    standardLunchMinutes: 30,
  });

  assert.equal(result.d1, '0h 00m');
  assert.equal(result.d2, '0h 00m');
  assert.equal(result.d3, '0h 00m');
  assert.equal(result.e, '0h 00m');
  assert.equal(result.total_diff, '0h 00m');
  assert.equal(result.working_hour_excl, '7h 30m');
  assert.equal(result.working_hour_incl, '8h 00m');
});

test('formatted attendance matches reference long-lunch row with positive E credits', () => {
  const result = calculateDiffs({
    checkIn: '2026-09-10 09:46:00',
    out1: '2026-09-10 14:06:00',
    in2: '2026-09-10 14:43:00',
    out2: '2026-09-10 18:27:00',
    shiftStart: '10:00',
    shiftEnd: '18:00',
    standardLunchMinutes: 30,
  });

  assert.equal(result.d1, '0h 00m');
  assert.equal(result.d2, '-0h 07m');
  assert.equal(result.d3, '0h 00m');
  assert.equal(result.e, '0h 41m');
  assert.equal(result.total_diff, '-0h 07m');
  assert.equal(result.working_hour_excl, '7h 23m');
  assert.equal(result.working_hour_incl, '7h 53m');
});

test('formatted attendance matches reference late-arrival row without applying E to paid hours', () => {
  const result = calculateDiffs({
    checkIn: '2026-09-29 11:39:00',
    out1: '2026-09-29 14:43:00',
    in2: '2026-09-29 15:03:00',
    out2: '2026-09-29 18:25:00',
    shiftStart: '10:00',
    shiftEnd: '18:00',
    standardLunchMinutes: 30,
  });

  assert.equal(result.d1, '-1h 39m');
  assert.equal(result.d2, '0h 00m');
  assert.equal(result.d3, '0h 00m');
  assert.equal(result.e, '0h 35m');
  assert.equal(result.total_diff, '-1h 39m');
  assert.equal(result.working_hour_excl, '5h 51m');
  assert.equal(result.working_hour_incl, '6h 21m');
});

test('formatted attendance matches reference early-departure and long-lunch deductions together', () => {
  const result = calculateDiffs({
    checkIn: '2026-09-15 09:27:00',
    out1: '2026-09-15 12:35:00',
    in2: '2026-09-15 13:16:00',
    out2: '2026-09-15 14:10:00',
    shiftStart: '10:00',
    shiftEnd: '18:00',
    standardLunchMinutes: 30,
  });

  assert.equal(result.d1, '0h 00m');
  assert.equal(result.d2, '-0h 11m');
  assert.equal(result.d3, '-3h 50m');
  assert.equal(result.e, '0h 33m');
  assert.equal(result.total_diff, '-4h 01m');
  assert.equal(result.working_hour_excl, '3h 29m');
  assert.equal(result.working_hour_incl, '3h 59m');
});

test('formatted attendance first-half-day uses the same half-day baseline', () => {
  const result = halfDayCalc(
    '2026-09-08 10:00:00',
    '2026-09-08 13:45:00',
    '10:00',
    '18:00',
    30
  );

  assert.equal(result.working_hour_excl, '3h 45m');
  assert.equal(result.working_hour_incl, '3h 45m');
  assert.equal(result.total_diff, '0h 00m');
  assert.equal(result.e, '0h 00m');
});

test('formatted attendance totals ignore incomplete rows and sum complete calculations', () => {
  const totals = computeTotals([
    {
      incomplete: false,
      attendance_fraction: 1,
      _d1_min: -10,
      _d2_min: -5,
      _d3_min: 0,
      _e_min: 20,
      _working_hour_excl_min: 435,
      _working_hour_incl_min: 465,
      _total_diff_min: -15,
    },
    {
      incomplete: false,
      attendance_fraction: 0.5,
      _d1_min: 0,
      _d2_min: 0,
      _d3_min: 0,
      _e_min: 15,
      _working_hour_excl_min: 240,
      _working_hour_incl_min: 240,
      _total_diff_min: 15,
    },
    {
      incomplete: true,
      attendance_fraction: 0,
      _d1_min: -999,
      _d2_min: -999,
      _d3_min: -999,
      _e_min: 999,
      _working_hour_excl_min: 999,
      _working_hour_incl_min: 999,
      _total_diff_min: -999,
    },
  ]);

  assert.equal(totals.complete_records, 2);
  assert.equal(totals.incomplete_records, 1);
  assert.equal(totals.attendance_fraction, 1.5);
  assert.equal(totals.d1, '-0h 10m');
  assert.equal(totals.d2, '-0h 05m');
  assert.equal(totals.d3, '0h 00m');
  assert.equal(totals.e, '0h 35m');
  assert.equal(totals.working_hour_excl, '11h 15m');
  assert.equal(totals.working_hour_incl, '11h 45m');
  assert.equal(totals.total_diff, '0h 00m');
});

test('formatted export projection matches the values displayed by the attendance table', () => {
  const row = projectFormattedAttendanceRow({
    employee_name: 'Employee 14',
    emp_code: '14',
    department_name: 'Operations',
    date: '2026-10-08',
    date_bs: '2083/06/22',
    day: 'Thursday',
    check_in: '10:57',
    out1: '14:15',
    in2: '14:45',
    out2: null,
    incomplete: true,
    selection_note: 'Needs review',
    d1: '0h 00m',
    d2: '0h 00m',
    d3: null,
    e: null,
    working_hour_excl: null,
    working_hour_incl: null,
    total_diff: null,
  });

  assert.deepEqual(row, {
    'Employee': 'Employee 14',
    'Employee ID': '14',
    'Department': 'Operations',
    'Date (AD)': '08/10/2026',
    'Status': 'Needs review',
    'Nepali Date (BS)': '2083/06/22',
    'Day': 'Thursday',
    'Check In': '10:57',
    'Out 1': '14:15',
    'In 2': '14:45',
    'Out 2': '—',
    'D1': '—',
    'D2': '—',
    'D3': '—',
    'E': '—',
    'Working Hour (Excl. Lunch)': '—',
    'Total Working Hour (Incl. Lunch)': '—',
    'Total Diff': '—',
    'Punch Count': 0,
    'All Punches': '',
  });
});

test('formatted export re-derives both labels from the canonical Gregorian date', () => {
  const row = projectFormattedAttendanceRow({
    date: '2026-11-24', date_bs: '2083/08/09', day: 'Wednesday', incomplete: true,
  });
  assert.equal(row['Date (AD)'], '24/11/2026');
  assert.equal(row['Nepali Date (BS)'], '2083/08/08');
  assert.equal(row.Day, 'Tuesday');
});

test('formatted date ranges reject impossible Gregorian dates', () => {
  assert.deepEqual(validateFormattedRange('2026-02-30', '2026-03-01'), { valid: false, error: 'A valid from/to date range is required.' });
  assert.equal(validateFormattedRange('2026-02-28', '2026-02-30').valid, false);
  assert.equal(validateFormattedRange('2028-02-29', '2028-03-01').valid, true);
});

test('resolved slots reject duplicate, reversed and zero-length mappings without hiding original evidence', () => {
  const { buildFormattedRecord } = require('../src/services/formattedAttendanceService');
  const records = [
    punch(1, '2026-10-18 10:00:00', 'check_in'),
    punch(2, '2026-10-18 13:00:00', 'check_out'),
    punch(3, '2026-10-18 13:30:00', 'check_in'),
    punch(4, '2026-10-18 18:00:00', 'check_out'),
    punch(5, '2026-10-18 19:00:00', 'check_out'),
  ].map(record => ({ ...record, employee_id: 1 }));
  const selection = ids => Object.fromEntries(['check_in','out1','in2','out2'].map((slot,i) => [slot + '_record_id', ids[i]]));
  const valid = buildFormattedRecord(records, selection([1,2,3,4]), {});
  assert.equal(valid.attendance_mode, 'full_day');
  assert.equal(valid.working_hour_excl, '7h 30m');
  assert.ok(valid.exceptions.some(exception => exception.slot === 'overflow'));
  for (const ids of [[1,2,1,2],[3,4,1,2],[1,2,1,4],[3,2,0,0],[1,-1,1,-1]]) {
    const result = buildFormattedRecord(records, selection(ids), {});
    assert.equal(result.incomplete, true, ids.join(','));
    assert.equal(result.attendance_fraction, 0);
    assert.equal(result.working_hour_excl, null);
    assert.ok(result.mapping_errors.length);
    assert.equal(classifyFormattedReview(result, '2026-10-18').needs_review, true);
  }
  const sameSecond = records.slice(0,4).map(record => ({ ...record }));
  sameSecond[2].check_time = sameSecond[1].check_time;
  assert.equal(buildFormattedRecord(sameSecond, selection([1,2,3,4]), {}).incomplete, true);
  assert.equal(buildFormattedRecord(records, selection([1,2,0,0]), {}).attendance_fraction, 0.5);
  assert.equal(buildFormattedRecord(records, selection([0,0,0,0]), {}).attendance_mode, 'absent');
});
