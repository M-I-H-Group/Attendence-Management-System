const test = require('node:test');
const assert = require('node:assert/strict');
const {
  matchPath,
  invokeController,
} = require('../src/services/desktopApi');

test('desktop route matcher extracts only exact dynamic routes', () => {
  assert.deepEqual(matchPath('/employees/42', '/employees/:id'), { id: '42' });
  assert.deepEqual(matchPath('/devices/7/pull-logs', '/devices/:id/pull-logs'), { id: '7' });
  assert.equal(matchPath('/devices/7/pull-logs/extra', '/devices/:id/pull-logs'), null);
  assert.equal(matchPath('/attendance/stats', '/devices/:id'), null);
});

test('desktop controller adapter forwards request context and status', async () => {
  const result = await invokeController((req, res) => {
    res.status(201).json({
      query: req.query,
      params: req.params,
      body: req.body,
      user: req.user,
      sessionId: req.auth?.sessionId,
    });
  }, {
    query: { page: 2 },
    params: { id: '9' },
    body: { name: 'Example' },
    user: { id: 1, username: 'admin' },
    auth: { sessionId: 11 },
  });

  assert.equal(result.status, 201);
  assert.deepEqual(result.data, {
    query: { page: 2 },
    params: { id: '9' },
    body: { name: 'Example' },
    user: { id: 1, username: 'admin' },
    sessionId: 11,
  });
});

test('desktop controller adapter converts Buffer responses for Electron IPC', async () => {
  const result = await invokeController((_req, res) => {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.send(Buffer.from([1, 2, 3, 4]));
  });

  assert.equal(result.status, 200);
  assert.equal(result.headers['content-type'], 'application/octet-stream');
  assert.equal(result.data instanceof Uint8Array, true);
  assert.deepEqual(Array.from(result.data), [1, 2, 3, 4]);
});
