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
  assert.match(settings, /const res = await api\.put\('\/settings', settingsPatch\(settings, savedSettings\)\)/);
});

test('Attendance parent does not pass stale settings callback after form removal', () => {
  assert.doesNotMatch(attendance, /onSettingsChanged=/);
  assert.match(attendance, /<FormattedAttendanceTable/);
});

test('settings patch sends only changed values and their original snapshots', async () => {
  const { settingsPatch, punchSnapshot } = await import('../src/utils/editSnapshots.js');
  assert.deepEqual(settingsPatch({company_name:'New',company_address:'Same'},{company_name:'Old',company_address:'Same'}),{company_name:'New',expected_settings:{company_name:'Old'}});
  assert.deepEqual(settingsPatch({company_name:'Same'},{company_name:'Same'}),{expected_settings:{}});
  assert.deepEqual(punchSnapshot({id:1,check_time:'2026-10-08 09:00:00',check_type:'check_in',is_overtime:0,notes:null}),{id:1,check_time:'2026-10-08 09:00:00',check_type:'check_in',is_overtime:0,notes:''});
});
