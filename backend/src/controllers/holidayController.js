const holidayRepository = require('../repositories/holidayRepository');
const { syncAffectedEmployees } = require('../services/sandwichSync');
const { addDays, toDateKey } = require('../services/sandwichPolicy');
const { parseId, isValidDate } = require('../utils/validate');

const SYNC_PAD_DAYS = 40;

async function syncAroundDate(date) {
  if (!date) return;
  const key = toDateKey(date);
  await syncAffectedEmployees(null, addDays(key, -SYNC_PAD_DAYS), addDays(key, SYNC_PAD_DAYS));
}

async function listHolidays(req, res) {
  try {
    const { year } = req.query;
    const holidays = await holidayRepository.list({ year });
    res.json({ holidays });
  } catch (error) {
    console.error('List holidays error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function createHoliday(req, res) {
  try {
    const { name, date, description, is_recurring } = req.body;
    if (!name || !date) {
      return res.status(400).json({ error: 'Name and date are required.' });
    }
    if (!isValidDate(date)) {
      return res.status(400).json({ error: 'Invalid date format.' });
    }
    const holiday = await holidayRepository.create({
      name,
      date,
      description,
      is_recurring,
      created_by: null,
    });
    await syncAroundDate(date);
    res.status(201).json({ message: 'Holiday created', holiday });
  } catch (error) {
    console.error('Create holiday error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function updateHoliday(req, res) {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid holiday ID.' });
    const { name, date, description, is_recurring } = req.body;
    if (date && !isValidDate(date)) {
      return res.status(400).json({ error: 'Invalid date format.' });
    }
    const existing = await holidayRepository.findById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Holiday not found.' });
    }
    const holiday = await holidayRepository.update(id, { name, date, description, is_recurring });
    await syncAroundDate(existing.date);
    await syncAroundDate(date);
    res.json({ message: 'Holiday updated', holiday });
  } catch (error) {
    console.error('Update holiday error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

async function deleteHoliday(req, res) {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid holiday ID.' });
    const existing = await holidayRepository.findById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Holiday not found.' });
    }
    await holidayRepository.remove(id);
    await syncAroundDate(existing.date);
    res.json({ message: 'Holiday deleted' });
  } catch (error) {
    console.error('Delete holiday error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = { listHolidays, createHoliday, updateHoliday, deleteHoliday };
