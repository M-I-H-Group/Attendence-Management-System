const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  REQUIRED_RUNTIME_FILES, REQUIRED_DESKTOP_FILES,
  createRuntimeManifest, checkRuntimeManifest,
} = require('../scripts/runtimeIntegrity');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-package-integrity-'));
  const runtime = path.join(root, 'runtime');
  const desktop = path.join(root, 'desktop');
  for (const file of REQUIRED_RUNTIME_FILES) {
    const full = path.join(runtime, ...file.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'module:' + file + '\n');
  }
  for (const file of REQUIRED_DESKTOP_FILES) {
    const full = path.join(desktop, ...file.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'module:' + file + '\n');
  }
  return { root, runtime, desktop, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('Desktop staging inventories all relay and attendance security runtime modules', () => {
  const f = fixture();
  try {
    const manifest = createRuntimeManifest(f.runtime, f.desktop);
    assert.equal(manifest.schema_version, 1);
    assert.equal(Object.keys(manifest.required_runtime_files).length, REQUIRED_RUNTIME_FILES.length);
    assert.equal(checkRuntimeManifest(f.runtime, manifest), true);
    assert.equal(manifest.contains_database, false);
    assert.equal(manifest.contains_env, false);
  } finally { f.cleanup(); }
});

test('missing or modified backend, relay, shared or frontend code fails Desktop package staging', () => {
  const f = fixture();
  try {
    const manifest = createRuntimeManifest(f.runtime, f.desktop);
    const relay = path.join(f.runtime, 'relay', 'src', 'server.js');
    fs.writeFileSync(relay, 'modified signed relay');
    assert.throws(() => checkRuntimeManifest(f.runtime, manifest), /differs from manifest/);
    fs.unlinkSync(relay);
    assert.throws(() => createRuntimeManifest(f.runtime, f.desktop), /Missing or invalid/);
  } finally { f.cleanup(); }
});

test('staging rejects missing Desktop identity and attendance security modules', () => {
  const f = fixture();
  try {
    const keyStore = path.join(f.desktop, 'src', 'gateway', 'gatewayTrustStore.js');
    fs.unlinkSync(keyStore);
    assert.throws(() => createRuntimeManifest(f.runtime, f.desktop), /Missing or invalid/);
  } finally { f.cleanup(); }
});

test('incomplete or unsafe runtime manifests cannot pass final consistency verification', () => {
  const f = fixture();
  try {
    const manifest = createRuntimeManifest(f.runtime, f.desktop);
    const missing = structuredClone(manifest);
    delete missing.required_runtime_files['backend/src/services/device/attendanceExportService.js'];
    assert.throws(() => checkRuntimeManifest(f.runtime, missing), /exact required modules/);
    const flags = structuredClone(manifest);
    flags.contains_database = true;
    assert.throws(() => checkRuntimeManifest(f.runtime, flags), /incorrectly declares private data/);
  } finally { f.cleanup(); }
});
