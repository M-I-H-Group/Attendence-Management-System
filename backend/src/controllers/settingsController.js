const settingsRepository = require('../repositories/settingsRepository');
const { VISIBLE_SETTINGS_META, SETTINGS_GROUPS, loadSettings } = require('../services/settings');
const { syncOrg } = require('../services/sandwichSync');
const { validateSettingsUpdate } = require('../services/validateSettings');
const { assertSettingsSnapshot } = require('../services/editPreconditions');

const SANDWICH_SENSITIVE_KEYS = new Set([
  'sandwich_leave_enabled',
  'sandwich_holiday_max_days',
  'sandwich_include_weekends',
  'sandwich_include_holidays',
  'sandwich_detect_absences',
  'weekend_days',
]);

async function getSettings(req, res) {
  try {
    const settings = loadSettings({ strict: true });
    res.json({ settings, meta: VISIBLE_SETTINGS_META, groups: SETTINGS_GROUPS });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(503).json({ error: 'Unable to load saved settings. Do not edit until the database is available.' });
  }
}

async function updateSettings(req, res) {
  try {
    const current = loadSettings({ strict: true });
    const validation = validateSettingsUpdate(req.body, current);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const filtered = validation.values;

    assertSettingsSnapshot(req.body.expected_settings, current, filtered);
    const changed = Object.fromEntries(Object.entries(filtered).filter(([key,value]) => current[key] !== value));
    const affectsSandwich = Object.keys(changed).some(k => SANDWICH_SENSITIVE_KEYS.has(k));

    if (Object.keys(changed).length) settingsRepository.upsertMany(changed);
    const settings = loadSettings({ strict: true });

    if (affectsSandwich) {
      await syncOrg().catch(err => console.error('Sandwich resync after settings change failed:', err));
    }

    res.json({ message: 'Settings updated', settings, meta: VISIBLE_SETTINGS_META, groups: SETTINGS_GROUPS });
  } catch (error) {
    if (error.statusCode !== 409) console.error('Update settings error:', error);
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', ...(error.code ? { code: error.code } : {}) });
  }
}

module.exports = { getSettings, updateSettings };
