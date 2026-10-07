const DeviceConnector = require('./baseConnector');
const bridgeGateway = require('../bridgeGateway');

class BridgeAdapter extends DeviceConnector {
  constructor(config) {
    super(config);
    this._attendanceHandler = null;
  }

  _device() {
    return {
      id: this.config.id,
      name: this.config.name,
      ip_address: this.config.ip_address,
      port: this.config.port || 4370,
      model: this.config.model || 'ZKTeco',
    };
  }

  async _call(action, data = {}, timeoutMs = 15000) {
    return bridgeGateway.call(action, { device: this._device(), ...data }, { timeoutMs });
  }

  async connect() {
    const timeoutMs = (Number.parseInt(this.config.connection_timeout_seconds || '8', 10) || 8) * 1000 + 5000;
    const result = await this._call('connect', {}, timeoutMs);
    this.connected = true;
    return result;
  }

  async disconnect() {
    try {
      if (this.connected) await this._call('disconnect', {}, 8000);
    } finally {
      this.connected = false;
      if (this._attendanceHandler) {
        bridgeGateway.offAttendance(this.config.id, this._attendanceHandler);
        this._attendanceHandler = null;
      }
    }
  }

  async getStatus() {
    return {
      connected: this.connected && bridgeGateway.isOnline(),
      via_bridge: true,
      bridge_id: bridgeGateway.getBridgeId(),
      ip: this.config.ip_address,
      port: this.config.port || 4370,
    };
  }

  getSocket() {
    return null;
  }

  async ping() {
    await this._call('ping', {}, 10000);
    return true;
  }

  async getAttendanceSize() {
    return this._call('getAttendanceSize');
  }

  async getDeviceInfo() {
    return this._call('getDeviceInfo');
  }

  async pullAttendanceLogs() {
    return this._call('pullAttendanceLogs', {}, 60000);
  }

  async pullAttendanceLogsFresh() {
    return this._call('pullAttendanceLogsFresh', {}, 60000);
  }

  async startRealTimeLogs(onEvent) {
    if (this._attendanceHandler) {
      bridgeGateway.offAttendance(this.config.id, this._attendanceHandler);
    }
    this._attendanceHandler = onEvent;
    bridgeGateway.onAttendance(this.config.id, onEvent);
    try {
      await this._call('startRealTimeLogs', {}, 15000);
    } catch (error) {
      bridgeGateway.offAttendance(this.config.id, onEvent);
      this._attendanceHandler = null;
      throw error;
    }
  }

  stopRealTimeLogs() {
    if (this._attendanceHandler) {
      bridgeGateway.offAttendance(this.config.id, this._attendanceHandler);
      this._attendanceHandler = null;
    }
    this._call('stopRealTimeLogs', {}, 8000).catch(() => {});
  }

  async setDeviceUser(uid, userId, name, password, role = 0, cardNo = 0) {
    return this._call('setDeviceUser', { uid, userId, name, password, role, cardNo });
  }

  async deleteDeviceUser(uid) {
    return this._call('deleteDeviceUser', { uid });
  }

  async getDeviceUsers() {
    return this._call('getDeviceUsers', {}, 30000);
  }

  async restartDevice() {
    return this._call('restartDevice');
  }

  async clearAttendanceLog() {
    return this._call('clearAttendanceLog');
  }
}

module.exports = BridgeAdapter;
