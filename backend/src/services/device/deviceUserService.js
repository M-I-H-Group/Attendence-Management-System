const { getDb } = require('../../config/database');
const deviceRepository = require('../../repositories/deviceRepository');
const connectionManager = require('./connectionManager');
const { reprocessUnmatchedEventsForDeviceUser } = require('./syncService');
const { unlinkMappingRecord } = require('./deviceMappingCleanup');
const { buildDeviceUserDto, validateDeviceUserPayload, sanitizeDeviceUser } = require('./deviceUserContract');

function db() { return getDb(); }


const mutationQueues = new Map();

function withDeviceMutation(deviceId, operation) {
  const key = String(deviceId);
  const previous = mutationQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  const tracked = next.finally(() => {
    if (mutationQueues.get(key) === tracked) mutationQueues.delete(key);
  });
  mutationQueues.set(key, tracked);
  return tracked;
}

async function getConnectorAndRawUsers(deviceId) {
  const device = deviceRepository.findById(deviceId);
  if (!device) throw new Error('Device not found');
  const connector = await connectionManager.ensureConnected(deviceId, device);
  const result = await connector.getDeviceUsers();
  return { device, connector, users: result?.data || [] };
}

function allocateUid(users, preferredUserId) {
  const used = new Set(users.map((user) => Number.parseInt(user.uid, 10)).filter(Number.isInteger));
  const preferred = Number.parseInt(preferredUserId, 10);
  if (preferred > 0 && preferred <= 65535 && !used.has(preferred)) return preferred;
  for (let uid = 1; uid <= 65535; uid += 1) {
    if (!used.has(uid)) return uid;
  }
  throw new Error('The device has no available internal UID.');
}

function findRawUser(users, deviceUserId) {
  return users.find((user) => String(user.userId) === String(deviceUserId)) || null;
}

async function createDeviceUser(deviceId, payload) {
  const validation = validateDeviceUserPayload(payload);
  if (!validation.valid) {
    const error = new Error('Invalid device user data.');
    error.statusCode = 400;
    error.details = validation.errors;
    throw error;
  }

  return withDeviceMutation(deviceId, async () => {
    const { device, connector, users } = await getConnectorAndRawUsers(deviceId);
    const input = validation.value;
    if (findRawUser(users, input.device_user_id)) {
      const error = new Error(`Device user ID ${input.device_user_id} already exists.`);
      error.statusCode = 409;
      throw error;
    }

    const uid = allocateUid(users, input.device_user_id);
    await connector.setDeviceUser(
      uid,
      input.device_user_id,
      input.name,
      input.new_password ?? '',
      input.privilege ?? 0,
      input.card_no ?? 0
    );

    const verifyResult = await connector.getDeviceUsers();
    const createdRaw = findRawUser(verifyResult?.data || [], input.device_user_id);
    if (!createdRaw) throw new Error('Device did not confirm the new user after creation.');

    const created = buildDeviceUserDto(createdRaw, null);
    connectionManager.emitEvent('device:user-created', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      user: created,
    });
    return created;
  });
}

function getMappingRows(deviceId) {
  return db().prepare(
    `SELECT dum.*,
            e.employee_id AS emp_code,
            e.first_name || ' ' || e.last_name AS emp_name,
            e.device_display_name AS employee_device_name,
            e.is_active AS employee_is_active
       FROM device_user_mapping dum
       JOIN employees e ON e.id = dum.employee_id
      WHERE dum.device_id = ?
      ORDER BY CAST(dum.device_user_id AS INTEGER), dum.device_user_id`
  ).all(deviceId);
}


