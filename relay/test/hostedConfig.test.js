const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hostedConfig } = require('../src/hostedConfig');
const { RelayServer } = require('../src/server');
const WebSocket = require('ws');
const protocol = require('../../shared/gatewayProtocol');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-hosted-relay-'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'pem' });
  const env = {
    AMS_RELAY_MODE: 'hosted',
    HOST: '0.0.0.0',
    PORT: '8080',
    AMS_RELAY_DATA_DIR: dir,
    AMS_RELAY_GATEWAY_ID: 'inst_' + 'a'.repeat(24),
    AMS_RELAY_GATEWAY_PUBLIC_KEY_B64: Buffer.from(key).toString('base64'),
  };
  return { env, dir, key, privateKey, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('hosted relay boot uses a writable persistent directory and exactly preapproved public identity', () => {
  const f = fixture();
  try {
    const config = hostedConfig(f.env);
    assert.equal(config.host, '0.0.0.0');
    assert.equal(config.port, 8080);
    assert.equal(config.storePath, path.join(f.dir, 'relay-store.json'));
    assert.deepEqual(config.approvedGatewayIdentity, {
      installationId: f.env.AMS_RELAY_GATEWAY_ID,
      publicKeyPem: f.key,
    });
    const first = new RelayServer({ ...config, port: 0, host: '127.0.0.1' });
    assert.equal(first.requirePreProvisionedGateway, true);
    assert.equal(first.store.publicKey('gateway', f.env.AMS_RELAY_GATEWAY_ID), f.key);
    const recovered = new RelayServer({ ...config, port: 0, host: '127.0.0.1' });
    assert.equal(recovered.store.publicKey('gateway', f.env.AMS_RELAY_GATEWAY_ID), f.key);
  } finally { f.cleanup(); }
});

test('hosted mode refuses missing identity, malformed public key, invalid PORT and missing volume', () => {
  const f = fixture();
  try {
    for (const patch of [
      { AMS_RELAY_MODE: 'local' },
      { AMS_RELAY_GATEWAY_ID: '' },
      { AMS_RELAY_GATEWAY_PUBLIC_KEY_B64: 'not-base64-PEM' },
      { PORT: '-1' },
      { PORT: '8787.1' },
      { HOST: '127.0.0.1' },
      { RAILWAY_PROJECT_ID: 'test-project-id' },
      { RAILWAY_PROJECT_ID: 'test-project-id', RAILWAY_VOLUME_MOUNT_PATH: path.join(f.dir, 'wrong') },
      { AMS_RELAY_DATA_DIR: '/data/not-a-real-ams-test-mount-123456' },
    ]) {
      assert.throws(() => hostedConfig({ ...f.env, ...patch }),
        (error) => error.code === 'HOSTED_RELAY_CONFIG_INVALID');
    }
  } finally { f.cleanup(); }
});

test('host cannot be reprovisioned to a second office identity after restart', () => {
  const f = fixture();
  try {
    const config = hostedConfig(f.env);
    new RelayServer(config);
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const different = publicKey.export({ type: 'spki', format: 'pem' });
    assert.throws(() => new RelayServer({
      ...config,
      approvedGatewayIdentity: {
        installationId: f.env.AMS_RELAY_GATEWAY_ID,
        publicKeyPem: different,
      },
    }), (error) => error.code === 'IDENTITY_KEY_MISMATCH');
  } finally { f.cleanup(); }
});

test('an unaffiliated remote Desktop does not persist public keys until office approval', async () => {
  const f = fixture();
  const relay = new RelayServer({
    ...hostedConfig(f.env), host: '127.0.0.1', port: 0,
    logger: { warn() {} },
  });
  let ws;
  try {
    const address = await relay.start();
    ws = await new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
      socket.once('open', () => resolve(socket));
      socket.once('error', reject);
    });
    const id = 'inst_' + 'r'.repeat(24);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Remote hello timed out')), 2500);
      ws.on('message', (raw) => {
        const payload = JSON.parse(String(raw));
        if (payload.type === 'client.ready') {
          clearTimeout(timer);
          resolve(payload);
        }
      });
    });
    ws.send(JSON.stringify(protocol.createSignedEnvelope({
      type: 'client.hello', actorId: id,
      payload: { publicKey: publicKey.export({ type: 'spki', format: 'pem' }) },
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    })));
    assert.equal((await ready).clientId, id);
    assert.deepEqual(Object.keys(relay.store.state.clients), []);
    assert.deepEqual(relay.store.clientsForGateway(f.env.AMS_RELAY_GATEWAY_ID), []);
  } finally {
    ws?.close();
    await relay.stop();
    f.cleanup();
  }
});

test('Railway supplied persistent mount metadata must point at the configured storage directory', () => {
  const f = fixture();
  try {
    assert.equal(hostedConfig({
      ...f.env,
      RAILWAY_PROJECT_ID: 'test-project-id',
      RAILWAY_VOLUME_MOUNT_PATH: f.dir,
    }).storePath, path.join(f.dir, 'relay-store.json'));
  } finally { f.cleanup(); }
});
