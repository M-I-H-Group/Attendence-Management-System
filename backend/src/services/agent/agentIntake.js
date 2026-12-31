'use strict';

const { getDb } = require('../../config/database');
const { getCachedSettings } = require('../settings');
const syncService = require('../device/syncService');
const { linkEmployees } = require('./linkEmployees');

async function receivePunches(deviceId, logs) {
  const device = getDb().prepare('SELECT * FROM device_configs WHERE id = ? AND is_active = 1').get(deviceId);
  if (!device) throw Object.assign(new Error('No active device with that ID. Add it on the Devices page.'), { status: 404 });

  return syncService.withDeviceLock(deviceId, async () => {
    const linked = await linkEmployees(deviceId);
    const { sync } = await syncService.processDeviceLogs(logs, device, getCachedSettings());
    // This device is fed by the agent, so the server must not try to dial it.
    getDb().prepare("UPDATE device_configs SET auto_sync_enabled = 0, last_sync_at = datetime('now') WHERE id = ?").run(deviceId);
    return { received: logs.length, linked, ...sync };
  });
}

/** Terminal users read by the office agent, so they can be imported on the Devices page. */
function receiveUsers(deviceId, users) {
  const device = getDb().prepare('SELECT id FROM device_configs WHERE id = ? AND is_active = 1').get(deviceId);
  if (!device) throw Object.assign(new Error('No active device with that ID. Add it on the Devices page.'), { status: 404 });
  const clean = users.filter((u) => /^\d{1,9}$/.test(String(u?.userId ?? ''))).map((u) => ({
    userId: String(u.userId), name: String(u.name || '').slice(0, 48), role: Number(u.role) || 0,
    cardno: u.cardno ? String(u.cardno).slice(0, 32) : null,
  }));
  return { saved: require('../push/admsService').saveUsers(device.id, clean) };
}

module.exports = { receivePunches, receiveUsers };
