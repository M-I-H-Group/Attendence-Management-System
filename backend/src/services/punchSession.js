// Removes near-identical consecutive punches (e.g. a double punch recorded by a
// device within a few seconds). Sorts ascending and keeps a punch only when it
// is at least `minGapMs` after the previously kept punch. `minGapMs <= 0`
// disables the cleanup.
function dedupePunches(times = [], minGapMs) {
  const sorted = [...times].sort((a, b) => a - b);
  if (sorted.length === 0 || !minGapMs || minGapMs <= 0) return sorted;
  const cleaned = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].getTime() - cleaned[cleaned.length - 1].getTime() >= minGapMs) {
      cleaned.push(sorted[i]);
    }
  }
  return cleaned;
}

function pairPunchSessions(checkInTimes = [], checkOutTimes = [], minGapMs) {
  const ins = dedupePunches(checkInTimes, minGapMs);
  const outs = dedupePunches(checkOutTimes, minGapMs);
  const sessions = [];

  const len = Math.min(ins.length, outs.length);
  for (let i = 0; i < len; i += 1) {
    sessions.push({ in: ins[i], out: outs[i] });
  }

  // An unmatched trailing check-in starts an open session (employee still
  // clocked in). Orphan check-outs (more check-outs than check-ins, e.g. a
  // check-out belonging to a punch made the previous evening) are dropped:
  // they have no check-in to pair with, so treating them as a session start
  // would corrupt the session timeline and computed hours.
  if (ins.length > outs.length) {
    sessions.push({ in: ins[outs.length], out: null });
  }

  return sessions;
}

