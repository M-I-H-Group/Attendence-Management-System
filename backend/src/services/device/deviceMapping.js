const { getDb } = require('../../config/database');
function db() { return getDb(); }
const connectionManager = require('./connectionManager');
const { sanitizeDeviceUser } = require('./deviceUserContract');
const { unlinkMappingRecord } = require('./deviceMappingCleanup');

function getMappings(deviceId) {
  return db().prepare(
    `SELECT dum.*, e.employee_id AS emp_code, e.first_name || ' ' || e.last_name AS emp_name
     FROM device_user_mapping dum
     JOIN employees e ON dum.employee_id = e.id
     WHERE dum.device_id = ?
     ORDER BY dum.device_user_id`
  ).all(deviceId);
}

function getMappingByEmployee(deviceId, employeeId) {
  return db().prepare('SELECT * FROM device_user_mapping WHERE device_id = ? AND employee_id = ?').get(deviceId, employeeId) || null;
}

function getMappingByDeviceUser(deviceId, deviceUserId) {
  return db().prepare('SELECT * FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?').get(deviceId, deviceUserId) || null;
}

function upsertMapping(deviceId, employeeId, deviceUserId, deviceUserName, direction) {
  const existing = db().prepare('SELECT id FROM device_user_mapping WHERE device_id = ? AND employee_id = ?').get(deviceId, employeeId);
  if (existing) {
    db().prepare('UPDATE device_user_mapping SET device_user_id = ?, device_user_name = ?, direction = ?, sync_status = ? WHERE id = ?').run(
      deviceUserId, deviceUserName || null, direction || 0, 'pending', existing.id
    );
    return { id: existing.id, action: 'updated' };
  }
  const result = db().prepare(
    'INSERT INTO device_user_mapping (device_id, employee_id, device_user_id, device_user_name, direction, sync_status) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(deviceId, employeeId, deviceUserId, deviceUserName || null, direction || 0, 'pending');
  return { id: result.lastInsertRowid, action: 'created' };
}

function updateEnrollId(deviceId, employeeId, newEnrollId) {
  db().prepare("UPDATE device_user_mapping SET device_user_id = ?, sync_status = 'pending' WHERE device_id = ? AND employee_id = ?").run(newEnrollId, deviceId, employeeId);
}

function removeMapping(id) {
  const mapping = db().prepare('SELECT * FROM device_user_mapping WHERE id = ?').get(id);
  if (!mapping) return false;
  const cleaned = unlinkMappingRecord(db(), mapping);
  if (cleaned.removed) {
    connectionManager.emitEvent('device:user-unmapped', {
      deviceId: Number(mapping.device_id),
      deviceUserId: String(mapping.device_user_id),
      employeeId: Number(mapping.employee_id),
    });
  }
  return cleaned.removed;
}

async function updateMapping(deviceId, mappingId, fields) {
  const mapping = db().prepare('SELECT * FROM device_user_mapping WHERE id = ? AND device_id = ?').get(mappingId, deviceId);
  if (!mapping) return { success: false, error: 'Mapping not found.' };

  let newDeviceUserId = mapping.device_user_id;
  if (fields.device_user_id !== undefined && fields.device_user_id !== null) {
    const raw = String(fields.device_user_id).trim();
    if (!/^\d{1,4}$/.test(raw) || parseInt(raw, 10) < 1 || parseInt(raw, 10) > 3000) {
      return { success: false, error: 'Device user ID must be a number between 1 and 3000.' };
    }
    if (String(mapping.device_user_id) !== raw) {
      const conflict = db().prepare('SELECT id FROM device_user_mapping WHERE device_id = ? AND device_user_id = ? AND id <> ?').get(deviceId, raw, mappingId);
      if (conflict) return { success: false, error: `Device user ID ${raw} is already used.` };
      newDeviceUserId = raw;
      db().prepare('UPDATE employees SET device_enroll_id = ? WHERE id = ?').run(raw, mapping.employee_id);
    }
  }

  let newName = mapping.device_user_name;
  if (fields.device_user_name !== undefined) {
    const trimmed = String(fields.device_user_name).trim();
    newName = trimmed ? trimmed.slice(0, 24) : null;
  }

  db().prepare("UPDATE device_user_mapping SET device_user_id = ?, device_user_name = ?, sync_status = 'pending' WHERE id = ?").run(newDeviceUserId, newName, mappingId);

  let push = null;
  if (mapping.employee_id) {
    try { push = await syncEmployeeToDevice(deviceId, mapping.employee_id, { prevUserId: String(mapping.device_user_id) }); } catch (e) { push = { success: false, error: e.message }; }
  }
  return { success: true, message: 'Mapping updated', mapping: { id: mappingId, device_id: deviceId, employee_id: mapping.employee_id, device_user_id: newDeviceUserId, device_user_name: newName }, push };
}

function getUnmappedEmployees(deviceId) {
  return db().prepare(
    `SELECT e.* FROM employees e WHERE e.id NOT IN (SELECT employee_id FROM device_user_mapping WHERE device_id = ?) AND e.is_active = 1 ORDER BY e.first_name`
  ).all(deviceId);
}

async function getDeviceUsers(deviceId) {
  try {
    const device = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
    if (!device) return [];
    const connector = await connectionManager.ensureConnected(deviceId, device);
    const users = await connector.getDeviceUsers();
    return (users.data || []).map((u) => sanitizeDeviceUser(u));
  } catch (err) {
    console.error(`[deviceMapping] Failed to get device users for device=${deviceId}:`, err.message);
    throw err;
  }
}

async function syncEmployeeToDevice(deviceId, employeeId, opts = {}) {
  const mapping = getMappingByEmployee(deviceId, employeeId);
  if (!mapping) return { success: false, error: 'No mapping found' };
  try {
    const device = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
    if (!device) return { success: false, error: 'Device not found' };
    const emp = db().prepare("SELECT first_name || ' ' || last_name AS full_name FROM employees WHERE id = ?").get(employeeId);
    if (!emp) return { success: false, error: 'Employee not found' };
    const connector = await connectionManager.ensureConnected(deviceId, device);
    const deviceUserId = String(mapping.device_user_id);
    let uid = parseInt(deviceUserId, 10);
    let role = 0, cardNo = 0, password = '';
    try {
      const deviceUsers = await connector.getDeviceUsers();
      const users = (deviceUsers && deviceUsers.data) || [];
      const prevUserId = opts?.prevUserId ? String(opts.prevUserId) : null;
      const lookupId = prevUserId && prevUserId !== deviceUserId ? prevUserId : deviceUserId;
      let existing = users.find(u => String(u.userId) === lookupId);
      if (!existing && prevUserId && prevUserId !== deviceUserId) existing = users.find(u => String(u.userId) === deviceUserId);
      if (existing) {
        uid = parseInt(existing.uid, 10);
        role = existing.role || 0;
        cardNo = existing.cardno || 0;
        password = existing.password || '';
        if (cardNo > 65535) cardNo = 0;
      }
    } catch (_) {}
    const customName = (mapping.device_user_name || '').trim();
    const rawName = customName || (emp.full_name || '').trim();
    const deviceName = rawName.slice(0, 24);
    await connector.setDeviceUser(uid, deviceUserId, deviceName, password, role, cardNo);
    db().prepare("UPDATE device_user_mapping SET sync_status = 'synced', device_user_name = ? WHERE device_id = ? AND employee_id = ?").run(deviceName, deviceId, employeeId);
    connectionManager.emitEvent('device:user-updated', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      employeeId: Number(employeeId),
      deviceUserId,
      source: 'ams-sync',
    });
    return { success: true, message: 'Employee synced to device', device_name: device.name };
  } catch (err) {
    db().prepare("UPDATE device_user_mapping SET sync_status = 'failed' WHERE device_id = ? AND employee_id = ?").run(deviceId, employeeId);
    return { success: false, error: err.message };
  }
}