async function updateDeviceUser(deviceId, currentDeviceUserId, payload) {
  const validation = validateDeviceUserPayload(payload, { partial: true });
  if (!validation.valid) {
    const error = new Error('Invalid device user data.');
    error.statusCode = 400;
    error.details = validation.errors;
    throw error;
  }

  return withDeviceMutation(deviceId, async () => {
    const { device, connector, users } = await getConnectorAndRawUsers(deviceId);
    const existing = findRawUser(users, currentDeviceUserId);
    if (!existing) {
      const error = new Error('Device user not found.');
      error.statusCode = 404;
      throw error;
    }

    const input = validation.value;
    const nextUserId = input.device_user_id || String(existing.userId);
    if (nextUserId !== String(existing.userId) && findRawUser(users, nextUserId)) {
      const error = new Error(`Device user ID ${nextUserId} already exists.`);
      error.statusCode = 409;
      throw error;
    }

    const mapping = db().prepare(
      'SELECT * FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?'
    ).get(deviceId, String(existing.userId));

    if (mapping && nextUserId !== String(existing.userId)) {
      const mappingConflict = db().prepare(
        'SELECT id FROM device_user_mapping WHERE device_id = ? AND device_user_id = ? AND id <> ?'
      ).get(deviceId, nextUserId, mapping.id);
      if (mappingConflict) {
        const error = new Error(`Device user ID ${nextUserId} is already mapped.`);
        error.statusCode = 409;
        throw error;
      }
    }

    const nextName = input.name ?? String(existing.name || '').trim();
    const nextPrivilege = input.privilege ?? (Number.parseInt(existing.role, 10) || 0);
    const rawCard = input.card_no ?? (existing.cardno ?? 0);
    const nextCard = Number.parseInt(rawCard, 10) || 0;
    // A new PIN is explicitly supplied; existing passwords are not echoed to UI.
    const password = input.new_password ?? existing.password ?? '';
    const uid = Number.parseInt(existing.uid, 10);

    await connector.setDeviceUser(uid, nextUserId, nextName, password, nextPrivilege, nextCard);

    const verifyResult = await connector.getDeviceUsers();
    const verifiedRaw = findRawUser(verifyResult?.data || [], nextUserId);
    if (!verifiedRaw) throw new Error('Device did not confirm the updated user.');

    if (mapping) {
      db().prepare(
        `UPDATE device_user_mapping
            SET device_user_id = ?, device_user_name = ?, sync_status = 'synced', updated_at = datetime('now')
          WHERE id = ?`
      ).run(nextUserId, nextName, mapping.id);

      const mappingCount = db().prepare(
        'SELECT COUNT(*) AS cnt FROM device_user_mapping WHERE employee_id = ?'
      ).get(mapping.employee_id);
      const employee = db().prepare('SELECT device_enroll_id FROM employees WHERE id = ?').get(mapping.employee_id);
      if (mappingCount?.cnt === 1 && String(employee?.device_enroll_id || '') === String(existing.userId)) {
        db().prepare(
          "UPDATE employees SET device_enroll_id = ?, device_display_name = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(nextUserId, nextName, mapping.employee_id);
      }
    }

    const verifiedMapping = db().prepare(
      `SELECT dum.*, e.employee_id AS emp_code, e.first_name || ' ' || e.last_name AS emp_name
         FROM device_user_mapping dum
         JOIN employees e ON e.id = dum.employee_id
        WHERE dum.device_id = ? AND dum.device_user_id = ?`
    ).get(deviceId, nextUserId) || null;

    const updated = buildDeviceUserDto(verifiedRaw, verifiedMapping);
    connectionManager.emitEvent('device:user-updated', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      previousDeviceUserId: String(existing.userId),
      user: updated,
    });
    return updated;
  });
}


async function deleteDeviceUser(deviceId, deviceUserId, { removeMapping = false } = {}) {
  return withDeviceMutation(deviceId, async () => {
    const { device, connector, users } = await getConnectorAndRawUsers(deviceId);
    const existing = findRawUser(users, deviceUserId);
    if (!existing) {
      const error = new Error('Device user not found.');
      error.statusCode = 404;
      throw error;
    }

    const mapping = db().prepare(
      'SELECT * FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?'
    ).get(deviceId, String(existing.userId)) || null;

    const uid = Number.parseInt(existing.uid, 10);
    if (!Number.isInteger(uid) || uid <= 0) throw new Error('Device returned an invalid internal UID.');
    await connector.deleteDeviceUser(uid);

    const verifyResult = await connector.getDeviceUsers();
    if (findRawUser(verifyResult?.data || [], deviceUserId)) {
      throw new Error('Device still reports the user after deletion.');
    }

    if (mapping) {
      if (removeMapping) {
        db().prepare('DELETE FROM device_user_mapping WHERE id = ?').run(mapping.id);
      } else {
        db().prepare(
          "UPDATE device_user_mapping SET sync_status = 'pending', updated_at = datetime('now') WHERE id = ?"
        ).run(mapping.id);
      }
    }

    connectionManager.emitEvent('device:user-deleted', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      deviceUserId: String(deviceUserId),
      mappingRetained: !!mapping && !removeMapping,
    });

    return {
      device_user_id: String(deviceUserId),
      deleted_from_device: true,
      mapping_retained: !!mapping && !removeMapping,
    };
  });
}


