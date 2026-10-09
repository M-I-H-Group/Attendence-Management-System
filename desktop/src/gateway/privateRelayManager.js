const { EventEmitter } = require('node:events');
const { execFile } = require('node:child_process');
const dns = require('node:dns');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const DEFAULT_PORT = 8787;
const DEFAULT_PATH = '/ams-relay';
const LOCAL_HOST = '127.0.0.1';

function relayError(message, code, details = {}) {
  return Object.assign(new Error(message), { code, ...details });
}

function findActionUrl(value) {
  const candidates = String(value || '').match(/https:\/\/[^\s<>'"]+/gi) || [];
  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate.replace(/[),.;]+$/, ''));
      if (parsed.protocol === 'https:' && (
        parsed.hostname === 'tailscale.com' || parsed.hostname.endsWith('.tailscale.com')
      )) {
        return parsed.toString();
      }
    } catch (_) {}
  }
  return '';
}

function parseTailscaleStatus(raw) {
  let parsed;
  try {
    parsed = JSON.parse(String(raw || '{}'));
  } catch (_) {
    throw relayError('Tailscale returned an invalid status response.', 'TAILSCALE_STATUS_INVALID');
  }

  const dnsName = String(parsed?.Self?.DNSName || '').replace(/\.$/, '');
  return {
    installed: true,
    connected: parsed?.BackendState === 'Running' && parsed?.Self?.Online === true && !!dnsName,
    dnsName,
  };
}

function normalizeDnsName(value) {
  return String(value || '').trim().replace(/\.$/, '').toLowerCase();
}

function findTailscalePeerAddress(raw, hostname, preferredFamily = 0) {
  let parsed;
  try {
    parsed = JSON.parse(String(raw || '{}'));
  } catch (_) {
    return null;
  }

  const target = normalizeDnsName(hostname);
  if (!target.endsWith('.ts.net')) return null;
  const peers = Object.values(parsed?.Peer || {});
  const peer = peers.find((candidate) => normalizeDnsName(candidate?.DNSName) === target);
  if (!peer?.Online) return null;

  const addresses = (peer.TailscaleIPs || [])
    .map((address) => ({ address: String(address || ''), family: net.isIP(String(address || '')) }))
    .filter((entry) => entry.family === 4 || entry.family === 6);
  if (preferredFamily === 4 || preferredFamily === 6) {
    return addresses.find((entry) => entry.family === preferredFamily) || null;
  }
  return addresses.find((entry) => entry.family === 4) || addresses[0] || null;
}

function createTailscaleLookup(tailscaleClient, systemLookup = dns.lookup) {
  return (hostname, options, callback) => {
    const lookupOptions = typeof options === 'number' ? { family: options } : (options || {});
    const finish = (entry) => {
      if (lookupOptions.all) callback(null, [entry]);
      else callback(null, entry.address, entry.family);
    };
    const fallback = () => systemLookup(hostname, options, (error, address, family) => {
      if (error && normalizeDnsName(hostname).endsWith('.ts.net')) {
        callback(Object.assign(
          new Error('The shared office PC is not visible in this Tailscale connection.'),
          { code: 'TAILSCALE_PEER_NOT_FOUND', cause: error }
        ));
        return;
      }
      callback(error, address, family);
    });

    tailscaleClient.resolveHostname(hostname, lookupOptions.family || 0)
      .then((entry) => {
        if (entry) finish(entry);
        else fallback();
      })
      .catch(() => fallback());
  };
}

function executableCandidates(environment = process.env) {
  const candidates = [
    environment.ProgramFiles && path.join(environment.ProgramFiles, 'Tailscale', 'tailscale.exe'),
    environment['ProgramFiles(x86)'] && path.join(environment['ProgramFiles(x86)'], 'Tailscale', 'tailscale.exe'),
    environment.LOCALAPPDATA && path.join(environment.LOCALAPPDATA, 'Tailscale', 'tailscale.exe'),
    'tailscale.exe',
  ].filter(Boolean);
  return [...new Set(candidates)];
}

function execute(executable, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    }, (error, stdout = '', stderr = '') => {
      if (!error) return resolve(String(stdout || stderr || '').trim());
      error.stdout = String(stdout || '');
      error.stderr = String(stderr || '');
      reject(error);
    });
  });
}