async function removeEmployeeFromDevice(deviceId, employeeId, { removeMapping = true } = {}) {
  const mapping = getMappingByEmployee(deviceId, employeeId);
  if (!mapping) return { success: false, error: 'No mapping found' };
  try {
    const device = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
    if (!device) return { success: false, error: 'Device not found' };
    const connector = await connectionManager.ensureConnected(deviceId, device);
    let uid = parseInt(String(mapping.device_user_id), 10);
    try {
      const deviceUsers = await connector.getDeviceUsers();
      const existing = (deviceUsers?.data || []).find(u => String(u.userId) === String(mapping.device_user_id));
      if (existing) uid = parseInt(existing.uid, 10);
    } catch (_) {}
    await connector.deleteDeviceUser(uid);
    if (removeMapping) {
      db().prepare('DELETE FROM device_user_mapping WHERE id = ?').run(mapping.id);
    } else {
      db().prepare("UPDATE device_user_mapping SET sync_status = 'pending', updated_at = datetime('now') WHERE id = ?").run(mapping.id);
    }
    connectionManager.emitEvent('device:user-deleted', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      employeeId: Number(employeeId),
      deviceUserId: String(mapping.device_user_id),
      source: 'ams-delete',
    });
    return { success: true, message: 'Employee removed from device', device_id: Number(deviceId) };
  } catch (err) { return { success: false, error: err.message }; }
}