function findPhysicalUserOrThrow(users, deviceUserId) {
  const user = findRawUser(users, deviceUserId);
  if (!user) {
    const error = new Error('Device user not found.');
    error.statusCode = 404;
    throw error;
  }
  return user;
}

async function reconcileMappedAttendance(deviceId, deviceUserId) {
  try {
    return await reprocessUnmatchedEventsForDeviceUser(deviceId, deviceUserId);
  } catch (error) {
    // The employee/mapping is already committed at this point. Keep it and let
    // the next device sync retry the staged events instead of failing the
    // successful import/link operation.
    console.warn(
      `[DeviceUsers] Could not reconcile staged attendance for device=${deviceId} user=${deviceUserId}: ${error.message}`
    );
    return {
      retried: 0,
      imported: 0,
      errors: 1,
      error: error.message,
    };
  }
}

async function linkDeviceUserToEmployee(deviceId, deviceUserId, employeeId) {
  return withDeviceMutation(deviceId, async () => {
    const { device, users } = await getConnectorAndRawUsers(deviceId);
    const physical = findPhysicalUserOrThrow(users, deviceUserId);
    const employee = db().prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
    if (!employee) {
      const error = new Error('Employee not found.');
      error.statusCode = 404;
      throw error;
    }

    const byUser = db().prepare(
      'SELECT * FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?'
    ).get(deviceId, String(deviceUserId));
    if (byUser && Number(byUser.employee_id) !== Number(employeeId)) {
      const error = new Error('This device user is already linked to another AMS employee.');
      error.statusCode = 409;
      throw error;
    }

    const byEmployee = db().prepare(
      'SELECT * FROM device_user_mapping WHERE device_id = ? AND employee_id = ?'
    ).get(deviceId, employeeId);
    if (byEmployee && String(byEmployee.device_user_id) !== String(deviceUserId)) {
      const error = new Error('This AMS employee is already linked to a different user on this device.');
      error.statusCode = 409;
      throw error;
    }

    let mappingId = byUser?.id || byEmployee?.id || null;
    if (mappingId) {
      db().prepare(
        "UPDATE device_user_mapping SET employee_id = ?, device_user_id = ?, device_user_name = ?, sync_status = 'synced', updated_at = datetime('now') WHERE id = ?"
      ).run(employeeId, String(deviceUserId), String(physical.name || '').trim() || null, mappingId);
    } else {
      const result = db().prepare(
        "INSERT INTO device_user_mapping (device_id, employee_id, device_user_id, device_user_name, direction, sync_status) VALUES (?, ?, ?, ?, 0, 'synced')"
      ).run(deviceId, employeeId, String(deviceUserId), String(physical.name || '').trim() || null);
      mappingId = result.lastInsertRowid;
    }

    if (!employee.device_enroll_id) {
      db().prepare("UPDATE employees SET device_enroll_id = ?, updated_at = datetime('now') WHERE id = ?")
        .run(String(deviceUserId), employeeId);
    }
    if (!employee.device_display_name && physical.name) {
      db().prepare("UPDATE employees SET device_display_name = ?, updated_at = datetime('now') WHERE id = ?")
        .run(String(physical.name).slice(0, 24), employeeId);
    }

    connectionManager.emitEvent('device:user-mapped', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      deviceUserId: String(deviceUserId),
      employeeId: Number(employeeId),
    });

    const attendanceReconciliation = await reconcileMappedAttendance(deviceId, deviceUserId);
    const mapping = db().prepare(
      `SELECT dum.*, e.employee_id AS emp_code, e.first_name || ' ' || e.last_name AS emp_name
         FROM device_user_mapping dum
         JOIN employees e ON e.id = dum.employee_id
        WHERE dum.id = ?`
    ).get(mappingId);
    return { ...mapping, attendance_reconciliation: attendanceReconciliation };
  });
}

