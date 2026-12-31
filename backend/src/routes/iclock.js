'use strict';

// Endpoints the terminal itself calls (COMM > Cloud Server Setting). The
// protocol has no login, so only serial numbers listed in ZK_PUSH_SERIALS are
// accepted, and these routes can only add punches and user names.
const express = require('express');
const router = express.Router();
const push = require('../services/push/admsService');
const { handshake } = require('../services/push/admsProtocol');
const { isDatabaseAvailable } = require('../config/database');

const plain = (res, body, status = 200) => res.status(status).set('Cache-Control', 'no-store').type('text/plain').send(body);

router.get(['/ping', '/ping.aspx'], (_req, res) => plain(res, 'OK'));

const warned = new Map();
router.use((req, res, next) => {
  if (!push.enabled()) return plain(res, 'Not found', 404);
  const serial = String(req.query.SN || '').trim();
  if (!push.allowedSerials().includes(serial)) {
    const shown = serial.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    if (Date.now() - (warned.get(shown) || 0) > 60000 && warned.size < 100) {
      warned.set(shown, Date.now());
      console.warn(`[Push] Refused unknown device SN=${shown}. If it is yours, add it to ZK_PUSH_SERIALS.`);
    }
    return plain(res, 'Unknown device', 403);
  }
  if (!isDatabaseAvailable()) return plain(res, 'Unavailable', 503);
  try {
    const device = push.deviceFor(serial);
    if (Number(device.is_active) !== 1) return plain(res, 'Device deactivated', 503);
    push.touch(serial, req.ip, typeof req.query.INFO === 'string' ? req.query.INFO : null);
    push.keepConnected(device.id);
    req.serial = serial;
    req.deviceId = device.id;
    return next();
  } catch (error) {
    return next(error);
  }
});

router.use(express.text({ type: () => true, limit: '10mb' }));

router.get(['/cdata', '/cdata.aspx'], (req, res) => {
  const row = push.rowForSerial(req.serial);
  if (!push.listUsers(req.deviceId).length) push.requestUsers(req.serial);
  return plain(res, handshake(req.serial, {
    attlogStamp: row.attlog_stamp,
    operlogStamp: row.operlog_stamp,
    // Nepal is UTC+5:45 = 345 minutes.
    timeZoneMinutes: Number(process.env.ZK_PUSH_TIMEZONE_MINUTES) || 345,
  }));
});

router.post(['/cdata', '/cdata.aspx'], async (req, res, next) => {
  try {
    const table = String(req.query.table || '').toUpperCase();
    const body = typeof req.body === 'string' ? req.body : '';
    const lines = body.split('\n').filter((line) => line.trim()).length;
    if (table === 'ATTLOG') {
      const result = await push.receiveAttendance(req.serial, body, req.query.Stamp);
      console.log(`[Push] ${req.serial}: ${result.received} punch(es), new ${result.imported}, waiting for a link ${result.unmatched}`);
    } else if (table === 'OPERLOG' || table === 'USERINFO') {
      const saved = push.receiveUsers(req.serial, body, table, req.query.OpStamp || req.query.Stamp);
      if (saved) console.log(`[Push] ${req.serial}: ${saved} user(s) received`);
    }
    return plain(res, `OK: ${lines}`);
  } catch (error) {
    return next(error); // Not "OK", so the terminal keeps the data and sends it again.
  }
});

router.get(['/getrequest', '/getrequest.aspx'], async (req, res) => {
  try { await push.linkPeriodically(req.deviceId); } catch (error) { console.warn('[Push] Linking failed:', error.message); }
  return plain(res, push.takeCommands(req.serial) || 'OK');
});

router.post(['/devicecmd', '/devicecmd.aspx', '/registry', '/push', '/querydata', '/fdata'], (_req, res) => plain(res, 'OK'));
router.use((_req, res) => plain(res, 'Not found', 404));

module.exports = router;
