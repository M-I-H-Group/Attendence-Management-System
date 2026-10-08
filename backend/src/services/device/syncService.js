const { getDb, saveDatabase } = require('../../config/database');
function db() { return getDb(); }
const connectionManager = require('./connectionManager');
const deviceEventRepository = require('../../repositories/deviceEventRepository');
const { getCachedSettings, getTimezoneOffset } = require('../settings');
const { resyncPunchedEmployees } = require('../sandwichSync');

const deviceLocks = new Map();
let io = null;

function createMutex() {
  let locked = false;
  const queue = [];
  return {
    acquire() { return new Promise(resolve => { if (!locked) { locked = true; resolve(); return; } queue.push(resolve); }); },
    release() { if (queue.length > 0) { queue.shift()(); return; } locked = false; },
  };
}

function getDeviceLock(deviceId) {
  if (!deviceLocks.has(deviceId)) deviceLocks.set(deviceId, createMutex());
  return deviceLocks.get(deviceId);
}

async function withDeviceLock(deviceId, fn) {
  const lock = getDeviceLock(deviceId);
  await lock.acquire();
  try { return await fn(); } finally { lock.release(); }
}

function setSocketIO(socketIO) { io = socketIO; }

function emitEvent(event, data) {
  if (!io) return;
  io.to('company').emit(event, data);
}

function isKnownDeviceState(record) {
  const rawState = record?.inOutMode ?? record?.state;
  if (rawState === null || rawState === undefined || rawState === '') {
    return record?.checkType === 'check_in' || record?.checkType === 'check_out';
  }
  const numericState = Number(rawState);
  return Number.isInteger(numericState) && numericState >= 0 && numericState <= 5;
}