async function unlinkDeviceUser(deviceId, deviceUserId) {
  return withDeviceMutation(deviceId, async () => {
    const device = deviceRepository.findById(deviceId);
    if (!device) {
      const error = new Error('Device not found.');
      error.statusCode = 404;
      throw error;
    }
    const mapping = db().prepare(
      'SELECT * FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?'
    ).get(deviceId, String(deviceUserId));
    if (!mapping) {
      const error = new Error('Mapping not found.');
      error.statusCode = 404;
      throw error;
    }
    const cleaned = unlinkMappingRecord(db(), mapping);
    if (!cleaned.removed) throw new Error('Mapping changed before it could be removed.');
    connectionManager.emitEvent('device:user-unmapped', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      deviceUserId: String(deviceUserId),
      employeeId: Number(mapping.employee_id),
    });
    return {
      device_user_id: String(deviceUserId),
      employee_id: Number(mapping.employee_id),
      enrollment_cleared: cleaned.enrollment_cleared,
    };
  });
}

function nextGeneratedEmployeeCode() {
  const rows = db().prepare("SELECT employee_id FROM employees WHERE employee_id LIKE 'EMP%'").all();
  let next = 1;
  for (const row of rows) {
    const n = Number.parseInt(String(row.employee_id).replace(/^EMP/i, ''), 10);
    if (Number.isInteger(n) && n >= next) next = n + 1;
  }
  return `EMP${String(next).padStart(3, '0')}`;
}

