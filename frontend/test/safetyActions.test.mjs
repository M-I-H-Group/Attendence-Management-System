import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

test('Employees cannot delete people or silently sync physical K40 users', () => {
  const employees = read('pages/Employees.jsx');
  assert.doesNotMatch(employees, /handleDelete|deleteDialog|Archive employee|Sync device|pushToDevices/);
  assert.match(employees, /statusConfirm/);
  assert.match(employees, /K40 enrollment remains untouched/);
});

test('K40 Add/Edit is an explicit warned hardware workflow, separate from AMS employee edit', () => {
  const users = read('features/devices/DeviceUsersPanel.jsx');
  const details = read('features/devices/DeviceUserDetailsModal.jsx');
  const employees = read('pages/Employees.jsx');
  assert.doesNotMatch(users, /pushMappedUser|deleteDeviceUser/);
  assert.doesNotMatch(details, /Push to device|Delete K40/);
  assert.match(users, /Unlink Mapping/);
  assert.match(users, /Add K40 User/);
  assert.match(details, /Edit K40 user name/);
  assert.match(users, /setRosterConfirmOpen\(true\)/);
  assert.match(users, /Confirm K40 Edit/);
  assert.match(users, /Confirm K40 Add/);
  assert.match(users, /confirm_device_write: true/);
  assert.match(users, /onCancel=\{\(\) => !rosterSaving && setRosterConfirmOpen\(false\)\}/);
  assert.doesNotMatch(users, /AMS_ENABLE_K40_USER_WRITES|rosterConfirmation/);
  assert.match(users, /physical K40 terminal/);
  assert.match(users, /expected_uid/);
  assert.match(users, /expected_name/);
  assert.doesNotMatch(employees, /setDeviceUser|pushToDevices|confirm_device_write/);
});

test('punch deletion and correction demand explicit confirmation and a typed audit reason', () => {
  const person = read('features/attendance/PersonView.jsx');
  assert.match(person, /<ConfirmDialog/);
  assert.match(person, /inputRequired/);
  assert.match(person, /Reason for deletion/);
  assert.match(person, /override_reason: deleteReason\.trim\(\)/);
  const editor = read('features/attendance/DayEditor.jsx');
  assert.match(editor, /reason\.trim\(\)/);
  assert.match(editor, /expected/);
});

test('pull logs buttons use explicit POST instead of GET', () => {
  for (const p of ['pages/Devices.jsx', 'features/devices/DeviceBulkImportModal.jsx']) {
    const source = read(p);
    assert.match(source, /api\.post\(`\/devices\/\$\{device\.id\}\/pull-logs`/);
    assert.doesNotMatch(source, /api\.get\(`\/devices\/\$\{device\.id\}\/pull-logs`/);
  }
});

test('monthly summary no longer asserts arbitrary K40 punches were auto-fixed', () => {
  const code = read('pages/MonthlySummary.jsx');
  assert.doesNotMatch(code, /auto-fixed/);
  assert.match(code, /original Check In\/Out types/);
});
