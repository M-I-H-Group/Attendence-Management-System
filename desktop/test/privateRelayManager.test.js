const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  PrivateRelayManager,
  TailscaleClient,
  createTailscaleLookup,
  parseTailscaleStatus,
} = require('../src/gateway/privateRelayManager');

class FakeRelayServer {
  static instances = [];

  constructor(options) {
    this.options = options;
    this.started = false;
    this.stopped = false;
    FakeRelayServer.instances.push(this);
  }

  async start() {
    this.started = true;
    return { host: this.options.host, port: this.options.port };
  }

  async stop() {
    this.stopped = true;
  }
}

function fakeTailscale(overrides = {}) {
  const calls = [];
  return {
    calls,
    async status() {
      calls.push(['status']);
      return {
        installed: true,
        connected: true,
        dnsName: 'office-pc.example-tailnet.ts.net',
      };
    },
    async serveStatus() {
      calls.push(['serveStatus']);
      return {};
    },
    async enableServe(options) {
      calls.push(['enableServe', options]);
    },
    async disableServe(options) {
      calls.push(['disableServe', options]);
    },
    ...overrides,
  };
}

test('private relay starts locally and exposes a fixed private WSS path', async () => {
  FakeRelayServer.instances = [];
  const tailscale = fakeTailscale();
  const manager = new PrivateRelayManager({
    RelayServerImpl: FakeRelayServer,
    tailscaleClient: tailscale,
    relayStorePath: 'C:\\AMS\\relay-store.json',
  });

  const events = [];
  manager.on('status', (status) => events.push(status.state));
  const status = await manager.start();

  assert.equal(status.state, 'running');
  assert.equal(status.local_url, 'ws://127.0.0.1:8787');
  assert.equal(status.remote_url, 'wss://office-pc.example-tailnet.ts.net/ams-relay');
  assert.equal(FakeRelayServer.instances[0].started, true);
  assert.deepEqual(tailscale.calls, [
    ['status'],
    ['serveStatus'],
    ['enableServe', { port: 8787, path: '/ams-relay' }],
  ]);
  assert.deepEqual(events, ['starting', 'running']);

  const stopped = await manager.stop({ disableServe: true });
  assert.equal(stopped.state, 'stopped');
  assert.equal(FakeRelayServer.instances[0].stopped, true);
  assert.deepEqual(tailscale.calls.at(-1), ['disableServe', { path: '/ams-relay' }]);
});

test('private relay reports a recoverable Tailscale sign-in error', async () => {
  const manager = new PrivateRelayManager({
    RelayServerImpl: FakeRelayServer,
    tailscaleClient: fakeTailscale({
      async status() {
        return { installed: true, connected: false, dnsName: '' };
      },
    }),
    relayStorePath: 'C:\\AMS\\relay-store.json',
  });

  await assert.rejects(
    manager.start(),
    (error) => error.code === 'TAILSCALE_NOT_CONNECTED'
  );
  assert.equal(manager.getStatus().state, 'error');
  assert.equal(manager.getStatus().error_code, 'TAILSCALE_NOT_CONNECTED');
});

test('private relay reports when Tailscale is not installed', async () => {
  const missing = Object.assign(new Error('Tailscale is not installed.'), {
    code: 'TAILSCALE_NOT_INSTALLED',
  });
  const manager = new PrivateRelayManager({
    RelayServerImpl: FakeRelayServer,
    tailscaleClient: fakeTailscale({
      async status() {
        throw missing;
      },
    }),
    relayStorePath: 'C:\\AMS\\relay-store.json',
  });

  await assert.rejects(manager.start(), missing);
  assert.equal(manager.getStatus().tailscale.installed, false);
  assert.equal(manager.getStatus().error_code, 'TAILSCALE_NOT_INSTALLED');
});

test('private relay does not replace another service using its fixed Serve path', async () => {
  FakeRelayServer.instances = [];
  const manager = new PrivateRelayManager({
    RelayServerImpl: FakeRelayServer,
    tailscaleClient: fakeTailscale({
      async serveStatus() {
        return { Web: { '/ams-relay': { Proxy: 'http://127.0.0.1:9999' } } };
      },
    }),
    relayStorePath: 'C:\\AMS\\relay-store.json',
  });

  await assert.rejects(
    manager.start(),
    (error) => error.code === 'TAILSCALE_SERVE_CONFLICT'
  );
  assert.equal(FakeRelayServer.instances.length, 0);
});

