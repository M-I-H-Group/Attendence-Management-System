const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const RECONNECT_MIN_MS = 2000;
const RECONNECT_MAX_MS = 30000;

class RemoteGatewayClient extends EventEmitter {
  constructor({
    WebSocketImpl,
    identityStore,
    protocol,
    logger = console,
    commandTimeoutMs,
  } = {}) {
    super();
    this.WebSocketImpl = WebSocketImpl;
    this.identityStore = identityStore;
    this.protocol = protocol;
    this.logger = logger;
    this.commandTimeoutMs = commandTimeoutMs || protocol.remoteClientTimeoutMs;
    this.relayUrl = '';
    this.ws = null;
    this.state = 'disabled';
    this.stopping = false;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.lastError = null;
    this.gateways = [];
    this.pending = new Map();
  }

  configure({ relayUrl } = {}) {
    this.relayUrl = String(relayUrl || '').trim();
    return this.getStatus();
  }

  getStatus() {
    return {
      state: this.state,
      connected: this.state === 'connected',
      relay_url: this.relayUrl,
      client_id: this.identityStore.publicIdentity().installationId,
      last_error: this.lastError,
      gateways: this.gateways,
    };
  }

  _setState(state, error = null) {
    this.state = state;
    this.lastError = error ? String(error.message || error) : null;
    this.emit('status', this.getStatus());
  }

  _signed(type, extra = {}) {
    const identity = this.identityStore.publicIdentity();
    return this.protocol.createSignedEnvelope({
      type,
      actorId: identity.installationId,
      gatewayId: extra.gatewayId || '',
      requestId: extra.requestId || '',
      action: extra.action || '',
      payload: extra.payload ?? null,
      privateKeyPem: this.identityStore.privateKeyPem(),
    });
  }

  async start() {
    if (!this.relayUrl) {
      await this.stop();
      this._setState('disabled');
      return this.getStatus();
    }
    this.stopping = false;
    clearTimeout(this.reconnectTimer);
    await this._disconnect();
    this.reconnectAttempt = 0;
    this._connect();
    return this.getStatus();
  }

  async restart(config) {
    if (config) this.configure(config);
    await this.stop();
    return this.start();
  }

  async stop() {
    this.stopping = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    await this._disconnect();
    this._rejectPending(new Error('Remote gateway client stopped.'));
    this.reconnectAttempt = 0;
    this._setState(this.relayUrl ? 'stopped' : 'disabled');
  }