async function removeEmployeeFromAllDevices(employeeId) {
  const mappings = db().prepare(
    `SELECT dum.device_id, d.name AS device_name
       FROM device_user_mapping dum
       JOIN device_configs d ON d.id = dum.device_id
      WHERE dum.employee_id = ?
      ORDER BY dum.device_id`
  ).all(employeeId);

  const results = [];
  for (const mapping of mappings) {
    const result = await removeEmployeeFromDevice(mapping.device_id, employeeId, { removeMapping: false });
    results.push({ device_id: mapping.device_id, device_name: mapping.device_name, ...result });
  }

  const failures = results.filter((result) => !result.success);
  if (failures.length === 0 && mappings.length > 0) {
    db().prepare('DELETE FROM device_user_mapping WHERE employee_id = ?').run(employeeId);
  }
  return { success: failures.length === 0, results, failures };
}

async function syncAllEmployeesToDevice(deviceId) {
  const mappings = getMappings(deviceId);
  const results = [];
  for (const mapping of mappings) {
    const result = await syncEmployeeToDevice(deviceId, mapping.employee_id);
    results.push({ employee_id: mapping.employee_id, emp_name: mapping.emp_name, ...result });
  }
  return results;
}

async function importDeviceUsersAsEmployees(deviceId) {
  const device = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (!device) return { success: false, error: 'Device not found' };
  let users;
  try { users = await getDeviceUsers(deviceId); } catch (err) { return { success: false, error: `Failed to read device: ${err.message}` }; }
  const existingRows = db().prepare('SELECT id, device_enroll_id, employee_id FROM employees').all();
  const existingByEnroll = new Map();
  for (const e of existingRows) { if (e.device_enroll_id) existingByEnroll.set(String(e.device_enroll_id), e); }
  const codeRows = db().prepare("SELECT employee_id FROM employees WHERE employee_id LIKE 'EMP%'").all();
  let nextCode = 1;
  for (const row of codeRows) { const num = parseInt(row.employee_id.replace(/^EMP/, ''), 10); if (!isNaN(num) && num >= nextCode) nextCode = num + 1; }
  const pad = n => String(n).padStart(3, '0');
  const results = [];
  for (const u of users) {
    const enrollId = String(u.device_user_id);
    if (existingByEnroll.has(enrollId)) { results.push({ device_user_id: enrollId, name: u.name, status: 'exists' }); continue; }
    const rawName = (u.name || '').trim();
    const [firstName, ...rest] = rawName.split(/\s+/).filter(Boolean);
    const displayName = firstName || `Device User ${enrollId}`;
    const employeeCode = `EMP${pad(nextCode)}`;
    const insertRes = db().prepare('INSERT INTO employees (employee_id, first_name, last_name, device_enroll_id) VALUES (?, ?, ?, ?)').run(employeeCode, displayName, rest.join(' ') || '', enrollId);
    try { upsertMapping(deviceId, insertRes.lastInsertRowid, enrollId, rawName || null, 0); } catch (mErr) { console.warn(`[deviceMapping] Import mapping failed:`, mErr.message); }
    nextCode += 1;
    results.push({ device_user_id: enrollId, name: u.name, status: 'created', employee_id: employeeCode });
  }
  return { success: true, device_id: deviceId, total: users.length, created: results.filter(r => r.status === 'created').length, results };
}

