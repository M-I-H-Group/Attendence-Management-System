const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateDay } = require('../src/services/workday/workdayEngine');
const { buildPolicy } = require('../src/services/workday/workdayPolicy');

const DATE = '2026-12-28';
const SETTINGS = { shift_start: '10:00', shift_end: '18:00' };
const policy = buildPolicy(SETTINGS);
const PAST = { today: '2026-12-30', minute: 600 };

// 'i10:00 o18:00' -> Check In 10:00, Check Out 18:00.
// b = Break Out key, t = Overtime In, u = Overtime Out.
function punches(text) {
  const codes = { i: ['check_in'], o: ['check_out'], b: ['check_out', 2], t: ['check_in', 4], u: ['check_out', 5] };
  return text.split(/\s+/).filter(Boolean).map((token, index) => {
    const [type, rawState = null] = codes[token[0]];
    return {
      id: index + 1,
      time: `${DATE} ${token.slice(1).padStart(5, '0')}:00`,
      type,
      rawState,
      overtime: token[0] === 't' || token[0] === 'u',
    };
  });
}

const day = (text, context = {}, extra = {}) =>
  evaluateDay({ date: DATE, punches: punches(text), policy, context, clock: PAST, ...extra });

const figures = (result) => [result.workedMinutes, result.shortMinutes];
const codes = (result) => result.issues.map((issue) => issue.code);

test('a perfect day is 7h 30m with nothing missing', () => {
  const result = day('i10:00 o13:00 i13:30 o18:00');
  assert.deepEqual(figures(result), [450, 0]);
  assert.equal(result.requiredMinutes, 450);
  assert.equal(result.status, 'ok');
});

test('every smoke break outside lunch is subtracted', () => {
  const result = day('i10:00 o11:00 i11:05 o13:00 i13:30 o15:00 i15:10 o16:30 i16:38 o18:00');
  assert.deepEqual(figures(result), [427, 23]);
});

test('only the lunch allowance is free', () => {
  assert.deepEqual(figures(day('i10:00 o13:00 i13:45 o18:00')), [435, 15]);
  assert.deepEqual(figures(day('i10:00 o13:00 i13:20 o18:00')), [450, 0]);
  assert.deepEqual(figures(day('i10:00 o18:00')), [450, 0]);
});

test('the Break Out key marks the lunch break even outside lunch time', () => {
  assert.deepEqual(figures(day('i10:00 b16:00 i16:30 o18:00')), [450, 0]);
  assert.deepEqual(figures(day('i10:00 o16:00 i16:30 o18:00')), [420, 30]);
});

test('time is counted only inside office hours, to the minute', () => {
  assert.deepEqual(figures(day('i10:00 o13:00 i13:30 o17:59')), [449, 1]);
  const late = day('i09:40 o13:00 i13:30 o19:30');
  assert.deepEqual(figures(late), [450, 0]);
  assert.equal(late.lastOut, '19:30');
  assert.ok(late.notes.some((note) => note.code === 'after_hours'));
});

test('seconds never create a shortfall', () => {
  const result = evaluateDay({
    date: DATE,
    policy,
    clock: PAST,
    punches: [
      { id: 1, time: `${DATE} 10:00:59`, type: 'check_in' },
      { id: 2, time: `${DATE} 18:00:01`, type: 'check_out' },
    ],
  });
  assert.deepEqual(figures(result), [450, 0]);
});

test('first Check In after 1 PM is automatically a half day from 2 PM', () => {
  const result = day('i13:30 o18:00');
  assert.equal(result.dayType, 'half');
  assert.equal(result.halfDayReason, 'late_arrival');
  assert.deepEqual(result.window, { start: '14:00', end: '18:00' });
  assert.equal(result.requiredMinutes, 210);
  assert.deepEqual(figures(result), [210, 0]);
  assert.equal(result.isLate, false);
});

test('exactly 1 PM is not a half day; 1:01 PM is', () => {
  assert.equal(day('i13:00 o18:00').dayType, 'full');
  assert.equal(day('i13:01 o18:00').dayType, 'half');
});

test('arriving after 2 PM on a half day is short from 2 PM', () => {
  const result = day('i14:20 o18:00');
  assert.deepEqual(figures(result), [190, 20]);
  assert.equal(result.isLate, true);
  assert.equal(result.lateMinutes, 20);
});

test('half day keeps the 30 minute lunch inside it', () => {
  assert.deepEqual(figures(day('i14:00 o15:00 i15:30 o18:00')), [210, 0]);
  assert.deepEqual(figures(day('i14:00 o15:00 i15:45 o18:00')), [195, 15]);
});

