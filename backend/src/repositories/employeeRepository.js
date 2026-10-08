const database = require('./db');

function db() {
  return database.db;
}

const EMPLOYEE_SELECT = `
  SELECT e.*, d.name AS department_name, d.code AS department_code,
         (SELECT dum.device_user_name FROM device_user_mapping dum
           WHERE dum.employee_id = e.id
           ORDER BY dum.id LIMIT 1) AS device_display_name
  FROM employees e
  LEFT JOIN departments d ON e.department_id = d.id
`;

function list({ department_id, is_active, search } = {}) {
  const where = ['e.archived_at IS NULL'];
  const params = [];
  if (department_id) {
    where.push('e.department_id = ?');
    params.push(department_id);
  }
  if (is_active !== undefined && is_active !== null && is_active !== '') {
    where.push('e.is_active = ?');
    params.push(is_active === 'true' || is_active === 1 ? 1 : 0);
  }
  if (search) {
    where.push('(e.employee_id LIKE ? OR e.first_name LIKE ? OR e.last_name LIKE ?)');
    const term = `%${search}%`;
    params.push(term, term, term);
  }
  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return db().prepare(`${EMPLOYEE_SELECT} ${whereClause} ORDER BY e.created_at DESC`).all(...params);
}

function findById(id) {
  return db().prepare(`${EMPLOYEE_SELECT} WHERE e.id = ?`).get(id) || null;
}

function existsByCode(employeeId) {
  const row = db().prepare('SELECT id FROM employees WHERE employee_id = ? LIMIT 1').get(employeeId);
  return !!row;
}

function create(data) {
  const result = db().prepare(
    `INSERT INTO employees
      (employee_id, first_name, last_name, email, phone, department_id, designation,
       device_id, device_enroll_id, hire_date, shift_start, shift_end, grace_period_minutes,
       late_threshold_minutes, working_hours_full_day, working_hours_half_day)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    data.employee_id, data.first_name, data.last_name,
    data.email || null, data.phone || null,
    data.department_id || null, data.designation || null,
    data.device_id || null, data.device_enroll_id || null,
    data.hire_date || null,
    data.shift_start || null, data.shift_end || null,
    data.grace_period_minutes || null,
    data.late_threshold_minutes || null,
    data.working_hours_full_day || null,
    data.working_hours_half_day || null,
  );
  return findById(result.lastInsertRowid);
}

function update(id, data) {
  db().prepare(
    `UPDATE employees SET
       first_name = COALESCE(?, first_name),
       last_name = COALESCE(?, last_name),
       email = COALESCE(?, email),
       phone = COALESCE(?, phone),
       department_id = COALESCE(?, department_id),
       designation = COALESCE(?, designation),
       device_id = COALESCE(?, device_id),
       device_enroll_id = COALESCE(?, device_enroll_id),
       hire_date = COALESCE(?, hire_date),
       is_active = COALESCE(?, is_active),
       shift_start = COALESCE(?, shift_start),
       shift_end = COALESCE(?, shift_end),
       grace_period_minutes = COALESCE(?, grace_period_minutes),
       late_threshold_minutes = COALESCE(?, late_threshold_minutes),
       working_hours_full_day = COALESCE(?, working_hours_full_day),
       working_hours_half_day = COALESCE(?, working_hours_half_day)
     WHERE id = ?`
  ).run(
    data.first_name || null, data.last_name || null,
    data.email !== undefined ? data.email : null,
    data.phone !== undefined ? data.phone : null,
    data.department_id !== undefined ? data.department_id : null,
    data.designation !== undefined ? data.designation : null,
    data.device_id !== undefined ? data.device_id : null,
    data.device_enroll_id !== undefined ? data.device_enroll_id : null,
    data.hire_date !== undefined ? data.hire_date : null,
    data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
    data.shift_start !== undefined ? data.shift_start : null,
    data.shift_end !== undefined ? data.shift_end : null,
    data.grace_period_minutes !== undefined ? data.grace_period_minutes : null,
    data.late_threshold_minutes !== undefined ? data.late_threshold_minutes : null,
    data.working_hours_full_day !== undefined ? data.working_hours_full_day : null,
    data.working_hours_half_day !== undefined ? data.working_hours_half_day : null,
    id,
  );
  return findById(id);
}

function remove(id) {
  db().prepare("UPDATE employees SET is_active = 0, archived_at = COALESCE(archived_at, datetime('now')), updated_at = datetime('now') WHERE id = ?").run(id);
}

// Find employees by device enroll id (used when pulling raw device logs).
function findByDeviceEnrollIds(enrollIds) {
  if (!enrollIds || enrollIds.length === 0) return [];
  const placeholders = enrollIds.map(() => '?').join(',');
  return db().prepare(
    `SELECT id, first_name, last_name, employee_id, device_enroll_id,
            shift_start, shift_end, grace_period_minutes, late_threshold_minutes,
            working_hours_full_day, working_hours_half_day
     FROM employees
     WHERE archived_at IS NULL AND (device_enroll_id IN (${placeholders}) OR employee_id IN (${placeholders}))`
  ).all(...enrollIds, ...enrollIds);
}

// The employee record linked to a user login (employee self-service).
function findByUserId(userId) {
  return db().prepare('SELECT * FROM employees WHERE user_id = ?').get(userId) || null;
}

module.exports = { list, findById, existsByCode, create, update, remove, findByDeviceEnrollIds, findByUserId };