// Repairs mis-typed device punches within a single day so that check-ins and
// check-outs always alternate, starting with a check-in. A real device can
// record two punches of the same type back to back (e.g. an employee taps
// "check in" again when they meant "check out", or taps "check out" twice).
// A repeat-type punch is almost always a mis-click, so the later one is flipped
// to the opposite type. A day that starts with a check-out is likewise treated
// as a mis-typed check-in. Near-identical double-taps are removed first (via
// `minGapMs`) so a genuine duplicate is not mistaken for a session change.
// Regular and overtime punches are normalized independently. The function is
// shared by the attendance page and both Excel exports so every surface shows
// the same accurate punch placement. Every punch that was repaired is also
// returned in `repairs` so raw views can flag the employee's device mistakes.
//
// Overtime is only ever registered after office hours: when `shiftEnd` is
// provided, any overtime punch that falls before the scheduled shift end (e.g.
// a 15:00 "overtime check-in" while the office runs 10:00-18:00) is excluded
// from the organized overtime computation entirely — it is neither counted as
// overtime nor injected into the regular timeline — and flagged in `repairs`
// with `treated: 'excluded'` so it stays visible in the raw views.
function normalizePunchSequence({ checkIns = [], checkOuts = [], otCheckIns = [], otCheckOuts = [], minGapMs, shiftEnd } = {}) {
  const repairs = [];

  // Exclude overtime punches that fall inside office hours. The cutoff is the
  // scheduled shift end on each punch's own date (a check-out after midnight
  // belongs to the following day's records and is handled per-day as today).
  const parsedEnd = parseShiftEnd(shiftEnd);
  const cleanOtIns = dedupePunches(otCheckIns, minGapMs);
  const cleanOtOuts = dedupePunches(otCheckOuts, minGapMs);
  const validOtIns = [];
  const validOtOuts = [];
  if (parsedEnd) {
    for (const time of cleanOtIns) {
      const cutoff = shiftEndCutoff(time, parsedEnd);
      if (time < cutoff) {
        repairs.push({ time, recorded: 'check_in', treated: 'excluded', is_overtime: true, reason: 'Overtime check-in during office hours; not counted as overtime' });
      } else {
        validOtIns.push(time);
      }
    }
    for (const time of cleanOtOuts) {
      const cutoff = shiftEndCutoff(time, parsedEnd);
      if (time < cutoff) {
        repairs.push({ time, recorded: 'check_out', treated: 'excluded', is_overtime: true, reason: 'Overtime check-out during office hours; not counted as overtime' });
      } else {
        validOtOuts.push(time);
      }
    }
  } else {
    validOtIns.push(...cleanOtIns);
    validOtOuts.push(...cleanOtOuts);
  }

  const normalizeTrack = (ins, outs, isOvertime) => {
    const cleanIns = dedupePunches(ins, minGapMs);
    const cleanOuts = dedupePunches(outs, minGapMs);
    const events = [
      ...cleanIns.map((time) => ({ type: 'check_in', time })),
      ...cleanOuts.map((time) => ({ type: 'check_out', time })),
    ].sort((a, b) => a.time - b.time);

    // A mis-click can land next to the punch the employee actually meant to
    // make (e.g. "check in" tapped again right before the intended "check
    // out": in 09:42, in 12:57:02, out 12:57:24). The two adjacent different-
    // type punches are near-identical, and the earlier one is the mistake.
    // Dropping it keeps the real punch and preserves the single session;
    // keeping it would let the alternation repair below mirror the pair and
    // produce two bogus sessions with inverted types. Same-type near pairs are
    // left intact so the alternation repair still handles them (a deliberate
    // repeat tap while still clocked in should become the session's check-out).
    // Overtime is exempt: a brief after-hours OT pair is a real, short session.
    const dedupeCrossType = !isOvertime;
    const keptEvents = [];
    const dedupedRepairs = [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const next = events[i + 1];
      if (dedupeCrossType && next && next.time.getTime() - ev.time.getTime() < minGapMs && next.type !== ev.type) {
        dedupedRepairs.push({
          time: ev.time,
          recorded: ev.type,
          treated: 'excluded',
          is_overtime: isOvertime,
          reason: 'Mis-typed punch landing just before a near-identical punch of the opposite type; treated as a double tap',
        });
        continue;
      }
      keptEvents.push(ev);
    }

    const repaired = [];
    const trackRepairs = [];
    let lastType = null;
    for (const ev of keptEvents) {
      let { type, time } = ev;
      let reason = null;
      if (lastType === null) {
        if (type === 'check_out') {
          type = 'check_in';
          reason = 'Day started with a check-out; treated as a check-in';
        }
      } else if (type === lastType) {
        type = type === 'check_in' ? 'check_out' : 'check_in';
        reason = type === 'check_out'
          ? 'Two check-ins in a row; the later one was treated as a check-out'
          : 'Two check-outs in a row; the later one was treated as a check-in';
      }
      repaired.push({ type, time });
      if (reason) {
        trackRepairs.push({ time, recorded: ev.type, treated: type, is_overtime: isOvertime, reason });
      }
      lastType = type;
    }

    return {
      checkIns: repaired.filter((e) => e.type === 'check_in').map((e) => e.time),
      checkOuts: repaired.filter((e) => e.type === 'check_out').map((e) => e.time),
      repairs: [...dedupedRepairs, ...trackRepairs],
    };
  };

  const regular = normalizeTrack(checkIns, checkOuts, false);
  const overtime = normalizeTrack(validOtIns, validOtOuts, true);
  return {
    checkIns: regular.checkIns,
    checkOuts: regular.checkOuts,
    otCheckIns: overtime.checkIns,
    otCheckOuts: overtime.checkOuts,
    repairs: [...repairs, ...regular.repairs, ...overtime.repairs],
  };
}

function parseShiftEnd(shiftEnd) {
  if (!shiftEnd || typeof shiftEnd !== 'string') return null;
  const m = shiftEnd.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return { h: parseInt(m[1], 10), min: parseInt(m[2], 10) };
}

function shiftEndCutoff(time, parsedEnd) {
  const cutoff = new Date(time);
  cutoff.setHours(parsedEnd.h, parsedEnd.min, 0, 0);
  return cutoff;
}

module.exports = { pairPunchSessions, dedupePunches, normalizePunchSequence };
