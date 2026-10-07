const settingsRepository = require('../repositories/settingsRepository');
const { DEFAULT_SETTINGS, SETTINGS_META, SETTINGS_GROUPS, loadSettings } = require('../services/settings');
const { syncOrg } = require('../services/sandwichSync');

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
    const settings = await settingsRepository.getSettings();
    res.json({ settings, meta: SETTINGS_META, groups: SETTINGS_GROUPS });
  } catch (error) {
    console.error('Get settings error:', error);
    res.json({ settings: DEFAULT_SETTINGS, meta: SETTINGS_META, groups: SETTINGS_GROUPS });
  }
}

async function updateSettings(req, res) {
  try {
    const updates = req.body;
    const allowed = Object.keys(DEFAULT_SETTINGS);
    const filtered = {};
    for (const [key, value] of Object.entries(updates)) {
      if (allowed.includes(key)) filtered[key] = value;
    }

    const affectsSandwich = Object.keys(filtered).some(k => SANDWICH_SENSITIVE_KEYS.has(k));

    await settingsRepository.upsertMany(filtered);
    const settings = await loadSettings();

    if (affectsSandwich) {
      await syncOrg().catch(err => console.error('Sandwich resync after settings change failed:', err));
    }

    res.json({ message: 'Settings updated', settings, meta: SETTINGS_META, groups: SETTINGS_GROUPS });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = { getSettings, updateSettings };
