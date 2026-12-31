'use strict';

// Working-hours rules for ONE employee on ONE day.
//
// Pure module: no database, no system clock, no settings lookups. Everything
// arrives as arguments, so each rule can be tested with plain data and the same
// code answers the daily screen, the monthly report, the live preview in the
// day editor and the email alerts.
//
// The rules (office 10:00-18:00, lunch 30 min are only the default values):
//   1. Time is counted only inside office hours. Times are cut to the minute.
//   2. Punches must alternate: Check In, Check Out, Check In, Check Out, ...
//   3. One lunch break is free up to the lunch allowance. Every other minute
//      away is subtracted.
//   4. Required = office window - lunch allowance (10-18 minus 30 = 7h 30m).
//   5. Half days, with the same lunch rule:
//        first Check In after 13:00           -> second half (14:00-18:00)
//        gone before 15:00 and not back again -> first half  (10:00-14:00)
//      Leaving at 15:00 or later is a full day with the missing time shown.
//   6. A day with a wrong punch is never guessed at: it is "needs fix" and is
//      left out of totals until an admin corrects it.

const CHECK_IN = 'check_in';
const CHECK_OUT = 'check_out';
const BREAK_OUT_STATE = 2; // ZKTeco "Break Out" key

const CREDITED_STATUSES = new Set(['official_duty', 'work_from_home', 'training', 'business_trip']);

const pad = (value) => String(value).padStart(2, '0');

function parseClock(value, fallback = null) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return hours * 60 + minutes;
}

