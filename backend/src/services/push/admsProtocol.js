'use strict';

// Text formats of the ZKTeco push ("ADMS" / Cloud Server) protocol. Pure functions.
const { mapZkState } = require('../device/punchState');
const { normalizeDateTime } = require('../attendanceContracts');

/** "+05:45" for a wall-clock time in an IANA time zone. */
function offsetFor(civil, timeZone) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const wall = Date.parse(`${civil.replace(' ', 'T')}Z`);
  const shown = (instant) => {
    const p = Object.fromEntries(format.formatToParts(instant).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
  };
  const first = shown(wall) - wall;
  const minutes = Math.round((shown(wall - first) - (wall - first)) / 60000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
}

/** ATTLOG lines: PIN <tab> "YYYY-MM-DD HH:MM:SS" <tab> state <tab> verify ... */
function parseAttlog(text, timeZone = 'Asia/Kathmandu') {
  const logs = [];
  let rejected = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [pin, time, state, verify] = line.split('\t').map((v) => (v || '').trim());
    const civil = /^\d{1,9}$/.test(pin || '') ? normalizeDateTime(time || '') : null;
    if (!civil) { rejected += 1; continue; }
    const numeric = /^\d+$/.test(state || '') ? Number(state) : null;
    const mapped = mapZkState(numeric);
    logs.push({
      enrollId: pin,
      checkTime: `${civil.replace(' ', 'T')}${offsetFor(civil, timeZone)}`,
      inOutMode: numeric,
      verifyMode: /^\d+$/.test(verify || '') ? Number(verify) : null,
      checkType: mapped.checkType,
      isOvertime: mapped.isOvertime,
    });
  }
  logs.sort((a, b) => a.checkTime.localeCompare(b.checkTime));
  return { logs, rejected };
}

/** USER lines. Only ID, name, role and card are kept: never passwords or fingerprints. */
function parseUsers(text, table) {
  const users = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.trim();
    if (/^USER\s/i.test(line)) line = line.replace(/^USER\s+/i, '');
    else if (String(table).toUpperCase() !== 'USERINFO') continue;
    const fields = {};
    for (const part of line.split('\t')) {
      const at = part.indexOf('=');
      if (at > 0) fields[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
    }
    if (!/^\d{1,9}$/.test(fields.pin || '')) continue;
    users.push({
      userId: fields.pin,
      name: String(fields.name || '').slice(0, 48),
      role: Number(fields.pri) || 0,
      cardno: fields.card && fields.card !== '0' ? fields.card.slice(0, 32) : null,
    });
  }
  return users;
}

function handshake(serial, { attlogStamp, operlogStamp, timeZoneMinutes }) {
  return [
    `GET OPTION FROM: ${serial}`,
    `ATTLOGStamp=${attlogStamp || 'None'}`,
    `OPERLOGStamp=${operlogStamp || 'None'}`,
    'ATTPHOTOStamp=9999',
    'ErrorDelay=30',
    'Delay=10',
    'TransTimes=00:00;12:00',
    'TransInterval=1',
    'TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser',
    `TimeZone=${timeZoneMinutes}`,
    'Realtime=1',
    'Encrypt=None',
  ].join('\n') + '\n';
}

module.exports = { parseAttlog, parseUsers, handshake, offsetFor };
