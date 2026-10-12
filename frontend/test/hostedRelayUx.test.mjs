import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Office Remote Access supports hosted WSS without starting an office Cloudflare relay', () => {
  const source = fs.readFileSync(path.join(root, 'src/features/devices/RemoteAccessSettings.jsx'), 'utf8');
  assert.match(source, /Hosted relay \(recommended\)/);
  assert.match(source, /wss:\\\/\\\//);
  assert.match(source, /async function connectHostedRelay\(\)/);
  assert.match(source, /gateway_enabled: true/);
  assert.match(source, /cloud_relay_enabled: false/);
  assert.match(source, /AMS_RELAY_GATEWAY_PUBLIC_KEY_B64/);
  assert.match(source, /async function disconnectHostedRelay\(\)/);
});

test('Hosting never needs the K40 IP or the office private key', () => {
  const docker = fs.readFileSync(path.resolve(root, '../relay/Dockerfile'), 'utf8');
  const env = fs.readFileSync(path.resolve(root, '../relay/hosted.env.example'), 'utf8');
  const config = JSON.parse(fs.readFileSync(path.resolve(root, '../railway.json'), 'utf8'));
  assert.match(docker, /COPY shared\/gatewayProtocol\.js/);
  assert.match(env, /AMS_RELAY_GATEWAY_PUBLIC_KEY_B64/);
  assert.doesNotMatch(env, /PRIVATE_KEY_B64/);
  assert.equal(config.deploy.numReplicas, 1);
});