async function syncSingleRecord(record, deviceConfig, timezone) {
  const offsetMinutes = getTimezoneOffset(timezone || 'Asia/Kathmandu', record.checkTime);
  const pad = n => String(n).padStart(2, '0');
  const toSqliteDate = (dt) => {
    try {
      const d = new Date(dt);
      if (!isNaN(d.getTime())) {
        const localMs = d.getTime() + offsetMinutes * 60 * 1000;
        const nd = new Date(localMs);
        return nd.getUTCFullYear() + '-' + pad(nd.getUTCMonth() + 1) + '-' + pad(nd.getUTCDate()) + ' ' + pad(nd.getUTCHours()) + ':' + pad(nd.getUTCMinutes()) + ':' + pad(nd.getUTCSeconds());
      }
    } catch (_) {}
    return dt;
  };

  const sqliteDate = toSqliteDate(record.checkTime);
  const staged = deviceEventRepository.stage(record, deviceConfig, sqliteDate);

  if (!staged.is_new && ['imported', 'duplicate', 'unknown_state'].includes(staged.ingest_status)) {
    return null;
  }

  if (!isKnownDeviceState(record)) {
    deviceEventRepository.markStatus(staged.ingest_key, 'unknown_state', {
      errorMessage: `Unsupported ZKTeco punch state: ${record?.inOutMode ?? record?.state ?? 'unknown'}`,
    });
    return null;
  }

  const mappedEmp = deviceConfig?.id
    ? db().prepare(
        `SELECT e.id, e.first_name, e.last_name, e.employee_id, e.device_enroll_id
           FROM device_user_mapping dum
           JOIN employees e ON e.id = dum.employee_id
          WHERE dum.device_id = ?
            AND CAST(dum.device_user_id AS TEXT) = ?
            AND e.is_active = 1
            AND e.archived_at IS NULL
          LIMIT 1`
      ).get(deviceConfig.id, String(record.enrollId))
    : null;

  const emp = mappedEmp || db().prepare(
    `SELECT id, first_name, last_name, employee_id, device_enroll_id
       FROM employees
      WHERE archived_at IS NULL
        AND is_active = 1
        AND (device_enroll_id = ? OR employee_id = ?)
      LIMIT 1`
  ).get(record.enrollId, record.enrollId);

  if (!emp) {
    deviceEventRepository.markStatus(staged.ingest_key, 'unmatched', {
      errorMessage: `No active employee mapping for enroll ID ${record.enrollId}`,
    });
    return null;
  }

  const incomingType = record.checkType;
  const incomingOvertime = record.isOvertime ? 1 : 0;

  const dup = db().prepare(
    'SELECT id FROM attendance_records WHERE employee_id = ? AND check_time = ? AND check_type = ? AND is_overtime = ? LIMIT 1'
  ).get(emp.id, sqliteDate, incomingType, incomingOvertime);
  if (dup) {
    deviceEventRepository.markStatus(staged.ingest_key, 'duplicate', {
      employeeId: emp.id,
      attendanceRecordId: dup.id,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });
    return null;
  }

  const cooldownMin = 1;
  const checkTimestamp = new Date(sqliteDate).getTime();
  const windowStart = Number.isFinite(checkTimestamp)
    ? new Date(checkTimestamp - cooldownMin * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
    : sqliteDate;
  const nearDup = db().prepare(
    'SELECT id FROM attendance_records WHERE employee_id = ? AND check_time >= ? AND check_time <= ? AND check_type = ? LIMIT 1'
  ).get(emp.id, windowStart, sqliteDate, incomingType);
  if (nearDup) {
    deviceEventRepository.markStatus(staged.ingest_key, 'duplicate', {
      employeeId: emp.id,
      attendanceRecordId: nearDup.id,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });
    return null;
  }

  const empName = `${emp.first_name} ${emp.last_name}`;
  const otLabel = incomingOvertime ? ' (overtime)' : '';

  try {
    const checkType = incomingType === 'check_in' ? 'check_in' : 'check_out';
    const insertResult = db().prepare(
      'INSERT INTO attendance_records (employee_id, check_time, check_type, is_overtime, device_ip, device_sn, ingest_key, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      emp.id,
      sqliteDate,
      checkType,
      incomingOvertime,
      deviceConfig.ip_address || null,
      deviceConfig.id ? String(deviceConfig.id) : null,
      staged.ingest_key,
      'device'
    );

    deviceEventRepository.markStatus(staged.ingest_key, 'imported', {
      employeeId: emp.id,
      attendanceRecordId: insertResult.lastInsertRowid,
      checkType,
      isOvertime: incomingOvertime,
    });

    return {
      employee_name: empName,
      employee_code: emp.employee_id,
      employee_id: emp.id,
      check_time: sqliteDate,
      check_type: checkType,
      is_overtime: incomingOvertime,
      device_name: deviceConfig.name,
      device_ip: deviceConfig.ip_address,
      id: emp.id,
      message: `Recorded ${checkType}${otLabel} for ${empName}`,
    };
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      const existing = db().prepare('SELECT id FROM attendance_records WHERE ingest_key = ? LIMIT 1').get(staged.ingest_key);
      if (existing) {
        deviceEventRepository.markStatus(staged.ingest_key, 'imported', {
          employeeId: emp.id,
          attendanceRecordId: existing.id,
          checkType: incomingType,
          isOvertime: incomingOvertime,
        });
        return null;
      }
    }

    deviceEventRepository.markStatus(staged.ingest_key, 'error', {
      employeeId: emp.id,
      errorMessage: err.message,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });
    console.error(`[SyncService] Failed to insert attendance for ${empName}:`, err.message);
    return null;
  }
}

async function pullLogsFromDevice(deviceId) {
  const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (!deviceConfig) return { success: false, error: 'Device not found' };

  const settings = getCachedSettings();
  const timezone = settings.timezone || 'Asia/Kathmandu';
  const connector = await connectionManager.ensureConnected(deviceId, deviceConfig);

  const logs = await connector.pullAttendanceLogsFresh();
  let imported = 0;
  const importedRecords = [];

  for (const log of logs) {
    const result = await syncSingleRecord(log, deviceConfig, timezone);
    if (result) { imported++; importedRecords.push(result); emitEvent('attendance:new', { record: result, deviceInfo: { id: deviceId, name: deviceConfig.name, ip: deviceConfig.ip_address } }); }
  }

  if (importedRecords.length > 0) {
    try { await resyncPunchedEmployees(importedRecords); } catch (err) { console.error(`[SyncService] Sandwich resync failed:`, err.message); }
  }

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  db().prepare('UPDATE device_configs SET last_sync_at = ? WHERE id = ?').run(now, deviceId);
  saveDatabase();

  return { success: true, totalRecords: logs.length, importedRecords: imported, records: importedRecords };
}

