'use strict';

// Office agent: reads the K40 on the office network and sends new punches to the
// AMS server over HTTPS. It only reads the terminal. Run: npm run agent
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: process.env.AGENT_ENV_FILE || '.env.agent' });

const BATCH = 200;
const fingerprint = (log) => crypto.createHash('sha256').update(JSON.stringify(log)).digest('hex');

function readState(file) {
  try {
    return new Set(JSON.parse(fs.readFileSync(file, 'utf8')).sent);
  } catch (_) {
    return new Set(); // Sending everything again is safe: the server ignores repeats.
  }
}

function writeState(file, sent) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ sent: [...sent] }));
  fs.renameSync(`${file}.tmp`, file);
}

function checkConfig(env) {
  const url = new URL(env.AMS_URL || '');
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('AMS_URL must start with https://');
  if (String(env.AGENT_TOKEN || '').length < 32) throw new Error('AGENT_TOKEN needs at least 32 characters.');
  const deviceId = Number(env.AMS_DEVICE_ID);
  if (!Number.isInteger(deviceId) || deviceId < 1) throw new Error('AMS_DEVICE_ID must be the device number on the server.');
  if (!env.K40_IP) throw new Error('K40_IP is missing.');
  return { url: new URL('/api/agent/punches', url).href, token: env.AGENT_TOKEN, deviceId };
}

/** Send the terminal's user list (ID, name, role, card only) so AMS can import people later. */
async function syncUsers({ config, connector, fetchImpl = fetch }) {
  await connector.connect();
  let result;
  try { result = await connector.getDeviceUsers(); } finally { await connector.disconnect(); }
  const users = (result?.data || []).map((u) => ({ userId: u.userId, name: u.name, role: u.role, cardno: u.cardno }));
  if (!users.length) return 0;
  const response = await fetchImpl(new URL('/api/agent/users', config.url).href, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}` },
    body: JSON.stringify({ device_id: config.deviceId, users }),
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`Server answered ${response.status} to the user list`);
  return users.length;
}

/** One round: read the terminal, send what the server does not have yet. */
async function runOnce({ config, connector, stateFile, fetchImpl = fetch }) {
  const logs = await connector.pullAttendanceLogsFresh();
  const plain = JSON.parse(JSON.stringify(logs));
  const sent = readState(stateFile);
  const pending = plain.filter((log) => !sent.has(fingerprint(log)));
  const totals = { read: plain.length, sent: 0, imported: 0, unmatched: 0, errors: 0 };
  // An empty round still goes out, so newly typed terminal IDs get linked.
  for (let start = 0; start === 0 || start < pending.length; start += BATCH) {
    const batch = pending.slice(start, start + BATCH);
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ device_id: config.deviceId, logs: batch }),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Server answered ${response.status}: ${body.error || 'no details'}`);
    batch.forEach((log) => sent.add(fingerprint(log)));
    writeState(stateFile, sent);
    totals.sent += batch.length;
    totals.imported += body.imported || 0;
    totals.unmatched += body.unmatched || 0;
    totals.errors += body.errors || 0;
  }
  return totals;
}

async function main() {
  const config = checkConfig(process.env);
  const Adapter = require('./services/device/connectors/zktecoAdapter');
  const connector = new Adapter({ ip_address: process.env.K40_IP, port: Number(process.env.K40_PORT || 4370), model: 'ZKTeco K40 Pro' });
  const stateFile = path.resolve(process.env.AGENT_STATE_FILE || 'agent-state.json');
  const seconds = Math.max(30, Number(process.env.AGENT_INTERVAL_SECONDS) || 60);
  console.log(`[Agent] reading ${process.env.K40_IP} every ${seconds}s`);
  let usersSentAt = 0;
  for (;;) {
    if (Date.now() - usersSentAt > 10 * 60 * 1000) {
      try { await syncUsers({ config, connector }); usersSentAt = Date.now(); }
      catch (error) { console.error(`[Agent] user list not sent: ${error.message || error}`); }
    }
    try {
      const result = await runOnce({ config, connector, stateFile });
      if (result.sent) console.log(`[Agent] ${new Date().toLocaleString()} sent ${result.sent}, new ${result.imported}, unlinked ${result.unmatched}, rejected ${result.errors}`);
    } catch (error) {
      console.error(`[Agent] ${new Date().toLocaleString()} ${error.message || error}. Will try again.`);
    }
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

module.exports = { runOnce, syncUsers, checkConfig };
if (require.main === module) main().catch((error) => { console.error(`[Agent] ${error.message}`); process.exit(1); });