async function runInstalledTailscale(args) {
  let missingCount = 0;
  for (const executable of executableCandidates()) {
    if (path.isAbsolute(executable) && !fs.existsSync(executable)) {
      missingCount += 1;
      continue;
    }
    try {
      return await execute(executable, args);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        missingCount += 1;
        continue;
      }
      const output = `${error?.stdout || ''}\n${error?.stderr || ''}\n${error?.message || ''}`.trim();
      throw relayError(
        output || 'Tailscale could not complete the requested operation.',
        'TAILSCALE_COMMAND_FAILED',
        { actionUrl: findActionUrl(output) }
      );
    }
  }

  if (missingCount > 0) {
    throw relayError(
      'Tailscale is not installed. Install it once, sign in, then return to AMS.',
      'TAILSCALE_NOT_INSTALLED'
    );
  }
  throw relayError('Tailscale could not be located.', 'TAILSCALE_NOT_INSTALLED');
}

class TailscaleClient {
  constructor({ run = runInstalledTailscale } = {}) {
    this.run = run;
  }

  async status() {
    try {
      return parseTailscaleStatus(await this.run(['status', '--json']));
    } catch (error) {
      if (error?.code === 'TAILSCALE_NOT_INSTALLED') throw error;
      if (error?.code === 'TAILSCALE_STATUS_INVALID') throw error;
      throw relayError(
        'Tailscale is installed but its connection status could not be read.',
        'TAILSCALE_STATUS_FAILED',
        { actionUrl: error?.actionUrl || '' }
      );
    }
  }

  async resolveHostname(hostname, preferredFamily = 0) {
    const raw = await this.run(['status', '--json']);
    return findTailscalePeerAddress(raw, hostname, preferredFamily);
  }

  async serveStatus() {
    const raw = await this.run(['serve', 'status', '--json']);
    if (!String(raw || '').trim()) return {};
    try {
      return JSON.parse(raw);
    } catch (_) {
      throw relayError('Tailscale Serve returned an invalid status response.', 'TAILSCALE_SERVE_STATUS_INVALID');
    }
  }

  async enableServe({ port, path: servePath }) {
    try {
      return await this.run([
        'serve',
        '--https=443',
        `--set-path=${servePath}`,
        '--bg',
        '--yes',
        String(port),
      ]);
    } catch (error) {
      throw relayError(
        'Tailscale could not create the secure private relay address.',
        'TAILSCALE_SERVE_FAILED',
        { actionUrl: error?.actionUrl || findActionUrl(`${error?.stdout || ''}\n${error?.stderr || ''}\n${error?.message || ''}`) }
      );
    }
  }

  async disableServe({ path: servePath }) {
    try {
      return await this.run([
        'serve',
        '--https=443',
        `--set-path=${servePath}`,
        '--yes',
        'off',
      ]);
    } catch (error) {
      throw relayError(
        'The local relay stopped, but AMS could not remove its Tailscale Serve endpoint.',
        'TAILSCALE_SERVE_DISABLE_FAILED'
      );
    }
  }
}

class PrivateRelayManager extends EventEmitter {
  constructor({
    RelayServerImpl,
    tailscaleClient = new TailscaleClient(),
    relayStorePath,
    port = DEFAULT_PORT,
    servePath = DEFAULT_PATH,
    logger = console,
  } = {}) {
    super();
    if (typeof RelayServerImpl !== 'function') throw new Error('RelayServer implementation is required.');
    this.RelayServerImpl = RelayServerImpl;
    this.tailscaleClient = tailscaleClient;
    this.relayStorePath = relayStorePath;
    this.port = Number(port);
    this.servePath = servePath;
    this.logger = logger;
    this.relay = null;
    this.status = {
      state: 'stopped',
      connected: false,
      local_url: `ws://${LOCAL_HOST}:${this.port}`,
      remote_url: '',
      error: null,
      error_code: null,
      action_url: '',
      tailscale: {
        installed: null,
        connected: null,
        dns_name: '',
      },
    };
  }

  getStatus() {
    return JSON.parse(JSON.stringify(this.status));
  }

