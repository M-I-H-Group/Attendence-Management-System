const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const protocol = require('../../shared/gatewayProtocol');
const { GatewayManager } = require('../src/gateway/gatewayManager');

class FakeWebSocket extends EventEmitter {
  static OPEN = 1;
  static instances = [];

  constructor() {
    super();
    this.readyState = 0;
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open');
  }

  receive(message) {
    this.emit('message', JSON.stringify(message));
  }

  send(raw) {
    this.sent.push(JSON.parse(String(raw)));
  }

  close() {
    this.readyState = 3;
  }
}

function identityStore() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const installationId = 'inst_' + 'g'.repeat(24);
  return {
    publicIdentity() {
      return {
        installationId,
        publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
      };
    },
    privateKeyPem() {
      return privateKey.export({ type: 'pkcs8', format: 'pem' });
    },
  };
}

function waitFor(predicate, timeoutMs = 500) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const poll = () => {
      const result = predicate();
      if (result) return resolve(result);
      if (Date.now() - startedAt >= timeoutMs) {
        return reject(new Error('Timed out waiting for Gateway output.'));
      }
      setTimeout(poll, 5);
    };
    poll();
  });
}

test('office Gateway forwards executor progress before the final command response', async () => {
  FakeWebSocket.instances = [];
  const manager = new GatewayManager({
    WebSocketImpl: FakeWebSocket,
    identityStore: identityStore(),
    protocol,
    logger: { warn() {} },
    async executor({ onProgress }) {
      onProgress({ stage: 'reading', fetched: 40, total: 100 });
      return { success: true };
    },
  });
  manager.configure({ gateway_enabled: true, relay_url: 'wss://relay.example.com' });

  try {
    await manager.start();
    const socket = FakeWebSocket.instances[0];
    socket.open();
    socket.receive({ type: 'gateway.ready' });
    socket.receive({
      type: 'command.forward',
      requestId: 'request-1',
      clientId: 'inst_' + 'c'.repeat(24),
      action: 'attendance.pull',
      deviceId: 1,
      payload: {},
    });

    await waitFor(() => socket.sent.find((message) => message.type === 'command.response'));
    const progress = socket.sent.find((message) => message.type === 'command.progress');
    const response = socket.sent.find((message) => message.type === 'command.response');

    assert.ok(progress);
    assert.equal(progress.requestId, 'request-1');
    assert.equal(progress.action, 'attendance.pull');
    assert.deepEqual(progress.payload, { stage: 'reading', fetched: 40, total: 100 });
    assert.equal(response.payload.ok, true);
  } finally {
    await manager.stop();
  }
});