async function syncLogsToDatabase(deviceId) {
  return pullLogsFromDevice(deviceId);
}

async function importAttendanceFromDevice(deviceId, { startDate, endDate } = {}) {
  return pullLogsFromDevice(deviceId);
}

const autoSyncIntervals = new Map();
const syncStateMap = new Map();


async function processRealtimeRecord(deviceId, deviceConfig, record) {
  return withDeviceLock(deviceId, async () => {
    const settings = getCachedSettings();
    const timezone = settings.timezone || 'Asia/Kathmandu';
    const result = await syncSingleRecord(record, deviceConfig, timezone);
    saveDatabase();
    if (!result) return null;

    emitEvent('attendance:new', {
      record: result,
      deviceInfo: { id: deviceId, name: deviceConfig.name, ip: deviceConfig.ip_address },
    });

    try {
      await resyncPunchedEmployees([result]);
    } catch (error) {
      console.error(`[SyncService] Realtime sandwich resync failed device=${deviceId}:`, error.message);
    }

    const state = syncStateMap.get(deviceId);
    if (state) {
      state.lastSyncAt = new Date();
      state.lastSyncCount = 1;
    }
    return result;
  });
}

async function ensureRealtimeStream(deviceId, deviceConfig, connector, syncState) {
  if (syncState.realtimeConnector === connector || syncState.realtimeStarting) return;
  syncState.realtimeStarting = true;

  try {
    await connector.startRealTimeLogs((record) => {
      processRealtimeRecord(deviceId, deviceConfig, record).catch((error) => {
        console.error(`[SyncService] Realtime record failed device=${deviceId}:`, error.message);
      });
    });

    syncState.realtime = true;
    syncState.realtimeConnector = connector;
    syncState.status = 'realtime';
    connectionManager.setStreaming(deviceId, true);
    emitEvent('device:status', {
      deviceId,
      deviceName: deviceConfig.name,
      status: 'realtime',
      lastSyncAt: syncState.lastSyncAt,
    });
    console.info(`[SyncService] Realtime stream active device=${deviceId}`);
  } catch (error) {
    syncState.realtime = false;
    syncState.realtimeConnector = null;
    if (syncState.status !== 'syncing') syncState.status = 'idle';
    connectionManager.setStreaming(deviceId, false);
    console.warn(`[SyncService] Realtime unavailable device=${deviceId}; polling fallback remains active: ${error.message}`);
  } finally {
    syncState.realtimeStarting = false;
  }
}


