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
  // Only adjacent IN -> OUT pairs represent a confirmed working session.
  // Repeated IN makes the current session ambiguous: do not invent an OUT or
  // calculate hours until a later, unambiguous IN -> OUT pair begins.
  const events = [
    ...dedupePunches(checkInTimes, minGapMs).map((time) => ({ time, type: 'in' })),
    ...dedupePunches(checkOutTimes, minGapMs).map((time) => ({ time, type: 'out' })),
  ].sort((a, b) => a.time - b.time || (a.type === b.type ? 0 : a.type === 'out' ? -1 : 1));

  const sessions = [];
  let pendingIn = null;
  let ambiguous = false;

  for (const event of events) {
    if (event.type === 'in') {
      if (ambiguous) continue;
      if (pendingIn) {
        pendingIn = null;
        ambiguous = true;
      } else {
        pendingIn = event.time;
      }
    } else if (ambiguous) {
      // Consume the uncertain group's checkout without treating it as proof
      // that either previous Check In was correct.
      ambiguous = false;
      pendingIn = null;
    } else if (pendingIn) {
      if (event.time > pendingIn) sessions.push({ in: pendingIn, out: event.time });
      pendingIn = null;
    }
  }
  if (pendingIn && !ambiguous) sessions.push({ in: pendingIn, out: null });
  return sessions;
}

// Builds read-only normalized sessions. Never silently change the type of a
// physical Check In/Out event: a repeated punch may be a device configuration
// issue, not permission to fabricate a checkout. Flag uncertain sequences so
// the operator can review original K40 evidence instead.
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

    const reviews = [];
    let previousType = null;
    for (const event of events) {
      if (previousType === null && event.type === 'check_out') {
        reviews.push({
          time: event.time, recorded: event.type, treated: 'review',
          is_overtime: isOvertime,
          reason: 'Orphan Check Out. Review raw device evidence; no Check In was invented.',
        });
      } else if (previousType === event.type) {
        reviews.push({
          time: event.time, recorded: event.type, treated: 'review',
          is_overtime: isOvertime,
          reason: `Repeated ${event.type}. Original device punch type preserved; review required.`,
        });
      }
      previousType = event.type;
    }

    return {
      checkIns: events.filter((e) => e.type === 'check_in').map((e) => e.time),
      checkOuts: events.filter((e) => e.type === 'check_out').map((e) => e.time),
      repairs: reviews,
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
