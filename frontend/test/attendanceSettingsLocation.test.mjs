import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const settings = readFileSync(resolve(root, 'pages/Settings.jsx'), 'utf8');
const attendance = readFileSync(resolve(root, 'pages/Attendance.jsx'), 'utf8');

test('attendance rules and email alerts are managed only in Settings', () => {
  assert.match(settings, /attendance_rules/);
  assert.match(settings, /<EmailAlertsSettings \/>/);
  assert.doesNotMatch(settings, /formatted_attendance|work_schedule/);
  assert.doesNotMatch(attendance, /api\.put\('\/settings'/);
  assert.match(settings, /const res = await api\.put\('\/settings', settingsPatch\(settings, savedSettings\)\)/);
});

test('settings patch sends only changed values and their original snapshots', async () => {
  const { settingsPatch, punchSnapshot } = await import('../src/utils/editSnapshots.js');
  assert.deepEqual(settingsPatch({company_name:'New',company_address:'Same'},{company_name:'Old',company_address:'Same'}),{company_name:'New',expected_settings:{company_name:'Old'}});
  assert.deepEqual(settingsPatch({company_name:'Same'},{company_name:'Same'}),{expected_settings:{}});
  assert.deepEqual(punchSnapshot({id:1,check_time:'2026-10-08 09:00:00',check_type:'check_in',is_overtime:0,notes:null}),{id:1,check_time:'2026-10-08 09:00:00',check_type:'check_in',is_overtime:0,notes:''});
});