test('an admin can force a full day or a half day', () => {
  const full = day('i14:00 o18:00', { dayStatus: 'present' });
  assert.equal(full.dayType, 'full');
  assert.deepEqual(figures(full), [210, 240]);

  const half = day('i10:00 o18:00', { dayStatus: 'half_day' });
  assert.equal(half.halfDayReason, 'admin');
  assert.deepEqual(figures(half), [210, 0]);
});

test('automatic half day can be switched off', () => {
  const off = buildPolicy({ ...SETTINGS, half_day_auto_enabled: 'false' });
  const result = day('i13:30 o18:00', {}, { policy: off });
  assert.equal(result.dayType, 'full');
  assert.deepEqual(figures(result), [240, 210]);
});

test('a double punch is ignored and does not spoil the day', () => {
  const result = day('i10:00 i10:01 o18:00 o18:01');
  assert.equal(result.status, 'ok');
  assert.equal(result.punches.filter((punch) => punch.ignored).length, 2);
});

test('wrong punches are never guessed: the day needs fixing', () => {
  const repeatedIn = day('i10:00 i13:30 o18:00');
  assert.equal(repeatedIn.status, 'needs_fix');
  assert.equal(repeatedIn.workedMinutes, null);
  assert.equal(repeatedIn.countsInTotals, false);
  assert.deepEqual(codes(repeatedIn), ['repeated_check_in']);

  assert.deepEqual(codes(day('o13:00 i13:30 o18:00')), ['starts_with_checkout']);
  assert.deepEqual(codes(day('i10:00 o13:00 o18:00')), ['repeated_check_out']);
  assert.deepEqual(codes(day('i10:00 o13:00 i13:30')), ['missing_check_out']);
});

test('each mistake comes with a suggestion and, when unambiguous, a one-click fix', () => {
  const result = day('i10:00 i18:00');
  assert.equal(result.issues[0].fix.action, 'change_type');
  assert.equal(result.issues[0].fix.punchId, 2);
  assert.equal(result.issues[0].fix.to, 'check_out');
  assert.ok(result.issues.every((issue) => issue.message && issue.suggestion));

  const forgot = day('i10:00');
  assert.deepEqual(forgot.issues[0].fix, { action: 'add', type: 'check_out', time: '18:00' });
});

test('overtime keys used during office hours are flagged', () => {
  const result = day('i10:00 t13:30 u14:00 o18:00');
  assert.equal(result.status, 'needs_fix');
  assert.ok(codes(result).includes('overtime_key_in_office_hours'));

  const wrongExit = day('i10:00 u18:05');
  assert.match(wrongExit.issues.find((issue) => issue.code === 'missing_check_out').suggestion, /Overtime Out at 18:05/);
});

test('real overtime is shown separately and never cancels a shortfall', () => {
  const result = day('i10:30 o18:00 t18:30 u20:30');
  assert.equal(result.otMinutes, 120);
  assert.equal(result.shortMinutes, 30);

  const unfinished = day('i10:00 o18:00 t18:30');
  assert.equal(unfinished.status, 'ok');
  assert.deepEqual(codes(unfinished), ['overtime_incomplete']);
});

test('today stays in progress until the missing check-out time', () => {
  const clock = { today: DATE, minute: 15 * 60 };
  const working = day('i10:00', {}, { clock });
  assert.equal(working.status, 'in_progress');
  assert.equal(working.workedMinutes, 300);
  assert.deepEqual(codes(working), []);

  const evening = day('i10:00', {}, { clock: { today: DATE, minute: 19 * 60 } });
  assert.deepEqual(codes(evening), ['missing_check_out']);

  const already = day('i10:00 i11:00', {}, { clock });
  assert.deepEqual(codes(already), ['repeated_check_in']);

  assert.equal(day('', {}, { clock }).status, 'not_in');
});

test('days off, leave, absence, duty and joining date', () => {
  assert.equal(day('').status, 'absent');
  assert.equal(day('', { weekend: true }).status, 'off');
  assert.equal(day('', { holiday: true }).status, 'off');
  assert.equal(day('', { onLeave: true }).status, 'leave');
  assert.equal(day('', { dayStatus: 'leave' }).requiredMinutes, 0);
  assert.equal(day('', { joined: false }).status, 'not_joined');
  assert.deepEqual(figures(day('', { dayStatus: 'work_from_home' })), [450, 0]);
  assert.deepEqual(figures(day('', { dayStatus: 'present' })), [450, 0]);
  assert.deepEqual(figures(day('', { dayStatus: 'half_day' })), [0, 210]);
  const weekendWork = day('i11:00 o14:00', { weekend: true });
  assert.equal(weekendWork.extraMinutes, 180);
  assert.equal(weekendWork.requiredMinutes, 0);
  assert.equal(day('i11:00', {}, { date: '2027-01-04' }).status, 'future');
});

