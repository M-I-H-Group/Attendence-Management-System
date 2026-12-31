import { useState } from 'react';
import api from '../../services/api';
import Button from '../../components/ui/Button';
import { useToast } from '../../context/ToastContext';
import { useDateSystem } from '../../context/DateSystemContext';
import { calendarMonthOf, calendarMonthRange } from '../../utils/calendarPreference';
import { downloadExcelResponse, excelExportError } from '../../utils/downloadExcel';
import { LoadState, STATUS, duration, halfDayText, useLiveData } from './common';

const CELL = {
  ok: 'bg-emerald-50 border-emerald-300', short: 'bg-amber-50 border-amber-300', needs_fix: 'bg-red-50 border-red-400',
  in_progress: 'bg-blue-50 border-blue-300', absent: 'bg-orange-50 border-orange-300', leave: 'bg-purple-50 border-purple-300',
  credited: 'bg-indigo-50 border-indigo-300',
};

export default function MonthlyView({ today, department, refresh, onEdit }) {
  const toast = useToast();
  const { dateSystem, monthLabel, adToBs } = useDateSystem();
  const [month, setMonth] = useState(() => calendarMonthOf(today, dateSystem));
  const [open, setOpen] = useState(null);
  const [exporting, setExporting] = useState(false);
  let range = null;
  try { range = calendarMonthRange(month.year, month.month, dateSystem); } catch { range = null; }
  const params = { from: range?.from, to: range?.to, department_id: department || undefined };
  const state = useLiveData('/workdays/monthly', { ...params, refresh }, Boolean(range));
  const people = state.data?.employees || [];

  function step(delta) {
    const index = month.year * 12 + (month.month - 1) + delta;
    setMonth({ year: Math.floor(index / 12), month: (index % 12) + 1 });
  }

  async function exportExcel(employeeId) {
    setExporting(true);
    try {
      const response = await api.get('/workdays/monthly/export', { params: { ...params, employee_id: employeeId }, responseType: 'blob' });
      await downloadExcelResponse(response, `attendance-report-${range.from}-to-${range.to}.xlsx`);
    } catch (error) {
      toast.error(await excelExportError(error));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => step(-1)} aria-label="Previous month">‹</Button>
        <p className="min-w-40 text-center font-semibold">{monthLabel(month.month)} {month.year}</p>
        <Button variant="secondary" onClick={() => step(1)} aria-label="Next month">›</Button>
        <Button onClick={() => exportExcel()} loading={exporting} disabled={!people.length}>Download Excel (everyone)</Button>
      </div>
      <LoadState state={state} empty={state.data && !people.length ? 'No employees.' : ''}>
        <div className="space-y-3">
          {people.map((person) => {
            const t = person.totals;
            const expanded = open === person.employee_id;
            return (
              <section key={person.employee_id} className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-44">
                    <p className="font-semibold">{person.emp_name}</p>
                    <p className="text-xs text-slate-500">{person.emp_code}{person.department_name ? ` · ${person.department_name}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap gap-5 text-sm">
                    {[['Required', duration(t.requiredMinutes)], ['Worked', duration(t.workedMinutes)], ['Short', duration(t.shortMinutes)],
                      ['Late', t.lateDays], ['Half', t.halfDays], ['Absent', t.absentDays], ['To fix', t.needsFixDays]].map(([label, value]) => (
                      <div key={label}><p className="text-[11px] text-slate-500">{label}</p><p className="font-semibold">{value}</p></div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : person.employee_id)}>{expanded ? 'Hide days' : 'Show days'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => exportExcel(person.employee_id)}>Excel</Button>
                  </div>
                </div>
                {expanded && (
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                    {person.days.map((day) => {
                      const label = dateSystem === 'BS' ? Number(adToBs(day.date).split('-')[2]) : Number(day.date.slice(8));
                      const blank = ['future', 'not_joined'].includes(day.status);
                      return (
                        <button type="button" key={day.date} disabled={blank} onClick={() => onEdit(day)}
                          className={`rounded-lg border p-2 text-left text-xs ${CELL[day.status] || 'border-slate-200 bg-slate-50'}`}>
                          <span className="block font-bold">{label}</span>
                          <span className="block">{blank ? '' : STATUS[day.status]?.[0]}</span>
                          {day.countsInTotals && <span className="block text-slate-600">{duration(day.workedMinutes)}{day.shortMinutes ? ` · −${duration(day.shortMinutes)}` : ''}</span>}
                          {halfDayText(day) && <span className="block text-indigo-700">{day.halfSession === 'first' ? '1st half' : '2nd half'}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </LoadState>
    </div>
  );
}
