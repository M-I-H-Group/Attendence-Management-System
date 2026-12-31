'use strict';

// One-time upgrade of an existing database to the office rules the new hours
// calculation is built on. Only values still at the old factory default are
// changed; anything an organisation chose for itself is kept. Punch records are
// never touched.

function migrateAttendancePolicy(db) {
  const read = (key) => db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(key)?.setting_value;
  if (read('attendance_policy_version')) return false;

  const write = db.prepare(
    `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)
     ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = datetime('now')`
  );
  const replaceDefault = (key, oldValue, newValue) => {
    if (read(key) === oldValue) write.run(key, newValue);
  };

  db.exec('BEGIN');
  try {
    if (read('shift_start') === '09:00' && read('shift_end') === '17:00') {
      // The old attendance table already held the real office hours.
      write.run('shift_start', read('formatted_standard_check_in') || '10:00');
      write.run('shift_end', read('formatted_standard_check_out') || '18:00');
    }
    replaceDefault('working_hours_full_day', '8', '7.5');
    replaceDefault('working_hours_half_day', '4', '3.5');
    replaceDefault('duplicate_punch_interval_minutes', '0', '2');
    write.run('attendance_policy_version', '2');
    db.exec('COMMIT');
    return true;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw error;
  }
}

module.exports = { migrateAttendancePolicy };
