'use strict';

const { getDb } = require('../../config/database');
const { upsertMapping } = require('../device/deviceMapping');
const syncService = require('../device/syncService');

// The "Device enroll ID" typed on the Employees page links a person to punches.
// That page does not set a device, so with a single terminal a blank device
// means this one. Existing links are never changed, and an ID claimed by two
// people is skipped.
async function linkEmployees(deviceId) {
  const only = getDb().prepare('SELECT COUNT(*) AS n FROM device_configs WHERE is_active = 1').get().n === 1;
  const candidates = getDb().prepare(`
    SELECT e.id, CAST(e.device_enroll_id AS TEXT) AS enroll_id
      FROM employees e
     WHERE (e.device_id = ? OR (e.device_id IS NULL AND ? = 1)) AND e.device_enroll_id IS NOT NULL AND e.is_active = 1 AND e.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM device_user_mapping m WHERE m.device_id = ?
             AND (m.employee_id = e.id OR CAST(m.device_user_id AS TEXT) = CAST(e.device_enroll_id AS TEXT)))
  `).all(deviceId, only ? 1 : 0, deviceId);
  let linked = 0;
  for (const person of candidates) {
    if (!/^\d+$/.test(person.enroll_id)) continue;
    if (candidates.filter((other) => other.enroll_id === person.enroll_id).length > 1) continue;
    upsertMapping(deviceId, person.id, Number(person.enroll_id), null, 0);
    await syncService.reprocessUnmatchedEventsForDeviceUser(deviceId, person.enroll_id);
    linked += 1;
  }
  return linked;
}

module.exports = { linkEmployees };
