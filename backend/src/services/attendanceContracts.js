function isStrictDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizeTime(value) {
  if (value == null || value === '') return null;
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
}

function normalizeIdList(values) {
  if (!Array.isArray(values)) return [];
  const ids = [];
  for (const value of values) {
    const raw = String(value).trim();
    if (!/^\d+$/.test(raw)) continue;
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    ids.push(id);
  }
  return [...new Set(ids)];
}

function ok(value) {
  return { valid: true, value };
}

function fail(error) {
  return { valid: false, error };
}

function normalizeBulkMarkPayload(payload = {}) {
  const employeeIds = normalizeIdList(payload.employee_ids);
  if (employeeIds.length === 0) return fail('At least one valid employee_id is required.');
  if (!isStrictDate(payload.date)) return fail('A valid date in YYYY-MM-DD format is required.');

  const notes = payload.notes == null || String(payload.notes).trim() === ''
    ? null
    : String(payload.notes).trim();
  const isOvertime = !!payload.is_overtime;
  const entries = [];

  const hasModernTimes = payload.check_in_time != null || payload.check_out_time != null;
  if (hasModernTimes) {
    if (payload.check_in_time != null && payload.check_in_time !== '') {
      const time = normalizeTime(payload.check_in_time);
      if (!time) return fail('check_in_time must be a valid 24-hour time.');
      entries.push({ check_type: 'check_in', check_time: `${payload.date} ${time}`, is_overtime: isOvertime ? 1 : 0 });
    }

    if (payload.check_out_time != null && payload.check_out_time !== '') {
      const time = normalizeTime(payload.check_out_time);
      if (!time) return fail('check_out_time must be a valid 24-hour time.');
      entries.push({ check_type: 'check_out', check_time: `${payload.date} ${time}`, is_overtime: isOvertime ? 1 : 0 });
    }
  } else {
    const checkType = payload.check_type;
    if (!['check_in', 'check_out'].includes(checkType)) {
      return fail('Provide check_in_time/check_out_time or a valid check_type.');
    }
    const defaultTime = checkType === 'check_in' ? '09:00:00' : '17:00:00';
    entries.push({ check_type: checkType, check_time: `${payload.date} ${defaultTime}`, is_overtime: isOvertime ? 1 : 0 });
  }

  if (entries.length === 0) return fail('At least one attendance time is required.');

  return ok({
    employee_ids: employeeIds,
    date: payload.date,
    notes,
    entries,
  });
}

function normalizeOverrideReason(value) {
  const reason = value == null ? '' : String(value).trim();
  if (!reason) return fail('An override reason is required for this attendance change.');
  if (reason.length > 500) return fail('Override reason must be 500 characters or fewer.');
  return ok(reason);
}

function normalizeBulkDeletePayload(payload = {}) {
  const ids = normalizeIdList(payload.ids);
  const overrideReason = payload.override_reason == null ? null : String(payload.override_reason).trim() || null;

  if (ids.length > 0) {
    return ok({ mode: 'ids', ids, override_reason: overrideReason });
  }

  const employeeIds = normalizeIdList(payload.employee_ids);
  if (employeeIds.length === 0) {
    return fail('Provide attendance record ids or at least one valid employee_id.');
  }
  if (!isStrictDate(payload.from) || !isStrictDate(payload.to) || payload.from > payload.to) {
    return fail('A valid from/to date range is required.');
  }

  return ok({
    mode: 'range',
    employee_ids: employeeIds,
    from: payload.from,
    to: payload.to,
    override_reason: overrideReason,
  });
}

module.exports = {
  isStrictDate,
  normalizeTime,
  normalizeIdList,
  normalizeBulkMarkPayload,
  normalizeBulkDeletePayload,
  normalizeOverrideReason,
};
