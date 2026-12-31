import test from 'node:test';
import assert from 'node:assert/strict';
import { quickRange } from '../src/utils/quickRange.js';
import { attendanceRangeError } from '../src/utils/recordsPresentation.js';

test('quick ranges cover days and calendar months, including across a new year', () => {
  assert.deepEqual(quickRange('2026-12-30', 'AD', { days: 45 }), { from: '2026-11-16', to: '2026-12-30' });
  assert.deepEqual(quickRange('2026-12-30', 'AD', { months: 1 }), { from: '2026-12-01', to: '2026-12-30' });
  assert.deepEqual(quickRange('2026-12-30', 'AD', { months: 2 }), { from: '2026-11-01', to: '2026-12-30' });
  assert.deepEqual(quickRange('2027-01-15', 'AD', { months: 1, back: 1 }), { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(quickRange('2026-12-30', 'AD', { days: 9999 }).from, '2025-12-30');
  const bs = quickRange('2026-12-30', 'BS', { months: 2 });
  assert.ok(bs.from < '2026-12-01' && bs.to === '2026-12-30');
  assert.equal(attendanceRangeError(quickRange('2026-12-30', 'AD', { days: 366 }).from, '2026-12-30', 366), '');
});
