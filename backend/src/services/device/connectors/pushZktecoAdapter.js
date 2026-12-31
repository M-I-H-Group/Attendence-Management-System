'use strict';

// Stands in for a socket connection when the terminal pushes to AMS itself.
// "Connected" means the terminal has called within the last two minutes.
const DeviceConnector = require('./baseConnector');

const push = () => require('../../push/admsService');

class PushZKTecoAdapter extends DeviceConnector {
  async connect() {
    if (!push().isOnline(this.config.id)) {
      throw new Error('The terminal has not contacted AMS in the last 2 minutes. Check its power, internet and Cloud Server Setting.');
    }
    this.connected = true;
    return { transport: 'push' };
  }

  async disconnect() { this.connected = false; }
  async getStatus() { return { connected: push().isOnline(this.config.id), transport: 'push' }; }
  getSocket() { return null; }

  async ping() {
    if (!push().isOnline(this.config.id)) throw new Error('The terminal stopped contacting AMS.');
    return true;
  }

  async getAttendanceSize() { return null; }
  async startRealTimeLogs() {}
  stopRealTimeLogs() {}

  // Punches are processed as they arrive. This returns only the ones still
  // waiting, so a manual pull retries them after people have been linked.
  async pullAttendanceLogs(onProgress) {
    const { getDb } = require('../../../config/database');
    const logs = getDb().prepare(
      "SELECT raw_payload FROM raw_device_events WHERE device_id = ? AND ingest_status IN ('unmatched', 'pending') ORDER BY normalized_check_time LIMIT 5000"
    ).all(this.config.id).map((row) => { try { return JSON.parse(row.raw_payload); } catch (_) { return null; } }).filter(Boolean);
    if (onProgress) onProgress({ fetched: logs.length, total: logs.length });
    return logs;
  }

  async pullAttendanceLogsFresh(onProgress) { return this.pullAttendanceLogs(onProgress); }

  async getDeviceUsers() {
    const row = push().rowForDevice(this.config.id);
    if (row) push().requestUsers(row.serial);
    return { data: push().listUsers(this.config.id) };
  }

  async getDeviceInfo() {
    const row = push().rowForDevice(this.config.id);
    const [version, users] = String(row?.info || '').split(',');
    return {
      transport: 'push',
      version: version || null,
      capacity: users ? { userCounts: Number(users) } : null,
      device_name: row?.serial || null,
      ip_address: this.config.ip_address,
      port: this.config.port || 4370,
      model: this.config.model || null,
    };
  }

  async setDeviceUser() {
    throw Object.assign(new Error('Editing users on the terminal is not available in push mode. Enrol them at the terminal.'), { statusCode: 503 });
  }
}

module.exports = PushZKTecoAdapter;
