import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const formatted = readFileSync(resolve(root, 'features/attendance/FormattedAttendanceTable.jsx'), 'utf8');
const settings = readFileSync(resolve(root, 'pages/Settings.jsx'), 'utf8');
const attendance = readFileSync(resolve(root, 'pages/Attendance.jsx'), 'utf8');

test('formatted Records view keeps only the Attendance Table and Exceptions tabs', () => {
  assert.match(formatted, /\['table', 'Attendance Table'\]/);
  assert.match(formatted, /\['exceptions', 'Exceptions \/ Anomalies'\]/);
  assert.doesNotMatch(formatted, /\['settings', 'Settings'\]/);
  assert.doesNotMatch(formatted, /tableTab === 'settings'/);
  assert.doesNotMatch(formatted, /saveSettings\(|settingsForm|onSettingsChanged/);
  assert.doesNotMatch(formatted, /api\.put\('\/settings'/);
});

test('main Settings exposes a discoverable Attendance Table section', () => {
  assert.match(settings, /formatted_attendance:\s*\{/);
  assert.match(settings, /'formatted_attendance'/);
  assert.match(settings, /formatted_attendance: 'Four-slot Attendance Table/);
  assert.match(settings, /Open Attendance Table/);
  assert.match(settings, /const res = await api\.put\('\/settings', settings\)/);
});

test('Attendance parent does not pass stale settings callback after form removal', () => {
  assert.doesNotMatch(attendance, /onSettingsChanged=/);
  assert.match(attendance, /<FormattedAttendanceTable/);
});
