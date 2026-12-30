import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const formatted = readFileSync(resolve(root, 'features/attendance/FormattedAttendanceTable.jsx'), 'utf8');
const settings = readFileSync(resolve(root, 'pages/Settings.jsx'), 'utf8');
const attendance = readFileSync(resolve(root, 'pages/Attendance.jsx'), 'utf8');

test('Records presents unlimited punches as red and blue timelines rather than tables', () => {
  assert.match(formatted, /Attendance timeline/);
  assert.match(formatted, /Red means IN; blue means OUT/);
  assert.match(formatted, /punch\\.check_type === 'check_in'/);
  assert.match(formatted, /punch\\.check_type === 'check_out'/);
  assert.match(formatted, /Fix whole day/);
  assert.match(formatted, /Validate and save day/);
  assert.match(formatted, /needsFixOnly/);
  assert.doesNotMatch(formatted, /<table|<Table/);
  assert.doesNotMatch(formatted, /\\['settings', 'Settings'\\]/);
  assert.doesNotMatch(formatted, /saveSettings\\(|settingsForm|onSettingsChanged/);
  assert.doesNotMatch(formatted, /api\\.put\\('\\/settings'/);
});

test('main Settings exposes a discoverable shared Attendance Calculation section', () => {
  assert.match(settings, /formatted_attendance:\\s*\\{/);
  assert.match(settings, /'formatted_attendance'/);
  assert.match(settings, /One shared attendance calculation powers the Records timeline/);
  assert.match(settings, /Open Attendance Records/);
  assert.match(settings, /const res = await api\\.put\\('\\/settings', settingsPatch\\(settings, savedSettings\\)\\)/);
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
