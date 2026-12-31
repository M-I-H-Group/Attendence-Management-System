'use strict';

// Turns organisation settings (plus an employee's own shift, when one is set)
// into the plain numbers the engine needs. All times are minutes after midnight.

const { parseClock } = require('./workdayEngine');

function wholeNumber(value, fallback, max) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number >= 0 && number <= max ? number : fallback;
}

function buildPolicy(settings = {}, employee = null) {
  let companyStart = parseClock(settings.shift_start, 600);
  let companyEnd = parseClock(settings.shift_end, 1080);
  if (companyEnd <= companyStart) [companyStart, companyEnd] = [600, 1080];

  let officeStart = parseClock(employee?.shift_start, companyStart);
  let officeEnd = parseClock(employee?.shift_end, companyEnd);
  // Overnight shifts are not supported: punches are grouped by calendar day.
  if (officeEnd <= officeStart) [officeStart, officeEnd] = [companyStart, companyEnd];
  const ownShift = officeStart !== companyStart || officeEnd !== companyEnd;

  let halfDayStart = parseClock(settings.half_day_start_time, 840);
  let halfDayAutoAfter = parseClock(settings.half_day_auto_after, 780);
  let halfDayLeaveBefore = parseClock(settings.half_day_leave_before, 900);
  if (ownShift || halfDayStart <= officeStart || halfDayStart >= officeEnd) {
    // A different shift gets the second half of ITS day, with the same notice gap.
    const gap = Math.max(0, halfDayStart - halfDayAutoAfter);
    const leaveGap = Math.max(0, halfDayLeaveBefore - halfDayStart);
    halfDayStart = officeStart + Math.round((officeEnd - officeStart) / 2);
    halfDayAutoAfter = halfDayStart - gap;
    halfDayLeaveBefore = Math.min(officeEnd, halfDayStart + leaveGap);
  }

  let lunchFrom = parseClock(settings.lunch_window_start, 720);
  let lunchTo = parseClock(settings.lunch_window_end, 900);
  if (lunchTo <= lunchFrom || lunchTo <= officeStart || lunchFrom >= officeEnd) {
    const middle = Math.round((officeStart + officeEnd) / 2);
    lunchFrom = middle - 90;
    lunchTo = middle + 90;
  }

  return {
    officeStart,
    officeEnd,
    lunchFrom,
    lunchTo,
    halfDayStart,
    halfDayAutoAfter,
    halfDayLeaveBefore,
    halfDayAuto: String(settings.half_day_auto_enabled ?? 'true') !== 'false',
    lunchMinutes: wholeNumber(settings.standard_lunch_minutes, 30, 240),
    halfDayLunchMinutes: wholeNumber(settings.half_day_lunch_minutes, 30, 240),
    duplicateMinutes: wholeNumber(settings.duplicate_punch_interval_minutes, 2, 60),
    lateThresholdMinutes: wholeNumber(
      employee?.late_threshold_minutes ?? settings.late_threshold_minutes, 15, 600
    ),
    missingCheckoutAfter: Math.max(officeEnd, parseClock(settings.missing_checkout_after, 1140)),
  };
}

module.exports = { buildPolicy };
