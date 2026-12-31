import { useEffect, useState } from 'react';
import api from '../../services/api';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { useToast } from '../../context/ToastContext';
import { useDateSystem } from '../../context/DateSystemContext';
import { attendanceRangeError } from '../../utils/recordsPresentation';
import { calendarMonthOf } from '../../utils/calendarPreference';
import { quickRange } from '../../utils/quickRange';
import { downloadExcelResponse, excelExportError } from '../../utils/downloadExcel';
import { DateField, LoadState, duration, useLiveData } from './common';
import DayCard, { DayList } from './DayCard';

// Newest day first, grouped by calendar month (AD or BS) with its own subtotal.
function byMonth(days, system) {
  const groups = [];
  for (const day of [...days].reverse()) {
    if (['future', 'not_joined'].includes(day.status)) continue;
    const { year, month } = calendarMonthOf(day.date, system);
    const key = `${year}-${month}`;
    if (groups.at(-1)?.key !== key) groups.push({ key, year, month, short: 0, days: [] });
    const group = groups.at(-1);
    group.days.push(day);
    if (day.countsInTotals) group.short += day.shortMinutes;
  }
  return groups;
}

// Stays at the bottom of the screen: the total for the selected dates.
function RangeTotal({ totals }) {
  const facts = [
    ['Required', duration(totals.requiredMinutes)], ['Worked', duration(totals.workedMinutes)],
    ['Came late', duration(totals.lateMinutes)], ['Away (with lunch)', duration(totals.awayMinutes)],
    ['Left early', duration(totals.earlyMinutes)], ['Overtime', duration(totals.otMinutes)],
    ['Half days', totals.halfDays], ['Absent', totals.absentDays],
  ];
  return (
    <section aria-label="Total for the selected dates" className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-900 px-5 py-4 text-white shadow-lg">
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {facts.map(([label, value]) => (
          <div key={label}><dt className="text-[11px] text-slate-400">{label}</dt><dd className="text-sm font-semibold">{value}</dd></div>
        ))}
      </dl>
      <div className="text-right">
        <p className="text-[11px] text-slate-400">Total difference ({totals.countedDays} {totals.countedDays === 1 ? 'day' : 'days'})</p>
        <p className={`text-2xl font-bold ${totals.shortMinutes ? 'text-red-400' : 'text-emerald-400'}`}>
          {totals.shortMinutes ? `−${duration(totals.shortMinutes)}` : 'None'}
        </p>
        {totals.needsFixDays > 0 && <p className="text-[11px] text-amber-300">{totals.needsFixDays} to fix, not counted yet</p>}
      </div>
    </section>
  );
}

export default function PersonView({ employees, employeeId, onEmployee, range, onRange, today, refresh, onEdit, onHistory }) {
  const toast = useToast();
  const { dateSystem, monthLabel } = useDateSystem();
  const [lastDays, setLastDays] = useState('45');
  const [exporting, setExporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const rangeValidationError = attendanceRangeError(range.from, range.to, 366);
  const state = useLiveData('/workdays/range', { employee_id: employeeId, from: range.from, to: range.to, refresh }, Boolean(employeeId) && !rangeValidationError);
  const totals = state.data?.totals;

  // Show someone straight away instead of an empty page.
  useEffect(() => {
    if (!employeeId && employees.length) onEmployee(String(employees[0].id));
  }, [employeeId, employees, onEmployee]);

  const changeRangeBoundary = (side, value) => onRange({ ...range, [side]: value });

  async function exportExcel() {
    if (rangeValidationError) return toast.error(rangeValidationError);
    setExporting(true);
    try {
      const params = { data: 'both', employee_id: employeeId || undefined };
      params.startDate = range.from;
      params.endDate = range.to;
      const response = await api.get('/reports/export-attendance', { params, responseType: 'blob' });
      await downloadExcelResponse(response, `attendance-${range.from}-to-${range.to}.xlsx`);
    } catch (error) {
      toast.error(await excelExportError(error));
    } finally {
      setExporting(false);
    }
  }

  function closeDelete() {
    setConfirmDelete(false);
    setDeleteReason('');
  }

  async function deleteRange() {
    try {
      await api.post('/attendance/bulk-delete', {
        from: range.from, to: range.to, employee_ids: [Number(employeeId)], override_reason: deleteReason.trim(),
      });
      toast.success('Punches deleted.');
      closeDelete();
      state.reload();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Delete failed.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className="label">Employee</span>
          <select className="select min-w-56" value={employeeId} onChange={(e) => onEmployee(e.target.value)}>
            <option value="">Choose an employee</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name} ({e.employee_id})</option>)}
          </select>
        </label>
        <DateField label="From" value={range.from} onChange={(value) => changeRangeBoundary('from', value)} />
        <DateField label="To" value={range.to} onChange={(value) => changeRangeBoundary('to', value)} />
        <Button variant="secondary" onClick={exportExcel} loading={exporting} disabled={!!rangeValidationError}>Export punches</Button>
        <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={!employeeId || !!rangeValidationError}>Delete punches…</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick date range">
        {[['This month', { months: 1 }], ['Last month', { months: 1, back: 1 }], ['2 months', { months: 2 }], ['3 months', { months: 3 }]].map(([label, choice]) => (
          <Button key={label} size="sm" variant="secondary" onClick={() => onRange(quickRange(today, dateSystem, choice))}>{label}</Button>
        ))}
        <form className="flex items-center gap-2 text-sm text-slate-600" onSubmit={(e) => { e.preventDefault(); onRange(quickRange(today, dateSystem, { days: lastDays })); }}>
          <span>or last</span>
          <input aria-label="Number of days" type="number" min="1" max="366" className="input w-20" value={lastDays} onChange={(e) => setLastDays(e.target.value)} />
          <span>days</span>
          <Button type="submit" size="sm" variant="secondary">Show</Button>
        </form>
      </div>
      {rangeValidationError && <Alert variant="error">{rangeValidationError}</Alert>}
      {!employeeId ? <p className="card p-8 text-center text-sm text-slate-500">Choose an employee to see each day.</p> : (
        <LoadState state={state}>
          {byMonth(state.data?.days || [], dateSystem).map((group) => (
            <div key={group.key}>
              <div className="mb-1 flex items-baseline justify-between px-1">
                <h3 className="text-sm font-semibold text-slate-900">{monthLabel(group.month)} {group.year}</h3>
                <p className="text-xs text-slate-500">
                  Difference this month: <span className={`font-semibold ${group.short ? 'text-red-700' : 'text-emerald-700'}`}>{group.short ? `−${duration(group.short)}` : 'none'}</span>
                </p>
              </div>
              <DayList>
                {group.days.map((day) => <DayCard key={day.date} day={day} title="date" onEdit={onEdit} onHistory={onHistory} />)}
              </DayList>
            </div>
          ))}
          {totals && <RangeTotal totals={totals} />}
        </LoadState>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title="Delete punches in this range?"
        message={`All punches of the selected employee from ${range.from} to ${range.to} will be deleted. History keeps a copy.`}
        showInput
        inputRequired
        inputLabel="Reason for deletion"
        inputValue={deleteReason}
        onInputChange={setDeleteReason}
        confirmLabel="Delete punches"
        confirmColor="red"
        onConfirm={deleteRange}
        onCancel={closeDelete}
      />
    </div>
  );
}
