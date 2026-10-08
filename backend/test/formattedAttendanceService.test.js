const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanPunches,
  calculateDiffs,
  halfDayCalc,
  sortFormattedRecords,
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

test('formatted attendance flags a nearby wrong-type punch as a mis-press', () => {
  const records = [
    punch(1, '2026-08-24 09:39:00', 'check_in'),
    punch(2, '2026-08-24 14:00:00', 'check_in'),
    punch(3, '2026-08-24 14:05:00', 'check_out'),
    punch(4, '2026-08-24 15:22:00', 'check_in'),
    punch(5, '2026-08-24 19:40:00', 'check_out'),
  ];
  const result = cleanPunches(records, 10);

  assert.equal(result.slots.out1.id, 3);
  assert.equal(result.exceptions.some((item) => item.reason.includes('Mis-press')), true);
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
