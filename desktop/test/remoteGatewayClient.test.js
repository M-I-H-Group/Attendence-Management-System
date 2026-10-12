const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const protocol = require('../../shared/gatewayProtocol');
const { RemoteGatewayClient } = require('../src/gateway/remoteClient');

class FakeWebSocket extends EventEmitter {
  static OPEN = 1;
  static instances = [];

  constructor(_url, options) {
    super();
    this.readyState = FakeWebSocket.OPEN;
    this.sent = [];
    this.options = options;
    FakeWebSocket.instances.push(this);
  }

  send(raw) {
    this.sent.push(JSON.parse(String(raw)));
  }

  open() {
    this.emit('open');
  }

  close() {
    this.readyState = 3;
  }

  receive(message) {
    this.emit('message', JSON.stringify(message));
  }
}

function identityStore() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicIdentity() {
      return {
        installationId: 'inst_' + 'c'.repeat(24),
        publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
      };
    },
    privateKeyPem() {
      return privateKey.export({ type: 'pkcs8', format: 'pem' });
    },
  };
}

test('remote client applies the action-specific deadline while awaiting a relay result', async () => {
  let timedAction = null;
  const client = new RemoteGatewayClient({
    WebSocketImpl: FakeWebSocket,
    identityStore: identityStore(),
    protocol,
    logger: { warn() {} },
    commandTimeoutMs(action) {
      timedAction = action;
      return 20;
    },
  });
  client.ws = new FakeWebSocket();

  try {
    const command = client.command(
      'inst_' + 'g'.repeat(24),
      'attendance.pull',
      1
    );
    const testDeadline = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Client did not apply the action-specific deadline.')), 250);
    });

    await assert.rejects(
      Promise.race([command, testDeadline]),
      /remote gateway command timed out/i
    );
    assert.equal(timedAction, 'attendance.pull');
    assert.equal(client.ws.sent[0].action, 'attendance.pull');
  } finally {
    await client.stop();
  }
});

test('remote client emits progress correlated to the pending command', async () => {
  FakeWebSocket.instances = [];
  const client = new RemoteGatewayClient({
    WebSocketImpl: FakeWebSocket,
    identityStore: identityStore(),
    protocol,
    logger: { warn() {} },
  });
  let command;

  try {
    client.configure({ relayUrl: 'wss://relay.example.com' });
    await client.start();
    const socket = FakeWebSocket.instances[0];
    socket.open();
    socket.receive({ type: 'client.ready', clientId: 'inst_' + 'c'.repeat(24) });

    const progressEvent = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for remote progress.')), 250);
      client.once('command-progress', (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });

    const gatewayId = 'inst_' + 'g'.repeat(24);
    command = client.command(gatewayId, 'attendance.pull', 7, {}, 1000);
    const request = socket.sent.find((message) => message.type === 'command.request');
    socket.receive({
      type: 'command.progress',
      requestId: request.requestId,
      gatewayId,
      action: 'attendance.pull',
      progress: { stage: 'processing', processed: 50, total: 100 },
    });

    assert.deepEqual(await progressEvent, {
      requestId: request.requestId,
      gatewayId,
      action: 'attendance.pull',
      deviceId: 7,
      progress: { stage: 'processing', processed: 50, total: 100 },
    });

    socket.receive({
      type: 'command.result',
      requestId: request.requestId,
      ok: true,
      result: { success: true },
    });
    await command;
  } finally {
    await client.stop();
    await command?.catch(() => {});
  }
});

test('remote client reports the real initial transport failure instead of a generic close', async () => {
  FakeWebSocket.instances = [];
  const client = new RemoteGatewayClient({
    WebSocketImpl: FakeWebSocket,
    identityStore: identityStore(),
    protocol,
    logger: { warn() {} },
  });

  try {
    client.configure({ relayUrl: 'wss://office.example-tailnet.ts.net/ams-relay' });
    await client.start();
    const connected = client.waitUntilConnected(250);
    const socket = FakeWebSocket.instances[0];
    const transportError = Object.assign(new Error('getaddrinfo ENOTFOUND office.example-tailnet.ts.net'), {
      code: 'ENOTFOUND',
    });
    socket.emit('error', transportError);
    socket.emit('close', 1006, Buffer.alloc(0));

    await assert.rejects(connected, /office sharing address.*internet connections/i);
    assert.match(client.getStatus().last_error, /office sharing address.*internet connections/i);
    assert.doesNotMatch(client.getStatus().last_error, /^Relay connection closed\.$/);
  } finally {
    await client.stop();
  }
});

test('revoked office gateway immediately rejects its pending remote commands', async () => {
  const client = new RemoteGatewayClient({
    WebSocketImpl: FakeWebSocket,
    identityStore: identityStore(),
    protocol,
    logger: { warn() {} },
  });
  const ws = new FakeWebSocket();
  client.ws = ws;
  const gatewayId = 'inst_' + 'g'.repeat(24);
  client.gateways = [{ gatewayId, online: true }];
  let notified = false;
  client.once('gateway-revoked', (value) => {
    assert.equal(value.gatewayId, gatewayId);
    notified = true;
  });
  try {
    const request = client.command(gatewayId, 'attendance.export.page', 7,
      { snapshot_id: 'test', page_index: 0 }, 1000);
    assert.equal(client.pending.size, 1);
    ws.receive({ type: 'gateway.revoked', gatewayId });
    await assert.rejects(request, (error) => error.code === 'GATEWAY_ACCESS_REVOKED');
    assert.equal(notified, true);
    assert.equal(client.pending.size, 0);
    assert.equal(client.gateways.length, 0);
  } finally {
    await client.stop();
  }
});
