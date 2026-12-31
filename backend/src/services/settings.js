const { getDb } = require('../config/database');
function db() { return getDb(); }

const settingsCache = new Map();
const SETTINGS_CACHE_TTL_MS = 30 * 1000;

const DEFAULT_SETTINGS = {
  company_name: 'MIH Group Pvt Ltd',
  company_address: '',
  company_phone: '',
  company_email: '',
  timezone: 'Asia/Kathmandu',
  date_format: 'YYYY-MM-DD',
  date_system: 'AD',
  first_day_of_week: '0',

  shift_start: '10:00',
  shift_end: '18:00',
  grace_period_minutes: '15',
  late_threshold_minutes: '15',
  overtime_threshold_hours: '8',
  weekend_days: '0,6',
  working_hours_full_day: '7.5',
  working_hours_half_day: '3.5',
  enable_grace_period: 'true',
  enable_overtime_tracking: 'true',
  enable_split_shift_punching: 'false',
  max_daily_punch_sessions: '1',
  half_day_cutoff_time: '12:00',
  max_early_check_in_minutes: '30',
  min_check_in_interval_hours: '1',

  leave_types: 'sick,casual,annual,maternity,paternity,unpaid,other',
  annual_leave_days_per_year: '20',
  sick_leave_days_per_year: '12',
  casual_leave_days_per_year: '5',
  carry_forward_leave: 'false',
  max_consecutive_leave_days: '30',
  require_leave_approval: 'true',

  sandwich_leave_enabled: 'true',
  sandwich_holiday_max_days: '2',
  sandwich_include_weekends: 'true',
  sandwich_include_holidays: 'true',
  sandwich_detect_absences: 'true',

  require_check_out: 'true',
  auto_approve_overtime: 'false',
  attendance_cutoff_days: '7',
  allow_future_attendance: 'false',
  rounding_rule: 'none',
  duplicate_punch_interval_minutes: '2',
  lunch_window_start: '12:00',
  lunch_window_end: '15:00',
  half_day_auto_enabled: 'true',
  half_day_auto_after: '13:00',
  half_day_start_time: '14:00',
  half_day_leave_before: '15:00',
  half_day_lunch_minutes: '30',
  missing_checkout_after: '19:00',
  // Set by the one-time upgrade in services/workday/policyMigration.js.
  attendance_policy_version: '2',
  attendance_hours_mode: 'every_valid_pair',
  formatted_standard_check_in: '10:00',
  formatted_standard_check_out: '18:00',
  standard_lunch_minutes: '30',
  formatted_correction_window_minutes: '10',

  auto_sync_interval_minutes: '0',
  sync_interval_seconds: '300',
  default_device_model: 'ZKTeco K40 Pro',
  connection_timeout_seconds: '8',
  device_retry_attempts: '2',

  email_notifications_enabled: 'false',
  notify_on_late_arrival: 'false',
  notify_on_absent: 'false',
  notify_on_leave_request: 'true',
  notify_admin_on_device_offline: 'false',

  attendance_rate_excellent: '90',
  attendance_rate_good: '75',
};

function loadSettings({ strict = false } = {}) {
  const fresh = { ...DEFAULT_SETTINGS };
  try {
    const rows = db().prepare('SELECT setting_key, setting_value FROM system_settings').all();
    for (const row of rows) {
      fresh[row.setting_key] = row.setting_value;
    }
  } catch (error) { if (strict) throw error; /* legacy internal fallback */ }
  settingsCache.set('main', { data: fresh, loadedAt: Date.now() });
  return fresh;
}

function getCachedSettings() {
  const entry = settingsCache.get('main');
  if (!entry || Date.now() - entry.loadedAt > SETTINGS_CACHE_TTL_MS) {
    if (!entry) settingsCache.set('main', { data: { ...DEFAULT_SETTINGS }, loadedAt: Date.now() });
    try { loadSettings(); } catch { /* non-fatal */ }
    return settingsCache.get('main').data;
  }
  return entry.data;
}

function warmUpSettings() {
  try { loadSettings(); } catch { /* non-fatal */ }
}

