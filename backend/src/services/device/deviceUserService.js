const { getDb } = require('../../config/database');
const deviceRepository = require('../../repositories/deviceRepository');
const connectionManager = require('./connectionManager');
const { buildDeviceUserDto } = require('./deviceUserContract');

function db() { return getDb(); }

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

module.exports = {
  getMappingRows,
  getDeviceUsers,
  getDeviceReconciliation,
};
