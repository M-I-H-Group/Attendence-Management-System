import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { attendanceRangeError } from '../src/utils/recordsPresentation.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const page = readFileSync(resolve(root, 'pages/Attendance.jsx'), 'utf8');
const person = readFileSync(resolve(root, 'features/attendance/PersonView.jsx'), 'utf8');
const shared = readFileSync(resolve(root, 'features/attendance/common.jsx'), 'utf8');

test('live attendance date boundaries validate AD dates and inclusive 93-day formatted limit', () => {
  assert.equal(attendanceRangeError('2026-10-13', '2026-10-13'), '');
  assert.equal(attendanceRangeError('2026-09-14', '2026-10-13'), '');
  assert.equal(attendanceRangeError('2026-10-13', '2026-10-12'),
    'From date must be on or before To date.');
  assert.match(attendanceRangeError('', '2026-10-13'), /both From and To/);
  assert.match(attendanceRangeError('2026-02-30', '2026-03-01'), /valid dates/);
  assert.equal(attendanceRangeError('2026-01-01', '2026-04-03', 93), '');
  assert.match(attendanceRangeError('2026-01-01', '2026-04-04', 93), /maximum of 93 days/);
});

test('date range uses only From/To dates that apply immediately', () => {
  assert.doesNotMatch(person, /Custom Range|Show all dates|applyFilters|Apply/);
  assert.match(person, /changeRangeBoundary\('from'/);
  assert.match(person, /changeRangeBoundary\('to'/);
  assert.match(person, /from: range\.from, to: range\.to/);
  assert.match(page, /range=\{range\} onRange=\{setRange\}/);
});

test('rapid filter changes cannot show an older result or export an invalid range', () => {
  assert.match(shared, /id === request\.current/);
  assert.match(person, /attendanceRangeError\(range\.from, range\.to, 366\)/);
  assert.match(person, /disabled=\{!!rangeValidationError\}/);
});