function getShiftStartHour(settings) {
  const ss = (settings || DEFAULT_SETTINGS).shift_start || '09:00';
  return parseInt(ss.split(':')[0], 10);
}

function getShiftStartMinute(settings) {
  const ss = (settings || DEFAULT_SETTINGS).shift_start || '09:00';
  return parseInt(ss.split(':')[1], 10);
}

function getShiftEndHour(settings) {
  const se = (settings || DEFAULT_SETTINGS).shift_end || '17:00';
  return parseInt(se.split(':')[0], 10);
}

function getShiftEndMinute(settings) {
  const se = (settings || DEFAULT_SETTINGS).shift_end || '17:00';
  return parseInt(se.split(':')[1], 10);
}

function getWeekendDays(settings) {
  const ws = (settings || DEFAULT_SETTINGS).weekend_days || '0,6';
  return ws.split(',').map(s => parseInt(s.trim(), 10));
}

function getSandwichPolicy(settings) {
  const s = settings || DEFAULT_SETTINGS;
  const maxBlockDays = parseInt(s.sandwich_holiday_max_days, 10);
  return {
    enabled: s.sandwich_leave_enabled === 'true',
    maxBlockDays: Number.isFinite(maxBlockDays) ? Math.max(0, maxBlockDays) : 2,
    includeWeekends: s.sandwich_include_weekends !== 'false',
    includeHolidays: s.sandwich_include_holidays !== 'false',
    detectAbsences: s.sandwich_detect_absences !== 'false',
  };
}

function isWeekend(settings, dayOfWeek) {
  return getWeekendDays(settings).includes(dayOfWeek);
}

function isBs(settings) {
  return (settings || DEFAULT_SETTINGS).date_system === 'BS';
}

function getEmployeeShift(employee, settings) {
  const s = settings || DEFAULT_SETTINGS;
  if (!employee) {
    return {
      shift_start: s.shift_start,
      shift_end: s.shift_end,
      grace_period_minutes: parseInt(s.grace_period_minutes, 10) || 15,
      late_threshold_minutes: parseInt(s.late_threshold_minutes, 10) || 15,
      working_hours_full_day: parseFloat(s.working_hours_full_day) || 8,
      working_hours_half_day: parseFloat(s.working_hours_half_day) || 4,
    };
  }
  return {
    shift_start: employee.shift_start || s.shift_start,
    shift_end: employee.shift_end || s.shift_end,
    grace_period_minutes: employee.grace_period_minutes != null ? employee.grace_period_minutes : (parseInt(s.grace_period_minutes, 10) || 15),
    late_threshold_minutes: employee.late_threshold_minutes != null ? employee.late_threshold_minutes : (parseInt(s.late_threshold_minutes, 10) || 15),
    working_hours_full_day: employee.working_hours_full_day != null ? employee.working_hours_full_day : (parseFloat(s.working_hours_full_day) || 8),
    working_hours_half_day: employee.working_hours_half_day != null ? employee.working_hours_half_day : (parseFloat(s.working_hours_half_day) || 4),
  };
}

function getDuplicatePunchGapMs(settings) {
  const minutes = parseInt((settings && settings.duplicate_punch_interval_minutes) || '0', 10);
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  return minutes * 60 * 1000;
}

function getPunchSessionPolicy(settings) {
  const s = settings || DEFAULT_SETTINGS;
  const enabled = s.enable_split_shift_punching === 'true';
  const requested = parseInt(s.max_daily_punch_sessions || '1', 10);
  const maxSessions = enabled ? Math.min(Math.max(Number.isFinite(requested) ? requested : 1, 1), 4) : 1;
  return {
    enabled,
    maxSessions,
    isMultiSession: enabled && maxSessions > 1,
    maxPunchEvents: maxSessions * 2,
  };
}

function getTimezoneOffset(timezone, at = new Date()) {
  const tz = timezone || 'Asia/Kathmandu';
  const instant = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(instant.getTime())) return 0;

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant);

    const values = {};
    for (const part of parts) {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
    }

    const asUtc = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second
    );
    return Math.round((asUtc - instant.getTime()) / 60000);
  } catch (_) {
    return 0;
  }
}