test('private relay stops its local listener when Tailscale Serve setup fails', async () => {
  FakeRelayServer.instances = [];
  const setupError = Object.assign(new Error('HTTPS approval is required.'), {
    code: 'TAILSCALE_SERVE_FAILED',
    actionUrl: 'https://login.tailscale.com/admin/machines',
  });
  const manager = new PrivateRelayManager({
    RelayServerImpl: FakeRelayServer,
    tailscaleClient: fakeTailscale({
      async enableServe() {
        throw setupError;
      },
    }),
    relayStorePath: 'C:\\AMS\\relay-store.json',
  });

  await assert.rejects(manager.start(), setupError);
  assert.equal(FakeRelayServer.instances[0].stopped, true);
  assert.equal(manager.getStatus().state, 'error');
  assert.equal(manager.getStatus().action_url, setupError.actionUrl);
});

test('Tailscale status parsing requires a running online node with DNS', () => {
  assert.deepEqual(parseTailscaleStatus(JSON.stringify({
    BackendState: 'Running',
    Self: {
      Online: true,
      DNSName: 'office-pc.example-tailnet.ts.net.',
    },
  })), {
    installed: true,
    connected: true,
    dnsName: 'office-pc.example-tailnet.ts.net',
  });

  assert.equal(parseTailscaleStatus('{}').connected, false);
  assert.throws(() => parseTailscaleStatus('not-json'), /invalid status/i);
});

test('Tailscale lookup resolves a shared peer even when Windows DNS cannot', async () => {
  const client = new TailscaleClient({
    async run(args) {
      assert.deepEqual(args, ['status', '--json']);
      return JSON.stringify({
        Peer: {
          'nodekey:shared': {
            Online: true,
            DNSName: 'sanam.tail8183ab.ts.net.',
            TailscaleIPs: ['100.117.210.52', 'fd7a:115c:a1e0::5f01:d2e8'],
          },
        },
      });
    },
  });
  const lookup = createTailscaleLookup(client, (_hostname, _options, callback) => {
    callback(Object.assign(new Error('Windows DNS failed'), { code: 'ENOTFOUND' }));
  });

  const result = await new Promise((resolve, reject) => {
    lookup('sanam.tail8183ab.ts.net', { family: 0 }, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address, family });
    });
  });

  assert.deepEqual(result, { address: '100.117.210.52', family: 4 });
});

test('Tailscale lookup distinguishes a missing share from ordinary DNS failure', async () => {
  const client = new TailscaleClient({
    async run() {
      return JSON.stringify({ Peer: {} });
    },
  });
  const lookup = createTailscaleLookup(client, (_hostname, _options, callback) => {
    callback(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }));
  });

  await assert.rejects(
    new Promise((resolve, reject) => {
      lookup('sanam.tail8183ab.ts.net', { family: 0 }, (error, address, family) => {
        if (error) reject(error);
        else resolve({ address, family });
      });
    }),
    (error) => error.code === 'TAILSCALE_PEER_NOT_FOUND'
  );
});

test('Tailscale client uses only the fixed Serve endpoint command surface', async () => {
  const calls = [];
  const client = new TailscaleClient({
    async run(args) {
      calls.push(args);
      if (args[0] === 'status') {
        return JSON.stringify({
          BackendState: 'Running',
          Self: { Online: true, DNSName: 'office.example.ts.net.' },
        });
      }
      if (args[1] === 'status') return '{}';
      return 'ok';
    },
  });

  await client.status();
  await client.serveStatus();
  await client.enableServe({ port: 8787, path: '/ams-relay' });
  await client.disableServe({ path: '/ams-relay' });

  assert.deepEqual(calls, [
    ['status', '--json'],
    ['serve', 'status', '--json'],
    ['serve', '--https=443', '--set-path=/ams-relay', '--bg', '--yes', '8787'],
    ['serve', '--https=443', '--set-path=/ams-relay', '--yes', 'off'],
  ]);
});
