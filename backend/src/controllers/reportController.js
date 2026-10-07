const { getDb } = require('../config/database');
function db() { return getDb(); }
const employeeRepository = require('../repositories/employeeRepository');
const { getCachedSettings, getShiftStartHour, getShiftStartMinute, isWeekend, getEmployeeShift, getPunchSessionPolicy, getDuplicatePunchGapMs, isBs, getSandwichPolicy, todayInTimezone } = require('../services/settings');
const { buildExportEventSummary, buildDisplayPunchColumns } = require('../services/exportFormatter');
const { pairPunchSessions, normalizePunchSequence } = require('../services/punchSession');
const { adToBs, bsMonthRange, bsMonthName } = require('../utils/bikramSambat');
const { classifyDay, STATUS_LABELS } = require('../services/dayStatus');

// Resolve the inclusive AD date range for a requested year/month, honoring the
// organization's date system. In BS mode, year/month are treated as Bikram
// Sambat year/month and converted to the covering AD range.
function resolveMonthRange(settings, year, month) {
  const bs = isBs(settings);
  const today = new Date();
  const defaultBs = adToBs(today);

  if (bs) {
    const bsY = parseInt(year, 10) || parseInt((defaultBs || '').split('-')[0], 10) || 2081;
    const bsM = parseInt(month, 10) || parseInt((defaultBs || '').split('-')[1], 10) || 1;
    const r = bsMonthRange(bsY, bsM);
    return {
      startDate: r.startAd,
      endDate: r.endAd,
      nextMonth: r.nextMonthStartAd,
      daysInMonth: r.days,
      displayYear: bsY,
      displayMonth: bsM,
      monthLabel: bsMonthName(bsM),
      isBs: true,
    };
  }

  const adY = parseInt(year, 10) || today.getFullYear();
  const adM = parseInt(month, 10) || (today.getMonth() + 1);
  const startDate = `${adY}-${String(adM).padStart(2, '0')}-01`;
  const daysInMonth = new Date(adY, adM, 0).getDate();
  const endDate = `${adY}-${String(adM).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  const nextMonth = `${adM === 12 ? adY + 1 : adY}-${String(adM === 12 ? 1 : adM + 1).padStart(2, '0')}-01`;
  return {
    startDate,
    endDate,
    nextMonth,
    daysInMonth,
    displayYear: adY,
    displayMonth: adM,
    monthLabel: undefined,
    isBs: false,
  };
}

async function selfEmployeeId(req) {
  if (true !== 'employee') return null;
  const emp = await employeeRepository.findByUserId(null);
  return emp ? emp.id : -1;
}

function dateToStr(d) {
  if (!d) return '';
  if (typeof d === 'string') return d.split('T')[0].split(' ')[0];
  if (d instanceof Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return String(d);
}

function nextDay(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}

// Join date (hire_date, falling back to creation date) as an ISO date string.
function employeeJoinStr(empRow) {
  if (empRow.hire_date) {
    const s = dateToStr(empRow.hire_date);
    if (s) return s;
  }
  return empRow.created_at ? dateToStr(empRow.created_at) : null;
}

// Count non-weekend, non-holiday days between startStr and endStr (inclusive).
function countWorkingDays(startStr, endStr, settings, holidaySet) {
  let count = 0;
  for (let dt = new Date(startStr + 'T00:00:00'); dt <= new Date(endStr + 'T00:00:00'); dt.setDate(dt.getDate() + 1)) {
    if (isWeekend(settings, dt.getDay())) continue;
    if (holidaySet && holidaySet.has(dateToStr(dt))) continue;
    count++;
  }
  return count;
}

function formatDuration(seconds) {
  if (seconds == null || seconds < 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

function pairSessions(checkInTimes, checkOutTimes, minGapMs) {
  return pairPunchSessions(checkInTimes, checkOutTimes, minGapMs);
}

function computeTotalHours(sessions, maxHours) {
  let totalMs = 0;
  for (const s of sessions) {
    if (s.out) {
      const dur = s.out.getTime() - s.in.getTime();
      if (dur > 0) totalMs += dur;
    }
  }
  const hours = totalMs / (1000 * 60 * 60);
  if (maxHours != null && maxHours > 0 && hours > maxHours) return Math.round(maxHours * 100) / 100;
  return Math.round(hours * 100) / 100;
}

async function getMonthlySummary(req, res) {
  try {
    const settings2 = getCachedSettings();
    const sandwichPolicy = getSandwichPolicy(settings2);

    const { year, month, department_id, startDate: qStart, endDate: qEnd } = req.query;

    let startDate, endDate, nextMonth, targetYear, targetMonth;
    if (qStart && qEnd) {
      startDate = qStart;
      endDate = qEnd;
      nextMonth = nextDay(qEnd);
      const [sy, sm] = qStart.split('-').map(Number);
      targetYear = sy;
      targetMonth = sm;
    } else {
      const range = resolveMonthRange(settings2, year, month);
      startDate = range.startDate;
      endDate = range.endDate;
      nextMonth = range.nextMonth;
      targetYear = range.displayYear;
      targetMonth = range.displayMonth;
    }

    // Cap the reporting period at today so un-elapsed days of the current
    // period are never treated as working days or counted as absent.
    const todayStr = todayInTimezone(settings2.timezone);
    const periodEnd = endDate < todayStr ? endDate : todayStr;
    const periodNextMonth = nextDay(periodEnd);

    let query = `
      SELECT
        e.id AS employee_id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name,
        e.shift_start, e.shift_end, e.late_threshold_minutes, e.working_hours_full_day,
        e.hire_date, e.created_at
      FROM employees e
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE e.is_active = 1 
    `;
    const params = [];
    const selfId = await selfEmployeeId(req);
    if (selfId) {
      query += ' AND e.id = ?';
      params.push(selfId);
    }

    if (department_id) {
      query += ' AND e.department_id = ?';
      params.push(department_id);
    }

    query += ' ORDER BY e.employee_id';

    const rows = db().prepare(query, params);

    const weekends = [];
    let totalDaysCount = 0;
    for (let dt = new Date(startDate + 'T00:00:00'); dt <= new Date(periodEnd + 'T00:00:00'); dt.setDate(dt.getDate() + 1)) {
      totalDaysCount++;
      if (isWeekend(settings2, dt.getDay())) weekends.push(dt.getDate());
    }
    const daysInMonth = totalDaysCount;
    const workingDays = totalDaysCount - weekends.length;

    if (daysInMonth <= 0) {
      return res.json({
        year: targetYear,
        month: targetMonth,
        date_system: isBs(settings2) ? 'BS' : 'AD',
        total_working_days: 0,
        days_in_month: 0,
        holiday_count: 0,
        summary: [],
      });
    }

    const holidays = db().prepare(
      'SELECT date FROM holidays WHERE 1=1 date >= ? AND date <= ?',
      [startDate, periodEnd]
    );
    const holidayCount = holidays.length;
    const holidaySet = new Set(holidays.map(h => dateToStr(h.date)));
    const adjustedWorkingDays = Math.max(workingDays - holidayCount, 1);

    // Attendance dates per employee (distinct days with a non-OT punch).
    const attDatesRows = db().prepare(
      `SELECT DISTINCT ar.employee_id, DATE(ar.check_time) AS d
       FROM attendance_records ar
       JOIN employees e ON ar.employee_id = e.id
       WHERE ar.check_time >= ? AND ar.check_time < ?
         AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
         AND ar.is_overtime = 0`,
      [startDate, periodNextMonth]
    );
    const attDates = {};
    for (const a of attDatesRows) {
      if (!attDates[a.employee_id]) attDates[a.employee_id] = new Set();
      attDates[a.employee_id].add(dateToStr(a.d));
    }

    // Corrected day statuses set by HR. They are the source of truth for the
    // days they cover and override raw punch classification.
    const corrections = db().prepare(
      'SELECT employee_id, date, status FROM attendance_day_status WHERE 1=1 date >= ? AND date <= ?',
      [startDate, periodEnd]
    );
    const correctionsByKey = {};
    for (const c of corrections) {
      correctionsByKey[`${c.employee_id}|${dateToStr(c.date)}`] = c.status;
    }

    // Materialized leave rows: sandwich unpaid days (is_sandwich=1) plus any
    // historical manual leave kept for continuity. Detected absence days are
    // also materialized (auto_generated=1) but only for queryability; they are
    // classified on the fly below so nothing is double-counted.
    const leaves = db().prepare(
      `SELECT employee_id, start_date, end_date, is_sandwich, auto_generated FROM leave_requests
       WHERE 1=1 (is_sandwich = 1 OR (status = 'approved' AND auto_generated = 0)) AND start_date <= ? AND end_date >= ?`,
      [periodEnd, startDate]
    );
    const sandwichDates = {};
    for (const row of leaves) {
      if (!row.is_sandwich) continue;
      if (!sandwichDates[row.employee_id]) sandwichDates[row.employee_id] = new Set();
      for (let d = dateToStr(row.start_date); d <= dateToStr(row.end_date); d = nextDay(d)) {
        if (d < startDate || d > periodEnd) continue;
        sandwichDates[row.employee_id].add(d);
      }
    }

    // Compute per-employee regular + OT hours from daily sessions
    const dailyRaw = db().prepare(`
      SELECT
        ar.employee_id,
        DATE(ar.check_time) AS d,
        ar.check_time, ar.check_type, ar.is_overtime
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      WHERE ar.check_time >= ? AND ar.check_time < ?
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
      ORDER BY ar.employee_id, d, ar.check_time
    `, [startDate, periodNextMonth]);

    const dailyByKey = {};
    for (const rec of dailyRaw) {
      const key = `${rec.employee_id}|${dateToStr(rec.d)}`;
      if (!dailyByKey[key]) {
        dailyByKey[key] = { employee_id: rec.employee_id, date: rec.d, reg: { ins: [], outs: [] }, ot: { ins: [], outs: [] } };
      }
      const bucket = rec.is_overtime ? dailyByKey[key].ot : dailyByKey[key].reg;
      if (rec.check_type === 'check_in') bucket.ins.push(new Date(rec.check_time));
      else bucket.outs.push(new Date(rec.check_time));
    }

    // Normalize each day's punches (repair mis-typed device punches, keep OT
    // out of office hours) so the monthly page matches the daily organized view
    // and the Excel exports.
    const shiftByEmp = {};
    rows.forEach((r) => {
      shiftByEmp[r.employee_id] = {
        shift_start: r.shift_start,
        shift_end: r.shift_end,
        late_threshold_minutes: r.late_threshold_minutes,
        working_hours_full_day: r.working_hours_full_day,
      };
    });
    const normGap = getDuplicatePunchGapMs(settings2);
    const normByKey = {};
    const firstInByKey = {};
    const repairByKey = {};
    for (const key of Object.keys(dailyByKey)) {
      const d = dailyByKey[key];
      const normalized = normalizePunchSequence({
        checkIns: d.reg.ins,
        checkOuts: d.reg.outs,
        otCheckIns: d.ot.ins,
        otCheckOuts: d.ot.outs,
        minGapMs: normGap,
        shiftEnd: getEmployeeShift(shiftByEmp[d.employee_id], settings2).shift_end,
      });
      normByKey[key] = normalized;
      if (normalized.checkIns.length > 0) {
        firstInByKey[key] = Math.min(...normalized.checkIns.map(t => t.getTime()));
      }
      for (const rep of normalized.repairs) {
        repairByKey[`${d.employee_id}|${rep.time.getTime()}`] = { treated: rep.treated, reason: rep.reason };
      }
    }

    // Cap each day's regular hours at the employee's full-day working hours so
    // a month never shows a daily total above the scheduled working day.
    function sumHours(useOT) {
      const result = {};
      for (const key of Object.keys(normByKey)) {
        const n = normByKey[key];
        const ins = useOT ? n.otCheckIns : n.checkIns;
        const outs = useOT ? n.otCheckOuts : n.checkOuts;
        const sessions = ins.length > 0 ? pairSessions(ins, outs, normGap) : null;
        const empId = Number(key.split('|')[0]);
        const maxHours = useOT ? null : getEmployeeShift(shiftByEmp[empId], settings2).working_hours_full_day;
        const hours = sessions ? computeTotalHours(sessions, maxHours) : 0;
        result[empId] = (result[empId] || 0) + hours;
      }
      return result;
    }

    const empRegHours = sumHours(false);
    const empOTHours = sumHours(true);

    // Distinct late days and late minutes per employee derived from each day's
    // first check-in vs the scheduled shift start (after the grace period).
    const lateByKey = {};
    const lateMinByKey = {};
    for (const key of Object.keys(firstInByKey)) {
      const [empId, dateStr] = key.split('|');
      const shift = getEmployeeShift(shiftByEmp[Number(empId)], settings2);
      const [shiftHour, shiftMin] = shift.shift_start.split(':').map(Number);
      const cutoffMin = shiftMin + (shift.late_threshold_minutes || 0);
      const d = new Date(firstInByKey[key]);
      const h = d.getHours();
      const m = d.getMinutes();
      if (h > shiftHour || (h === shiftHour && m > cutoffMin)) {
        lateByKey[key] = true;
        const lateMin = (h * 60 + m) - (shiftHour * 60 + cutoffMin);
        if (lateMin > 0) lateMinByKey[key] = lateMin;
      }
    }

    // Classify every elapsed day of the period per employee. The attendance
    // system is absence-driven: an uncorrected working day without punches is
    // unpaid leave (absence). Sandwich days are the materialized non-working
    // blocks; corrections and holiday/weekend rules are applied first.
    const summary = rows.map((row) => {
      const joinStr = employeeJoinStr(row);
      const empStart = joinStr && joinStr > startDate ? joinStr : startDate;
      const empWorkingDays = countWorkingDays(empStart, periodEnd, settings2, holidaySet);
      const counts = { present: 0, late: 0, half_day: 0, special: 0, holiday_paid: 0, sandwich: 0, unpaid: 0 };
      let lateMinutes = 0;
      for (let d = empStart; d <= periodEnd; d = nextDay(d)) {
        const correction = correctionsByKey[`${row.employee_id}|${d}`] || null;
        const hasAttendance = (attDates[row.employee_id] || new Set()).has(d);
        const cat = classifyDay({
          isWeekendDay: isWeekend(settings2, new Date(d + 'T00:00:00').getDay()),
          isHoliday: holidaySet.has(d),
          isSandwich: (sandwichDates[row.employee_id] || new Set()).has(d),
          hasAttendance,
          isLate: !!lateByKey[`${row.employee_id}|${d}`],
          correction,
        });
        // The current day is still in progress: an uncorrected, unpunched day
        // is not an absence until it has fully elapsed.
        if (d === todayStr && !hasAttendance && !correction) continue;
        counts[cat] = (counts[cat] || 0) + 1;
        if (cat === 'late') lateMinutes += lateMinByKey[`${row.employee_id}|${d}`] || 0;
      }

      const daysPresent = counts.present + counts.late + counts.half_day + counts.special;
      // Unpaid leave (absence): uncorrected no-punch days, corrected away days
      // and any historical leave. Sandwich unpaid days are the converted
      // holiday/weekend blocks and add on top.
      const unpaidLeaveDays = counts.unpaid + counts.sandwich;
      const attendanceRate = empWorkingDays > 0
        ? Math.min(Math.round((daysPresent / empWorkingDays) * 100 * 100) / 100, 100)
        : 0;

      const regularHours = empRegHours[row.employee_id] != null
        ? Math.round(empRegHours[row.employee_id] * 100) / 100
        : null;
      const otHours = empOTHours[row.employee_id] != null
        ? Math.round(empOTHours[row.employee_id] * 100) / 100
        : null;
      const totalHours = (regularHours || 0) + (otHours || 0) || null;
      const lateHours = Math.round((lateMinutes / 60) * 100) / 100;
      // Late-hours compensation: overtime worked offsets the late hours owed.
      const owedHours = Math.max(0, Math.round((lateHours - (otHours || 0)) * 100) / 100);

      return {
        ...row,
        days_present: daysPresent,
        late_count: counts.late,
        leaves_taken: counts.unpaid,
        sandwich_unpaid_days: counts.sandwich,
        unpaid_leave_days: unpaidLeaveDays,
        total_absent_days: unpaidLeaveDays,
        deduction_days: unpaidLeaveDays,
        absent_days: counts.unpaid,
        holiday_days: counts.holiday_paid,
        od_wfh_days: counts.special,
        half_day_days: counts.half_day,
        working_days: empWorkingDays,
        attendance_rate: attendanceRate,
        regular_hours: regularHours,
        ot_hours: otHours,
        total_hours: totalHours,
        late_hours: lateHours,
        owed_hours: owedHours,
      };
    });

    // Raw punch log: every punch in the period, serially, exactly as recorded
    // by the device, with a "fixed" flag when the organized view repairs it.
    let rawLogSql = `
      SELECT
        ar.check_time, ar.check_type, ar.is_overtime, ar.source, ar.device_ip, ar.device_sn, ar.notes,
        ar.employee_id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE ar.check_time >= ? AND ar.check_time < ?
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
    `;
    const rawLogParams = [startDate, periodNextMonth];
    if (selfId) { rawLogSql += ' AND ar.employee_id = ?'; rawLogParams.push(selfId); }
    if (department_id) { rawLogSql += ' AND e.department_id = ?'; rawLogParams.push(department_id); }
    rawLogSql += ' ORDER BY ar.check_time ASC, e.employee_id';
    const rawLogRows = db().prepare(rawLogSql, rawLogParams);
    const rawPunchLog = rawLogRows.map((rec) => {
      const time = new Date(rec.check_time);
      const fix = repairByKey[`${rec.employee_id}|${time.getTime()}`];
      return {
        date: dateToStr(time),
        employee_id: rec.employee_id,
        emp_code: rec.emp_code,
        emp_name: rec.emp_name,
        department_name: rec.department_name || '',
        punch_time: time.toISOString(),
        check_type: rec.check_type,
        is_overtime: !!rec.is_overtime,
        source: rec.source || 'device',
        device_ip: rec.device_ip || '',
        device_sn: rec.device_sn || '',
        notes: rec.notes || '',
        fixed: fix ? fix.treated : null,
        fixed_reason: fix ? fix.reason : null,
      };
    });

    res.json({
      year: targetYear,
      month: targetMonth,
      date_system: isBs(settings2) ? 'BS' : 'AD',
      total_working_days: adjustedWorkingDays,
      days_in_month: daysInMonth,
      holiday_count: holidayCount,
      sandwich: {
        enabled: sandwichPolicy.enabled,
        max_block_days: sandwichPolicy.maxBlockDays,
        include_weekends: sandwichPolicy.includeWeekends,
        include_holidays: sandwichPolicy.includeHolidays,
        detect_absences: sandwichPolicy.detectAbsences,
      },
      summary,
      raw_punch_log: rawPunchLog,
    });
  } catch (error) {
    console.error('Monthly summary error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

function fmtTime(dt) {
  if (!dt) return '---';
  return new Date(dt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}

function fmtDate(d) {
  if (!d) return '';
  const dt = dateToStr(d);
  if (!dt) return '';
  return new Date(dt + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtDateTime(dt) {
  if (!dt) return '---';
  const d = new Date(dt);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) +
    ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}

// Date-only export cell. In BS mode the Gregorian date is shown as its Bikram
// Sambat equivalent (YYYY-MM-DD); otherwise the en-US short form is kept.
function exportDate(dt, settings) {
  const ds = dateToStr(dt);
  if (!ds) return '';
  if (isBs(settings)) return adToBs(ds);
  return fmtDate(ds);
}

function exportDateTime(dt, settings) {
  if (!dt) return '---';
  const d = new Date(dt);
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  if (isBs(settings)) return `${adToBs(dateToStr(d))} ${time}`;
  return fmtDateTime(dt);
}

function getStatusForDay(r, globalSettings, leaveDates, sessions, correction) {
  const shift = getEmployeeShift(r, globalSettings);
  const [shiftHour, shiftMin] = shift.shift_start.split(':').map(Number);
  const lateThreshold = shift.late_threshold_minutes;

  let status = 'Present';
  let totalHours = null;
  let isLate = false;

  if (correction) {
    // A day-status correction is the source of truth for the day's outcome.
    status = STATUS_LABELS[correction] || 'Present';
    return { status, totalHours, isLate };
  }

  if (r.first_check_in) {
    const checkInHour = new Date(r.first_check_in).getHours();
    const checkInMin = new Date(r.first_check_in).getMinutes();
    const lateMin = shiftMin + lateThreshold;
    isLate = checkInHour > shiftHour || (checkInHour === shiftHour && checkInMin > lateMin);

    const maxHours = shift.working_hours_full_day * 1.5;

    if (sessions && sessions.length > 0) {
      totalHours = computeTotalHours(sessions, maxHours);
      const lastClosed = sessions[sessions.length - 1].out != null;
      if (!lastClosed) status = 'Partial';
    } else if (r.last_check_out) {
      const diffMs = new Date(r.last_check_out) - new Date(r.first_check_in);
      const diffHours = diffMs / (1000 * 60 * 60);
      totalHours = diffHours >= 0 && diffHours <= maxHours
        ? Math.round(diffHours * 100) / 100
        : Math.min(Math.max(diffHours, 0), maxHours);
    }

    if (isLate && status !== 'Partial') status = 'Late';
    if (!r.last_check_out && (!sessions || sessions.length === 0 || sessions[sessions.length - 1].out == null)) status = 'Partial';
  } else {
    const rd = dateToStr(r.record_date);
    const leaveKey = `${r.employee_id}|${rd}`;
    if (leaveDates && leaveDates[leaveKey]) status = 'Leave';
    else status = 'Absent';
  }

  return { status, totalHours, isLate };
}

function addStyleHeader(ws, headers, rowNum) {
  const row = ws.getRow(rowNum);
  headers.forEach((h, i) => {
    const cell = row.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5496' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFB4C6E7' } },
      bottom: { style: 'thin', color: { argb: 'FFB4C6E7' } },
      left: { style: 'thin', color: { argb: 'FFB4C6E7' } },
      right: { style: 'thin', color: { argb: 'FFB4C6E7' } },
    };
  });
  row.height = 22;
}

function addDataRow(ws, rowNum, data, colWidths) {
  const row = ws.getRow(rowNum);
  data.forEach((val, i) => {
    const cell = row.getCell(i + 1);
    cell.value = val != null ? val : '';
    cell.font = { size: 10, name: 'Calibri' };
    cell.alignment = { vertical: 'middle', horizontal: typeof val === 'number' ? 'right' : 'left', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD9E2F3' } },
      bottom: { style: 'thin', color: { argb: 'FFD9E2F3' } },
      left: { style: 'thin', color: { argb: 'FFD9E2F3' } },
      right: { style: 'thin', color: { argb: 'FFD9E2F3' } },
    };
  });
  if (rowNum % 2 === 0) {
    data.forEach((_, i) => {
      const cell = row.getCell(i + 1);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F7FB' } };
    });
  }
}

function setColWidths(ws, widths) {
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
}

async function exportAttendance(req, res) {
  try {
    const { date, from, to, startDate, endDate, employee_id, department_id, format, data } = req.query;
    const exportFormat = format === 'csv' ? 'csv' : 'xlsx';
    const exportData = data === 'raw' ? 'raw' : data === 'organized' ? 'organized' : 'both';

    // Date-only values ("YYYY-MM-DD") are treated as whole days so the upper
    // bound always reaches the end of that day instead of only 00:00:00.
    const normalizeBoundary = (v, boundary) => {
      if (v && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return v + (boundary === 'end' ? ' 23:59:59' : ' 00:00:00');
      }
      return v;
    };
    const effectiveStart = normalizeBoundary(startDate || from || (date ? date + ' 00:00:00' : null), 'start');
    const effectiveEnd = normalizeBoundary(endDate || to || (date ? nextDay(date) + ' 00:00:00' : null), 'end');

    if (!effectiveStart || !effectiveEnd) {
      return res.status(400).json({ error: 'Date range is required. Use startDate & endDate or date.' });
    }

    const globalSettings = getCachedSettings();

    // ── Fetch ALL raw records (same as the UI listAttendance endpoint) ──
    let rawQuery = `
      SELECT
        ar.check_time, ar.check_type, ar.is_overtime, ar.source, ar.device_ip, ar.device_sn, ar.notes,
        e.id AS employee_id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name,
        e.designation,
        e.shift_start, e.shift_end, e.late_threshold_minutes
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE ar.check_time >= ? AND ar.check_time <= ?
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
    `;
    const rawParams = [effectiveStart, effectiveEnd];
    const selfId = await selfEmployeeId(req);
    if (selfId) { rawQuery += ' AND ar.employee_id = ?'; rawParams.push(selfId); }
    else if (employee_id) { rawQuery += ' AND ar.employee_id = ?'; rawParams.push(employee_id); }
    if (department_id) { rawQuery += ' AND e.department_id = ?'; rawParams.push(department_id); }
    rawQuery += ' ORDER BY ar.check_time ASC, e.employee_id';

    const allRecords = db().prepare(rawQuery, rawParams);

    // ── Group raw records by employee_id + date (local date from check_time) ──
    const groups = {};
    for (const rec of allRecords) {
      const d = new Date(rec.check_time);
      const dateKey = dateToStr(d);
      const key = `${rec.employee_id}|${dateKey}`;
      if (!groups[key]) {
        groups[key] = {
          employee_id: rec.employee_id,
          emp_code: rec.emp_code,
          emp_name: rec.emp_name,
          department_name: rec.department_name,
          designation: rec.designation,
          shift_start: rec.shift_start,
          shift_end: rec.shift_end,
          late_threshold_minutes: rec.late_threshold_minutes,
          record_date: dateKey,
          check_ins: [],
          check_outs: [],
          ot_check_ins: [],
          ot_check_outs: [],
        };
      }
      const g = groups[key];
      // Preserve the latest shift info per employee
      if (rec.shift_start) g.shift_start = rec.shift_start;
      if (rec.shift_end) g.shift_end = rec.shift_end;
      if (rec.late_threshold_minutes != null) g.late_threshold_minutes = rec.late_threshold_minutes;
      // Bucket each punch under its real type from the DB. Re-inferring the type
      // by alternating the sorted time list (as before) shifts the pairing of
      // later sessions whenever a punch is doubled or missing, which is exactly
      // why the 2nd check-in/check-out times looked wrong or duplicated.
      const dt = new Date(rec.check_time);
      const isIn = rec.check_type === 'check_in';
      if (rec.is_overtime) {
        (isIn ? g.ot_check_ins : g.ot_check_outs).push(dt);
      } else {
        (isIn ? g.check_ins : g.check_outs).push(dt);
      }
    }

    const repairByKey = {};
    for (const g of Object.values(groups)) {
      // Repair mis-typed device punches (e.g. a second check-in where a check-
      // out was intended) and keep overtime out of office hours, the same way
      // as the attendance page and the monthly export so every surface shows
      // the same accurate punch placement.
      const normalized = normalizePunchSequence({
        checkIns: g.check_ins,
        checkOuts: g.check_outs,
        otCheckIns: g.ot_check_ins,
        otCheckOuts: g.ot_check_outs,
        minGapMs: getDuplicatePunchGapMs(globalSettings),
        shiftEnd: g.shift_end || globalSettings.shift_end,
      });
      g.check_ins = normalized.checkIns;
      g.check_outs = normalized.checkOuts;
      g.ot_check_ins = normalized.otCheckIns;
      g.ot_check_outs = normalized.otCheckOuts;
      for (const rep of normalized.repairs) {
        repairByKey[`${g.employee_id}|${rep.time.getTime()}`] = { treated: rep.treated, reason: rep.reason };
      }
    }

    // Fetch approved leave dates
    const leaves = db().prepare(
      `SELECT employee_id, start_date, end_date FROM leave_requests
       WHERE 1=1 (is_sandwich = 1 OR (status = 'approved' AND auto_generated = 0)) AND start_date <= ? AND end_date >= ?`,
      [effectiveEnd ? effectiveEnd.split(' ')[0] : '', effectiveStart ? effectiveStart.split(' ')[0] : '']
    );
    const leaveDates = {};
    leaves.forEach(l => {
      const start = new Date(l.start_date);
      const end = new Date(l.end_date);
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        leaveDates[`${l.employee_id}|${dateToStr(d)}`] = true;
      }
    });

    // Day-status corrections override raw punch classification
    const corrections = db().prepare(
      'SELECT employee_id, date, status FROM attendance_day_status WHERE 1=1 date >= ? AND date <= ?',
      [effectiveStart.split(' ')[0], effectiveEnd.split(' ')[0]]
    );
    const correctionsByKey = {};
    corrections.forEach(c => { correctionsByKey[`${c.employee_id}|${dateToStr(c.date)}`] = c.status; });

    // ── Build summary data from groups (date-wise, with gaps between dates) ──
    const summaryData = [];
    const dateMap = {};
    for (const g of Object.values(groups)) {
      if (!dateMap[g.record_date]) dateMap[g.record_date] = [];
      dateMap[g.record_date].push(g);
    }
    const sortedDates = Object.keys(dateMap).sort();
    for (let di = 0; di < sortedDates.length; di++) {
      const dateStr = sortedDates[di];
      const dayGroups = dateMap[dateStr];
      dayGroups.sort((a, b) => (a.emp_code || '').localeCompare(b.emp_code || ''));

      for (const g of dayGroups) {
        let firstCheckIn = g.check_ins.length > 0 ? new Date(Math.min(...g.check_ins.map(t => t.getTime()))) : null;
        let lastCheckOut = g.check_outs.length > 0 ? new Date(Math.max(...g.check_outs.map(t => t.getTime()))) : null;
        let firstOTIn = g.ot_check_ins.length > 0 ? new Date(Math.min(...g.ot_check_ins.map(t => t.getTime()))) : null;
        let lastOTOut = g.ot_check_outs.length > 0 ? new Date(Math.max(...g.ot_check_outs.map(t => t.getTime()))) : null;

        const r = {
          record_date: g.record_date,
          employee_id: g.employee_id,
          emp_code: g.emp_code,
          emp_name: g.emp_name,
          department_name: g.department_name,
          designation: g.designation,
          shift_start: g.shift_start,
          shift_end: g.shift_end,
          late_threshold_minutes: g.late_threshold_minutes,
          first_check_in: firstCheckIn,
          last_check_out: lastCheckOut,
        };

        const sessions = pairSessions(g.check_ins, g.check_outs, getDuplicatePunchGapMs(globalSettings));
        const correction = correctionsByKey[`${g.employee_id}|${g.record_date}`] || null;
        const { status, totalHours, isLate } = getStatusForDay(r, globalSettings, leaveDates, sessions, correction);
        const displayPunches = buildDisplayPunchColumns({
          checkIns: g.check_ins,
          checkOuts: g.check_outs,
          otCheckIns: g.ot_check_ins,
          otCheckOuts: g.ot_check_outs,
        });

        const otSessions = pairSessions(g.ot_check_ins, g.ot_check_outs, getDuplicatePunchGapMs(globalSettings));
        const otHours = computeTotalHours(otSessions, null);
        const regHours = totalHours != null ? totalHours : 0;
        const combinedHours = regHours + otHours;

        summaryData.push({
          'Date': exportDate(dateStr, globalSettings),
          'Employee ID': g.emp_code,
          'Name': g.emp_name,
          'Department': g.department_name || '',
          'Designation': g.designation || '',
          'Shift Start': g.shift_start || globalSettings.shift_start || '09:00',
          'Shift End': g.shift_end || globalSettings.shift_end || '17:00',
          'Check In': fmtTime(displayPunches['Check In']),
          'Check Out': fmtTime(displayPunches['Check Out']),
          'Check In 2': fmtTime(displayPunches['Check In 2']),
          'Check Out 2': fmtTime(displayPunches['Check Out 2']),
          'OT Check In': fmtTime(displayPunches['OT Check In']),
          'OT Check Out': fmtTime(displayPunches['OT Check Out']),
          'Regular Hours': totalHours != null ? totalHours.toFixed(2) + 'h' : '---',
          'OT Hours': otHours > 0 ? otHours.toFixed(2) + 'h' : '0.00h',
          'Total Hours': combinedHours > 0 ? combinedHours.toFixed(2) + 'h' : (totalHours != null ? totalHours.toFixed(2) + 'h' : '---'),
          'Status': status,
          'Late': isLate ? 'Yes' : 'No',
        });
      }

    }

    // ── Build punch detail data from same records ──
    const punchDetailData = allRecords.map((rec) => {
      const time = new Date(rec.check_time);
      const fix = repairByKey[`${rec.employee_id}|${time.getTime()}`];
      return {
        'Date': exportDateTime(rec.check_time, globalSettings),
        'Employee ID': rec.emp_code,
        'Name': rec.emp_name,
        'Department': rec.department_name || '',
        'Designation': rec.designation || '',
        'Punch Time': exportDateTime(rec.check_time, globalSettings),
        'Type': rec.check_type === 'check_in' ? (rec.is_overtime ? 'Overtime In' : 'Check In') : (rec.is_overtime ? 'Overtime Out' : 'Check Out'),
        'Fixed': fix ? (fix.treated === 'excluded'
          ? `Excluded — not counted as overtime (was ${rec.is_overtime ? 'Overtime ' : ''}${rec.check_type === 'check_in' ? 'Check In' : 'Check Out'})`
          : `Treated as ${fix.treated === 'check_in' ? 'Check In' : 'Check Out'} (was ${rec.is_overtime ? 'Overtime ' : ''}${rec.check_type === 'check_in' ? 'Check In' : 'Check Out'})`) : '',
        'Source': rec.source || 'device',
        'Device IP': rec.device_ip || '',
        'Device Model': rec.device_sn || '',
        'Notes': rec.notes || '',
      };
    });

    const fnDate = effectiveStart.split(' ')[0];
    const fnDateEnd = effectiveEnd.split(' ')[0];

    if (exportFormat === 'csv') {
      // Summary CSV
      const sHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Designation', 'Shift Start', 'Shift End', 'Check In', 'Check Out', 'Check In 2', 'Check Out 2', 'OT Check In', 'OT Check Out', 'Regular Hours', 'OT Hours', 'Total Hours', 'Status', 'Late'];
      const rawHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Designation', 'Punch Time', 'Type', 'Fixed', 'Source', 'Device IP', 'Device Model', 'Notes'];
      const exportHeaders = exportData === 'raw' ? rawHeaders : sHeaders;
      const exportRows = exportData === 'raw' ? punchDetailData : summaryData;
      const toCsv = (headers, rows) => {
        const lines = [headers.join(',')];
        for (const row of rows) {
          if (row == null) { lines.push(''); continue; }
          lines.push(headers.map(h => {
            const val = String(row[h] || '').replace(/"/g, '""');
            return `"${val}"`;
          }).join(','));
        }
        return lines.join('\r\n');
      };
      const csv = '\uFEFF' + toCsv(exportHeaders, exportRows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=attendance_${fnDate}_to_${fnDateEnd}.csv`);
      res.send(csv);
      return;
    }

    // ── Excel Export ──
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'AMS';
    wb.created = new Date();

    const punchHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Designation', 'Punch Time', 'Type', 'Fixed', 'Source', 'Device IP', 'Device Model', 'Notes'];
    const punchColWidths = [18, 13, 26, 20, 20, 20, 11, 42, 10, 14, 16, 20];

    if (exportData !== 'raw') {
      // ── Sheet 1: Daily Records ──
      const ws1 = wb.addWorksheet('Daily Records', {
        pageSetup: { orientation: 'landscape', fitToPage: true, margins: { top: 0.5, right: 0.5, bottom: 0.5, left: 0.5 } },
      });

      const summaryHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Designation', 'Shift Start', 'Shift End', 'Check In', 'Check Out', 'Check In 2', 'Check Out 2', 'OT Check In', 'OT Check Out', 'Regular Hours', 'OT Hours', 'Total Hours', 'Status', 'Late'];
      const summaryHeadersWithSessions = summaryHeaders;
      const summaryColWidths = [15, 13, 26, 20, 20, 12, 12, 14, 14, 14, 14, 14, 14, 12, 10, 12, 12, 8];

      addStyleHeader(ws1, summaryHeadersWithSessions, 1);
      setColWidths(ws1, summaryColWidths);

      let excelRow = 2;
      for (const row of summaryData) {
        if (row == null) { excelRow++; continue; }
        addDataRow(ws1, excelRow, summaryHeadersWithSessions.map(h => row[h]), summaryColWidths);
        excelRow++;
      }

      // Freeze header row
      ws1.views = [{ state: 'frozen', ySplit: 1 }];

      // Auto-filter
      ws1.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: summaryHeadersWithSessions.length },
      };
    }

    if (exportData !== 'organized') {
      // ── Sheet 2: Punch Details (raw, serially, with repairs flagged) ──
      const ws2 = wb.addWorksheet('Punch Details', {
        pageSetup: { orientation: 'landscape', fitToPage: true },
      });

      addStyleHeader(ws2, punchHeaders, 1);
      setColWidths(ws2, punchColWidths);

      punchDetailData.forEach((row, i) => {
        addDataRow(ws2, i + 2, punchHeaders.map(h => row[h]), punchColWidths);
      });

      ws2.views = [{ state: 'frozen', ySplit: 1 }];
      ws2.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: punchHeaders.length },
      };
    }

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=attendance_${fnDate}_to_${fnDateEnd}.xlsx`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({ error: 'Export failed' });
  }
}

async function exportMonthlySummary(req, res) {
  try {
    const { year, month, department_id, format, data, startDate: queryStartDate, endDate: queryEndDate } = req.query;
    const exportFormat = format === 'csv' ? 'csv' : 'xlsx';
    const exportData = data === 'raw' ? 'raw' : data === 'organized' ? 'organized' : 'both';

    const settings2 = getCachedSettings();

    let startDate, endDate, nextMonth, targetYear, targetMonth, range;

    if (queryStartDate && queryEndDate) {
      startDate = queryStartDate;
      endDate = queryEndDate;
      nextMonth = nextDay(queryEndDate);
      const [sy, sm] = queryStartDate.split('-').map(Number);
      targetYear = sy;
      targetMonth = sm;
    } else {
      range = resolveMonthRange(settings2, year, month);
      startDate = range.startDate;
      endDate = range.endDate;
      nextMonth = range.nextMonth;
      targetYear = range.displayYear;
      targetMonth = range.displayMonth;
    }

    // Cap the reporting period at today so un-elapsed days of the current
    // period are never shown as Absent or counted into working days.
    const todayStr = todayInTimezone(settings2.timezone);
    const periodEnd = endDate < todayStr ? endDate : todayStr;

    // ── Monthly aggregation per employee ──
    let aggQuery = `
      SELECT
        e.id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name,
        e.designation,
        e.shift_start, e.shift_end, e.late_threshold_minutes, e.working_hours_full_day,
        e.hire_date, e.created_at,
        SUM(CASE WHEN ar.check_type = 'check_in' THEN 1 ELSE 0 END) AS total_check_ins,
        SUM(CASE WHEN ar.check_type = 'check_out' THEN 1 ELSE 0 END) AS total_check_outs
      FROM employees e
      LEFT JOIN attendance_records ar ON e.id = ar.employee_id AND ar.check_time >= ? AND ar.check_time < ? 
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE e.is_active = 1 
    `;
    const aggParams = [startDate, nextMonth];
    const selfId = await selfEmployeeId(req);
    if (selfId) { aggQuery += ' AND e.id = ?'; aggParams.push(selfId); }
    if (department_id) { aggQuery += ' AND e.department_id = ?'; aggParams.push(department_id); }
    aggQuery += ' GROUP BY e.id, e.employee_id, e.first_name, e.last_name, d.name, e.designation, e.shift_start, e.shift_end, e.late_threshold_minutes, e.working_hours_full_day, e.hire_date, e.created_at ORDER BY e.employee_id';
    const aggRows = db().prepare(aggQuery, aggParams);

    // ── Daily breakdown per employee ──
    let dailyQuery = `
      SELECT
        DATE(ar.check_time) AS record_date,
        e.id AS employee_id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name,
        e.designation,
        e.shift_start, e.shift_end, e.late_threshold_minutes, e.working_hours_full_day,
        MIN(CASE WHEN ar.check_type = 'check_in' AND ar.is_overtime = 0 THEN ar.check_time END) AS first_check_in,
        MAX(CASE WHEN ar.check_type = 'check_out' AND ar.is_overtime = 0 THEN ar.check_time END) AS last_check_out,
        GROUP_CONCAT(CASE WHEN ar.check_type = 'check_in' AND ar.is_overtime = 0 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS check_ins,
        GROUP_CONCAT(CASE WHEN ar.check_type = 'check_out' AND ar.is_overtime = 0 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS check_outs,
        GROUP_CONCAT(CASE WHEN ar.check_type = 'check_in' AND ar.is_overtime = 1 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS ot_check_ins,
        GROUP_CONCAT(CASE WHEN ar.check_type = 'check_out' AND ar.is_overtime = 1 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS ot_check_outs,
        GROUP_CONCAT(CASE WHEN ar.is_overtime = 0 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS all_punches,
        GROUP_CONCAT(CASE WHEN ar.is_overtime = 1 THEN ar.check_time END ORDER BY ar.check_time SEPARATOR ', ') AS ot_all_punches
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE ar.check_time >= ? AND ar.check_time < ?
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
    `;
    const dailyParams = [startDate, nextMonth];
    if (selfId) { dailyQuery += ' AND e.id = ?'; dailyParams.push(selfId); }
    if (department_id) { dailyQuery += ' AND e.department_id = ?'; dailyParams.push(department_id); }
    dailyQuery += ' GROUP BY DATE(ar.check_time), e.id, e.employee_id, e.first_name, e.last_name, d.name, e.designation, e.shift_start, e.shift_end, e.late_threshold_minutes, e.working_hours_full_day';
    dailyQuery += ' ORDER BY DATE(ar.check_time) ASC, e.employee_id';

    const dailyRows = db().prepare(dailyQuery, dailyParams);

    const derivedPunches = new Map();
    const repairByKey = {};
    const minGapMs = getDuplicatePunchGapMs(settings2);
    for (const r of dailyRows) {
      // Repair mis-typed device punches (same policy as the attendance page and
      // the daily-records export) and keep overtime out of office hours, so the
      // monthly sheet places every punch in its correct column.
      const derived = normalizePunchSequence({
        checkIns: parseCsvDates(r.check_ins),
        checkOuts: parseCsvDates(r.check_outs),
        otCheckIns: parseCsvDates(r.ot_check_ins),
        otCheckOuts: parseCsvDates(r.ot_check_outs),
        minGapMs,
        shiftEnd: r.shift_end || settings2.shift_end,
      });
      derivedPunches.set(`${r.employee_id}|${dateToStr(r.record_date)}`, derived);
      r.first_check_in = derived.checkIns.length ? derived.checkIns[0] : null;
      r.last_check_out = derived.checkOuts.length ? derived.checkOuts[derived.checkOuts.length - 1] : null;
      for (const rep of derived.repairs) {
        repairByKey[`${r.employee_id}|${rep.time.getTime()}`] = { treated: rep.treated, reason: rep.reason };
      }
    }

    // Per-employee attendance dates, distinct late days and late minutes from
    // the first check-in vs the scheduled shift start (after the grace period).
    const attDates = {};
    const lateByKey = {};
    const lateMinByKey = {};
    for (const r of dailyRows) {
      const key = `${r.employee_id}|${dateToStr(r.record_date)}`;
      if (!attDates[r.employee_id]) attDates[r.employee_id] = new Set();
      attDates[r.employee_id].add(dateToStr(r.record_date));
      if (r.first_check_in) {
        const shift = getEmployeeShift(r, settings2);
        const [shiftHour, shiftMin] = shift.shift_start.split(':').map(Number);
        const cutoffMin = shiftMin + (shift.late_threshold_minutes || 0);
        const d = new Date(r.first_check_in);
        const h = d.getHours();
        const m = d.getMinutes();
        if (h > shiftHour || (h === shiftHour && m > cutoffMin)) {
          lateByKey[key] = true;
          const lateMin = (h * 60 + m) - (shiftHour * 60 + cutoffMin);
          if (lateMin > 0) lateMinByKey[key] = lateMin;
        }
      }
    }

    // ── Compute per-employee regular / OT / total hours from daily breakdown ──
    const empRegHours = {};
    const empOTHours = {};
    for (const r of dailyRows) {
      const derived = derivedPunches.get(`${r.employee_id}|${dateToStr(r.record_date)}`);
      const regSessions = derived.checkIns.length > 0 ? pairSessions(derived.checkIns, derived.checkOuts, minGapMs) : null;
      const otSessions = derived.otCheckIns.length > 0 ? pairSessions(derived.otCheckIns, derived.otCheckOuts, minGapMs) : null;
      const regH = regSessions ? computeTotalHours(regSessions, getEmployeeShift(r, settings2).working_hours_full_day) : 0;
      const otH = otSessions ? computeTotalHours(otSessions, null) : 0;
      empRegHours[r.employee_id] = Math.round(((empRegHours[r.employee_id] || 0) + regH) * 100) / 100;
      empOTHours[r.employee_id] = Math.round(((empOTHours[r.employee_id] || 0) + otH) * 100) / 100;
    }

    // ── Compute period metadata ──
    const rangeStart = new Date(startDate);
    const rangeEnd = new Date(periodEnd);
    let totalDays = 0;
    let weekends = 0;
    for (let d = new Date(rangeStart); d <= rangeEnd; d.setDate(d.getDate() + 1)) {
      totalDays++;
      if (isWeekend(settings2, d.getDay())) weekends++;
    }
    const workingDays = totalDays - weekends;

    const holidays = db().prepare(
      'SELECT date FROM holidays WHERE 1=1 date >= ? AND date <= ?',
      [startDate, periodEnd]
    );
    const holidaySet = new Set(holidays.map(h => dateToStr(h.date)));
    const adjustedWorkingDays = Math.max(workingDays - holidays.length, 1);

    // Day-status corrections set by HR are the source of truth for their days.
    const corrections = db().prepare(
      'SELECT employee_id, date, status FROM attendance_day_status WHERE 1=1 date >= ? AND date <= ?',
      [startDate, periodEnd]
    );
    const correctionsByKey = {};
    for (const c of corrections) {
      correctionsByKey[`${c.employee_id}|${dateToStr(c.date)}`] = c.status;
    }

    const leaves = db().prepare(
      `SELECT employee_id, start_date, end_date, is_sandwich, auto_generated FROM leave_requests
       WHERE 1=1 (is_sandwich = 1 OR (status = 'approved' AND auto_generated = 0)) AND start_date <= ? AND end_date >= ?`,
      [periodEnd, startDate]
    );
    // Sandwich unpaid days are materialized as is_sandwich leave rows (kept in
    // sync by the sandwich sync service); read them as the source of truth.
    // Historical non-auto leave rows are kept for continuity and shown as Leave.
    const empLeaveDates = {};
    const empSandwichDates = {};
    for (const l of leaves) {
      const map = l.is_sandwich ? empSandwichDates : empLeaveDates;
      if (!map[l.employee_id]) map[l.employee_id] = new Set();
      for (let d = new Date(l.start_date); d <= new Date(l.end_date); d.setDate(d.getDate() + 1)) {
        const ds = dateToStr(d);
        if (ds >= startDate && ds <= endDate) map[l.employee_id].add(ds);
      }
    }

    // Count distinct late days per employee
    const lateRows = db().prepare(`
      SELECT employee_id, COUNT(*) AS late_count
      FROM (
        SELECT
          ar.employee_id,
          DATE(ar.check_time) AS d,
          MIN(HOUR(ar.check_time) * 100 + MINUTE(ar.check_time)) AS first_punch,
          COALESCE(CAST(SUBSTRING_INDEX(COALESCE(e.shift_start, ?), ':', 1) AS UNSIGNED), 9) * 100 +
            COALESCE(CAST(SUBSTRING_INDEX(COALESCE(e.shift_start, ?), ':', -1) AS UNSIGNED), 0) +
            COALESCE(e.late_threshold_minutes, ?) AS late_cutoff
        FROM attendance_records ar
        JOIN employees e ON ar.employee_id = e.id
        WHERE ar.check_time >= ? AND ar.check_time < ?
          AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
          AND ar.check_type = 'check_in' AND ar.is_overtime = 0
          ${selfId ? 'AND ar.employee_id = ?' : ''}
        GROUP BY ar.employee_id, DATE(ar.check_time), e.shift_start, e.late_threshold_minutes
        HAVING first_punch > late_cutoff
      ) AS late_days
      GROUP BY employee_id
    `, selfId
      ? [settings2.shift_start || '09:00', settings2.shift_start || '09:00', settings2.late_threshold_minutes || 15, startDate, nextMonth, selfId]
      : [settings2.shift_start || '09:00', settings2.shift_start || '09:00', settings2.late_threshold_minutes || 15, startDate, nextMonth]);
    const lateMap = {};
    lateRows.forEach((l) => { lateMap[l.employee_id] = l.late_count; });

    // ── Build summary data ──
    const summaryData = aggRows.map((r) => {
      const regHours = empRegHours[r.id] != null ? empRegHours[r.id] : null;
      const otHours = empOTHours[r.id] != null ? empOTHours[r.id] : null;
      const totalHours = (regHours || 0) + (otHours || 0) || null;
      const joinStr = employeeJoinStr(r);
      const empStart = joinStr && joinStr > startDate ? joinStr : startDate;
      const empWorkingDays = countWorkingDays(empStart, periodEnd, settings2, holidaySet);

      // Classify each elapsed day: correction > sandwich > holiday > weekend >
      // attendance > absence. Uncorrected no-punch working days are unpaid.
      const counts = { present: 0, late: 0, half_day: 0, special: 0, holiday_paid: 0, sandwich: 0, unpaid: 0 };
      let lateMinutes = 0;
      for (let d = empStart; d <= periodEnd; d = nextDay(d)) {
        const correction = correctionsByKey[`${r.id}|${d}`] || null;
        const hasAttendance = attDates[r.id] && attDates[r.id].has(d);
        const cat = classifyDay({
          isWeekendDay: isWeekend(settings2, new Date(d + 'T00:00:00').getDay()),
          isHoliday: holidaySet.has(d),
          isSandwich: empSandwichDates[r.id] && empSandwichDates[r.id].has(d),
          hasAttendance,
          isLate: !!lateByKey[`${r.id}|${d}`],
          correction,
        });
        // The current day is still in progress: an uncorrected, unpunched day
        // is not an absence until it has fully elapsed.
        if (d === todayStr && !hasAttendance && !correction) continue;
        counts[cat] = (counts[cat] || 0) + 1;
        if (cat === 'late') lateMinutes += lateMinByKey[`${r.id}|${d}`] || 0;
      }

      const daysPresent = counts.present + counts.late + counts.half_day + counts.special;
      const unpaidAbsence = counts.unpaid;
      const totalAbsent = unpaidAbsence + counts.sandwich;
      const lateHours = Math.round((lateMinutes / 60) * 100) / 100;
      // Late-hours compensation: any overtime worked offsets the late hours an
      // employee owes. Owed hours are the remaining time still to be compensated
      // (worked extra or deducted in payroll); absent days stay separate.
      const owedHours = Math.max(0, Math.round((lateHours - (otHours || 0)) * 100) / 100);

      return {
        'Employee ID': r.emp_code,
        'Name': r.emp_name,
        'Department': r.department_name || '',
        'Designation': r.designation || '',
        'Working Days': empWorkingDays,
        'Days Present': daysPresent,
        'Late Days': lateMap[r.id] || 0,
        'Half Days': counts.half_day,
        'Holiday (Paid)': counts.holiday_paid,
        'Unpaid Leave (Absence)': unpaidAbsence,
        'Sandwich Unpaid': counts.sandwich,
        'Total Absent': totalAbsent,
        'Late Hours': lateHours > 0 ? lateHours.toFixed(2) + 'h' : '0.00h',
        'Owed Hours': owedHours > 0 ? owedHours.toFixed(2) + 'h' : '0.00h',
        'Regular Hours': regHours != null ? regHours.toFixed(2) + 'h' : '---',
        'OT Hours': otHours != null ? otHours.toFixed(2) + 'h' : '0.00h',
        'Total Hours': totalHours != null ? totalHours.toFixed(2) + 'h' : '---',
        'Total Check-Ins': r.total_check_ins || 0,
        'Total Check-Outs': r.total_check_outs || 0,
        'Attendance %': empWorkingDays > 0 ? Math.min(Math.round((daysPresent / empWorkingDays) * 100 * 100) / 100, 100) : 0,
      };
    });

    // ── Build daily breakdown data ──
    function parseCsvDates(str) {
      if (!str || typeof str !== 'string') return [];
      return str.split(',').map(s => new Date(s.trim())).filter(d => !isNaN(d.getTime()));
    }

    // Times/hours for a day that has punches. Correction days keep the punches
    // but label the day from the correction.
    function dayTimes(r) {
      const derived = derivedPunches.get(`${r.employee_id}|${dateToStr(r.record_date)}`);
      const ins2 = derived.checkIns;
      const outs2 = derived.checkOuts;
      const sess2 = ins2.length > 0 ? pairSessions(ins2, outs2, minGapMs) : null;
      const s = getStatusForDay(r, settings2, null, sess2);
      const otIns = derived.otCheckIns;
      const otOuts = derived.otCheckOuts;
      const otSess = otIns.length > 0 ? pairSessions(otIns, otOuts, minGapMs) : null;
      const otHours = otSess ? computeTotalHours(otSess, null) : 0;
      const combined = (s.totalHours || 0) + otHours;
      return {
        status: s.status,
        firstIn: fmtTime(ins2.length > 0 ? ins2[0] : null),
        lastOut: fmtTime(outs2.length > 0 ? outs2[outs2.length - 1] : null),
        checkIn2: fmtTime(ins2.length > 1 ? ins2[1] : null),
        checkOut2: fmtTime(outs2.length > 1 ? outs2[1] : null),
        otFirstIn: fmtTime(otIns.length > 0 ? new Date(Math.min(...otIns.map(t => t.getTime()))) : null),
        otLastOut: fmtTime(otOuts.length > 0 ? new Date(Math.max(...otOuts.map(t => t.getTime()))) : null),
        regHours: s.totalHours != null ? s.totalHours.toFixed(2) + 'h' : '---',
        otHours,
        hours: combined > 0 ? combined.toFixed(2) + 'h' : (s.totalHours != null ? s.totalHours.toFixed(2) + 'h' : '---'),
      };
    }
    const EMPTY_TIMES = { firstIn: '---', lastOut: '---', checkIn2: '---', checkOut2: '---', otFirstIn: '---', otLastOut: '---', regHours: '---', otHours: 0, hours: '---' };

    // Generate all dates in range and all employees for a complete daily grid
    let allEmployeeSql = `
      SELECT e.id, e.employee_id AS emp_code, CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
              d.name AS department_name, e.hire_date, e.created_at
       FROM employees e
       LEFT JOIN departments d ON e.department_id = d.id
       WHERE e.is_active = 1 `;
    const allEmployeeParams = [];
    if (selfId) { allEmployeeSql += ' AND e.id = ?'; allEmployeeParams.push(selfId); }
    if (department_id) { allEmployeeSql += ' AND e.department_id = ?'; allEmployeeParams.push(parseInt(department_id, 10)); }
    allEmployeeSql += ' ORDER BY e.employee_id';
    const allEmployees = db().prepare(allEmployeeSql, allEmployeeParams);

    const allDates = [];
    for (let d = new Date(rangeStart); d <= rangeEnd; d.setDate(d.getDate() + 1)) {
      allDates.push(dateToStr(d));
    }

    // Attendance legend: Present, Late, Partial, Half Day, Official Duty,
    // WFH, Training, Business Trip, Not Punched (today in progress), Unpaid
    // Leave (Absence), Sandwich Unpaid, Holiday (Paid), Weekend, Leave, Not
    // Joined
    const dailyData = [];
    const dailyLookup = {};
    for (const r of dailyRows) {
      const key = `${r.employee_id}|${dateToStr(r.record_date)}`;
      dailyLookup[key] = r;
    }

    for (const emp of allEmployees) {
      for (const dt of allDates) {
        const key = `${emp.id}|${dt}`;
        const r = dailyLookup[key];
        const correction = correctionsByKey[key] || null;
        const isSandwichDay = !!(empSandwichDates[emp.id] && empSandwichDates[emp.id].has(dt));
        const isHoliday = holidaySet.has(dt);
        const isWeekendDay = isWeekend(settings2, new Date(dt + 'T00:00:00').getDay());
        const isLeaveDay = !!(empLeaveDates[emp.id] && empLeaveDates[emp.id].has(dt));

        const joinStr = employeeJoinStr(emp);
        if (joinStr && dt < joinStr) {
          dailyData.push({
            'Date': exportDate(dt, settings2),
            'Employee ID': emp.emp_code,
            'Name': emp.emp_name,
            'Department': emp.department_name || '',
            'Day': new Date(dt + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
            'Status': 'Not Joined',
            'Check In': '---',
            'Check Out': '---',
            'Check In 2': '---',
            'Check Out 2': '---',
            'OT Check In': '---',
            'OT Check Out': '---',
            'Regular Hours': '---',
            'OT Hours': '0.00h',
            'Total Hours': '---',
          });
          continue;
        }

        let status, times;
        if (correction) {
          // HR's correction is the source of truth; punches (if any) stay visible.
          status = STATUS_LABELS[correction] || 'Present';
          times = r ? dayTimes(r) : EMPTY_TIMES;
        } else if (r && !isSandwichDay) {
          times = dayTimes(r);
          status = times.status;
        } else if (isSandwichDay) {
          status = 'Sandwich Unpaid';
          times = EMPTY_TIMES;
        } else if (isHoliday) {
          status = 'Holiday (Paid)';
          times = EMPTY_TIMES;
        } else if (isWeekendDay) {
          status = 'Weekend';
          times = EMPTY_TIMES;
        } else if (isLeaveDay) {
          status = 'Leave';
          times = EMPTY_TIMES;
        } else if (dt === todayStr) {
          // Today is still in progress: not (yet) an absence.
          status = 'Not Punched';
          times = EMPTY_TIMES;
        } else {
          status = 'Unpaid Leave (Absence)';
          times = EMPTY_TIMES;
        }

        dailyData.push({
          'Date': exportDate(dt, settings2),
          'Employee ID': emp.emp_code,
          'Name': emp.emp_name,
          'Department': emp.department_name || '',
          'Day': new Date(dt + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
          'Status': status,
          'Check In': times.firstIn,
          'Check Out': times.lastOut,
          'Check In 2': times.checkIn2,
          'Check Out 2': times.checkOut2,
          'OT Check In': times.otFirstIn,
          'OT Check Out': times.otLastOut,
          'Regular Hours': times.regHours,
          'OT Hours': times.otHours > 0 ? times.otHours.toFixed(2) + 'h' : '0.00h',
          'Total Hours': times.hours,
        });
      }
    }

    // ── Raw punch log: every punch in the period, serially, exactly as the
    // device recorded it, with a "Fixed" flag when the organized view repairs
    // a mis-typed punch so device errors stay visible. ──
    let rawLogSql = `
      SELECT
        ar.check_time, ar.check_type, ar.is_overtime, ar.source, ar.device_ip, ar.device_sn, ar.notes,
        ar.employee_id,
        e.employee_id AS emp_code,
        CONCAT(e.first_name, ' ', e.last_name) AS emp_name,
        d.name AS department_name
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      WHERE ar.check_time >= ? AND ar.check_time < ?
        AND DATE(ar.check_time) >= COALESCE(e.hire_date, DATE(e.created_at))
    `;
    const rawLogParams = [startDate, nextMonth];
    if (selfId) { rawLogSql += ' AND ar.employee_id = ?'; rawLogParams.push(selfId); }
    if (department_id) { rawLogSql += ' AND e.department_id = ?'; rawLogParams.push(department_id); }
    rawLogSql += ' ORDER BY ar.check_time ASC, e.employee_id';
    const rawLogRows = db().prepare(rawLogSql, rawLogParams);
    const rawLogData = rawLogRows.map((rec) => {
      const time = new Date(rec.check_time);
      const fix = repairByKey[`${rec.employee_id}|${time.getTime()}`];
      return {
        'Date': exportDate(time, settings2),
        'Employee ID': rec.emp_code,
        'Name': rec.emp_name,
        'Department': rec.department_name || '',
        'Punch Time': exportDateTime(time, settings2),
        'Type': rec.check_type === 'check_in' ? (rec.is_overtime ? 'Overtime In' : 'Check In') : (rec.is_overtime ? 'Overtime Out' : 'Check Out'),
        'Fixed': fix ? (fix.treated === 'excluded'
          ? `Excluded — not counted as overtime (was ${rec.is_overtime ? 'Overtime ' : ''}${rec.check_type === 'check_in' ? 'Check In' : 'Check Out'})`
          : `Treated as ${fix.treated === 'check_in' ? 'Check In' : 'Check Out'} (was ${rec.is_overtime ? 'Overtime ' : ''}${rec.check_type === 'check_in' ? 'Check In' : 'Check Out'})`) : '',
        'Source': rec.source || 'device',
        'Device IP': rec.device_ip || '',
        'Device Model': rec.device_sn || '',
        'Notes': rec.notes || '',
      };
    });

    const filename = queryStartDate && queryEndDate
      ? `monthly_summary_${queryStartDate}_to_${queryEndDate}`
      : `monthly_summary_${targetYear}_${targetMonth}`;

    if (exportFormat === 'csv') {
      const toCsv = (headers, rows) => {
        const lines = [headers.join(',')];
        for (const row of rows) {
          lines.push(headers.map(h => {
            const val = String(row[h] || '').replace(/"/g, '""');
            return `"${val}"`;
          }).join(','));
        }
        return lines.join('\r\n');
      };
      const rawHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Punch Time', 'Type', 'Fixed', 'Source', 'Device IP', 'Device Model', 'Notes'];
      const sHeaders = ['Employee ID', 'Name', 'Department', 'Designation', 'Working Days', 'Days Present', 'Late Days', 'Half Days', 'Holiday (Paid)', 'Unpaid Leave (Absence)', 'Sandwich Unpaid', 'Total Absent', 'Late Hours', 'Owed Hours', 'Regular Hours', 'OT Hours', 'Total Hours', 'Total Check-Ins', 'Total Check-Outs', 'Attendance %'];
      const csv = exportData === 'raw'
        ? '\uFEFF' + toCsv(rawHeaders, rawLogData)
        : '\uFEFF' + toCsv(sHeaders, summaryData);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
      res.send(csv);
      return;
    }

    // ── Excel Export ──
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'AMS';
    wb.created = new Date();

    const rawHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Punch Time', 'Type', 'Fixed', 'Source', 'Device IP', 'Device Model', 'Notes'];
    const rawWidths = [15, 13, 26, 20, 20, 13, 42, 10, 14, 16, 20];

    if (exportData !== 'raw') {
      // ── Sheet 1: Monthly Summary ──
      const ws1 = wb.addWorksheet('Monthly Summary', {
        pageSetup: { orientation: 'landscape', fitToPage: true },
      });

      const sumHeaders = ['Employee ID', 'Name', 'Department', 'Designation', 'Working Days', 'Days Present', 'Late Days', 'Half Days', 'Holiday (Paid)', 'Unpaid Leave (Absence)', 'Sandwich Unpaid', 'Total Absent', 'Late Hours', 'Owed Hours', 'Regular Hours', 'OT Hours', 'Total Hours', 'Total Check-Ins', 'Total Check-Outs', 'Attendance %'];
      const sumWidths = [13, 26, 20, 20, 14, 14, 12, 12, 14, 20, 16, 14, 12, 12, 14, 12, 14, 16, 16, 14];

      addStyleHeader(ws1, sumHeaders, 1);
      ws1.getRow(1).getCell('T').numFmt = '0.00"%"';
      setColWidths(ws1, sumWidths);

      summaryData.forEach((row, i) => {
        addDataRow(ws1, i + 2, sumHeaders.map(h => row[h]), sumWidths);
      });

      ws1.views = [{ state: 'frozen', ySplit: 1 }];
      ws1.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sumHeaders.length } };

      // ── Sheet 2: Daily Breakdown ──
      const ws2 = wb.addWorksheet('Daily Breakdown', {
        pageSetup: { orientation: 'landscape', fitToPage: true },
      });

      const dailyHeaders = ['Date', 'Employee ID', 'Name', 'Department', 'Day', 'Status', 'Check In', 'Check Out', 'Check In 2', 'Check Out 2', 'OT Check In', 'OT Check Out', 'Regular Hours', 'OT Hours', 'Total Hours'];
      const dailyWidths = [15, 13, 26, 20, 8, 12, 14, 14, 14, 14, 14, 14, 12, 10, 12];

      addStyleHeader(ws2, dailyHeaders, 1);
      setColWidths(ws2, dailyWidths);

      // Color coding for statuses
      const statusColors = {
        'Present': 'FFE2EFDA',
        'Late': 'FFFFF2CC',
        'Partial': 'FFFFF8E1',
        'Half Day': 'FFE2F0D9',
        'Official Duty': 'FFDDEBF7',
        'WFH': 'FFDDEBF7',
        'Training': 'FFDDEBF7',
        'Business Trip': 'FFDDEBF7',
        'Leave': 'FFD6E4F0',
        'Unpaid Leave (Absence)': 'FFFCE4EC',
        'Sandwich Unpaid': 'FFFFE0B2',
        'Not Punched': 'FFFFF8E1',
        'Holiday (Paid)': 'FFF3F3F3',
        'Weekend': 'FFF3F3F3',
        'Not Joined': 'FFF5F5F5',
      };

      dailyData.forEach((row, i) => {
        const rowNum = i + 2;
        addDataRow(ws2, rowNum, dailyHeaders.map(h => row[h]), dailyWidths);
        // Color the status cell
        const statusCell = ws2.getRow(rowNum).getCell(6);
        const color = statusColors[row['Status']];
        if (color) {
          statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
          statusCell.font = { bold: true, size: 10, name: 'Calibri' };
        }
      });

      ws2.views = [{ state: 'frozen', ySplit: 1 }];
      ws2.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: dailyHeaders.length } };
    }

    if (exportData !== 'organized') {
      // ── Sheet 3: Raw Punch Log (everything the device recorded, serially) ──
      const ws3 = wb.addWorksheet('Raw Punch Log', {
        pageSetup: { orientation: 'landscape', fitToPage: true },
      });

      addStyleHeader(ws3, rawHeaders, 1);
      setColWidths(ws3, rawWidths);

      rawLogData.forEach((row, i) => {
        addDataRow(ws3, i + 2, rawHeaders.map(h => row[h]), rawWidths);
      });

      ws3.views = [{ state: 'frozen', ySplit: 1 }];
      ws3.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: rawHeaders.length } };
    }

    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}.xlsx`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Export monthly error:', error);
    res.status(500).json({ error: 'Export failed' });
  }
}

module.exports = { getMonthlySummary, exportAttendance, exportMonthlySummary };
