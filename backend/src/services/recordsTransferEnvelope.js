const {
  createHash, createPublicKey, randomUUID, sign, verify,
} = require('node:crypto');

const FORMAT = 'mih.ams-records';
const VERSION = 1;
const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;
const MAX_EMPLOYEES = 5000;
const MAX_RECORDS = 50000;
const MAX_EVENTS = 60000;
const MAX_DATE_SPAN_DAYS = 93;

function reject(message) {
  const error = new Error(message);
  error.statusCode = 400;
  throw error;
}

function isPlain(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function stableValue(value, depth = 0) {
  if (depth > 12) reject('Records package nesting limit exceeded.');
  if (Array.isArray(value)) return value.map((v) => stableValue(v, depth + 1));
  if (isPlain(value)) return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableValue(value[key], depth + 1)])
  );
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  reject('Records package contains an unsupported value.');
}

function canonical(value) {
  return JSON.stringify(stableValue(value));
}
function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
function fingerprintOf(publicKey) {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') reject('Records source requires an Ed25519 public key.');
  return createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}
function assertKeys(value, fields, label) {
  if (!isPlain(value)) reject(`${label} must be an object.`);
  if (Object.keys(value).some((key) => !fields.includes(key))) reject(`${label} contains unsupported fields.`);
}
function assertDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) reject(`Invalid ${label}.`);
  const [year, month, day] = value.split('-').map(Number);
  const utc = Date.UTC(year, month - 1, day);
  const result = new Date(utc);
  if (result.getUTCFullYear() !== year || result.getUTCMonth() !== month - 1 || result.getUTCDate() !== day) reject(`Invalid ${label}.`);
  return utc;
}
function validateScope(scope) {
  assertKeys(scope, ['from', 'to', 'employee_codes'], 'Records scope');
  const begin = assertDate(scope.from, 'From date');
  const end = assertDate(scope.to, 'To date');
  const span = Math.floor((end - begin) / 86400000) + 1;
  if (span < 1 || span > MAX_DATE_SPAN_DAYS) reject(`Records range must be 1-${MAX_DATE_SPAN_DAYS} days.`);
  if (!Array.isArray(scope.employee_codes) || scope.employee_codes.length > MAX_EMPLOYEES) reject('Invalid employee code selection.');
  if (scope.employee_codes.some((c) => typeof c !== 'string' || !c || c.length > 100)) reject('Invalid selected employee code.');
}

const DATA_FIELDS = ['departments', 'employees', 'records', 'day_status', 'slot_selections', 'events', 'tombstones'];
const ALLOWED_RECORD = ['uid', 'employee_code', 'check_time', 'check_type', 'is_overtime', 'source', 'notes', 'created_at'];
const ALLOWED_EMPLOYEE = ['code', 'first_name', 'last_name', 'department_code', 'hire_date', 'shift_start', 'shift_end', 'is_active'];
const ALLOWED_DEPT = ['code', 'name'];
const ALLOWED_STATUS = ['employee_code', 'date', 'status', 'note'];
const ALLOWED_SLOT = ['employee_code', 'date', 'check_in', 'out1', 'in2', 'out2'];
const ALLOWED_EVENT = ['uid', 'employee_code', 'action', 'reason', 'before', 'after', 'actor', 'created_at', 'entity_type', 'source'];
const ALLOWED_TOMBSTONE = ['event_uid', 'employee_code', 'date', 'source_record_uid', 'created_at'];
function validateData(data, scope) {
  assertKeys(data, DATA_FIELDS, 'Records data');
  for (const key of DATA_FIELDS) {
    if (!Array.isArray(data[key])) reject(`Records data.${key} must be an array.`);
  }
  if (data.employees.length > MAX_EMPLOYEES || data.records.length > MAX_RECORDS || data.events.length > MAX_EVENTS
    || data.departments.length > MAX_EMPLOYEES || data.day_status.length > MAX_RECORDS
    || data.slot_selections.length > MAX_RECORDS || data.tombstones.length > MAX_EVENTS) {
    reject('Records package exceeds its item limits.');
  }
  const uidSet = new Set();
  const employeeSet = new Set();
  for (const e of data.employees) {
    assertKeys(e, ALLOWED_EMPLOYEE, 'Employee entry');
    if (typeof e.code !== 'string' || !e.code || e.code.length > 100 || employeeSet.has(e.code)) reject('Invalid or repeated employee code.');
    employeeSet.add(e.code);
  }
  for (const dept of data.departments) assertKeys(dept, ALLOWED_DEPT, 'Department entry');
  for (const r of data.records) {
    assertKeys(r, ALLOWED_RECORD, 'Attendance entry');
    if (typeof r.uid !== 'string' || !/^[A-Za-z0-9_-]{16,160}$/.test(r.uid) || uidSet.has(r.uid)) reject('Invalid or duplicate attendance UID.');
    if (!employeeSet.has(r.employee_code)) reject('Attendance employee missing from manifest.');
    if (typeof r.check_time !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r.check_time)
      || r.check_time.slice(0, 10) < scope.from || r.check_time.slice(0, 10) > scope.to) reject('Attendance time falls outside the selected range.');
    if (!['check_in', 'check_out'].includes(r.check_type) || ![0, 1].includes(r.is_overtime)
      || !['device', 'manual', 'import', 'override'].includes(r.source)) reject('Unsupported attendance entry.');
    uidSet.add(r.uid);
  }
  for (const event of data.events) assertKeys(event, ALLOWED_EVENT, 'Change event');
  for (const status of data.day_status) assertKeys(status, ALLOWED_STATUS, 'Day status');
  for (const selection of data.slot_selections) {
    assertKeys(selection, ALLOWED_SLOT, 'Slot selection');
    if (!employeeSet.has(selection.employee_code)) reject('Slot selection employee missing.');
    for (const key of ['check_in', 'out1', 'in2', 'out2']) {
      if (selection[key] != null && selection[key] !== 0 && !uidSet.has(selection[key])) reject('Slot selection references an unavailable origin UID.');
    }
  }
  for (const tombstone of data.tombstones) assertKeys(tombstone, ALLOWED_TOMBSTONE, 'Tombstone');
}

