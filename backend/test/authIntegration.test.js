const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, child, output) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (child.exitCode != null) {
      throw new Error('Server exited before health check.\n' + output.join(''));
    }
    try {
      const response = await fetch(baseUrl + '/api/health');
      if (response.ok) return;
    } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Server health check timed out after 30s.\n' + output.join(''));
}

function socketNamespaceHandshake(baseUrl, cookie, expectAuthenticated) {
  return new Promise((resolve, reject) => {
    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket';
    const socket = new WebSocket(wsUrl, {
      headers: {
        Cookie: cookie,
        Origin: 'http://localhost:5174',
      },
    });
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Socket.IO namespace handshake timed out'));
    }, 4000);

    socket.on('message', (data) => {
      const message = data.toString();
      if (message.startsWith('0')) {
        socket.send('40');
        return;
      }
      if (message.startsWith('40')) {
        clearTimeout(timer);
        socket.close();
        if (expectAuthenticated) resolve();
        else reject(new Error('Socket unexpectedly authenticated after logout'));
        return;
      }
      if (message.startsWith('44')) {
        clearTimeout(timer);
        socket.close();
        if (!expectAuthenticated && message.includes('AUTH_REQUIRED')) resolve();
        else reject(new Error('Unexpected Socket.IO auth error: ' + message));
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

test('login -> protected API -> authenticated Socket.IO -> logout', { timeout: 45000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-auth-integration-'));
  const dbPath = path.join(dir, 'ams.db');
  const port = await freePort();
  const baseUrl = 'http://127.0.0.1:' + port;
  const output = [];

  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      AMS_DB_PATH: dbPath,
      PORT: String(port),
      NODE_ENV: 'test',
      FRONTEND_URL: 'http://localhost:5174',
      AUTH_ADMIN_USERNAME: 'admin',
      AUTH_ADMIN_PASSWORD: 'Integration Password 123!',
      DEVICE_TRANSPORT: 'direct',
      SERVE_FRONTEND: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk) => output.push(chunk.toString()));

  try {
    await waitForHealth(baseUrl, child, output);

    const login = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:5174',
      },
      body: JSON.stringify({
        username: 'admin',
        password: 'Integration Password 123!',
      }),
    });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.ok(setCookie);
    const cookie = setCookie.split(';')[0];

    const protectedResponse = await fetch(baseUrl + '/api/employees?page=1&page_size=1', {
      headers: { cookie },
    });
    assert.equal(protectedResponse.status, 200);

    await socketNamespaceHandshake(baseUrl, cookie, true);

    const logout = await fetch(baseUrl + '/api/auth/logout', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:5174',
      },
    });
    assert.equal(logout.status, 204);

    const afterLogout = await fetch(baseUrl + '/api/employees?page=1&page_size=1', {
      headers: { cookie },
    });
    assert.equal(afterLogout.status, 401);

    await socketNamespaceHandshake(baseUrl, cookie, false);
  } finally {
    if (child.exitCode == null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