function ensureEmployeeMappings(employeeId, deviceId = null) {
  const emp = db().prepare('SELECT device_enroll_id FROM employees WHERE id = ?').get(employeeId);
  if (!emp || !emp.device_enroll_id) return;
  const enrollId = emp.device_enroll_id;
  const devices = deviceId
    ? db().prepare('SELECT id FROM device_configs WHERE is_active = 1 AND id = ?').all(deviceId)
    : db().prepare('SELECT id FROM device_configs WHERE is_active = 1').all();
  for (const device of devices) {
    if (getMappingByEmployee(device.id, employeeId)) continue;
    const nameRow = db().prepare("SELECT first_name || ' ' || last_name AS full_name FROM employees WHERE id = ?").get(employeeId);
    try { upsertMapping(device.id, employeeId, enrollId, nameRow?.full_name || null, 0); } catch (err) { console.warn(`[deviceMapping] Auto-mapping failed:`, err.message); }
  }
}

async function syncEmployeeToAllDevices(employeeId, deviceId = null, opts = {}) {
  try { ensureEmployeeMappings(employeeId, deviceId); } catch (err) { console.error(`[deviceMapping] ensureEmployeeMappings failed:`, err.message); }

  const employee = db().prepare('SELECT device_enroll_id FROM employees WHERE id = ?').get(employeeId);
  if (opts.prevUserId && employee?.device_enroll_id && String(opts.prevUserId) !== String(employee.device_enroll_id)) {
    const affected = db().prepare(
      'SELECT id, device_id FROM device_user_mapping WHERE employee_id = ? AND CAST(device_user_id AS TEXT) = ?'
    ).all(employeeId, String(opts.prevUserId));
    for (const mapping of affected) {
      if (deviceId && Number(mapping.device_id) !== Number(deviceId)) continue;
      const conflict = db().prepare(
        'SELECT id FROM device_user_mapping WHERE device_id = ? AND CAST(device_user_id AS TEXT) = ? AND id <> ?'
      ).get(mapping.device_id, String(employee.device_enroll_id), mapping.id);
      if (!conflict) {
        db().prepare(
          "UPDATE device_user_mapping SET device_user_id = ?, sync_status = 'pending', updated_at = datetime('now') WHERE id = ?"
        ).run(String(employee.device_enroll_id), mapping.id);
      }
    }
  }

  const where = deviceId ? 'WHERE dum.employee_id = ? AND dum.device_id = ?' : 'WHERE dum.employee_id = ?';
  const params = deviceId ? [employeeId, deviceId] : [employeeId];
  const mappings = db().prepare(
    `SELECT dum.device_id, d.name AS device_name
       FROM device_user_mapping dum
       JOIN device_configs d ON dum.device_id = d.id
       ${where}`
  ).all(...params);

  const results = [];
  for (const mapping of mappings) {
    try {
      const result = await syncEmployeeToDevice(mapping.device_id, employeeId, opts);
      results.push({ device_id: mapping.device_id, device_name: mapping.device_name, ...result });
    } catch (error) {
      results.push({ device_id: mapping.device_id, device_name: mapping.device_name, success: false, error: error.message });
    }
  }
  return results;
}

module.exports = {
  getMappings, getMappingByEmployee, getMappingByDeviceUser,
  upsertMapping, updateEnrollId, removeMapping, updateMapping,
  getUnmappedEmployees, getDeviceUsers, importDeviceUsersAsEmployees,
  syncEmployeeToDevice, removeEmployeeFromDevice, removeEmployeeFromAllDevices, syncAllEmployeesToDevice, syncEmployeeToAllDevices,
};
