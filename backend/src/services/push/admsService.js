'use strict';

// State and intake for devices that call AMS themselves (no connection is ever
// opened from the server to the terminal).
const { getDb } = require('../../config/database');
const { getCachedSettings } = require('../settings');
const syncService = require('../device/syncService');
const connectionManager = require('../device/connectionManager');
const { resyncPunchedEmployees } = require('../sandwichSync');
const { linkEmployees } = require('../agent/linkEmployees');
const { parseAttlog, parseUsers, offsetFor } = require('./admsProtocol');

const ONLINE_MS = 120 * 1000;
const db = () => getDb();

let readyFor = null;
function ensureTables() {
  if (readyFor === db()) return;
  db().exec(`CREATE TABLE IF NOT EXISTS push_devices (
    serial TEXT PRIMARY KEY, device_id INTEGER NOT NULL, last_seen_ms INTEGER, last_ip TEXT,
    attlog_stamp TEXT, operlog_stamp TEXT, info TEXT)`);
  db().exec(`CREATE TABLE IF NOT EXISTS push_users (
    device_id INTEGER NOT NULL, user_id TEXT NOT NULL, name TEXT, role INTEGER DEFAULT 0, cardno TEXT,
    PRIMARY KEY (device_id, user_id))`);
  readyFor = db();
}

const allowedSerials = () => String(process.env.ZK_PUSH_SERIALS || '').split(',').map((s) => s.trim()).filter(Boolean);
const enabled = () => allowedSerials().length > 0;

/** The AMS device record for a serial number. Created on first contact. */
function deviceFor(serial) {
  ensureTables();
  const bound = db().prepare('SELECT device_id FROM push_devices WHERE serial = ?').get(serial);
  if (bound) return db().prepare('SELECT * FROM device_configs WHERE id = ?').get(bound.device_id);

  const ip = process.env.ZK_DEVICE_IP || '192.168.1.201';
  const port = Number(process.env.ZK_DEVICE_PORT) || 4370;
  const taken = new Set(db().prepare('SELECT device_id FROM push_devices').all().map((r) => r.device_id));
  let device = db().prepare('SELECT * FROM device_configs WHERE ip_address = ? ORDER BY id').all(ip).find((d) => !taken.has(d.id));
  if (!device) {
    const result = db().prepare(
      "INSERT INTO device_configs (name, ip_address, port, model, auto_sync_enabled) VALUES (?, ?, ?, 'ZKTeco K40 Pro', 0)"
    ).run(`K40 (${serial})`, ip, port);
    device = db().prepare('SELECT * FROM device_configs WHERE id = ?').get(result.lastInsertRowid);
  }
  db().prepare('INSERT INTO push_devices (serial, device_id) VALUES (?, ?)').run(serial, device.id);
  return device;
}

const rowForDevice = (deviceId) => {
  ensureTables();
  return db().prepare('SELECT * FROM push_devices WHERE device_id = ? ORDER BY last_seen_ms DESC').get(deviceId) || null;
};
const rowForSerial = (serial) => db().prepare('SELECT * FROM push_devices WHERE serial = ?').get(serial);
const isOnline = (deviceId) => Date.now() - Number(rowForDevice(deviceId)?.last_seen_ms || 0) < ONLINE_MS;

// Written at most every 30s so that frequent polling does not rewrite the database file.
const seen = new Map();
function touch(serial, ip, info) {
  const row = rowForSerial(serial);
  const last = seen.get(serial) || 0;
  if (info && info !== row.info) db().prepare('UPDATE push_devices SET info = ? WHERE serial = ?').run(info.slice(0, 500), serial);
  if (Date.now() - last < 30000 && Date.now() - Number(row.last_seen_ms || 0) < ONLINE_MS) return;
  seen.set(serial, Date.now());
  db().prepare('UPDATE push_devices SET last_seen_ms = ?, last_ip = ? WHERE serial = ?').run(Date.now(), ip || null, serial);
}

/** Show the device as connected on the Devices page without anyone clicking Connect. */
function keepConnected(deviceId) {
  const { status } = connectionManager.getStatus(deviceId);
  if (status === 'connected' || status === 'connecting') return;
  connectionManager.connect(deviceId).catch(() => {});
}

/** Office-PC method: the agent's delivery counts as hearing from the terminal. */
function markAgent(deviceId) {
  if (String(process.env.DEVICE_TRANSPORT || '').toLowerCase() !== 'push') return;
  let serial = rowForDevice(deviceId)?.serial;
  if (!serial) {
    serial = `agent-${deviceId}`;
    db().prepare('INSERT OR IGNORE INTO push_devices (serial, device_id) VALUES (?, ?)').run(serial, deviceId);
  }
  touch(serial, null, null);
  keepConnected(deviceId);
}