function todayInTimezone(timezone) {
  const tz = timezone || 'Asia/Kathmandu';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch (_) {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

const SETTINGS_META = {
  company_name: { label: 'Company Name', type: 'text', group: 'company', placeholder: 'Your Company Name' },
  company_address: { label: 'Company Address', type: 'text', group: 'company', placeholder: '123 Main St, City' },
  company_phone: { label: 'Company Phone', type: 'text', group: 'company', placeholder: '+1 234 567 8900' },
  company_email: { label: 'Company Email', type: 'text', group: 'company', placeholder: 'info@company.com' },
  timezone: {
    label: 'Timezone', type: 'select', group: 'regional',
    options: [
      { value: 'Asia/Kathmandu', label: 'Asia/Kathmandu' },
      { value: 'Asia/Kolkata', label: 'Asia/Kolkata' },
      { value: 'Asia/Dhaka', label: 'Asia/Dhaka' },
      { value: 'Asia/Colombo', label: 'Asia/Colombo' },
      { value: 'Asia/Karachi', label: 'Asia/Karachi' },
      { value: 'Asia/Dubai', label: 'Asia/Dubai' },
      { value: 'Asia/Bangkok', label: 'Asia/Bangkok' },
      { value: 'Asia/Singapore', label: 'Asia/Singapore' },
      { value: 'Asia/Shanghai', label: 'Asia/Shanghai' },
      { value: 'Asia/Tokyo', label: 'Asia/Tokyo' },
      { value: 'Asia/Seoul', label: 'Asia/Seoul' },
      { value: 'Australia/Sydney', label: 'Australia/Sydney' },
      { value: 'Pacific/Auckland', label: 'Pacific/Auckland' },
      { value: 'Europe/London', label: 'Europe/London' },
      { value: 'Europe/Berlin', label: 'Europe/Berlin' },
      { value: 'Europe/Paris', label: 'Europe/Paris' },
      { value: 'America/New_York', label: 'America/New_York' },
      { value: 'America/Chicago', label: 'America/Chicago' },
      { value: 'America/Denver', label: 'America/Denver' },
      { value: 'America/Los_Angeles', label: 'America/Los_Angeles' },
      { value: 'UTC', label: 'UTC' },
    ],
  },
  date_format: { label: 'Date Format', type: 'select', group: 'regional', options: [{ value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' }, { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' }, { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' }] },
  date_system: {
    label: 'Date System', type: 'select', group: 'regional',
    help: 'English (AD) shows Gregorian dates. Nepali (BS) shows Bikram Sambat dates everywhere.',
    options: [{ value: 'AD', label: 'English (AD)' }, { value: 'BS', label: 'Nepali (BS)' }],
  },
  first_day_of_week: { label: 'First Day of Week', type: 'select', group: 'regional', options: [{ value: '0', label: 'Sunday' }, { value: '1', label: 'Monday' }, { value: '6', label: 'Saturday' }] },
  shift_start: { label: 'Office start', type: 'time', group: 'attendance_rules', help: 'Time before this is not counted.' },
  shift_end: { label: 'Office end', type: 'time', group: 'attendance_rules', help: 'Time after this is not counted. The real punch time is still shown.' },
  standard_lunch_minutes: { label: 'Lunch break (minutes)', type: 'number', group: 'attendance_rules', min: 0, max: 240, step: 1, help: 'One break up to this long is free. Office hours minus lunch is the required time.' },
  lunch_window_start: { label: 'Lunch time from', type: 'time', group: 'attendance_rules' },
  lunch_window_end: { label: 'Lunch time until', type: 'time', group: 'attendance_rules', help: 'The longest break in this period (or one taken with the Break Out key) is treated as lunch.' },
  half_day_auto_enabled: { label: 'Automatic half day', type: 'toggle', group: 'attendance_rules', help: 'Detects a first-half or second-half day from the punches.' },
  half_day_auto_after: { label: 'Half day if first Check In is after', type: 'time', group: 'attendance_rules' },
  half_day_start_time: { label: 'Half day starts at', type: 'time', group: 'attendance_rules', help: 'First half: office start to here. Second half: here to office end.' },
  half_day_leave_before: { label: 'Half day if last Check Out is before', type: 'time', group: 'attendance_rules', help: 'Left before this and never came back: first-half day. Leaving later is a full day with missing time.' },
  half_day_lunch_minutes: { label: 'Lunch inside a half day (minutes)', type: 'number', group: 'attendance_rules', min: 0, max: 120, step: 1 },
  late_threshold_minutes: { label: 'Mark as late after (minutes)', type: 'number', group: 'attendance_rules', min: 0, max: 180, step: 1, help: 'Only the Late label. Every minute is still counted in the hours.' },
  duplicate_punch_interval_minutes: { label: 'Ignore repeat press within (minutes)', type: 'number', group: 'attendance_rules', min: 0, max: 60, step: 1 },
  missing_checkout_after: { label: 'Report missing Check Out after', type: 'time', group: 'attendance_rules', help: 'Until this time, today counts as still in progress.' },
  weekend_days: { label: 'Weekend Days', type: 'weekdays', group: 'attendance_rules' },
  leave_types: { label: 'Leave Types (comma-separated)', type: 'text', group: 'leave' },
  annual_leave_days_per_year: { label: 'Annual Leave Days/Year', type: 'number', group: 'leave', min: 0, max: 365 },
  sick_leave_days_per_year: { label: 'Sick Leave Days/Year', type: 'number', group: 'leave', min: 0, max: 365 },
  casual_leave_days_per_year: { label: 'Casual Leave Days/Year', type: 'number', group: 'leave', min: 0, max: 365 },
  carry_forward_leave: { label: 'Carry Forward Unused Leave', type: 'toggle', group: 'leave' },
  max_consecutive_leave_days: { label: 'Max Consecutive Leave Days', type: 'number', group: 'leave', min: 1, max: 365 },
  require_leave_approval: { label: 'Require Approval for Leaves', type: 'toggle', group: 'leave' },
  sandwich_leave_enabled: { label: 'Sandwich Leave Policy', type: 'toggle', group: 'leave' },
  sandwich_holiday_max_days: { label: 'Sandwich Max Holiday Block (days)', type: 'number', group: 'leave', min: 0, max: 14 },
  sandwich_include_weekends: { label: 'Include Weekends in Sandwich Rule', type: 'toggle', group: 'leave' },
  sandwich_include_holidays: { label: 'Include Company Holidays in Sandwich Rule', type: 'toggle', group: 'leave' },
  sandwich_detect_absences: { label: 'Auto-Detect Absences as Sandwich', type: 'toggle', group: 'leave' },
  require_check_out: { label: 'Require Check-out', type: 'toggle', group: 'attendance_rules' },
  auto_approve_overtime: { label: 'Auto-Approve Overtime', type: 'toggle', group: 'attendance_rules' },
  attendance_cutoff_days: { label: 'Attendance Cutoff (days)', type: 'number', group: 'attendance_rules', min: 0, max: 365 },
  allow_future_attendance: { label: 'Allow Future Attendance', type: 'toggle', group: 'attendance_rules' },
  rounding_rule: { label: 'Time Rounding Rule', type: 'select', group: 'attendance_rules', options: [{ value: 'none', label: 'No Rounding' }, { value: '5', label: 'Nearest 5 Minutes' }, { value: '10', label: 'Nearest 10 Minutes' }, { value: '15', label: 'Nearest 15 Minutes' }] },
  auto_sync_interval_minutes: { label: 'Auto-Sync Interval (minutes, 0=disabled)', type: 'number', group: 'device', min: 0, max: 1440 },
  sync_interval_seconds: { label: 'Recovery Poll Interval (seconds)', type: 'number', group: 'device', min: 60, max: 3600, help: 'Realtime is primary. This slower poll recovers missed terminal events.' },
  default_device_model: { label: 'Default Device Model', type: 'text', group: 'device' },
  connection_timeout_seconds: { label: 'Connection Timeout (seconds)', type: 'number', group: 'device', min: 1, max: 60 },
  device_retry_attempts: { label: 'Device Retry Attempts', type: 'number', group: 'device', min: 0, max: 10 },
  email_notifications_enabled: { label: 'Enable Email Notifications', type: 'toggle', group: 'notification' },
  notify_on_late_arrival: { label: 'Notify on Late Arrival', type: 'toggle', group: 'notification' },
  notify_on_absent: { label: 'Notify on Absence', type: 'toggle', group: 'notification' },
  notify_on_leave_request: { label: 'Notify on Leave Request', type: 'toggle', group: 'notification' },
  notify_admin_on_device_offline: { label: 'Notify Admin on Device Offline', type: 'toggle', group: 'notification' },
  attendance_rate_excellent: { label: 'Excellent Attendance Rate (%)', type: 'number', group: 'rating', min: 50, max: 100 },
  attendance_rate_good: { label: 'Good Attendance Rate (%)', type: 'number', group: 'rating', min: 0, max: 100 },
};

// Older keys still read by the legacy table endpoint. They are validated but no
// longer offered on the Settings page.
Object.assign(SETTINGS_META, {
  enable_overtime_tracking: { label: 'Enable Overtime Tracking', type: 'toggle', group: 'legacy', hidden: true },
  formatted_standard_check_in: { label: 'Table standard check-in', type: 'time', group: 'legacy', hidden: true },
  formatted_standard_check_out: { label: 'Table standard check-out', type: 'time', group: 'legacy', hidden: true },
  formatted_correction_window_minutes: { label: 'Table mapping window', type: 'number', group: 'legacy', hidden: true, min: 0, max: 60 },
});

const HIDDEN_UNIMPLEMENTED_SETTINGS = new Set([
  'leave_types',
  'annual_leave_days_per_year',
  'sick_leave_days_per_year',
  'casual_leave_days_per_year',
  'carry_forward_leave',
  'max_consecutive_leave_days',
  'require_leave_approval',
  'email_notifications_enabled',
  'notify_on_late_arrival',
  'notify_on_absent',
  'notify_on_leave_request',
  'notify_admin_on_device_offline',
  'auto_sync_interval_minutes',
  'allow_future_attendance',
  'attendance_cutoff_days',
  'rounding_rule',
  'require_check_out',
  'auto_approve_overtime',
  'enable_grace_period',
  'max_early_check_in_minutes',
  'min_check_in_interval_hours',
]);

for (const key of HIDDEN_UNIMPLEMENTED_SETTINGS) {
  delete SETTINGS_META[key];
}

const SETTINGS_GROUPS = [
  { id: 'attendance_rules', label: 'Office hours and rules', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4' },
  { id: 'leave', label: 'Leave Configuration', icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
  { id: 'device', label: 'Device Integration', icon: 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z' },
  { id: 'notification', label: 'Notifications', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9' },
  { id: 'regional', label: 'Regional Settings', icon: 'M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
  { id: 'rating', label: 'Attendance Rating', icon: 'M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z' },
];

const VISIBLE_SETTINGS_GROUPS = SETTINGS_GROUPS.filter(
  (group) => Object.values(SETTINGS_META).some((field) => field.group === group.id)
);

const VISIBLE_SETTINGS_META = Object.fromEntries(
  Object.entries(SETTINGS_META).filter(([, field]) => !field.hidden)
);

module.exports = {
  DEFAULT_SETTINGS,
  VISIBLE_SETTINGS_META,
  SETTINGS_META,
  SETTINGS_GROUPS: VISIBLE_SETTINGS_GROUPS,
  loadSettings,
  warmUpSettings,
  getCachedSettings,
  getEmployeeShift,
  getPunchSessionPolicy,
  getDuplicatePunchGapMs,
  getShiftStartHour,
  getShiftStartMinute,
  getShiftEndHour,
  getShiftEndMinute,
  getWeekendDays,
  getSandwichPolicy,
  isWeekend,
  isBs,
  getTimezoneOffset,
  todayInTimezone,
};
