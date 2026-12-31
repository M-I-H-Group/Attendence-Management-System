import { calendarMonthOf, calendarMonthRange } from './calendarPreference.js';

const shift = (date, days) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

/**
 * `{ days: 45 }` = the 45 days ending today.
 * `{ months: 2 }` = from the start of last month to today.
 * `{ months: 1, back: 1 }` = the whole of last month.
 * Months follow the calendar on screen (AD or BS).
 */
export function quickRange(today, system, { days, months, back = 0 }) {
  if (days !== undefined) {
    const count = Math.min(Math.max(Math.trunc(Number(days)) || 1, 1), 366);
    return { from: shift(today, 1 - count), to: today };
  }
  const { year, month } = calendarMonthOf(today, system);
  const at = (offset) => {
    const index = year * 12 + (month - 1) - offset;
    return calendarMonthRange(Math.floor(index / 12), (index % 12) + 1, system);
  };
  return { from: at(back + months - 1).from, to: back ? at(back).to : today };
}