function formatClock(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function formatDuration(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function secondsOfDay(time) {
  const match = /(?:^|[ T])(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(time ?? ''));
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
}

function prepare(punches) {
  return (punches || [])
    .map((punch, index) => {
      const seconds = secondsOfDay(punch.time);
      if (seconds == null || ![CHECK_IN, CHECK_OUT].includes(punch.type)) return null;
      const minute = Math.floor(seconds / 60);
      return {
        id: punch.id ?? null,
        order: punch.id ?? index,
        seconds,
        minute,
        time: formatClock(minute),
        type: punch.type,
        overtime: Boolean(punch.overtime),
        rawState: punch.rawState ?? null,
        source: punch.source || null,
        ignored: false,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.seconds - b.seconds || a.order - b.order);
}

// A second press of the same key within the window is a double punch, not work
// evidence. The first one is kept. A different key in between resets this.
function markDoublePunches(punches, gapMinutes) {
  if (!(gapMinutes > 0)) return;
  const lastKept = new Map();
  for (const punch of punches) {
    const previous = lastKept.get(punch.overtime);
    if (previous && previous.type === punch.type && punch.seconds - previous.seconds < gapMinutes * 60) {
      punch.ignored = true;
    } else {
      lastKept.set(punch.overtime, punch);
    }
  }
}

function readSequence(punches) {
  const sessions = [];
  const problems = [];
  let open = null;
  let previous = null;
  for (const punch of punches) {
    if (punch.type === CHECK_IN) {
      if (open) problems.push({ code: 'repeated_check_in', first: open, second: punch });
      open = punch;
    } else if (open) {
      sessions.push({ in: open, out: punch });
      open = null;
    } else {
      problems.push({
        code: previous ? 'repeated_check_out' : 'starts_with_checkout',
        first: previous,
        second: punch,
      });
    }
    previous = punch;
  }
  if (open) sessions.push({ in: open, out: null });
  return { sessions, problems, open };
}

function isValidSequence(types, allowOpen) {
  if (!types.length) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] !== (i % 2 === 0 ? CHECK_IN : CHECK_OUT)) return false;
  }
  return allowOpen || types.length % 2 === 0;
}

// When changing exactly one punch type would make the whole day consistent,
// suggest it. It is only a suggestion: nothing is changed automatically.
function singleTypeFix(punches, allowOpen) {
  const types = punches.map((punch) => punch.type);
  const candidates = [];
  for (let i = 0; i < punches.length; i += 1) {
    const changed = [...types];
    changed[i] = changed[i] === CHECK_IN ? CHECK_OUT : CHECK_IN;
    if (isValidSequence(changed, allowOpen)) {
      candidates.push({ action: 'change_type', punchId: punches[i].id, time: punches[i].time, to: changed[i] });
    }
  }
  return candidates.length === 1 ? candidates[0] : null;
}

const typeLabel = (type) => (type === CHECK_IN ? 'Check In' : 'Check Out');

function issue(code, punch, message, suggestion, { blocking = true, fix = null } = {}) {
  return { code, blocking, time: punch.time, punchId: punch.id, message, suggestion, fix };
}

function sequenceIssues({ problems, open, regular, overtime, stillOpen, officeEnd }) {
  const issues = [];
  for (const problem of problems) {
    const { first, second } = problem;
    if (problem.code === 'starts_with_checkout') {
      issues.push(issue(
        problem.code, second,
        `The first punch of the day is Check Out (${second.time}). The Check In before it is missing.`,
        `If ${second.time} was when you arrived, it should be Check In. If not, tell your admin what time you arrived.`
      ));
    } else if (problem.code === 'repeated_check_in') {
      issues.push(issue(
        problem.code, second,
        `Two Check Ins in a row (${first.time} and ${second.time}). A Check Out between them is missing.`,
        `Tell your admin when you left between ${first.time} and ${second.time}. If ${second.time} was when you left, it should be Check Out.`
      ));
    } else {
      issues.push(issue(
        problem.code, second,
        `Two Check Outs in a row (${first.time} and ${second.time}). A Check In between them is missing.`,
        `Tell your admin when you came back between ${first.time} and ${second.time}. If ${second.time} was when you came back, it should be Check In.`
      ));
    }
  }
  if (open && !stillOpen) {
    const wrongKey = overtime.find((punch) => punch.type === CHECK_OUT && punch.seconds > open.seconds);
    issues.push(issue(
      'missing_check_out', open,
      `The last punch is Check In (${open.time}). There is no Check Out after it.`,
      wrongKey
        ? `You pressed Overtime Out at ${wrongKey.time}. It should probably be Check Out.`
        : 'Tell your admin what time you left. Always press Check Out before you go.',
      {
        fix: wrongKey
          ? { action: 'use_as_regular', punchId: wrongKey.id, time: wrongKey.time, to: CHECK_OUT }
          : { action: 'add', type: CHECK_OUT, time: open.minute < officeEnd ? formatClock(officeEnd) : null },
      }
    ));
  }
  if (issues.length) {
    const fix = singleTypeFix(regular, stillOpen);
    if (fix) {
      // One wrong key explains the whole day, so report it once.
      const [first] = issues;
      first.fix = fix;
      first.suggestion = `Most likely the ${fix.time} punch should be ${typeLabel(fix.to)}. If that is not right, tell your admin the missing time.`;
      return [first];
    }
  }
  return issues;
}

function overtimeIssues({ punches, offDay, officeStart, officeEnd, stillToday }) {
  const issues = [];
  const usable = [];
  for (const punch of punches) {
    if (!offDay && punch.minute < officeEnd) {
      issues.push(issue(
        'overtime_key_in_office_hours', punch,
        `Overtime ${punch.type === CHECK_IN ? 'In' : 'Out'} was pressed at ${punch.time}, inside office hours (${formatClock(officeStart)}-${formatClock(officeEnd)}).`,
        `For breaks use Check Out and Check In. Use the Overtime keys only after ${formatClock(officeEnd)}.`
      ));
    } else {
      usable.push(punch);
    }
  }
  const { sessions, problems, open } = readSequence(usable);
  const unmatched = problems.map((problem) => problem.second);
  if (open && !stillToday) unmatched.push(open);
  for (const punch of unmatched) {
    const name = punch.type === CHECK_IN ? 'Overtime In' : 'Overtime Out';
    const other = punch.type === CHECK_IN ? 'Overtime Out' : 'Overtime In';
    issues.push(issue(
      'overtime_incomplete', punch,
      `${name} at ${punch.time} has no matching ${other}. This overtime is not counted.`,
      `Tell your admin your overtime times.`,
      { blocking: false }
    ));
  }
  return { issues, sessions: sessions.filter((session) => session.out) };
}

const overlap = (from, to, start, end) => Math.max(0, Math.min(to, end) - Math.max(from, start));

// The one free break: the longest break that was either started with the K40
// "Break Out" key or happened during lunch time.
function findLunch(sessions, window, lunchRange, allowance) {
  let best = null;
  for (let i = 0; i < sessions.length - 1; i += 1) {
    const out = sessions[i].out;
    const back = sessions[i + 1].in;
    if (!out || !back) continue;
    const minutes = overlap(out.minute, back.minute, window.start, window.end);
    if (!minutes) continue;
    const declared = out.rawState === BREAK_OUT_STATE;
    const atLunchTime = out.minute < lunchRange.end && back.minute > lunchRange.start;
    if ((declared || atLunchTime) && (!best || minutes > best.minutes)) {
      best = { outPunch: out, minutes };
    }
  }
  return best ? { ...best, free: Math.min(allowance, best.minutes) } : { outPunch: null, minutes: 0, free: 0 };
}

function measure(sessions, window) {
  const clipped = sessions
    .filter((session) => session.out)
    .map((session) => ({
      from: Math.max(session.in.minute, window.start),
      to: Math.min(session.out.minute, window.end),
    }))
    .filter((session) => session.to > session.from);
  const length = window.end - window.start;
  if (!clipped.length) return { presence: 0, late: length, early: 0, away: 0 };
  let presence = 0;
  let away = 0;
  clipped.forEach((session, index) => {
    presence += session.to - session.from;
    if (index) away += session.from - clipped[index - 1].to;
  });
  return {
    presence,
    late: clipped[0].from - window.start,
    early: window.end - clipped[clipped.length - 1].to,
    away,
  };
}

function buildTimeline(punches, stillOpen, lunchOutPunch) {
  const timeline = [];
  const node = (punch) => ({
    kind: 'punch', id: punch.id, time: punch.time, type: punch.type, source: punch.source, overtime: punch.overtime,
  });
  let previous = null;
  for (const punch of punches) {
    if (!previous) {
      if (punch.type === CHECK_OUT) timeline.push({ kind: 'missing', type: CHECK_IN });
    } else if (previous.type === punch.type) {
      timeline.push({ kind: 'missing', type: previous.type === CHECK_IN ? CHECK_OUT : CHECK_IN });
    } else {
      const minutes = punch.minute - previous.minute;
      if (previous.type === CHECK_IN) timeline.push({ kind: 'work', minutes });
      else timeline.push({ kind: 'away', minutes, lunch: previous === lunchOutPunch });
    }
    timeline.push(node(punch));
    previous = punch;
  }
  if (previous && previous.type === CHECK_IN) {
    timeline.push(stillOpen ? { kind: 'open' } : { kind: 'missing', type: CHECK_OUT });
  }
  return timeline;
}

/**
 * @param {object} input
 * @param {string} input.date        'YYYY-MM-DD'
 * @param {Array}  input.punches     [{ id, time, type, overtime, rawState, source }]
 * @param {object} input.policy      see workdayPolicy.buildPolicy (all times in minutes)
 * @param {object} input.context     { joined, weekend, holiday, sandwich, dayStatus, onLeave }
 * @param {object} input.clock       { today: 'YYYY-MM-DD', minute }
 */
function evaluateDay({ date, punches, policy, context = {}, clock }) {
  const joined = context.joined !== false;
  const dayStatus = context.dayStatus || null;
  const all = prepare(punches);
  markDoublePunches(all, policy.duplicateMinutes);
  const kept = all.filter((punch) => !punch.ignored);
  const regular = kept.filter((punch) => !punch.overtime);
  const overtime = kept.filter((punch) => punch.overtime);
  const firstIn = regular.find((punch) => punch.type === CHECK_IN) || null;
  const lastOut = [...regular].reverse().find((punch) => punch.type === CHECK_OUT) || null;
  const isToday = date === clock.today;
  const fullWindow = { start: policy.officeStart, end: policy.officeEnd };

  const notes = [];
  const note = (code, message) => notes.push({ code, message });
  for (const punch of all.filter((item) => item.ignored)) {
    note('double_punch', `Ignored a second ${punch.overtime ? 'overtime ' : ''}${typeLabel(punch.type)} at ${punch.time} (double punch).`);
  }

  const result = {
    date,
    kind: 'working',
    status: 'ok',
    dayType: 'full',
    halfDayReason: null,
    halfSession: null,
    window: { start: formatClock(fullWindow.start), end: formatClock(fullWindow.end) },
    requiredMinutes: 0,
    workedMinutes: 0,
    shortMinutes: 0,
    confirmedMinutes: 0,
    lateMinutes: 0,
    earlyMinutes: 0,
    awayMinutes: 0,
    lunchTakenMinutes: 0,
    lunchFreeMinutes: 0,
    otMinutes: 0,
    extraMinutes: 0,
    firstIn: firstIn?.time || null,
    lastOut: lastOut?.time || null,
    isLate: false,
    countsInTotals: false,
    punches: all.map((punch) => ({
      id: punch.id, time: punch.time, type: punch.type, overtime: punch.overtime,
      source: punch.source, ignored: punch.ignored,
    })),
    timeline: buildTimeline(regular, false, null),
    issues: [],
    notes,
  };

  const finish = (patch) => {
    Object.assign(result, patch);
    result.signature = result.issues.map((item) => `${item.code}@${item.time}`).join(',');
    return result;
  };
  const noHours = { requiredMinutes: 0, workedMinutes: 0, shortMinutes: 0, dayType: 'none', window: null };

  if (!joined) return finish({ ...noHours, kind: 'not_joined', status: 'not_joined' });
  if (date > clock.today) return finish({ ...noHours, kind: 'future', status: 'future' });
  if (dayStatus === 'leave' || (!dayStatus && context.onLeave && !kept.length)) {
    return finish({ ...noHours, kind: 'leave', status: 'leave' });
  }
  if (dayStatus === 'absent') return finish({ ...noHours, kind: 'absent', status: 'absent' });
  if (context.onLeave && !dayStatus) note('punch_on_leave', 'There are punches on an approved leave date.');

  const fullRequired = Math.max(0, fullWindow.end - fullWindow.start - policy.lunchMinutes);
  if (CREDITED_STATUSES.has(dayStatus)) {
    return finish({
      kind: 'credited', status: 'credited', countsInTotals: true,
      requiredMinutes: fullRequired, workedMinutes: fullRequired,
    });
  }

  const forced = dayStatus === 'present' || dayStatus === 'half_day';
  const offDay = Boolean(context.weekend || context.holiday) && !forced;
  const todayUnfinished = isToday && clock.minute < policy.missingCheckoutAfter;

  const beforeClose = isToday && clock.minute < fullWindow.end;
  const lastRegular = regular[regular.length - 1];
  const stillOpen = isToday && lastRegular?.type === CHECK_IN && todayUnfinished;
  const inProgress = beforeClose || stillOpen;

  const sequence = readSequence(regular);
  const overtimeResult = overtimeIssues({
    punches: overtime,
    offDay,
    officeStart: fullWindow.start,
    officeEnd: fullWindow.end,
    stillToday: todayUnfinished,
  });
  const regularIssues = sequenceIssues({
    problems: sequence.problems,
    open: sequence.open,
    regular,
    overtime,
    stillOpen,
    officeEnd: fullWindow.end,
  });
  // An overtime key already explained as a mistaken Check Out is not reported twice.
  const explained = new Set(
    regularIssues.filter((item) => item.fix?.action === 'use_as_regular').map((item) => item.fix.punchId)
  );
  result.issues = [
    ...regularIssues,
    ...overtimeResult.issues.filter((item) => !explained.has(item.punchId)),
  ];
  const blocked = result.issues.some((item) => item.blocking);
  result.otMinutes = overtimeResult.sessions.reduce((sum, session) => {
    const from = offDay ? session.in.minute : Math.max(session.in.minute, fullWindow.end);
    return sum + Math.max(0, session.out.minute - from);
  }, 0);

  if (offDay) {
    const worked = sequence.sessions
      .filter((session) => session.out)
      .reduce((sum, session) => sum + (session.out.minute - session.in.minute), 0);
    result.timeline = buildTimeline(regular, stillOpen, null);
    if (worked) note('worked_on_off_day', `Worked ${formatDuration(worked)} on a day off. It is shown as extra time.`);
    return finish({
      ...noHours,
      kind: 'off',
      status: blocked ? 'needs_fix' : 'off',
      offReason: context.holiday ? 'holiday' : 'weekend',
      sandwich: Boolean(context.sandwich),
      extraMinutes: worked,
    });
  }

  // Which half, if any. `halfSession` names the half the person worked.
  const arrivedLate = regular[0]?.type === CHECK_IN && regular[0].minute > policy.halfDayAutoAfter;
  const goneEarly = !inProgress && !blocked && regular[0]?.type === CHECK_IN
    && lastRegular.type === CHECK_OUT && lastRegular.minute < policy.halfDayLeaveBefore;
  let halfReason = null;
  let halfSession = null;
  if (dayStatus === 'half_day') {
    halfReason = 'admin';
    halfSession = context.halfSession || (!arrivedLate && goneEarly ? 'first' : 'second');
  } else if (!dayStatus && policy.halfDayAuto && arrivedLate) {
    halfReason = 'late_arrival';
    halfSession = 'second';
  } else if (!dayStatus && policy.halfDayAuto && goneEarly) {
    halfReason = 'early_leave';
    halfSession = 'first';
  }
  let window = fullWindow;
  if (halfSession === 'first') window = { start: fullWindow.start, end: policy.halfDayStart };
  if (halfSession === 'second') window = { start: policy.halfDayStart, end: fullWindow.end };
  const allowance = Math.min(
    halfReason ? policy.halfDayLunchMinutes : policy.lunchMinutes,
    window.end - window.start
  );
  const required = window.end - window.start - allowance;
  result.dayType = halfReason ? 'half' : 'full';
  result.halfDayReason = halfReason;
  result.halfSession = halfSession;
  result.window = { start: formatClock(window.start), end: formatClock(window.end) };
  result.requiredMinutes = required;

  const half = `${halfSession} half (${result.window.start}-${result.window.end})`;
  if (halfReason === 'late_arrival') {
    note('half_day_auto', `First Check In ${regular[0].time} is after ${formatClock(policy.halfDayAutoAfter)}, so this is a half day: ${half}.`);
  } else if (halfReason === 'early_leave') {
    note('half_day_auto', `Left at ${lastRegular.time} (before ${formatClock(policy.halfDayLeaveBefore)}) and did not come back, so this is a half day: ${half}.`);
  } else if (halfReason === 'admin') {
    note('half_day_admin', `Marked as a half day by an admin: ${half}.`);
  }

  if (!regular.length) {
    if (!blocked) {
      if (dayStatus === 'present') {
        return finish({ kind: 'credited', status: 'credited', countsInTotals: true, workedMinutes: required });
      }
      if (dayStatus !== 'half_day') {
        if (todayUnfinished) return finish({ ...noHours, status: 'not_in' });
        return finish({ ...noHours, kind: 'absent', status: 'absent' });
      }
      note('no_punches', 'No punches for this half day. Add the Check In and Check Out times.');
    }
  }

  const lunchRange = halfReason
    ? window
    : { start: policy.lunchFrom, end: policy.lunchTo };
  const lunch = findLunch(sequence.sessions, window, lunchRange, allowance);
  result.timeline = buildTimeline(regular, stillOpen, lunch.outPunch);
  result.lunchTakenMinutes = lunch.minutes;
  result.lunchFreeMinutes = lunch.free;

  if (firstIn) {
    result.lateMinutes = Math.max(0, Math.min(firstIn.minute, window.end) - window.start);
    result.isLate = result.lateMinutes > policy.lateThresholdMinutes;
  }

  // While the day is running, count an open session up to "now".
  const counted = stillOpen && sequence.open
    ? sequence.sessions.map((session) => (
      session.out ? session : { in: session.in, out: { minute: Math.max(session.in.minute, clock.minute) } }
    ))
    : sequence.sessions;
  const totals = measure(counted, window);
  result.confirmedMinutes = Math.min(totals.presence, required);

  if (blocked) {
    return finish({ status: 'needs_fix', workedMinutes: null, shortMinutes: null });
  }
  if (inProgress) {
    return finish({
      status: regular.length ? 'in_progress' : 'not_in',
      workedMinutes: Math.min(totals.presence, required),
      shortMinutes: null,
      awayMinutes: totals.away,
    });
  }

  const worked = Math.max(0, Math.min(required, totals.presence - (allowance - lunch.free)));
  const short = required - worked;
  result.earlyMinutes = totals.presence ? totals.early : 0;
  result.awayMinutes = totals.away;

  if (firstIn && firstIn.minute < window.start) {
    note('early_arrival', `Arrived ${firstIn.time}. Time is counted from ${result.window.start}.`);
  }
  if (lastOut && lastOut.minute > window.end) {
    note('after_hours', `Checked out ${lastOut.time}. Time is counted up to ${result.window.end}.`);
  }
  if (regular.length && result.lateMinutes) {
    note('late', `Started ${formatDuration(result.lateMinutes)} after ${result.window.start}.`);
  }
  if (result.earlyMinutes) note('left_early', `Left ${formatDuration(result.earlyMinutes)} before ${result.window.end}.`);
  if (lunch.minutes > allowance) {
    note('long_lunch', `Lunch was ${formatDuration(lunch.minutes)}, ${formatDuration(lunch.minutes - allowance)} over the ${formatDuration(allowance)} limit.`);
  }
  const otherAway = totals.away - lunch.minutes;
  if (otherAway > 0) note('breaks', `${formatDuration(otherAway)} away outside the lunch break is subtracted.`);
  if (totals.presence && !lunch.minutes && allowance) {
    note('no_lunch', `No lunch break was punched. ${formatDuration(allowance)} lunch is still not counted as work.`);
  }

  return finish({
    status: short ? 'short' : 'ok',
    countsInTotals: true,
    workedMinutes: worked,
    shortMinutes: short,
  });
}

module.exports = {
  CREDITED_STATUSES,
  evaluateDay,
  formatClock,
  formatDuration,
  parseClock,
  secondsOfDay,
};
