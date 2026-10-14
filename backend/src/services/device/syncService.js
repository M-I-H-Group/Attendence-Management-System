const { getDb, saveDatabase } = require('../../config/database');
function db() { return getDb(); }
const connectionManager = require('./connectionManager');
const deviceEventRepository = require('../../repositories/deviceEventRepository');
const attendanceRepository = require('../../repositories/attendanceRepository');
const { getCachedSettings, getTimezoneOffset, getDuplicatePunchGapMs } = require('../settings');
const { buildAttendanceEventDto } = require('../attendanceEventDto');
const { resyncPunchedEmployees } = require('../sandwichSync');
const { validateDevicePunchType } = require('./punchState');

const deviceLocks = new Map();
const eventListeners = new Set();
const operationStateMap = new Map();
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

function operationSnapshot(deviceId) {
  const current = operationStateMap.get(deviceId);
  if (!current) return {
    active: false,
    deviceId,
    type: null,
    stage: null,
    startedAt: null,
    fetched: 0,
    total: null,
    processed: 0,
    message: null,
  };
  return { ...current };
}

function publishOperation(deviceId, patch = {}) {
  const previous = operationStateMap.get(deviceId) || {
    active: true,
    deviceId,
    type: 'device-operation',
    stage: 'starting',
    startedAt: new Date().toISOString(),
    fetched: 0,
    total: null,
    processed: 0,
    message: null,
  };
  const next = {
    ...previous,
    ...patch,
    active: patch.active === undefined ? true : !!patch.active,
    deviceId,
  };
  if (!next.startedAt) next.startedAt = new Date().toISOString();

  if (next.active) operationStateMap.set(deviceId, next);
  else operationStateMap.delete(deviceId);

  emitEvent('device:operation', next);
  return next;
}

function finishOperation(deviceId, patch = {}) {
  const current = operationStateMap.get(deviceId) || { deviceId };
  const finalState = {
    ...current,
    ...patch,
    active: false,
    deviceId,
    finishedAt: new Date().toISOString(),
  };
  operationStateMap.delete(deviceId);
  emitEvent('device:operation', finalState);
  return finalState;
}