  _connect() {
    if (this.stopping || !this.relayUrl) return;
    this._setState('connecting');
    const ws = new this.WebSocketImpl(this.relayUrl);
    this.ws = ws;

    ws.on('open', () => {
      const identity = this.identityStore.publicIdentity();
      ws.send(JSON.stringify(this._signed('client.hello', {
        payload: { publicKey: identity.publicKeyPem },
      })));
    });

    ws.on('message', (raw) => this._handleMessage(raw));

    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopping) return;
      this._rejectPending(new Error('Relay connection closed.'));
      this.lastError = 'Relay connection closed.';
      this._scheduleReconnect();
    });

    ws.on('error', (error) => {
      this.lastError = error.message;
      this.emit('status', this.getStatus());
    });
  }

  _scheduleReconnect() {
    if (this.stopping || !this.relayUrl) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(RECONNECT_MIN_MS * Math.pow(2, this.reconnectAttempt - 1), RECONNECT_MAX_MS);
    this._setState('reconnecting', this.lastError);
    this.reconnectTimer = setTimeout(() => this._connect(), delay);
    this.reconnectTimer.unref?.();
  }

  async _disconnect() {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try { ws.close(1000, 'Remote client stopping'); } catch (_) {}
  }

  _send(message) {
    if (!this.ws || this.ws.readyState !== this.WebSocketImpl.OPEN) {
      throw new Error('Device relay is offline.');
    }
    this.ws.send(JSON.stringify(message));
  }

  claimPairingCode(code, timeoutMs = 10000) {
    const pairingCode = String(code || '').trim();
    if (!/^\d{8}$/.test(pairingCode)) {
      return Promise.reject(new Error('Pairing code must be 8 digits.'));
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.off('paired', onPaired);
        this.off('relay-error', onError);
      };
      const onPaired = (pairing) => {
        cleanup();
        resolve(pairing);
      };
      const onError = (message) => {
        cleanup();
        const error = new Error(message?.error || 'Pairing request was rejected.');
        error.code = message?.code || 'PAIRING_REJECTED';
        reject(error);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Pairing request timed out.'));
      }, timeoutMs);
      timer.unref?.();

      this.once('paired', onPaired);
      this.once('relay-error', onError);
      try {
        this._send(this._signed('pairing.claim', {
          payload: { code: pairingCode },
        }));
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  listGateways() {
    this._send(this._signed('gateway.list'));
  }

  command(gatewayId, action, deviceId, payload = {}, timeoutMs) {
    this.protocol.assertAllowedRemoteAction(action);
    const effectiveTimeoutMs = timeoutMs ?? this.commandTimeoutMs(action);
    const requestId = crypto.randomUUID();
    const message = this._signed('command.request', {
      gatewayId,
      requestId,
      action,
      payload: { deviceId: Number(deviceId), payload },
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('Remote gateway command timed out.'));
      }, effectiveTimeoutMs);
      timer.unref?.();

      this.pending.set(requestId, {
        resolve,
        reject,
        timer,
        gatewayId: String(gatewayId || ''),
        action: String(action || ''),
        deviceId: Number(deviceId || 0),
      });
      try {
        this._send(message);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  _handleMessage(raw) {
    let message;
    try { message = JSON.parse(String(raw)); } catch (_) { return; }

    if (message.type === 'client.ready') {
      this.reconnectAttempt = 0;
      this._setState('connected');
      this.listGateways();
      return;
    }

    if (message.type === 'pairing.accepted') {
      this.emit('paired', {
        gatewayId: message.gatewayId,
        online: !!message.online,
      });
      this.listGateways();
      return;
    }

    if (message.type === 'gateway.list.result') {
      this.gateways = Array.isArray(message.gateways) ? message.gateways : [];
      this.emit('gateways', this.gateways);
      this.emit('status', this.getStatus());
      return;
    }

    if (message.type === 'gateway.presence') {
      const gatewayId = String(message.gatewayId || '');
      const existing = this.gateways.find((gateway) => gateway.gatewayId === gatewayId);
      if (existing) existing.online = !!message.online;
      else this.gateways.push({ gatewayId, online: !!message.online });
      this.gateways = [...this.gateways];
      this.emit('gateways', this.gateways);
      this.emit('status', this.getStatus());
      return;
    }

    if (message.type === 'gateway.revoked') {
      const gatewayId = String(message.gatewayId || '');
      this.gateways = this.gateways.filter((gateway) => gateway.gatewayId !== gatewayId);
      this.emit('gateways', this.gateways);
      this.emit('status', this.getStatus());
      return;
    }

    if (message.type === 'command.progress') {
      const requestId = String(message.requestId || '');
      const pending = this.pending.get(requestId);
      if (!pending) return;
      this.emit('command-progress', {
        requestId,
        gatewayId: pending.gatewayId,
        action: pending.action,
        deviceId: pending.deviceId,
        progress: message.progress || {},
      });
      return;
    }

    if (message.type === 'command.result') {
      const pending = this.pending.get(String(message.requestId || ''));
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(String(message.requestId));
      if (message.ok) pending.resolve(message.result);
      else {
        const error = new Error(message.error || 'Remote device command failed.');
        error.code = message.code || 'REMOTE_COMMAND_FAILED';
        pending.reject(error);
      }
      return;
    }

    if (message.type === 'error') {
      this.emit('relay-error', message);
    }
  }

  _rejectPending(error) {
    for (const [requestId, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(requestId);
    }
  }
}

module.exports = { RemoteGatewayClient };
