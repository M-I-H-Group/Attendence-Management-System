import { useMemo, useState } from 'react';
import api from '../../services/api';
import { adToBs } from '../../utils/bikramSambat';
import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import { Input, Select, Textarea } from '../../components/ui/Input';
import Badge from '../../components/ui/Badge';
import EmptyState from '../../components/ui/EmptyState';
import { LoadingScreen } from '../../components/ui/Spinner';
import { useToast } from '../../context/ToastContext';

function formatTime(value) {
  if (!value) return '—';
  const parsed = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function inputTime(value) {
  if (!value) return '';
  const raw = String(value);
  const match = raw.match(/[T ](\d{2}:\d{2})/);
  if (match) return match[1];
  const parsed = new Date(raw.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return '';
  return `${String(parsed.getHours()).padStart(2, '0')}:${String(parsed.getMinutes()).padStart(2, '0')}`;
}

function sessionColumns(entry) {
  const regular = (entry.row?.sessions || []).filter((session) => session?.in);
  const overtime = (entry.row?.ot_sessions || []).filter((session) => session?.in);
  return {
    checkIn: regular[0]?.in || null,
    out1: regular[0]?.out || null,
    in2: regular[1]?.in || null,
    out2: regular[1]?.out || null,
    otIn: overtime[0]?.in || null,
    otOut: overtime[0]?.out || null,
  };
}

function statusVariant(entry) {
  if (entry.category === 'present') return 'green';
  if (entry.category === 'late') return 'yellow';
  if (entry.category === 'holiday_paid' || entry.category === 'special') return 'purple';
  if (entry.category === 'weekend' || entry.category === 'not_joined') return 'gray';
  if (entry.category === 'in_progress') return 'blue';
  if (entry.category === 'half_day') return 'yellow';
  return 'red';
}

function sortValue(entry, field) {
  if (field === 'employee') return String(entry.emp_name || '').toLocaleLowerCase();
  if (field === 'date') return entry.date || '';
  if (field === 'department') return String(entry.department_name || '').toLocaleLowerCase();
  if (field === 'status') return String(entry.status_label || '').toLocaleLowerCase();
  if (field === 'hours') return Number(entry.row?.working_hours || 0);
  return '';
}

function SortHeader({ field, label, sort, onSort, align = 'left' }) {
  const active = sort.field === field;
  return (
    <th className={`th whitespace-nowrap ${align === 'center' ? 'text-center' : ''}`}>
      <button
        type="button"
        onClick={() => onSort(field)}
        className={`inline-flex items-center gap-1 font-semibold ${active ? 'text-blue-700' : 'text-slate-600 hover:text-slate-950'}`}
      >
        {label}
        <span className={active ? 'text-blue-500' : 'text-slate-300'}>
          {active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

export default function AttendanceDetailTable({
  summary,
  loading,
  sort,
  onSortChange,
  onRefresh,
}) {
  const toast = useToast();
  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    mode: 'add',
    record_id: '',
    time: '',
    check_type: 'check_out',
    is_overtime: false,
    notes: '',
    override_reason: '',
  });

  const rawPunchLog = summary?.raw_punch_log || [];

  const rawPunchMap = useMemo(() => {
    const map = new Map();
    for (const record of rawPunchLog) {
      const key = `${Number(record.employee_id)}|${record.date}`;
      const list = map.get(key) || [];
      list.push(record);
      map.set(key, list);
    }
    return map;
  }, [rawPunchLog]);

  const detailRows = useMemo(() => {
    const rows = [...(summary?.daily_breakdown || [])];
    rows.sort((left, right) => {
      const a = sortValue(left, sort.field);
      const b = sortValue(right, sort.field);
      let result;
      if (typeof a === 'number' && typeof b === 'number') result = a - b;
      else result = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

      if (result === 0 && sort.field !== 'employee') {
        result = String(left.emp_name || '').localeCompare(String(right.emp_name || ''), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }
      if (result === 0 && sort.field !== 'date') {
        result = String(left.date || '').localeCompare(String(right.date || ''));
      }
      return sort.direction === 'asc' ? result : -result;
    });
    return rows;
  }, [summary, sort]);

  function punchesFor(entry) {
    return rawPunchMap.get(`${Number(entry.employee_id)}|${entry.date}`) || [];
  }

  function loadPunchIntoForm(punch, previous = {}) {
    if (!punch) return previous;
    return {
      ...previous,
      mode: 'edit',
      record_id: String(punch.id || ''),
      time: inputTime(punch.punch_time),
      check_type: punch.check_type || 'check_in',
      is_overtime: !!punch.is_overtime,
      notes: punch.notes || '',
      override_reason: '',
    };
  }

  function openCorrection(entry) {
    const slots = sessionColumns(entry);
    const punches = punchesFor(entry);
    const missingCheckout = !!slots.checkIn && !slots.out1;
    const defaultType = missingCheckout ? 'check_out' : (!slots.checkIn ? 'check_in' : 'check_out');
    const shiftTime = defaultType === 'check_out'
      ? (entry.row?.shift_end || '17:00')
      : (entry.row?.shift_start || '09:00');

    setCorrectionTarget(entry);
    setForm({
      mode: missingCheckout || punches.length === 0 ? 'add' : 'edit',
      record_id: '',
      time: shiftTime.slice(0, 5),
      check_type: defaultType,
      is_overtime: false,
      notes: '',
      override_reason: '',
    });

    if (!missingCheckout && punches.length > 0) {
      setForm((current) => loadPunchIntoForm(punches[0], current));
    }
  }

  function switchCorrectionMode(mode) {
    if (!correctionTarget) return;
    const punches = punchesFor(correctionTarget);
    if (mode === 'edit' && punches.length > 0) {
      setForm((current) => loadPunchIntoForm(punches[0], current));
      return;
    }

    const slots = sessionColumns(correctionTarget);
    const missingCheckout = !!slots.checkIn && !slots.out1;
    const defaultType = missingCheckout ? 'check_out' : (!slots.checkIn ? 'check_in' : 'check_out');
    const shiftTime = defaultType === 'check_out'
      ? (correctionTarget.row?.shift_end || '17:00')
      : (correctionTarget.row?.shift_start || '09:00');

    setForm({
      mode: 'add',
      record_id: '',
      time: shiftTime.slice(0, 5),
      check_type: defaultType,
      is_overtime: false,
      notes: '',
      override_reason: '',
    });
  }

  async function saveCorrection() {
    if (!correctionTarget || !form.time) {
      toast.error('Choose a valid attendance time.');
      return;
    }

    if (form.mode === 'edit' && !form.record_id) {
      toast.error('Choose the punch you want to correct.');
      return;
    }

    if (form.mode === 'edit' && !form.override_reason.trim()) {
      toast.error('An audit reason is required when changing an existing punch.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        check_time: `${correctionTarget.date} ${form.time}:00`,
        check_type: form.check_type,
        is_overtime: form.is_overtime,
        notes: form.notes.trim() || null,
      };

      if (form.mode === 'edit') {
        await api.put(`/attendance/${form.record_id}`, {
          ...payload,
          override_reason: form.override_reason.trim(),
        });
        toast.success('Attendance punch corrected.');
      } else {
        await api.post('/attendance', {
          employee_id: correctionTarget.employee_id,
          ...payload,
          notes: form.notes.trim() || 'Manual correction from Attendance Report',
        });
        toast.success('Missing attendance punch added.');
      }

      setCorrectionTarget(null);
      await onRefresh();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not save attendance correction.');
    } finally {
      setSaving(false);
    }
  }

  function toggleSort(field) {
    onSortChange((current) => ({
      field,
      direction: current.field === field && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }

  if (loading) {
    return (
      <div className="card">
        <LoadingScreen message="Loading detailed attendance..." />
      </div>
    );
  }

  if (!detailRows.length) {
    return (
      <div className="card">
        <EmptyState
          title="No attendance details"
          message="No employees or attendance days were found for this report period."
        />
      </div>
    );
  }

  return (
    <>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-950">Attendance Details</h3>
            <p className="mt-1 text-xs text-slate-500">
              One row per employee/day. Sort by employee, date, department, status, or total hours.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              Needs review
            </span>
            <span>{detailRows.length} rows</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="table min-w-[1480px]">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr>
                <SortHeader field="employee" label="Employee" sort={sort} onSort={toggleSort} />
                <SortHeader field="date" label="Date" sort={sort} onSort={toggleSort} />
                <th className="th whitespace-nowrap">Day</th>
                <th className="th whitespace-nowrap text-center">Check In</th>
                <th className="th whitespace-nowrap text-center">Out 1</th>
                <th className="th whitespace-nowrap text-center">In 2</th>
                <th className="th whitespace-nowrap text-center">Out 2</th>
                <th className="th whitespace-nowrap text-center">OT In</th>
                <th className="th whitespace-nowrap text-center">OT Out</th>
                <th className="th whitespace-nowrap text-center">Regular</th>
                <th className="th whitespace-nowrap text-center">OT</th>
                <SortHeader field="hours" label="Total" sort={sort} onSort={toggleSort} align="center" />
                <SortHeader field="status" label="Status" sort={sort} onSort={toggleSort} align="center" />
                <th className="th whitespace-nowrap text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {detailRows.map((entry) => {
                const slots = sessionColumns(entry);
                const punches = punchesFor(entry);
                const hasRepair = punches.some((punch) => punch.fixed);
                const incomplete = entry.status_label === 'Partial' || (!!slots.checkIn && !slots.out1);
                const needsReview = incomplete || hasRepair;
                const editable = entry.category !== 'not_joined';
                const dayName = new Date(`${entry.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' });

                const timeCell = (value, expected) => (
                  <span className={`inline-flex min-w-20 justify-center rounded-md px-2 py-1 font-mono text-[11px] font-semibold ${
                    value
                      ? (expected === 'in' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700')
                      : 'bg-slate-50 text-slate-300'
                  }`}>
                    {formatTime(value)}
                  </span>
                );

                return (
                  <tr
                    key={`${entry.employee_id}-${entry.date}`}
                    className={needsReview ? 'bg-amber-50/60 hover:bg-amber-50' : 'tr-hover'}
                  >
                    <td className="td sticky left-0 z-[1] min-w-56 bg-inherit">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                          {(entry.emp_name || '?')[0]?.toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">{entry.emp_name || 'Unknown'}</p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                            ID {entry.emp_code || '—'}
                            {entry.department_name ? <span className="font-sans"> · {entry.department_name}</span> : null}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="td whitespace-nowrap">
                      <p className="font-mono text-xs font-semibold text-slate-700">{entry.date}</p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-400">BS {adToBs(entry.date)}</p>
                    </td>
                    <td className="td text-xs font-medium text-slate-500">{dayName}</td>
                    <td className="td text-center">{timeCell(slots.checkIn, 'in')}</td>
                    <td className="td text-center">{timeCell(slots.out1, 'out')}</td>
                    <td className="td text-center">{timeCell(slots.in2, 'in')}</td>
                    <td className="td text-center">{timeCell(slots.out2, 'out')}</td>
                    <td className="td text-center">{timeCell(slots.otIn, 'in')}</td>
                    <td className="td text-center">{timeCell(slots.otOut, 'out')}</td>
                    <td className="td text-center font-mono text-xs text-slate-600">
                      {entry.row?.regular_hours != null ? `${Number(entry.row.regular_hours).toFixed(2)}h` : '—'}
                    </td>
                    <td className="td text-center font-mono text-xs">
                      {Number(entry.row?.ot_hours || 0) > 0
                        ? <span className="font-semibold text-orange-600">{Number(entry.row.ot_hours).toFixed(2)}h</span>
                        : <span className="text-slate-300">0.00h</span>}
                    </td>
                    <td className="td text-center font-mono text-xs font-semibold text-slate-800">
                      {entry.row?.working_hours != null ? `${Number(entry.row.working_hours).toFixed(2)}h` : '—'}
                    </td>
                    <td className="td text-center">
                      <div className="flex flex-col items-center gap-1">
                        <Badge variant={statusVariant(entry)}>{entry.status_label}</Badge>
                        {needsReview && <span className="text-[10px] font-semibold text-amber-700">Review</span>}
                      </div>
                    </td>
                    <td className="td text-right">
                      {editable ? (
                        <Button size="xs" variant={needsReview ? 'secondary' : 'ghost'} onClick={() => openCorrection(entry)}>
                          Correct
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={!!correctionTarget}
        title="Correct attendance"
        subtitle={correctionTarget
          ? `${correctionTarget.emp_name} · ${correctionTarget.emp_code} · ${correctionTarget.date}`
          : ''}
        onClose={() => !saving && setCorrectionTarget(null)}
        width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCorrectionTarget(null)} disabled={saving}>Cancel</Button>
            <Button onClick={saveCorrection} loading={saving}>
              {form.mode === 'edit' ? 'Save Correction' : 'Add Punch'}
            </Button>
          </>
        }
      >
        {correctionTarget && (() => {
          const punches = punchesFor(correctionTarget);
          return (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-1">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => switchCorrectionMode('add')}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                      form.mode === 'add' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Add missing punch
                  </button>
                  <button
                    type="button"
                    disabled={punches.length === 0}
                    onClick={() => switchCorrectionMode('edit')}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                      form.mode === 'edit' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Correct existing punch
                  </button>
                </div>
              </div>

              {form.mode === 'edit' && (
                <Select
                  label="Existing punch"
                  value={form.record_id}
                  onChange={(event) => {
                    const punch = punches.find((item) => String(item.id) === event.target.value);
                    setForm((current) => loadPunchIntoForm(punch, current));
                  }}
                >
                  {punches.map((punch) => (
                    <option key={punch.id} value={punch.id}>
                      {formatTime(punch.punch_time)} · {punch.check_type === 'check_in' ? 'Check In' : 'Check Out'}
                      {punch.is_overtime ? ' · OT' : ''} · {punch.source || 'device'}
                    </option>
                  ))}
                </Select>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  type="time"
                  label="Time"
                  value={form.time}
                  onChange={(event) => setForm((current) => ({ ...current, time: event.target.value }))}
                  required
                />
                <Select
                  label="Punch type"
                  value={form.check_type}
                  onChange={(event) => setForm((current) => ({ ...current, check_type: event.target.value }))}
                >
                  <option value="check_in">Check In</option>
                  <option value="check_out">Check Out</option>
                </Select>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.is_overtime}
                  onChange={(event) => setForm((current) => ({ ...current, is_overtime: event.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Count this punch as overtime
              </label>

              <Textarea
                label="Notes"
                rows={3}
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
                placeholder={form.mode === 'add' ? 'Why this punch is being added' : 'Optional note stored with the corrected record'}
              />

              {form.mode === 'edit' && (
                <Textarea
                  label="Audit reason *"
                  rows={3}
                  value={form.override_reason}
                  onChange={(event) => setForm((current) => ({ ...current, override_reason: event.target.value }))}
                  placeholder="Example: Employee checked out at 5:12 PM but the device recorded it as Check In."
                  hint="Required because this changes an existing attendance record."
                />
              )}

              <div className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-xs leading-5 text-blue-700">
                Use <strong>Add missing punch</strong> when a check-in/check-out never reached AMS.
                Use <strong>Correct existing punch</strong> when the time or IN/OUT type is wrong.
              </div>
            </div>
          );
        })()}
      </Modal>
    </>
  );
}
