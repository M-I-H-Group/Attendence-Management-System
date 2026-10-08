const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ZKTecoAdapter = require('../src/services/device/connectors/zktecoAdapter');

function runIsolated(script, dbPath) {
  return spawnSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      AMS_DB_PATH: dbPath,
      NODE_ENV: 'test',
    },
  });
}

test('device repository persists auto-sync preference', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-device-lifecycle-'));
  const dbPath = path.join(dir, 'ams.db');

  const result = runIsolated(`
    const assert = require('node:assert/strict');
    const { initDatabase } = require('./src/config/database');

    (async () => {
      const db = await initDatabase();
      db.exec(\`
        CREATE TABLE device_configs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          ip_address TEXT NOT NULL,
          port INTEGER NOT NULL DEFAULT 4370,
          model TEXT,
          location TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now'))
        );
      \`);

      db.prepare(
        'INSERT INTO device_configs (name, ip_address) VALUES (?, ?)'
      ).run('K40', '192.168.1.20');

      const repo = require('./src/repositories/deviceRepository');
      assert.equal(repo.findById(1).auto_sync_enabled, 1);
      repo.setAutoSyncEnabled(1, false);
      assert.equal(repo.findById(1).auto_sync_enabled, 0);
      repo.setAutoSyncEnabled(1, true);
      assert.equal(repo.findById(1).auto_sync_enabled, 1);
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `, dbPath);

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('disabled persisted auto-sync never starts a background sync loop', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-device-disabled-'));
  const dbPath = path.join(dir, 'ams.db');

  const result = runIsolated(`
    const assert = require('node:assert/strict');
    const { initDatabase } = require('./src/config/database');

    (async () => {
      const db = await initDatabase();
      db.exec(\`
        CREATE TABLE device_configs (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          ip_address TEXT NOT NULL,
          port INTEGER NOT NULL DEFAULT 4370,
          model TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          auto_sync_enabled INTEGER NOT NULL DEFAULT 0
        );
      \`);
      db.prepare(
        'INSERT INTO device_configs (id, name, ip_address, auto_sync_enabled) VALUES (?, ?, ?, ?)'
      ).run(1, 'K40', '192.168.1.20', 0);

      const sync = require('./src/services/device/syncService');
      await sync.startAutoSync(1);
      const status = sync.getAutoSyncStatus(1);
      assert.equal(status.active, false);
      assert.equal(status.status, 'inactive');
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `, dbPath);

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('direct adapter honors manager-provided timeout and single-attempt policy', async () => {
  const adapter = new ZKTecoAdapter({
    id: 1,
    ip_address: '192.168.1.20',
    port: 4370,
  });

  let received = null;
  adapter._device = {
    connect: async (timeout, attempts) => {
      received = { timeout, attempts };
      return { sessionId: 1 };
    },
  };

  await adapter.connect(12500, 1);
  assert.deepEqual(received, { timeout: 12500, attempts: 1 });
  assert.equal(adapter.connected, true);
});
