import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceSourceLabel, getLastThreeMonthsRange, isLastThreeMonthsPreset } from '../src/utils/recordsPresentation.js';

test('source labels distinguish device, manual, imported, and corrected entries', () => {
  for (const [source, expected] of [
    ['device', 'Device'], ['manual', 'Manual'], ['import', 'Imported'],
    ['imported', 'Imported'], ['override', 'Corrected'], ['corrected', 'Corrected'],
    [null, 'Unknown'],
  ]) assert.equal(attendanceSourceLabel(source), expected);
});

test('three-month range is clamped at shorter months and leap days', () => {
  assert.deepEqual(getLastThreeMonthsRange('2026-10-11'), { from: '2026-07-11', to: '2026-10-11' });
  assert.deepEqual(getLastThreeMonthsRange('2024-05-31'), { from: '2024-02-29', to: '2024-05-31' });
  assert.deepEqual(getLastThreeMonthsRange('2025-05-31'), { from: '2025-02-28', to: '2025-05-31' });
});

test('preset active state requires the matching custom range', () => {
  assert.equal(isLastThreeMonthsPreset('custom', '2026-07-11', '2026-10-11', '2026-10-11'), true);
  assert.equal(isLastThreeMonthsPreset('custom', '2026-07-10', '2026-10-11', '2026-10-11'), false);
  assert.equal(isLastThreeMonthsPreset('month', '2026-07-11', '2026-10-11', '2026-10-11'), false);
});
