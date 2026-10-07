const DeviceConnector = require('./baseConnector');
const ZKTecoDevice = require('../zkteco');

class ZKTecoAdapter extends DeviceConnector {
  constructor(config) {
    super(config);
    this._device = new ZKTecoDevice(config.ip_address, config.port || 4370);
  }

  async connect() {
    const timeout = parseInt(this.config.connection_timeout_seconds || '8', 10) * 1000;
    const info = await this._device.connect(timeout);
    this.connected = true;
    return info;
  }

  async disconnect() {
    await this._device.disconnect();
    this.connected = false;
  }

  async getStatus() {
    return this._device.getStatus();
  }

  getSocket() {
    return this._device.getSocket();
  }

  async ping() {
    if (!this.connected) throw new Error('Not connected');
    await this._device.ping();
    return true;
  }

  async getAttendanceSize() {
    return this._device.getAttendanceSize();
  }

  async pullAttendanceLogs(onProgress) {
    return this._device.pullAttendanceLogs(onProgress);
  }

  // Polls attendance logs on a dedicated, short-lived connection so it never competes
  // with the realtime stream that may be active on the persistent socket.
  async pullAttendanceLogsFresh(onProgress) {
    const device = new ZKTecoDevice(this.config.ip_address, this.config.port || 4370);
    await device.connect();
    try {
      return await device.pullAttendanceLogs(onProgress);
    } finally {
      try { await device.disconnect(); } catch (_) {}
    }
  }

  async startRealTimeLogs(onEvent) {
    await this._device.startRealTimeLogs(onEvent);
  }

  stopRealTimeLogs() {
    this._device.stopRealTimeLogs();
  }

  async setDeviceUser(uid, userId, name, password, role = 0, cardNo = 0) {
    if (!this.connected) throw new Error('Not connected');
    return this._device.zk.setUser(uid, userId, name, password, role, cardNo);
  }

  async deleteDeviceUser(userId) {
    if (!this.connected) throw new Error('Not connected');
    return this._device.zk.deleteUser(userId);
  }

  async getDeviceUsers() {
    if (!this.connected) throw new Error('Not connected');
    const result = await this._device.zk.getUsers();
    return result;
  }

  async restartDevice() {
    if (!this.connected) throw new Error('Not connected');
    return this._device.zk.restart();
  }

  async clearAttendanceLog() {
    if (!this.connected) throw new Error('Not connected');
    return this._device.zk.clearAttendanceLog();
  }
}

module.exports = ZKTecoAdapter;
