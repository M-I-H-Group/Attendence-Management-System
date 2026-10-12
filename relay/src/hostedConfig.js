const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function invalid(message) {
  const error = new Error(message);
  error.code = 'HOSTED_RELAY_CONFIG_INVALID';
  throw error;
}

function hostedConfig(env = process.env) {
  if (env.AMS_RELAY_MODE !== 'hosted') invalid('Hosted relay requires AMS_RELAY_MODE=hosted.');
  const host = env.HOST || '0.0.0.0';
  if (host !== '0.0.0.0' && host !== '::') invalid('Hosted relay must bind to the hosting platform interface.');
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid('Hosted relay PORT must be a valid TCP port.');

  const dataDir = env.AMS_RELAY_DATA_DIR;
  if (!dataDir || !path.isAbsolute(dataDir)) invalid('AMS_RELAY_DATA_DIR must be an absolute persistent volume path.');
  if (env.RAILWAY_PROJECT_ID && env.RAILWAY_VOLUME_MOUNT_PATH !== dataDir) {
    invalid('Railway relay requires a real mounted persistent volume at AMS_RELAY_DATA_DIR.');
  }
  let dir;
  try {
    const stat = fs.lstatSync(dataDir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Not a regular directory.');
    fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
    dir = fs.realpathSync(dataDir);
  } catch (_) {
    invalid('Hosted relay persistent volume is missing or not writable. Refusing ephemeral identity state.');
  }
  const gatewayId = String(env.AMS_RELAY_GATEWAY_ID || '');
  if (!/^inst_[A-Za-z0-9_-]{20,80}$/.test(gatewayId)) {
    invalid('Preapproved AMS_RELAY_GATEWAY_ID is required.');
  }
  const encoded = String(env.AMS_RELAY_GATEWAY_PUBLIC_KEY_B64 || '');
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 1600) {
    invalid('Preapproved office public key must be base64-encoded PEM.');
  }
  let publicKeyPem;
  try {
    publicKeyPem = Buffer.from(encoded, 'base64').toString('utf8');
    const key = crypto.createPublicKey(publicKeyPem);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('Not an Ed25519 key.');
    if (key.export({ type: 'spki', format: 'pem' }).trim() !== publicKeyPem.trim()) {
      throw new Error('Noncanonical office key.');
    }
  } catch (_) {
    invalid('Preapproved office public key must be a valid Ed25519 SPKI PEM.');
  }
  return {
    host,
    port,
    storePath: path.join(dir, 'relay-store.json'),
    approvedGatewayIdentity: { installationId: gatewayId, publicKeyPem },
  };
}

module.exports = { hostedConfig };