async function startAutoSync(deviceId) {
  if (autoSyncIntervals.has(deviceId)) return;
  const settings = getCachedSettings();
  const intervalMs = (parseInt(settings.sync_interval_seconds || '10', 10) || 10) * 1000;

  const syncState = {
    lastSyncAt: null,
    lastSyncCount: 0,
    status: 'idle',
    lastPollTime: null,
    realtime: false,
    realtimeStarting: false,
    realtimeConnector: null,
  };
  syncStateMap.set(deviceId, syncState);

  const doSync = async () => {
    if (syncState.status === 'syncing' || connectionManager.shuttingDown) return;
    try {
      const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
      if (!deviceConfig) { stopAutoSync(deviceId); return; }

      let connector;
      try {
        connector = await connectionManager.ensureConnected(deviceId, deviceConfig);
      } catch {
        syncState.realtime = false;
        syncState.realtimeConnector = null;
        syncState.status = 'error';
        return;
      }

      if (syncState.realtimeConnector !== connector) {
        await ensureRealtimeStream(deviceId, deviceConfig, connector, syncState);
      }

      syncState.status = 'syncing';
      emitEvent('device:status', { deviceId, deviceName: deviceConfig.name, status: 'syncing', lastSyncAt: syncState.lastSyncAt });

      const logs = await connector.pullAttendanceLogsFresh();
      let imported = 0;
      const importedRecords = [];
      const settings2 = getCachedSettings();
      const timezone = settings2.timezone || 'Asia/Kathmandu';

      for (const log of logs) {
        const result = await syncSingleRecord(log, deviceConfig, timezone);
        if (result) { imported++; importedRecords.push(result); emitEvent('attendance:new', { record: result, deviceInfo: { id: deviceId, name: deviceConfig.name, ip: deviceConfig.ip_address } }); }
      }

      if (importedRecords.length > 0) {
        try { await resyncPunchedEmployees(importedRecords); } catch (err) { console.error(`[SyncService] Sandwich resync failed device=${deviceId}:`, err.message); }
      }

      const now = new Date();
      syncState.lastSyncAt = now;
      syncState.lastSyncCount = imported;
      syncState.lastPollTime = now;
      db().prepare('UPDATE device_configs SET last_sync_at = ? WHERE id = ?').run(now.toISOString().slice(0, 19).replace('T', ' '), deviceId).catch?.(() => {});
      saveDatabase();

      if (imported > 0) emitEvent('device:synced', { deviceId, deviceName: deviceConfig.name, importedRecords: imported, lastSyncAt: now });

      syncState.status = syncState.realtime ? 'realtime' : 'idle';
    } catch (err) {
      syncState.status = syncState.realtime ? 'realtime' : 'error';
      console.error(`[SyncService] Auto-sync device=${deviceId} failed:`, err.message);
    }
  };

  autoSyncIntervals.set(deviceId, setInterval(doSync, intervalMs));

  const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (deviceConfig) {
    try {
      const connector = await connectionManager.ensureConnected(deviceId, deviceConfig);
      await ensureRealtimeStream(deviceId, deviceConfig, connector, syncState);
    } catch (error) {
      console.warn(`[SyncService] Initial realtime setup skipped device=${deviceId}: ${error.message}`);
    }
  }

  doSync();
}

function stopAutoSync(deviceId) {
  const interval = autoSyncIntervals.get(deviceId);
  if (interval) { clearInterval(interval); autoSyncIntervals.delete(deviceId); }

  const entry = connectionManager.get(deviceId);
  if (entry?.connector?.stopRealTimeLogs) {
    try { entry.connector.stopRealTimeLogs(); } catch (_) {}
  }
  connectionManager.setStreaming(deviceId, false);
  syncStateMap.delete(deviceId);
}

function getAutoSyncStatus(deviceId) {
  const syncState = syncStateMap.get(deviceId);
  if (!syncState) return { active: false, deviceId, status: 'inactive', lastSyncAt: null, lastSyncCount: 0, lastPollTime: null };
  const settings = getCachedSettings();
  const intervalMs = (parseInt(settings.sync_interval_seconds || '10', 10) || 10) * 1000;
  return {
    active: true,
    deviceId,
    intervalMs,
    status: syncState.status,
    realtime: !!syncState.realtime,
    lastSyncAt: syncState.lastSyncAt,
    lastSyncCount: syncState.lastSyncCount,
    lastPollTime: syncState.lastPollTime,
  };
}

async function restartAutoSync(deviceId) { stopAutoSync(deviceId); await startAutoSync(deviceId); }

async function shutdown() {
  for (const [deviceId] of autoSyncIntervals) stopAutoSync(deviceId);
}

module.exports = {
  setSocketIO, emitEvent, pullLogsFromDevice, syncLogsToDatabase,
  importAttendanceFromDevice, startAutoSync, stopAutoSync,
  getAutoSyncStatus, restartAutoSync, shutdown,
};
