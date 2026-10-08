const fs = require('node:fs');
const path = require('node:path');

const EMPTY = () => ({
  version: 1,
  gateways: {},
  clients: {},
  authorizations: {},
});

class RelayStore {
  constructor(filePath) {
    this.filePath = path.resolve(String(filePath || ''));
    this.state = this._load();
  }

  _load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return EMPTY();
    try {
      const value = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return {
        version: 1,
        gateways: value.gateways || {},
        clients: value.clients || {},
        authorizations: value.authorizations || {},
      };
    } catch (_) {
      return EMPTY();
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = this.filePath + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(temp, this.filePath);
  }

  registerIdentity(role, id, publicKeyPem) {
    const bucket = role === 'gateway' ? this.state.gateways : this.state.clients;
    const existing = bucket[id];
    if (existing && existing.public_key_pem !== publicKeyPem) {
      const error = new Error('Identity public key does not match the registered key.');
      error.code = 'IDENTITY_KEY_MISMATCH';
      throw error;
    }
    if (!existing) {
      bucket[id] = {
        public_key_pem: publicKeyPem,
        created_at: new Date().toISOString(),
      };
      this._save();
    }
    return bucket[id];
  }

  publicKey(role, id) {
    const bucket = role === 'gateway' ? this.state.gateways : this.state.clients;
    return bucket[id]?.public_key_pem || null;
  }

  authorize(gatewayId, clientId) {
    if (!this.state.authorizations[gatewayId]) this.state.authorizations[gatewayId] = [];
    if (!this.state.authorizations[gatewayId].includes(clientId)) {
      this.state.authorizations[gatewayId].push(clientId);
      this._save();
    }
  }

  isAuthorized(gatewayId, clientId) {
    return (this.state.authorizations[gatewayId] || []).includes(clientId);
  }

  clientsForGateway(gatewayId) {
    return [...(this.state.authorizations[gatewayId] || [])];
  }

  revoke(gatewayId, clientId) {
    const current = this.state.authorizations[gatewayId] || [];
    const next = current.filter((value) => value !== clientId);
    if (next.length === current.length) return false;
    this.state.authorizations[gatewayId] = next;
    this._save();
    return true;
  }

  gatewaysForClient(clientId) {
    return Object.entries(this.state.authorizations)
      .filter(([, clients]) => clients.includes(clientId))
      .map(([gatewayId]) => gatewayId);
  }
}

module.exports = { RelayStore };