function getDeviceOperationStatus(deviceId) {
  return operationSnapshot(deviceId);
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function setSocketIO(socketIO) { io = socketIO; }

function emitEvent(event, data) {
  if (io) io.to('company').emit(event, data);
  for (const listener of eventListeners) {
    try { listener(event, data); } catch (error) {
      console.error('[SyncService] Event listener failed:', error.message);
    }
  }
}

function subscribeEvents(listener) {
  if (typeof listener !== 'function') throw new Error('Sync event listener must be a function.');
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

function deviceInfoPayload(deviceConfig) {
  return {
    id: deviceConfig.id,
    name: deviceConfig.name,
    ip: deviceConfig.ip_address,
    model: deviceConfig.model || null,
  };
}

function employeeForDeviceLog(outcome) {
  if (outcome?.employee) return outcome.employee;
  const dto = outcome?.record;
  if (!dto) return null;
  return {
    id: dto.employee_id,
    employee_id: dto.emp_code,
    first_name: dto.emp_name,
    last_name: '',
  };
}

function buildDeviceLogRecord(raw, normalizedCheckTime, outcome = {}) {
  const employee = employeeForDeviceLog(outcome);
  const employeeName = employee
    ? String(`${employee.first_name || ''} ${employee.last_name || ''}`).trim()
    : null;

  return {
    ...raw,
    enrollId: raw?.enrollId != null ? String(raw.enrollId) : '',
    checkTime: raw?.checkTime,
    normalizedCheckTime,
    checkType: raw?.checkType || null,
    isOvertime: !!raw?.isOvertime,
    employeeId: employee?.id ?? null,
    employeeCode: employee?.employee_id ?? outcome?.record?.emp_code ?? null,
    employeeName: employeeName || outcome?.record?.emp_name || null,
    ingestStatus: outcome.status || 'pending',
    ingestKey: outcome.ingestKey || null,
    attendanceRecordId: outcome.record?.id ?? outcome.attendanceRecordId ?? null,
    diagnostic: outcome.error || null,
  };
}

function buildEmployeeSummary(records) {
  const grouped = new Map();
  for (const record of records) {
    const enrollId = String(record.enrollId || '');
    if (!grouped.has(enrollId)) {
      grouped.set(enrollId, {
        enrollId,
        employeeName: record.employeeName || null,
        employeeCode: record.employeeCode || null,
        total: 0,
        checkIns: 0,
        checkOuts: 0,
        unknownStates: 0,
        uniqueDays: 0,
        firstDate: null,
        lastDate: null,
        _days: new Set(),
      });
    }
    const row = grouped.get(enrollId);
    row.total += 1;
    if (record.checkType === 'check_in') row.checkIns += 1;
    else if (record.checkType === 'check_out') row.checkOuts += 1;
    else row.unknownStates += 1;

    const date = String(record.normalizedCheckTime || record.checkTime || '').slice(0, 10);
    if (date) {
      row._days.add(date);
      if (!row.firstDate || date < row.firstDate) row.firstDate = date;
      if (!row.lastDate || date > row.lastDate) row.lastDate = date;
    }
    if (!row.employeeName && record.employeeName) row.employeeName = record.employeeName;
    if (!row.employeeCode && record.employeeCode) row.employeeCode = record.employeeCode;
  }

  return Array.from(grouped.values())
    .map((row) => {
      const result = { ...row, uniqueDays: row._days.size };
      delete result._days;
      return result;
    })
    .sort((a, b) => String(a.enrollId).localeCompare(String(b.enrollId), undefined, { numeric: true }));
}

function buildLogSummary(records) {
  return {
    totalRecords: records.length,
    totalEmployees: new Set(records.map((record) => String(record.enrollId || ''))).size,
    totalCheckIns: records.filter((record) => record.checkType === 'check_in').length,
    totalCheckOuts: records.filter((record) => record.checkType === 'check_out').length,
    totalUnknownStates: records.filter((record) => !record.checkType).length,
  };
}

function syncSingleRecord(record, deviceConfig, timezone, settings = getCachedSettings()) {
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
  const baseOutcome = {
    ingestKey: staged.ingest_key,
    normalizedCheckTime: sqliteDate,
  };

  if (!staged.is_new && staged.ingest_status === 'imported') {
    const existing = staged.attendance_record_id
      ? attendanceRepository.findById(staged.attendance_record_id)
      : null;
    const dto = existing ? buildAttendanceEventDto(existing, deviceInfoPayload(deviceConfig)) : null;
    return { ...baseOutcome, status: 'duplicate', record: dto, attendanceRecordId: staged.attendance_record_id || null };
  }
  if (!staged.is_new && staged.ingest_status === 'duplicate') {
    return { ...baseOutcome, status: 'duplicate', attendanceRecordId: staged.attendance_record_id || null };
  }
  if (!staged.is_new && staged.ingest_status === 'unknown_state') {
    return { ...baseOutcome, status: 'unknown_state', error: staged.error_message || null };
  }

  const punchType = validateDevicePunchType(record);
  if (!punchType.valid) {
    const mismatch = punchType.hasRawState && punchType.expectedType &&
      ['check_in', 'check_out'].includes(record?.checkType);
    const status = mismatch ? 'error' : 'unknown_state';
    const message = mismatch
      ? `K40 status conflict: raw state ${punchType.rawState} means ${punchType.expectedType} (overtime=${punchType.expectedOvertime}), but the imported punch was ${punchType.actualType} (overtime=${punchType.actualOvertime}). No attendance was created from this inconsistent record.`
      : `Unsupported ZKTeco punch state: ${record?.inOutMode ?? record?.state ?? 'unknown'}`;
    deviceEventRepository.markStatus(staged.ingest_key, status, { errorMessage: message });
    return { ...baseOutcome, status, error: message };
  }

  // Device punches are resolved only through the per-device mapping table.
  // A global enroll-ID fallback is intentionally avoided because the same
  // enroll ID can represent different people on different terminals.
  const emp = deviceConfig?.id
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

  if (!emp) {
    const message = `No active device mapping for enroll ID ${record.enrollId}`;
    deviceEventRepository.markStatus(staged.ingest_key, 'unmatched', { errorMessage: message });
    return { ...baseOutcome, status: 'unmatched', error: message };
  }

  const incomingType = record.checkType;
  const incomingOvertime = record.isOvertime ? 1 : 0;

  const exact = db().prepare(
    'SELECT id FROM attendance_records WHERE employee_id = ? AND check_time = ? AND check_type = ? AND is_overtime = ? LIMIT 1'
  ).get(emp.id, sqliteDate, incomingType, incomingOvertime);
  if (exact) {
    deviceEventRepository.markStatus(staged.ingest_key, 'duplicate', {
      employeeId: emp.id,
      attendanceRecordId: exact.id,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });
    return { ...baseOutcome, status: 'duplicate', employee: emp, attendanceRecordId: exact.id };
  }

  const duplicateGapMs = getDuplicatePunchGapMs(settings);
  if (duplicateGapMs > 0) {
    const checkTimestamp = new Date(sqliteDate).getTime();
    if (!Number.isFinite(checkTimestamp)) {
      console.warn(`[SyncService] Invalid timestamp "${sqliteDate}" for record ${staged.ingest_key} — near-duplicate check skipped`);
    }
    const windowStart = Number.isFinite(checkTimestamp)
      ? new Date(checkTimestamp - duplicateGapMs).toISOString().slice(0, 19).replace('T', ' ')
      : null;
    const nearDuplicate = windowStart ? db().prepare(
      'SELECT id FROM attendance_records WHERE employee_id = ? AND check_time >= ? AND check_time <= ? AND check_type = ? LIMIT 1'
    ).get(emp.id, windowStart, sqliteDate, incomingType) : null;
    if (nearDuplicate) {
      deviceEventRepository.markStatus(staged.ingest_key, 'duplicate', {
        employeeId: emp.id,
        attendanceRecordId: nearDuplicate.id,
        checkType: incomingType,
        isOvertime: incomingOvertime,
      });
      return { ...baseOutcome, status: 'duplicate', employee: emp, attendanceRecordId: nearDuplicate.id };
    }
  }

  try {
    const deviceSerial = record.deviceSerial || record.serialNumber || null;
    const insertResult = db().prepare(
      `INSERT INTO attendance_records (
        employee_id, check_time, check_type, is_overtime,
        device_id, device_ip, device_model, device_serial, device_sn,
        ingest_key, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'device')`
    ).run(
      emp.id,
      sqliteDate,
      incomingType,
      incomingOvertime,
      deviceConfig.id || null,
      deviceConfig.ip_address || null,
      deviceConfig.model || null,
      deviceSerial,
      deviceSerial,
      staged.ingest_key
    );

    deviceEventRepository.markStatus(staged.ingest_key, 'imported', {
      employeeId: emp.id,
      attendanceRecordId: insertResult.lastInsertRowid,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });

    const stored = attendanceRepository.findById(insertResult.lastInsertRowid);
    return {
      ...baseOutcome,
      status: 'imported',
      employee: emp,
      record: buildAttendanceEventDto(stored, deviceInfoPayload(deviceConfig)),
      attendanceRecordId: insertResult.lastInsertRowid,
    };
  } catch (error) {
    if (String(error.message || '').includes('UNIQUE')) {
      const existing = db().prepare('SELECT id FROM attendance_records WHERE ingest_key = ? LIMIT 1').get(staged.ingest_key);
      if (existing) {
        deviceEventRepository.markStatus(staged.ingest_key, 'imported', {
          employeeId: emp.id,
          attendanceRecordId: existing.id,
          checkType: incomingType,
          isOvertime: incomingOvertime,
        });
        return { ...baseOutcome, status: 'duplicate', employee: emp, attendanceRecordId: existing.id };
      }
    }

    deviceEventRepository.markStatus(staged.ingest_key, 'error', {
      employeeId: emp.id,
      errorMessage: error.message,
      checkType: incomingType,
      isOvertime: incomingOvertime,
    });
    console.error(`[SyncService] Failed to insert attendance for ${emp.first_name} ${emp.last_name}:`, error.message);
    return { ...baseOutcome, status: 'error', employee: emp, error: error.message };
  }
}

async function processDeviceLogs(logs, deviceConfig, settings, {
  emitAttendance = true,
  onProgress = null,
  atomicChunkSize = 0,
  // Only for isolated transaction-failure tests; never configurable by HTTP.
  testFailAtIndex = null,
} = {}) {
  const timezone = settings.timezone || 'Asia/Kathmandu';
  const sync = {
    fetched: logs.length,
    imported: 0,
    duplicate: 0,
    skipped: 0,
    unmatched: 0,
    unknown_state: 0,
    errors: 0,
  };
  const importedRecords = [];
  const records = [];

  function consume(log, outcome) {
    if (outcome.status === 'imported') {
      sync.imported += 1;
      importedRecords.push(outcome.record);
      if (emitAttendance) {
        emitEvent('attendance:new', {
          record: outcome.record,
          deviceInfo: deviceInfoPayload(deviceConfig),
        });
      }
    } else if (outcome.status === 'duplicate') {
      sync.duplicate += 1;
      sync.skipped += 1;
    } else if (outcome.status === 'unmatched') {
      sync.unmatched += 1;
    } else if (outcome.status === 'unknown_state') {
      sync.unknown_state += 1;
    } else if (outcome.status === 'error') {
      sync.errors += 1;
    }
    records.push(buildDeviceLogRecord(log, outcome.normalizedCheckTime, outcome));
    const processedCount = records.length;
    if (typeof onProgress === 'function' && (
      processedCount === logs.length || processedCount === 1 || processedCount % 50 === 0
    )) {
      onProgress({ processed: processedCount, total: logs.length, sync: { ...sync } });
    }
  }

  if (atomicChunkSize !== 0) {
    if (!Number.isSafeInteger(atomicChunkSize) || atomicChunkSize < 1 || atomicChunkSize > 100) {
      throw new Error('Offline device-data transaction chunk size must be 1–100.');
    }
    // The synchronous work in each small SQLite transaction has no await:
    // other requests cannot interleave writes into this transaction. Only
    // successfully committed results are published to listeners.
    for (let start = 0; start < logs.length; start += atomicChunkSize) {
      const staged = [];
      db().exec('BEGIN');
      try {
        for (let i = start; i < Math.min(logs.length, start + atomicChunkSize); i += 1) {
          const outcome = syncSingleRecord(logs[i], deviceConfig, timezone, settings);
          if (outcome.status === 'error') {
            throw new Error('Device-data import batch failed; no events from this batch were committed.');
          }
          staged.push([logs[i], outcome]);
          if (process.env.NODE_ENV === 'test' && testFailAtIndex === i) {
            throw new Error('Injected device-data batch failure');
          }
        }
        db().exec('COMMIT');
      } catch (error) {
        try { db().exec('ROLLBACK'); } catch (_) {}
        error.committedDeviceImportBatches = Math.floor(start / atomicChunkSize);
        throw error;
      }
      // Do not emit attendance events or advance counters for rolled-back
      // batches. Progress is emitted after commit only.
      for (const [log, outcome] of staged) consume(log, outcome);
      await yieldToEventLoop();
    }
  } else {
    // Existing live/realtime device processing retains its event loop and
    // per-record diagnostics. Offline import opts into chunk transactions.
    for (const log of logs) {
      const outcome = syncSingleRecord(log, deviceConfig, timezone, settings);
      consume(log, outcome);
      if (records.length % 50 === 0) await yieldToEventLoop();
    }
  }

  return {
    records, importedRecords, summary: buildLogSummary(records),
    employeeSummary: buildEmployeeSummary(records), sync,
  };
}

async function reprocessUnmatchedEventsForDeviceUser(deviceId, deviceUserId, {
  settings = getCachedSettings(),
  timezone = null,
} = {}) {
  const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (!deviceConfig) throw Object.assign(new Error('Device not found'), { statusCode: 404 });

  const staged = deviceEventRepository.listUnmatchedForDeviceUser(deviceId, deviceUserId);
  const logs = [];
  let invalidPayloads = 0;

  for (const event of staged) {
    try {
      const payload = JSON.parse(String(event.raw_payload || ''));
      if (!payload || typeof payload !== 'object') throw new Error('Invalid staged payload');
      logs.push(payload);
    } catch (error) {
      invalidPayloads += 1;
      deviceEventRepository.markStatus(event.ingest_key, 'error', {
        errorMessage: 'Stored device event could not be read for reconciliation.',
      });
    }
  }

  if (logs.length === 0) {
    return {
      retried: staged.length,
      imported: 0,
      duplicate: 0,
      unmatched: 0,
      invalid: invalidPayloads,
      errors: invalidPayloads,
    };
  }

  const effectiveSettings = {
    ...(settings || {}),
    timezone: timezone || settings?.timezone || 'Asia/Kathmandu',
  };
  const processed = await processDeviceLogs(logs, deviceConfig, effectiveSettings);
  if (processed.importedRecords.length > 0) {
    try {
      await resyncPunchedEmployees(processed.importedRecords);
    } catch (error) {
      console.error(`[SyncService] Reconciled attendance sandwich sync failed device=${deviceId}:`, error.message);
    }
  }

  return {
    retried: staged.length,
    ...processed.sync,
    invalid: invalidPayloads,
    errors: processed.sync.errors + invalidPayloads,
    timezone: effectiveSettings.timezone,
  };
}

async function pullLogsFromDevice(deviceId) {
  const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (!deviceConfig) return { success: false, error: 'Device not found' };
  if (Number(deviceConfig.is_active) !== 1) {
    const error = new Error('Device is deactivated. Reactivate it before pulling logs.');
    error.code = 'DEVICE_INACTIVE';
    throw error;
  }

  const requestStartedAt = Date.now();
  publishOperation(deviceId, {
    type: 'pull-logs',
    stage: 'queued',
    message: 'Waiting for the device to become available...',
    startedAt: new Date().toISOString(),
    fetched: 0,
    total: null,
    processed: 0,
  });

  return withDeviceLock(deviceId, async () => {
    const lockAcquiredAt = Date.now();
    const timings = {
      queued_ms: lockAcquiredAt - requestStartedAt,
      prepare_ms: 0,
      read_ms: 0,
      process_ms: 0,
      restore_ms: 0,
      total_ms: 0,
    };

    const settings = getCachedSettings();
    const stateBeforePull = syncStateMap.get(deviceId);
    const realtimeWasActive = !!stateBeforePull?.realtime;
    const statusBeforePull = connectionManager.getStatus(deviceId);
    const wasConnected = !!statusBeforePull?.online;
    const shouldRestoreAuto =
      Number(deviceConfig.auto_sync_enabled) === 1 &&
      Number(deviceConfig.is_active) === 1;

    let logs = [];
    let pullError = null;
    let restoreError = null;
    let responsePayload = null;

    try {
      const prepareStartedAt = Date.now();
      publishOperation(deviceId, {
        stage: 'preparing',
        message: 'Preparing an exclusive K40 session...',
      });

      // A K40 is most reliable when a full-history download is the only
      // terminal command session. Stop realtime/heartbeat traffic first.
      if (stateBeforePull) stopAutoSync(deviceId);
      if (wasConnected) {
        await connectionManager.disconnect(deviceId).catch((error) => {
          console.warn(`[SyncService] Pull preparation disconnect failed device=${deviceId}: ${error.message}`);
        });
      }
      timings.prepare_ms = Date.now() - prepareStartedAt;

      const readStartedAt = Date.now();
      publishOperation(deviceId, {
        stage: 'reading',
        message: 'Reading attendance logs from the device...',
        fetched: 0,
        total: null,
      });

      // Use a fresh short-lived command connector. Never reuse the managed
      // realtime connector after it has been disconnected/removed.
      const { createConnector } = require('./connectors/registry');
      const commandConnector = createConnector(deviceConfig);
      logs = await commandConnector.pullAttendanceLogsFresh((progress = {}) => {
        publishOperation(deviceId, {
          stage: 'reading',
          message: 'Reading attendance logs from the device...',
          fetched: Number(progress.fetched || 0),
          total: Number.isFinite(Number(progress.total)) ? Number(progress.total) : null,
        });
      });
      timings.read_ms = Date.now() - readStartedAt;

      const processStartedAt = Date.now();
      publishOperation(deviceId, {
        stage: 'processing',
        message: 'Processing attendance logs locally...',
        fetched: logs.length,
        total: logs.length,
        processed: 0,
      });

      const processed = await processDeviceLogs(logs, deviceConfig, settings, {
        onProgress(progress) {
          publishOperation(deviceId, {
            stage: 'processing',
            message: `Processing attendance logs locally... ${progress.processed}/${progress.total}`,
            processed: progress.processed,
            total: progress.total,
            fetched: logs.length,
          });
        },
      });

      if (processed.importedRecords.length > 0) {
        try {
          await resyncPunchedEmployees(processed.importedRecords);
        } catch (error) {
          console.error('[SyncService] Sandwich resync failed:', error.message);
        }
      }

      const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      db().prepare('UPDATE device_configs SET last_sync_at = ? WHERE id = ?').run(now, deviceId);
      saveDatabase();
      timings.process_ms = Date.now() - processStartedAt;

      const responseLimit = Math.min(
        Math.max(parseInt(process.env.DEVICE_PULL_RESPONSE_LIMIT || '2000', 10) || 2000, 100),
        10000
      );
      const responseRecords = processed.records.slice(-responseLimit);

      responsePayload = {
        success: true,
        records: responseRecords,
        records_total: processed.records.length,
        records_truncated: processed.records.length > responseRecords.length,
        records_response_limit: responseLimit,
        summary: processed.summary,
        employeeSummary: processed.employeeSummary,
        sync: processed.sync,
        timings,
      };

      return responsePayload;
    } catch (error) {
      pullError = error;
      throw error;
    } finally {
      const restoreStartedAt = Date.now();

      if (wasConnected || shouldRestoreAuto || realtimeWasActive) {
        publishOperation(deviceId, {
          type: 'pull-logs',
          stage: 'restoring',
          message: 'Restoring the managed device connection...',
          active: true,
        });

        try {
          await connectionManager.connect(deviceId);
          if (shouldRestoreAuto) {
            await startAutoSync(deviceId, { skipInitialRecovery: true });
          }
        } catch (error) {
          restoreError = error;
          console.warn(`[SyncService] Unable to restore device after Pull Logs device=${deviceId}: ${error.message}`);
          if (!pullError) {
            emitEvent('device:status', {
              deviceId,
              deviceName: deviceConfig.name,
              status: 'offline',
              error: `Logs were pulled, but reconnect failed: ${error.message}`,
            });
          }
        }
      }

      timings.restore_ms = Date.now() - restoreStartedAt;
      timings.total_ms = Date.now() - requestStartedAt;

      if (responsePayload) {
        responsePayload.timings = { ...timings };
        if (restoreError) {
          responsePayload.restore_warning = `Logs were pulled, but reconnect failed: ${restoreError.message}`;
        }
      }

      finishOperation(deviceId, {
        type: 'pull-logs',
        stage: pullError ? 'error' : 'complete',
        message: pullError
          ? (pullError.message || 'Unable to pull attendance logs.')
          : restoreError
            ? `Pulled ${logs.length} attendance record(s), but reconnect failed.`
            : `Pulled ${logs.length} attendance record(s).`,
        error: pullError?.message || restoreError?.message || null,
        fetched: logs.length,
        total: logs.length || null,
        processed: responsePayload?.records_total || 0,
      });

      console.info(
        `[SyncService] Pull Logs device=${deviceId} records=${logs.length} ` +
        `queue=${timings.queued_ms}ms prepare=${timings.prepare_ms}ms ` +
        `read=${timings.read_ms}ms process=${timings.process_ms}ms ` +
        `restore=${timings.restore_ms}ms total=${timings.total_ms}ms`
      );
    }
  });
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
    const outcome = await syncSingleRecord(record, deviceConfig, timezone, settings);
    saveDatabase();

    const state = syncStateMap.get(deviceId);
    if (state) {
      state.lastSyncAt = new Date();
      state.lastSyncCount = outcome.status === 'imported' ? 1 : 0;
      state.lastDiagnostics = {
        fetched: 1,
        imported: outcome.status === 'imported' ? 1 : 0,
        duplicate: outcome.status === 'duplicate' ? 1 : 0,
        unmatched: outcome.status === 'unmatched' ? 1 : 0,
        unknown_state: outcome.status === 'unknown_state' ? 1 : 0,
        errors: outcome.status === 'error' ? 1 : 0,
      };
    }

    if (outcome.status !== 'imported' || !outcome.record) return outcome;

    emitEvent('attendance:new', {
      record: outcome.record,
      deviceInfo: deviceInfoPayload(deviceConfig),
    });

    try {
      await resyncPunchedEmployees([outcome.record]);
    } catch (error) {
      console.error(`[SyncService] Realtime sandwich resync failed device=${deviceId}:`, error.message);
    }

    return outcome;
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
    emitEvent('device:status', {
      deviceId,
      deviceName: deviceConfig.name,
      status: 'polling',
      lastSyncAt: syncState.lastSyncAt,
      error: `Realtime unavailable: ${error.message}`,
    });
    console.warn(`[SyncService] Realtime unavailable device=${deviceId}; polling fallback remains active: ${error.message}`);
  } finally {
    syncState.realtimeStarting = false;
  }
}


async function startAutoSync(deviceId, { skipInitialRecovery = false } = {}) {
  if (autoSyncIntervals.has(deviceId)) return;
  const configured = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (!configured || Number(configured.is_active) !== 1 || Number(configured.auto_sync_enabled) !== 1) return;

  const settings = getCachedSettings();
  const intervalSeconds = Math.max(60, parseInt(settings.sync_interval_seconds || '300', 10) || 300);
  const intervalMs = intervalSeconds * 1000;

  const syncState = {
    lastSyncAt: null,
    lastSyncCount: 0,
    status: 'idle',
    lastPollTime: null,
    lastDiagnostics: null,
    realtime: false,
    realtimeStarting: false,
    realtimeConnector: null,
    cancelled: false,
  };
  syncStateMap.set(deviceId, syncState);

  const doSync = async () => {
    if (
      syncState.cancelled ||
      syncStateMap.get(deviceId) !== syncState ||
      syncState.status === 'syncing' ||
      connectionManager.shuttingDown
    ) return;
    try {
      const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
      if (!deviceConfig || Number(deviceConfig.is_active) !== 1 || Number(deviceConfig.auto_sync_enabled) !== 1) {
        stopAutoSync(deviceId);
        return;
      }

      let connector;
      try {
        connector = await connectionManager.ensureConnected(deviceId, deviceConfig);
      } catch (error) {
        syncState.realtime = false;
        syncState.realtimeConnector = null;
        syncState.status = 'error';
        emitEvent('device:status', {
          deviceId,
          deviceName: deviceConfig.name,
          status: 'error',
          lastSyncAt: syncState.lastSyncAt,
          error: error.message || 'Device connection failed',
        });
        return;
      }

      if (Number(deviceConfig.auto_sync_enabled) !== 1 || Number(deviceConfig.is_active) !== 1) {
        stopAutoSync(deviceId);
        return;
      }

      // Realtime can drop individual packets while the socket remains healthy.
      // Always perform periodic read-only catch-up over the connector's own
      // isolated command session; never send bulk reads on the realtime socket.
      if (typeof connector.pullAttendanceLogsFresh !== 'function') {
        syncState.status = syncState.realtime ? 'realtime' : 'error';
        syncState.lastDiagnostics = { warning: 'Dedicated recovery read unavailable; missed events may need manual recovery.' };
        return;
      }

      syncState.status = 'syncing';
      emitEvent('device:status', {
        deviceId,
        deviceName: deviceConfig.name,
        status: 'syncing',
        lastSyncAt: syncState.lastSyncAt,
      });

      // Recovery pulls and manual Pull Logs share the same per-device lock.
      // This prevents two full-history requests from competing on the terminal.
      await withDeviceLock(deviceId, async () => {
        if (syncState.cancelled || syncStateMap.get(deviceId) !== syncState) return;
        const logs = await connector.pullAttendanceLogsFresh();
        const settings2 = getCachedSettings();
        const processed = await processDeviceLogs(logs, deviceConfig, settings2);

        if (processed.importedRecords.length > 0) {
          try {
            await resyncPunchedEmployees(processed.importedRecords);
          } catch (error) {
            console.error(`[SyncService] Sandwich resync failed device=${deviceId}:`, error.message);
          }
        }

        const now = new Date();
        syncState.lastSyncAt = now;
        syncState.lastSyncCount = processed.sync.imported;
        syncState.lastPollTime = now;
        syncState.lastDiagnostics = processed.sync;
        db().prepare('UPDATE device_configs SET last_sync_at = ? WHERE id = ?')
          .run(now.toISOString().slice(0, 19).replace('T', ' '), deviceId);
        saveDatabase();

        emitEvent('device:synced', {
          deviceId,
          deviceName: deviceConfig.name,
          importedRecords: processed.sync.imported,
          sync: processed.sync,
          lastSyncAt: now,
        });
      });

      if (syncState.cancelled || syncStateMap.get(deviceId) !== syncState) return;
      await ensureRealtimeStream(deviceId, deviceConfig, connector, syncState);
      syncState.status = syncState.realtime ? 'realtime' : 'polling';
    } catch (err) {
      syncState.status = syncState.realtime ? 'realtime' : 'error';
      emitEvent('device:status', {
        deviceId,
        deviceName: db().prepare('SELECT name FROM device_configs WHERE id = ?').get(deviceId)?.name || null,
        status: syncState.status,
        lastSyncAt: syncState.lastSyncAt,
        error: err.message || 'Device sync failed',
      });
      console.error(`[SyncService] Auto-sync device=${deviceId} failed:`, err.message);
    }
  };

  autoSyncIntervals.set(deviceId, setInterval(doSync, intervalMs));

  const deviceConfig = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(deviceId);
  if (skipInitialRecovery && deviceConfig) {
    try {
      const connector = await connectionManager.ensureConnected(deviceId, deviceConfig);
      await ensureRealtimeStream(deviceId, deviceConfig, connector, syncState);
    } catch (error) {
      console.warn(`[SyncService] Initial realtime restore skipped device=${deviceId}: ${error.message}`);
    }
  } else {
    await doSync();
  }
}

function stopAutoSync(deviceId) {
  const interval = autoSyncIntervals.get(deviceId);
  if (interval) { clearInterval(interval); autoSyncIntervals.delete(deviceId); }

  const syncState = syncStateMap.get(deviceId);
  if (syncState) syncState.cancelled = true;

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
  const intervalMs = Math.max(60, parseInt(settings.sync_interval_seconds || '300', 10) || 300) * 1000;
  return {
    active: true,
    deviceId,
    intervalMs,
    status: syncState.status,
    realtime: !!syncState.realtime,
    lastSyncAt: syncState.lastSyncAt,
    lastSyncCount: syncState.lastSyncCount,
    lastPollTime: syncState.lastPollTime,
    lastDiagnostics: syncState.lastDiagnostics || null,
  };
}

async function restartAutoSync(deviceId) { stopAutoSync(deviceId); await startAutoSync(deviceId); }

async function shutdown() {
  for (const [deviceId] of autoSyncIntervals) stopAutoSync(deviceId);
}

module.exports = {
  setSocketIO, subscribeEvents, emitEvent, pullLogsFromDevice, syncLogsToDatabase,
  importAttendanceFromDevice, startAutoSync, stopAutoSync,
  getAutoSyncStatus, getDeviceOperationStatus, restartAutoSync, shutdown,
  // Exported for isolated contract/integration regression tests.
  syncSingleRecord, processDeviceLogs, reprocessUnmatchedEventsForDeviceUser, withDeviceLock,
};