function unsignedPart(packageData) {
  const { format, version, package_id, exported_at, source, scope, data } = packageData;
  return { format, version, package_id, exported_at, source, scope, data };
}

function buildEnvelope({ source, scope, data, privateKey, packageId = randomUUID(), exportedAt = new Date().toISOString() }) {
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  const sourceInfo = { ...source, public_key: publicKey, fingerprint: fingerprintOf(publicKey) };
  const unsigned = { format: FORMAT, version: VERSION, package_id: packageId, exported_at: exportedAt,
    source: sourceInfo, scope, data };
  validateUnsigned(unsigned);
  const checksum = { algorithm: 'sha256', value: digest(unsigned) };
  const signed = { ...unsigned, checksum };
  const signature = { algorithm: 'ed25519', value: sign(null, Buffer.from(canonical(signed)), privateKey).toString('base64') };
  const result = { ...signed, signature };
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_PACKAGE_BYTES) reject('Records package too large.');
  return result;
}

function validateUnsigned(pkg) {
  if (pkg.format !== FORMAT || pkg.version !== VERSION) reject('Unsupported Records package format/version.');
  if (typeof pkg.package_id !== 'string' || !/^[A-Za-z0-9_-]{16,160}$/.test(pkg.package_id)) reject('Invalid Records package ID.');
  if (typeof pkg.exported_at !== 'string' || !Number.isFinite(Date.parse(pkg.exported_at))) reject('Invalid export timestamp.');
  assertKeys(pkg.source, ['installation_id', 'name', 'public_key', 'fingerprint', 'timezone'], 'Records source');
  if (typeof pkg.source.installation_id !== 'string' || !pkg.source.installation_id || pkg.source.installation_id.length > 160) reject('Invalid source installation.');
  if (typeof pkg.source.name !== 'string' || pkg.source.name.length > 200) reject('Invalid source name.');
  if (typeof pkg.source.timezone !== 'string' || pkg.source.timezone.length > 100) reject('Invalid source timezone.');
  if (pkg.source.fingerprint !== fingerprintOf(pkg.source.public_key)) reject('Source key fingerprint mismatch.');
  validateScope(pkg.scope);
  validateData(pkg.data, pkg.scope);
}

function verifyEnvelope(pkg) {
  if (!isPlain(pkg)) reject('Invalid Records package.');
  if (Buffer.byteLength(JSON.stringify(pkg)) > MAX_PACKAGE_BYTES) reject('Records package too large.');
  assertKeys(pkg, ['format', 'version', 'package_id', 'exported_at', 'source', 'scope', 'data', 'checksum', 'signature'], 'Records package');
  validateUnsigned(unsignedPart(pkg));
  assertKeys(pkg.checksum, ['algorithm', 'value'], 'Records checksum');
  assertKeys(pkg.signature, ['algorithm', 'value'], 'Records signature');
  if (pkg.checksum.algorithm !== 'sha256' || pkg.checksum.value !== digest(unsignedPart(pkg))) reject('Records checksum mismatch.');
  if (pkg.signature.algorithm !== 'ed25519' || typeof pkg.signature.value !== 'string'
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(pkg.signature.value)) reject('Invalid Records signature.');
  const encoded = Buffer.from(canonical({ ...unsignedPart(pkg), checksum: pkg.checksum }));
  const valid = verify(null, encoded, pkg.source.public_key, Buffer.from(pkg.signature.value, 'base64'));
  if (!valid) reject('Records signature verification failed.');
  return { valid: true, fingerprint: pkg.source.fingerprint, verified_source: false };
  // "verified_source: false": a valid signature proves file/key consistency,
  // NOT organizational trust. The import preview must check explicit trusted keys.
}

module.exports = {
  FORMAT, VERSION, MAX_PACKAGE_BYTES, MAX_RECORDS, MAX_EVENTS, MAX_DATE_SPAN_DAYS,
  canonical, digest, fingerprintOf, buildEnvelope, verifyEnvelope,
};