async function importDeviceUserAsEmployee(deviceId, deviceUserId, payload = {}) {
  return withDeviceMutation(deviceId, async () => {
    const { device, users } = await getConnectorAndRawUsers(deviceId);
    const physical = findPhysicalUserOrThrow(users, deviceUserId);
    const existingMapping = db().prepare(
      'SELECT id FROM device_user_mapping WHERE device_id = ? AND device_user_id = ?'
    ).get(deviceId, String(deviceUserId));
    if (existingMapping) {
      const error = new Error('This device user is already linked to an AMS employee.');
      error.statusCode = 409;
      throw error;
    }

    const nameParts = String(physical.name || '').trim().split(/\s+/).filter(Boolean);
    const firstName = String(payload.first_name || nameParts.shift() || 'Device').trim();
    const lastName = String(payload.last_name || nameParts.join(' ') || 'User').trim();
    const employeeCode = String(payload.employee_id || nextGeneratedEmployeeCode()).trim();
    if (!employeeCode || !firstName || !lastName) {
      const error = new Error('Employee ID, first name, and last name are required.');
      error.statusCode = 400;
      throw error;
    }
    if (db().prepare('SELECT id FROM employees WHERE employee_id = ?').get(employeeCode)) {
      const error = new Error('Employee ID already exists.');
      error.statusCode = 409;
      throw error;
    }

    let employeeDbId = null;
    try {
      const result = db().prepare(
        `INSERT INTO employees
          (employee_id, first_name, last_name, device_enroll_id, device_display_name, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(employeeCode, firstName, lastName, String(deviceUserId), String(physical.name || '').slice(0, 24) || null);
      employeeDbId = result.lastInsertRowid;

      db().prepare(
        "INSERT INTO device_user_mapping (device_id, employee_id, device_user_id, device_user_name, direction, sync_status) VALUES (?, ?, ?, ?, 0, 'synced')"
      ).run(deviceId, employeeDbId, String(deviceUserId), String(physical.name || '').trim() || null);
    } catch (error) {
      if (employeeDbId) {
        try { db().prepare('DELETE FROM employees WHERE id = ?').run(employeeDbId); } catch (_) {}
      }
      throw error;
    }

    connectionManager.emitEvent('device:user-imported', {
      deviceId: Number(deviceId),
      deviceName: device.name,
      deviceUserId: String(deviceUserId),
      employeeId: Number(employeeDbId),
      employeeCode,
    });

    const attendanceReconciliation = await reconcileMappedAttendance(deviceId, deviceUserId);
    const employee = db().prepare('SELECT * FROM employees WHERE id = ?').get(employeeDbId);
    return { ...employee, attendance_reconciliation: attendanceReconciliation };
  });
}

async function getDeviceUsers(deviceId) {
  const device = deviceRepository.findById(deviceId);
  if (!device) throw new Error('Device not found');

  const connector = await connectionManager.ensureConnected(deviceId, device);
  const rawResult = await connector.getDeviceUsers();
  const rawUsers = rawResult?.data || [];
  const mappings = getMappingRows(deviceId);
  const mappingByUserId = new Map(mappings.map((mapping) => [String(mapping.device_user_id), mapping]));

  return rawUsers
    .map((rawUser) => {
      const id = String(rawUser.userId ?? rawUser.device_user_id ?? '');
      const mapping = mappingByUserId.get(id) || null;
      const dto = buildDeviceUserDto(rawUser, mapping);
      if (mapping) {
        const expectedName = String(mapping.device_user_name || mapping.employee_device_name || mapping.emp_name || '').trim();
        const actualName = String(dto.name || '').trim();
        if (expectedName && actualName && expectedName.localeCompare(actualName, undefined, { sensitivity: 'accent' }) !== 0) {
          dto.mapping_status = 'name_mismatch';
          dto.expected_device_name = expectedName;
        }
      }
      return dto;
    })
    .sort((a, b) => Number(a.device_user_id) - Number(b.device_user_id) || a.device_user_id.localeCompare(b.device_user_id));
}

async function getDeviceReconciliation(deviceId) {
  const users = await getDeviceUsers(deviceId);
  const mappings = getMappingRows(deviceId);
  const physicalIds = new Set(users.map((user) => String(user.device_user_id)));

  const missingOnDevice = mappings
    .filter((mapping) => !physicalIds.has(String(mapping.device_user_id)))
    .map((mapping) => ({
      device_user_id: String(mapping.device_user_id),
      uid: null,
      name: mapping.device_user_name || mapping.employee_device_name || mapping.emp_name || '',
      privilege: null,
      privilege_label: null,
      card_no: null,
      mapping: {
        id: mapping.id,
        employee_id: mapping.employee_id,
        employee_code: mapping.emp_code,
        employee_name: mapping.emp_name,
        device_user_name: mapping.device_user_name || null,
        sync_status: mapping.sync_status || 'pending',
      },
      mapping_status: 'ams_only',
    }));

  const combined = [...users, ...missingOnDevice];
  const summary = combined.reduce((acc, item) => {
    acc.total += 1;
    acc[item.mapping_status] = (acc[item.mapping_status] || 0) + 1;
    return acc;
  }, { total: 0, mapped: 0, device_only: 0, ams_only: 0, name_mismatch: 0 });

  return { users: combined, summary };
}


const { buildBulkPreview, selectBulkRows, applyBulkRows } = require('./deviceBulkImport');

async function bulkImportPreview(deviceId) {
  const users = await getDeviceUsers(deviceId);
  const employees = db().prepare(
    'SELECT employee_id, device_enroll_id FROM employees'
  ).all();
  return buildBulkPreview(deviceId, users, employees);
}

async function bulkImportUsers(deviceId, { preview_token, selected_user_ids } = {}) {
  return withDeviceMutation(deviceId, async () => {
    // Re-read both source terminal and destination immediately before commit:
    // a preview is not permission to import changed user identities.
    const plan = await bulkImportPreview(deviceId);
    const selected = selectBulkRows(plan, preview_token, selected_user_ids);
    if (!selected.length) return { created: 0, results: [] };
    const results = applyBulkRows(db(), deviceId, selected);

    // Newly created mappings can resolve *already staged* unmatched device
    // events. This reads only local evidence, never performs K40 commands.
    // Individual reconciliation errors must not undo successfully committed
    // employee and mapping rows; return diagnostics for operators instead.
    const attendance = { retried: 0, imported: 0, duplicate: 0, unmatched: 0, errors: 0 };
    for (const result of results) {
      const recovered = await reconcileMappedAttendance(deviceId, result.device_user_id);
      result.attendance_reconciliation = {
        retried: recovered.retried || 0,
        imported: recovered.imported || 0,
        duplicate: recovered.duplicate || 0,
        unmatched: recovered.unmatched || 0,
        errors: recovered.errors || 0,
        ...(recovered.error ? { warning: recovered.error } : {}),
      };
      for (const key of Object.keys(attendance)) {
        attendance[key] += result.attendance_reconciliation[key] || 0;
      }
    }
    connectionManager.emitEvent('device:users-bulk-imported', {
      deviceId: Number(deviceId), created: results.length, attendance,
    });
    return { success: true, device_id: Number(deviceId), created: results.length, attendance, results };
  });
}

module.exports = {
  getMappingRows,
  getDeviceUsers,
  getDeviceReconciliation,
  createDeviceUser,
  updateDeviceUser,
  deleteDeviceUser,
  linkDeviceUserToEmployee,
  unlinkDeviceUser,
  importDeviceUserAsEmployee,
  bulkImportPreview, bulkImportUsers,
};
