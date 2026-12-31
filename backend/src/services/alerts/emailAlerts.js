'use strict';

// Email alerts for wrong punches.
//
// A background check runs every minute (separate from device sync, so a slow or
// broken mail server can never delay punches). Each mistake is queued once,
// waits a short settle time, is checked again, and only then sent.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../../config/database');
const { getCachedSettings } = require('../settings');
const { addDays } = require('../sandwichPolicy');
const workdays = require('../workday/workdayService');

const SETTLE_MS = 2 * 60 * 1000;
const RETRY_MS = [1, 5, 15, 60].map((minutes) => minutes * 60 * 1000);
const LOOKBACK_DAYS = 7;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+$/;

function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// ---- password at rest -------------------------------------------------------

function secretKey() {
  if (process.env.AMS_SECRET_KEY) return crypto.createHash('sha256').update(process.env.AMS_SECRET_KEY).digest();
  const dbPath = process.env.AMS_DB_PATH || path.join(__dirname, '../../../data/ams.db');
  const file = path.join(path.dirname(path.resolve(dbPath)), 'ams-secret.key');
  try {
    fs.writeFileSync(file, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest();
}

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function decrypt(value) {
  const buffer = Buffer.from(value, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), buffer.subarray(0, 12));
  decipher.setAuthTag(buffer.subarray(12, 28));
  return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
}

// ---- settings ---------------------------------------------------------------

function row() {
  return getDb().prepare('SELECT * FROM notification_settings WHERE id = 1').get() || null;
}

function getSettings() {
  const saved = row() || { port: 587, security: 'starttls', send_to_employee: 1, send_to_admin: 1 };
  return {
    enabled: Boolean(saved.enabled),
    host: saved.host || '',
    port: saved.port,
    security: saved.security,
    username: saved.username || '',
    has_password: Boolean(saved.password_enc),
    from_name: saved.from_name || '',
    from_email: saved.from_email || '',
    admin_emails: saved.admin_emails || '',
    send_to_employee: Boolean(saved.send_to_employee),
    send_to_admin: Boolean(saved.send_to_admin),
    enabled_since: saved.enabled_since || null,
  };
}

const addresses = (value) => String(value || '').split(/[,;\s]+/).map((item) => item.trim()).filter(Boolean);
const oneLine = (value, max = 200) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

function saveSettings(body = {}) {
  const before = row() || {};
  const host = oneLine(body.host);
  const port = Number(body.port);
  const security = ['starttls', 'tls', 'none'].includes(body.security) ? body.security : 'starttls';
  const username = oneLine(body.username);
  const fromEmail = oneLine(body.from_email);
  const admins = addresses(body.admin_emails);
  const enabled = Boolean(body.enabled);
  const password = typeof body.password === 'string' ? body.password : '';

  if (host && !/^[A-Za-z0-9.\-:[\]]+$/.test(host)) throw fail('SMTP server must be a host name or IP address.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('Port must be a number from 1 to 65535.');
  if (fromEmail && !EMAIL.test(fromEmail)) throw fail('From email is not a valid address.');
  if (admins.some((item) => !EMAIL.test(item))) throw fail('One of the admin email addresses is not valid.');
  if (enabled && (!host || !fromEmail)) throw fail('To turn alerts on, fill in the SMTP server and From email.');

  let passwordEnc = before.password_enc || null;
  if (password) passwordEnc = encrypt(password);
  else if (!username) passwordEnc = null;
  else if (passwordEnc && (host !== (before.host || '') || port !== before.port || username !== (before.username || ''))) {
    // Never send a saved password to a different server or account.
    throw fail('The server, port or username changed. Type the password again.');
  }

  let since = before.enabled_since || null;
  // Only mistakes from the day alerts were switched on are emailed.
  if (enabled && !before.enabled) since = workdays.clockNow().today;

  getDb().prepare(
    `INSERT INTO notification_settings
       (id, enabled, host, port, security, username, password_enc, from_name, from_email, admin_emails,
        send_to_employee, send_to_admin, enabled_since)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, host=excluded.host, port=excluded.port,
       security=excluded.security, username=excluded.username, password_enc=excluded.password_enc,
       from_name=excluded.from_name, from_email=excluded.from_email, admin_emails=excluded.admin_emails,
       send_to_employee=excluded.send_to_employee, send_to_admin=excluded.send_to_admin,
       enabled_since=excluded.enabled_since`
  ).run(
    enabled ? 1 : 0, host, port, security, username, passwordEnc, oneLine(body.from_name), fromEmail,
    admins.join(', '), body.send_to_employee === false ? 0 : 1, body.send_to_admin === false ? 0 : 1, since
  );
  return getSettings();
}

// ---- sending ----------------------------------------------------------------

function transport(config) {
  const nodemailer = require('nodemailer');
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    requireTLS: config.security === 'starttls',
    ignoreTLS: config.security === 'none',
    auth: config.username
      ? { user: config.username, pass: config.password_enc ? decrypt(config.password_enc) : '' }
      : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

const sender = (config) => ({ name: config.from_name || getCachedSettings().company_name, address: config.from_email });

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));

function composeMistake(day, item) {
  const punches = day.punches
    .map((punch) => `${punch.time} ${punch.overtime ? 'Overtime ' : ''}${punch.type === 'check_in' ? 'Check In' : 'Check Out'}`)
    .join(', ') || 'none';
  const facts = [
    ['Name', day.emp_name],
    ['Employee ID', day.emp_code],
    ['Date', day.date],
    ['Mistake', item.message],
    ['Suggestion', item.suggestion],
    ['Your punches that day', punches],
  ];
  const company = getCachedSettings().company_name;
  return {
    subject: oneLine(`Attendance mistake on ${day.date}: ${day.emp_name} (${day.emp_code})`),
    text: `Hello ${day.emp_name},\n\nThere is a problem with your attendance punches.\n\n${facts.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nPlease contact your admin so the day can be corrected.\n\n${company}`,
    html: `<p>Hello ${escapeHtml(day.emp_name)},</p><p>There is a problem with your attendance punches.</p><table cellpadding="6">${facts.map(([k, v]) => `<tr><td valign="top"><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`).join('')}</table><p>Please contact your admin so the day can be corrected.</p><p>${escapeHtml(company)}</p>`,
  };
}

async function sendTest(to) {
  const config = row();
  if (!config?.host || !config.from_email) throw fail('Save the SMTP server and From email first.');
  if (!EMAIL.test(String(to || ''))) throw fail('Enter a valid email address for the test.');
  try {
    await transport(config).sendMail({
      from: sender(config), to,
      subject: 'AMS test email',
      text: 'Your attendance system can send email. Mistake alerts will use this server.',
    });
  } catch (error) {
    throw fail(`The mail server did not accept the message: ${oneLine(error.message)}`, 502);
  }
  return { message: `Test email sent to ${to}` };
}

// ---- queue ------------------------------------------------------------------

const issueKey = (item) => `${item.code}@${item.time}`;

function datesToCheck(config, today) {
  const dates = new Set();
  for (let i = 0; i < LOOKBACK_DAYS; i += 1) dates.add(addDays(today, -i));
  // Old punches that arrived late (terminal or bridge was offline).
  const late = getDb().prepare(
    `SELECT DISTINCT substr(check_time, 1, 10) AS date FROM attendance_records
      WHERE created_at >= datetime('now', '-1 day') AND check_time >= ?`
  ).all(`${config.enabled_since} 00:00:00`);
  for (const found of late) dates.add(found.date);
  return [...dates].filter((date) => date >= config.enabled_since && date <= today).sort();
}

function queueMistakes(config, clock, now) {
  const insert = getDb().prepare(
    `INSERT OR IGNORE INTO email_outbox (dedupe_key, employee_id, date, issue_key, subject, next_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const known = getDb().prepare('SELECT 1 AS found FROM email_outbox WHERE dedupe_key = ?');
  for (const date of datesToCheck(config, clock.today)) {
    for (const day of workdays.evaluateDate(date, { clock }).values()) {
      for (const item of day.issues) {
        const key = `${day.employee_id}|${date}|${issueKey(item)}`;
        if (known.get(key)) continue;
        insert.run(key, day.employee_id, date, issueKey(item), composeMistake(day, item).subject, now + SETTLE_MS);
      }
    }
  }
}

async function sendDue(config, clock, now, createTransport) {
  const due = getDb().prepare(
    "SELECT * FROM email_outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT 30"
  ).all(now);
  const finish = (id, status, error, extra = {}) => getDb().prepare(
    `UPDATE email_outbox SET status = ?, last_error = ?, attempts = ?, next_attempt_at = ?, recipients = ?,
       sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END WHERE id = ?`
  ).run(status, error, extra.attempts ?? 0, extra.next ?? 0, extra.to ?? null, status, id);

  if (!due.length) return;
  const mailer = createTransport(config);
  for (const queued of due) {
    const day = workdays.evaluateOne(queued.employee_id, queued.date, {}, clock);
    const item = day?.issues.find((candidate) => issueKey(candidate) === queued.issue_key);
    if (!item) {
      finish(queued.id, 'skipped', 'Fixed before the email was sent.');
      continue;
    }
    const to = new Set();
    if (config.send_to_employee && EMAIL.test(day.email || '')) to.add(day.email);
    if (config.send_to_admin) addresses(config.admin_emails).forEach((address) => to.add(address));
    if (!to.size) {
      finish(queued.id, 'skipped', 'No email address: add one to the employee or the admin list.');
      continue;
    }
    const recipients = [...to].join(', ');
    const attempts = queued.attempts + 1;
    try {
      await mailer.sendMail({ from: sender(config), to: [...to], ...composeMistake(day, item) });
      finish(queued.id, 'sent', null, { attempts, to: recipients });
    } catch (error) {
      const retry = RETRY_MS[attempts - 1];
      finish(queued.id, retry ? 'pending' : 'failed', oneLine(error.message, 500), {
        attempts, to: recipients, next: retry ? now + retry : 0,
      });
    }
  }
}

let running = false;

async function runOnce({ now = Date.now(), clock, createTransport = transport } = {}) {
  const config = row();
  if (running || !config?.enabled || !config.enabled_since) return;
  running = true;
  try {
    const time = clock || workdays.clockNow();
    queueMistakes(config, time, now);
    await sendDue(config, time, now, createTransport);
  } finally {
    running = false;
  }
}

function recentLog() {
  return getDb().prepare(
    `SELECT o.id, o.date, o.subject, o.recipients, o.status, o.attempts, o.last_error, o.created_at, o.sent_at
       FROM email_outbox o ORDER BY o.id DESC LIMIT 100`
  ).all();
}

function retry(id) {
  const result = getDb().prepare(
    "UPDATE email_outbox SET status = 'pending', attempts = 0, next_attempt_at = 0, last_error = NULL WHERE id = ? AND status IN ('failed', 'skipped')"
  ).run(id);
  if (!result.changes) throw fail('Only a failed or skipped email can be sent again.', 409);
}

let timer = null;

function start(intervalMs = 60 * 1000) {
  if (timer) return;
  const tick = () => runOnce().catch((error) => console.error('[EmailAlerts] Check failed:', error.message));
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
}

function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { getSettings, saveSettings, sendTest, runOnce, recentLog, retry, start, stop, composeMistake };
