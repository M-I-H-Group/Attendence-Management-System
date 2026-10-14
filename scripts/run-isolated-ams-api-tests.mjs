// Integration test: actual HTTP backend, disposable SQLite, MOCK K40 only.
// No external network, physical device, previously installed app, or original DB.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = mkdtempSync(join(tmpdir(), 'ams-acceptance-isolated-'));
const password = randomBytes(32).toString('base64url');
let child, port, cookie = '', logs = '';
let passed = 0;

async function getFreePort() {
  const server = net.createServer();
  await new Promise((yes, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', yes);
  });
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return value;
}

function stopChild() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
}

function check(label, condition) {
  assert.ok(condition, label);
  console.log('PASS ' + label);
  passed++;
}

async function waitForReady() {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error('Backend exited before ready. ' + logs.slice(-2400));
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/api/health', {
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('Isolated backend failed to start. ' + logs.slice(-2400));
}

async function call(method, route, body, auth = true) {
  const headers = { Origin: 'http://127.0.0.1:' + port };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && cookie) headers.Cookie = cookie;
  const response = await fetch('http://127.0.0.1:' + port + route, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  let data;
  try { data = await response.json(); } catch (_) { data = null; }
  return { status: response.status, data, response };
}

try {
  port = await getFreePort();
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    AMS_ACCEPTANCE_ISOLATED: 'true',
    AMS_ACCEPTANCE_ROOT: root,
    AMS_DB_PATH: join(root, 'ams.db'),
    DEVICE_TRANSPORT: 'mock',
    SERVE_FRONTEND: 'true',
    FRONTEND_DIST_PATH: join(repo, 'frontend', 'dist'),
    TRUST_PROXY: '',
    FRONTEND_URL: 'http://127.0.0.1:' + port,
    PORT: String(port),
    AUTH_ADMIN_USERNAME: 'acceptance-admin',
    AUTH_ADMIN_PASSWORD: password,
  };

  child = spawn(process.execPath, [join(repo, 'backend', 'src', 'server.js')], {
    cwd: repo,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', buffer => {
      logs = (logs + String(buffer)).slice(-16000);
    });
  }

  await waitForReady();
  check('HTTP server starts with temporary SQLite and localhost-only mock device', logs.includes('ISOLATED ACCEPTANCE: loopback only'));

  const denied = await call('GET', '/api/employees', undefined, false);
  check('Unauthenticated AMS employee access denied', denied.status === 401);

  const login = await call('POST', '/api/auth/login', {
    username: 'acceptance-admin', password,
  }, false);
  cookie = String(login.response.headers.get('set-cookie') || '').split(';')[0];
  check('Temporary test account authenticates through real HTTP session', login.status === 200 && cookie.includes('='));

  const initial = await call('GET', '/api/employees');
  check('Temporary AMS database starts with no employees', initial.status === 200 && initial.data?.employees?.length === 0);

  const employee = await call('POST', '/api/employees', {
    employee_id: 'SIM-001', first_name: 'Simulated', last_name: 'Only',
  });
  const employeeId = employee.data?.employee?.id;
  check('Create local employee in disposable DB', employee.status === 201 && Number(employeeId) > 0);

  const fakeConfig = await call('POST', '/api/devices', {
    name: 'SIMULATED K40 — NOT PHYSICAL', ip_address: '192.0.2.123',
    port: 4370, model: 'ZKTeco K40', location: 'Isolated acceptance',
  });
  const deviceId = fakeConfig.data?.device?.id;
  check('Create disposable simulated K40 device configuration', fakeConfig.status === 201 && Number(deviceId) > 0);

  const directTest = await call('POST', '/api/devices/test-connection', {
    ip_address: '192.168.1.201', port: 4370,
  });
  check('Test Connection cannot contact production IP (simulated diagnostic)', directTest.status === 200 && directTest.data?.result?.simulated === true);

  const connected = await call('POST', '/api/devices/' + deviceId + '/connect');
  check('Connect works against in-memory K40 connector', connected.status === 200);

  const rosterBefore = await call('GET', '/api/devices/' + deviceId + '/device-users');
  check('Device Users API returns fake K40 roster', rosterBefore.status === 200 && rosterBefore.data?.users?.some(u => String(u.device_user_id) === '1'));

  const unconfirmedAdd = await call('POST', '/api/devices/' + deviceId + '/users', {
    device_user_id: '77', name: 'Created Test User',
  });
  check('Add K40 user without saving confirmation denied', unconfirmedAdd.status === 400);

  const rosterNoWrite = await call('GET', '/api/devices/' + deviceId + '/device-users');
  check('Unconfirmed Add caused no physical/mock roster write', !rosterNoWrite.data?.users?.some(u => String(u.device_user_id) === '77'));

  const confirmedAdd = await call('POST', '/api/devices/' + deviceId + '/users', {
    device_user_id: '77', name: 'Created Test User', confirm_device_write: true,
  });
  check('Confirmed Add writes only to mock roster', confirmedAdd.status === 201 && confirmedAdd.data?.result?.verified === true);

  const rosterAfterAdd = await call('GET', '/api/devices/' + deviceId + '/device-users');
  const created = rosterAfterAdd.data?.users?.find(u => String(u.device_user_id) === '77');
  check('Device user roster reflects confirmed Add', created?.name === 'Created Test User');

  const unconfirmedEdit = await call('PUT', '/api/devices/' + deviceId + '/users/77', {
    name: 'Changed Test User', expected_uid: created?.uid, expected_name: created?.name,
  });
  check('K40 name edit without explicit confirmation denied', unconfirmedEdit.status === 400);

  const edit = await call('PUT', '/api/devices/' + deviceId + '/users/77', {
    name: 'Changed Test User', expected_uid: created?.uid,
    expected_name: created?.name, confirm_device_write: true,
  });
  check('Confirmed K40 name edit succeeds on mock only', edit.status === 200 && edit.data?.result?.verified === true);

  const duplicate = await call('POST', '/api/devices/' + deviceId + '/users', {
    device_user_id: '77', name: 'Different', confirm_device_write: true,
  });
  check('Duplicate physical enrollment is refused', duplicate.status === 409);

  const changedEmployee = await call('PUT', '/api/employees/' + employeeId, {
    last_name: 'Updated Local Only',
  });
  check('Employees Edit updates the disposable AMS database', changedEmployee.status === 200);

  const rosterAfterEmployeeEdit = await call('GET', '/api/devices/' + deviceId + '/device-users');
  check('Employees Edit does not alter fake K40 user', rosterAfterEmployeeEdit.data?.users?.find(u => String(u.device_user_id) === '77')?.name === 'Changed Test User');

  const employeeAfterHardware = await call('GET', '/api/employees/' + employeeId);
  check('K40 Add/Edit has not changed AMS employee identity', employeeAfterHardware.data?.employee?.employee_id === 'SIM-001' && employeeAfterHardware.data?.employee?.last_name === 'Updated Local Only');

  const k40Delete = await call('DELETE', '/api/devices/' + deviceId + '/users/77');
  check('Physical K40 Delete User remains unavailable', k40Delete.status === 405);

  const employeeDelete = await call('DELETE', '/api/employees/' + employeeId);
  check('AMS employee DELETE remains unavailable', employeeDelete.status === 405);

  const deviceDelete = await call('DELETE', '/api/devices/' + deviceId);
  check('AMS device hard-delete remains unavailable', deviceDelete.status === 405);

  const untouched = await call('GET', '/api/employees/' + employeeId);
  check('Employee still exists after all prohibited deletes', untouched.status === 200);

  const logout = await call('POST', '/api/auth/logout');
  check('Authenticated logout succeeds', logout.status === 204);

  const afterLogout = await call('GET', '/api/employees');
  check('Session cannot read employees after logout', afterLogout.status === 401);

  console.log('\nPASS: ' + passed + ' real-HTTP isolated AMS acceptance assertions; fake K40 only.');
} catch (error) {
  console.error('\nFAILED isolated AMS HTTP acceptance:', error.message);
  console.error(logs.slice(-2400));
  process.exitCode = 1;
} finally {
  stopChild();
  if (child) {
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 2500)),
    ]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  // Remove only the newly created disposable directory.
  if (root.startsWith(join(tmpdir(), 'ams-acceptance-isolated-')) &&
      root.slice(0, -1).includes(sep)) {
    rmSync(root, { recursive: true, force: true });
  }
}