test('an employee with their own shift gets their own half day', () => {
  const own = buildPolicy(SETTINGS, { shift_start: '06:00', shift_end: '14:00' });
  assert.equal(own.halfDayStart, 10 * 60);
  assert.equal(own.halfDayAutoAfter, 9 * 60);
  const result = day('i06:00 o14:00', {}, { policy: own });
  assert.deepEqual(figures(result), [450, 0]);
});

test('timeline marks the lunch break and the missing punch', () => {
  const lunch = day('i10:00 o13:00 i13:30 o18:00').timeline;
  assert.deepEqual(lunch.map((item) => item.kind), ['punch', 'work', 'punch', 'away', 'punch', 'work', 'punch']);
  assert.equal(lunch[3].lunch, true);
  const broken = day('i10:00 i13:30 o18:00').timeline;
  assert.deepEqual(broken[1], { kind: 'missing', type: 'check_out' });
});

test('leaving before 3 PM and not returning is a first-half day', () => {
  for (const [text, short] of [['i10:00 o14:00', 0], ['i10:00 o14:30', 0], ['i10:00 o13:30', 30]]) {
    const result = day(text);
    assert.equal(result.halfSession, 'first', text);
    assert.deepEqual(result.window, { start: '10:00', end: '14:00' });
    assert.equal(result.requiredMinutes, 210);
    assert.equal(result.shortMinutes, short, text);
  }
});

test('leaving at 3, 4 or 5 PM is a full day with the missing time shown', () => {
  assert.deepEqual(figures(day('i10:00 o15:00')), [270, 180]);
  assert.deepEqual(figures(day('i10:00 o16:00')), [330, 120]);
  assert.deepEqual(figures(day('i10:00 o13:00 i13:30 o17:00')), [390, 60]);
  assert.equal(day('i10:00 o16:00').halfSession, null);
});

test('coming back after an early exit is still a full day', () => {
  const result = day('i10:00 o13:00 i15:30 o18:00');
  assert.equal(result.dayType, 'full');
  assert.equal(result.shortMinutes, 120);
});

test('the first-half rule waits until the day is over and never applies to broken days', () => {
  const running = day('i10:00 o14:00', {}, { clock: { today: DATE, minute: 15 * 60 } });
  assert.equal(running.dayType, 'full');
  assert.equal(running.status, 'in_progress');
  assert.equal(day('i10:00 i11:00 o14:00').dayType, 'full');
});

test('an admin can choose which half', () => {
  assert.equal(day('i10:00 o18:00', { dayStatus: 'half_day' }).halfSession, 'second');
  assert.equal(day('i10:00 o18:00', { dayStatus: 'half_day', halfSession: 'first' }).halfSession, 'first');
  assert.equal(day('i10:00 o14:00', { dayStatus: 'half_day' }).halfSession, 'first');
  assert.equal(day('i10:00 o14:00', { dayStatus: 'present' }).dayType, 'full');
});

test('any number of check ins and outs in one day is counted', () => {
  const clockText = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  // 10:00 to 18:00 as 120 pairs: 3 minutes in, 1 minute away.
  const punches = [];
  for (let start = 600; start < 1080; start += 4) {
    punches.push([clockText(start), 'check_in'], [clockText(start + 3), 'check_out']);
  }
  const day = require('../src/services/workday/workdayEngine').evaluateDay({
    date: '2025-08-04',
    punches: punches.map(([time, type], index) => ({ id: index + 1, time: `2025-08-04 ${time}:00`, type, overtime: false, rawState: null, source: 'device' })),
    policy: require('../src/services/workday/workdayPolicy').buildPolicy({ shift_start: '10:00', shift_end: '18:00', full_day_hours: '7.5', half_day_hours: '3.5' }, {}),
    context: { joined: true },
    clock: { today: '2025-08-06', minute: 600 },
  });
  assert.equal(day.punches.length, 240);
  assert.equal(day.timeline.filter((item) => item.kind === 'away').length, 119);
  assert.equal(day.issues.length, 0);
  // 360 minutes present; no single lunch break, so the 30 minutes stay deducted.
  assert.ok(day.workedMinutes > 0 && day.workedMinutes <= 360);
  assert.equal(day.requiredMinutes - day.workedMinutes, day.shortMinutes);
  console.log('stress', day.workedMinutes, day.shortMinutes, day.lunchFreeMinutes);
});