// ---- commands (read requests only) -----------------------------------------
const queue = new Map(); // serial -> [{id, text}]
const requested = new Map(); // "serial:kind" -> time
let nextId = 1;

function request(serial, kind, text, minGapMs) {
  const key = `${serial}:${kind}`;
  if (Date.now() - (requested.get(key) || 0) < minGapMs) return false;
  requested.set(key, Date.now());
  queue.set(serial, [...(queue.get(serial) || []), { id: nextId++, text }]);
  return true;
}
const requestUsers = (serial, gap = 5 * 60 * 1000) => request(serial, 'users', 'DATA QUERY USERINFO', gap);

/** "Pull logs" in push mode: ask the terminal to send its history again. */
function requestHistory(deviceId) {
  const row = rowForDevice(deviceId);
  if (!row) return false;
  return request(row.serial, 'history', 'DATA QUERY ATTLOG StartTime=2000-01-01 00:00:00\tEndTime=2099-12-31 23:59:59', 10 * 60 * 1000);
}

function takeCommands(serial) {
  const commands = queue.get(serial) || [];
  queue.delete(serial);
  return commands.map((c) => `C:${c.id}:${c.text}\n`).join('');
}

// ---- intake -----------------------------------------------------------------
async function receiveAttendance(serial, text, stamp) {
  const device = deviceFor(serial);
  const settings = getCachedSettings();
  const timeZone = settings.timezone || 'Asia/Kathmandu';
  const { logs, rejected } = parseAttlog(text, timeZone);
  if (rejected) console.warn(`[Push] ${serial}: ${rejected} unreadable attendance line(s) skipped`);
  const limit = Date.now() + 5 * 60 * 1000;
  if (logs.some((log) => Date.parse(log.checkTime) > limit)) {
    console.warn(`[Push] ${serial}: a punch is dated in the future. Check the clock on the device (${offsetFor('2026-01-01 12:00:00', timeZone)}).`);
  }
  const counts = await syncService.withDeviceLock(device.id, async () => {
    if (!logs.length) return { imported: 0, duplicate: 0, unmatched: 0 };
    await linkEmployees(device.id);
    const result = await syncService.processDeviceLogs(logs, device, settings, {
      atomicChunkSize: 100, emitAttendance: logs.length <= 50,
    });
    if (result.importedRecords.length) {
      try { await resyncPunchedEmployees(result.importedRecords); } catch (error) { console.warn('[Push] Leave resync failed:', error.message); }
    }
    db().prepare("UPDATE device_configs SET last_sync_at = datetime('now') WHERE id = ?").run(device.id);
    return result.sync;
  });
  // Saved only after the punches are stored, so a failure makes the device send again.
  if (stamp) db().prepare('UPDATE push_devices SET attlog_stamp = ? WHERE serial = ?').run(String(stamp).slice(0, 32), serial);
  if (counts.unmatched) requestUsers(serial, 60 * 60 * 1000);
  return { received: logs.length, rejected, ...counts };
}

function saveUsers(deviceId, users) {
  ensureTables();
  if (!users.length) return 0;
  db().transaction(() => {
    const upsert = db().prepare(`INSERT INTO push_users (device_id, user_id, name, role, cardno) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(device_id, user_id) DO UPDATE SET name = excluded.name, role = excluded.role, cardno = excluded.cardno`);
    for (const u of users) upsert.run(deviceId, String(u.userId), u.name || '', u.role || 0, u.cardno || null);
  });
  return users.length;
}

function receiveUsers(serial, text, table, stamp) {
  const device = deviceFor(serial);
  const saved = saveUsers(device.id, parseUsers(text, table));
  if (stamp) db().prepare('UPDATE push_devices SET operlog_stamp = ? WHERE serial = ?').run(String(stamp).slice(0, 32), serial);
  return saved;
}

function listUsers(deviceId) {
  ensureTables();
  return db().prepare('SELECT user_id, name, role, cardno FROM push_users WHERE device_id = ? ORDER BY CAST(user_id AS INTEGER)')
    .all(deviceId).map((u) => ({ userId: u.user_id, uid: Number(u.user_id), name: u.name || '', role: u.role || 0, cardno: u.cardno }));
}

// Attach waiting punches after someone types a "Device enroll ID" in AMS.
const linkedAt = new Map();
async function linkPeriodically(deviceId) {
  if (Date.now() - (linkedAt.get(deviceId) || 0) < 60000) return;
  linkedAt.set(deviceId, Date.now());
  await syncService.withDeviceLock(deviceId, () => linkEmployees(deviceId));
}

module.exports = {
  enabled, allowedSerials, deviceFor, rowForDevice, rowForSerial, isOnline, touch, keepConnected,
  requestUsers, requestHistory, markAgent, takeCommands, receiveAttendance, receiveUsers, saveUsers, listUsers, linkPeriodically,
};
