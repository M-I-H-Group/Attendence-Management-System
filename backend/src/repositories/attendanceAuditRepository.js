const { getDb } = require('../config/database');

function db() {
  return getDb();
}

function snapshot(record) {
  if (!record) return null;
  return {
    id: record.id ?? null,
    employee_id: record.employee_id ?? null,
    emp_code: record.emp_code ?? null,
    emp_name: record.emp_name ?? null,
    department_name: record.department_name ?? null,
    check_time: record.check_time ?? null,
    check_type: record.check_type ?? null,
    is_overtime: record.is_overtime ? 1 : 0,
    device_ip: record.device_ip ?? null,
    device_sn: record.device_sn ?? null,
    source: record.source ?? null,
    notes: record.notes ?? null,
    created_at: record.created_at ?? null,
  };
}

function toJson(value) {
  return value == null ? null : JSON.stringify(value);
}

function recordMutation({
  attendance_record_id,
  employee_id,
  action,
  reason,
  before,
  after,
  metadata,
}) {
  if (!['update', 'delete'].includes(action)) {
    throw new Error(`Unsupported attendance audit action: ${action}`);
  }

  return db().prepare(
    `INSERT INTO attendance_audit_log
      (attendance_record_id, employee_id, action, reason, before_json, after_json, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    attendance_record_id || null,
    employee_id,
    action,
    reason,
    toJson(snapshot(before)),
    toJson(snapshot(after)),
    toJson(metadata || null)
  );
}

module.exports = {
  snapshot,
  recordMutation,
};
