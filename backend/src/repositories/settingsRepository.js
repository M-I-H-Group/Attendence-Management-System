const { getDb } = require('../config/database');
function db() { return getDb(); }

function getSettings() {
  return db().prepare('SELECT setting_key, setting_value FROM system_settings').all();
}

function upsertMany(updates) {
  const upsert = db().prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value');
  db().exec('BEGIN');
  for (const [key, value] of Object.entries(updates)) {
    upsert.run(key, String(value));
  }
  db().exec('COMMIT');
}

module.exports = { getSettings, upsertMany };
