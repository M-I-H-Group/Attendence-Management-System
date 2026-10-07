const { getDb } = require('../config/database');
function db() { return getDb(); }

function list() {
  return db().prepare('SELECT * FROM device_configs ORDER BY created_at DESC').all();
}

function findById(id) {
  return db().prepare('SELECT * FROM device_configs WHERE id = ?').get(id) || null;
}

function findActiveDevices() {
  return db().prepare('SELECT * FROM device_configs WHERE is_active = 1').all();
}

function create({ name, ip_address, port, model, location }) {
  const result = db().prepare('INSERT INTO device_configs (name, ip_address, port, model, location) VALUES (?, ?, ?, ?, ?)').run(
    name, ip_address, port || 4370, model || 'ZKTeco K40 Pro', location || null
  );
  return findById(result.lastInsertRowid);
}

function update(id, { name, ip_address, port, model, location, is_active }) {
  db().prepare(`UPDATE device_configs SET
    name = COALESCE(?, name), ip_address = COALESCE(?, ip_address),
    port = COALESCE(?, port), model = COALESCE(?, model),
    location = COALESCE(?, location), is_active = COALESCE(?, is_active),
    updated_at = datetime('now')
    WHERE id = ?`).run(
    name || null, ip_address || null, port || null, model || null,
    location !== undefined ? location : null,
    is_active !== undefined ? (is_active ? 1 : 0) : null, id
  );
  return findById(id);
}

function remove(id) {
  db().prepare('DELETE FROM device_configs WHERE id = ?').run(id);
}

module.exports = { list, findById, findActiveDevices, create, update, remove };