  _setStatus(patch) {
    this.status = {
      ...this.status,
      ...patch,
      tailscale: {
        ...this.status.tailscale,
        ...(patch.tailscale || {}),
      },
    };
    const current = this.getStatus();
    this.emit('status', current);
    return current;
  }

  async inspect() {
    try {
      const info = await this.tailscaleClient.status();
      return this._setStatus({
        tailscale: {
          installed: info.installed,
          connected: info.connected,
          dns_name: info.dnsName,
        },
      });
    } catch (error) {
      return this._setStatus({
        tailscale: {
          installed: error?.code === 'TAILSCALE_NOT_INSTALLED' ? false : true,
          connected: false,
          dns_name: '',
        },
        error: error.message,
        error_code: error.code || 'TAILSCALE_STATUS_FAILED',
        action_url: error.actionUrl || '',
      });
    }
  }

  _assertServePathAvailable(configuration) {
    const serialized = JSON.stringify(configuration || {});
    if (!serialized.includes(this.servePath)) return;
    const localTarget = `127.0.0.1:${this.port}`;
    if (!serialized.includes(localTarget)) {
      throw relayError(
        `Tailscale Serve path ${this.servePath} is already used by another local service.`,
        'TAILSCALE_SERVE_CONFLICT'
      );
    }
  }

  async start() {
    if (this.relay && this.status.state === 'running') return this.getStatus();
    this._setStatus({ state: 'starting', connected: false, error: null, error_code: null, action_url: '' });

    let relay = null;
    try {
      const info = await this.tailscaleClient.status();
      if (!info.connected) {
        throw relayError(
          'Tailscale is installed but not connected. Open Tailscale from the Windows tray and sign in.',
          'TAILSCALE_NOT_CONNECTED'
        );
      }

      this._assertServePathAvailable(await this.tailscaleClient.serveStatus());

      relay = new this.RelayServerImpl({
        host: LOCAL_HOST,
        port: this.port,
        storePath: this.relayStorePath,
        logger: this.logger,
      });
      await relay.start();
      await this.tailscaleClient.enableServe({ port: this.port, path: this.servePath });
      this.relay = relay;

      return this._setStatus({
        state: 'running',
        connected: true,
        remote_url: `wss://${info.dnsName}${this.servePath}`,
        error: null,
        error_code: null,
        action_url: '',
        tailscale: {
          installed: true,
          connected: true,
          dns_name: info.dnsName,
        },
      });
    } catch (error) {
      if (relay) {
        try { await relay.stop(); } catch (stopError) {
          this.logger.warn?.('[Private Relay] Local rollback failed:', stopError.message);
        }
      }
      this.relay = null;
      this._setStatus({
        state: 'error',
        connected: false,
        remote_url: '',
        error: error.message || 'Private relay startup failed.',
        error_code: error.code || 'PRIVATE_RELAY_START_FAILED',
        action_url: error.actionUrl || '',
        tailscale: {
          installed: error?.code === 'TAILSCALE_NOT_INSTALLED' ? false : true,
          connected: error?.code === 'TAILSCALE_NOT_CONNECTED' ? false : this.status.tailscale.connected,
        },
      });
      throw error;
    }
  }

  async stop({ disableServe = false } = {}) {
    this._setStatus({ state: 'stopping', connected: false, error: null, error_code: null, action_url: '' });
    const relay = this.relay;
    this.relay = null;
    if (relay) await relay.stop();

    if (disableServe) {
      try {
        await this.tailscaleClient.disableServe({ path: this.servePath });
      } catch (error) {
        this._setStatus({
          state: 'error',
          connected: false,
          remote_url: '',
          error: error.message,
          error_code: error.code || 'TAILSCALE_SERVE_DISABLE_FAILED',
        });
        throw error;
      }
    }

    return this._setStatus({
      state: 'stopped',
      connected: false,
      remote_url: '',
      error: null,
      error_code: null,
      action_url: '',
    });
  }
}

module.exports = {
  PrivateRelayManager,
  TailscaleClient,
  createTailscaleLookup,
  findTailscalePeerAddress,
  parseTailscaleStatus,
  findActionUrl,
};
