import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../services/api';
import { downloadExcelResponse, excelExportError } from '../../utils/downloadExcel';
import { useDateSystem } from '../../context/DateSystemContext';
import { adToBs, bsToAd } from '../../utils/bikramSambat';
import BsDatePicker from '../../components/ui/BsDatePicker';
import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { DEFAULT_FORMATTED_SORT, nextFormattedSort, visibleFormattedRecords, employeesWithoutFormattedPunches, attendanceRangeError } from '../../utils/recordsPresentation';
import { Input, Select, Textarea } from '../../components/ui/Input';
import EmptyState from '../../components/ui/EmptyState';
import { LoadingScreen } from '../../components/ui/Spinner';
import { useToast } from '../../context/ToastContext';
import { punchSnapshot } from '../../utils/editSnapshots';
import { safeFullMonth } from '../../utils/calendarPreference';
import DayPunchTimelineDrawer from './DayPunchTimelineDrawer';

const SLOT_META = {
  check_in: { label: 'CHECK-IN', type: 'IN', optionKey: 'in' },
  out1: { label: 'OUT 1', type: 'OUT', optionKey: 'out' },
  in2: { label: 'IN 2', type: 'IN', optionKey: 'in' },
  out2: { label: 'OUT 2', type: 'OUT', optionKey: 'out' },
};

const K40_STATUS_LABELS = {
  0: 'Check In',
  1: 'Check Out',
  2: 'Break Out',
  3: 'Break In',
  4: 'Overtime In',
  5: 'Overtime Out',
};

const SORTABLE_COLUMNS = [
  ['employee', 'EMPLOYEE'],
  ['date', 'DATE (AD)'],
  ['date_bs', 'NEPALI DATE (BS)'],
  ['day', 'DAY'],
  ['check_in', 'CHECK-IN'],
  ['out1', 'OUT 1'],
  ['in2', 'IN 2'],
  ['out2', 'OUT 2'],
  ['d1', 'D1'],
  ['d2', 'D2'],
  ['d3', 'D3'],
  ['e', 'E'],
  ['working_hour_excl', 'WORKING HOUR (EXCL. LUNCH)'],
  ['working_hour_incl', 'TOTAL WORKING HOUR (INCL. LUNCH)'],
  ['total_diff', 'TOTAL DIFF'],
];

function isoToDisplay(date) {
  if (!date) return '—';
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year}`;
}

function signedTone(value) {
  if (!value || value === '—') return 'text-slate-400';
  if (String(value).startsWith('-')) return 'text-red-600';
  if (String(value).startsWith('0h')) return 'text-slate-400';
  return 'text-emerald-600';
}

function timeInput(value) {
  const match = String(value || '').match(/[ T](\d{2}:\d{2})/);
  return match ? match[1] : '';
}

function sortIndicator(sort, field) {
  if (sort.field !== field) return '↕';
  return sort.direction === 'asc' ? '↑' : '↓';
}

function TableHead({ field, label, sort, onSort, className = '' }) {
  return (
    <th className={`border-b border-r border-slate-200 bg-slate-50 px-3 py-3 text-center text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500 ${className}`}>
      <button
        type="button"
        onClick={() => onSort(field)}
        className={`inline-flex items-center gap-1 whitespace-nowrap hover:text-blue-700 ${sort.field === field ? 'text-blue-700' : ''}`}
      >
        {label}
        <span className={sort.field === field ? 'text-blue-500' : 'text-slate-300'}>{sortIndicator(sort, field)}</span>
      </button>
    </th>
  );
}

function SlotTimeInput({ record, slot, saving, onSaveTime, onToggleUnused }) {
  const meta = SLOT_META[slot];
  const selected = record.selection_values?.[slot] ?? -1;
  const autoId = Number(record.auto_selected_slots?.[slot] || 0);
  const activeRecordId = selected > 0 ? Number(selected) : autoId;
  const currentTime = record[slot] || '';
  const [draftTime, setDraftTime] = useState(currentTime);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setDraftTime(currentTime);
    setDirty(false);
  }, [currentTime, selected, activeRecordId]);

  const isUnused = selected === 0;
  const activePunch = (record.punches || []).find((punch) => Number(punch.id) === activeRecordId);
  const sourceLabel = isUnused
    ? 'Unused'
    : activePunch?.verification_type || (currentTime ? 'Device' : 'Missing');

  async function commitTime() {
    if (!dirty) return;
    if (!draftTime) {
      setDraftTime(currentTime);
      setDirty(false);
      return;
    }
    await onSaveTime(slot, draftTime, activeRecordId);
    setDirty(false);
  }

  return (
    <div className="flex min-w-[154px] items-center justify-center gap-1.5">
      <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold ${
        meta.type === 'IN' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'
      }`}>
        {meta.type}
      </span>

      <div className="min-w-0">
        <input
          type="time"
          value={isUnused ? '' : draftTime}
          disabled={saving || isUnused}
          onChange={(event) => {
            setDraftTime(event.target.value);
            setDirty(true);
          }}
          onBlur={commitTime}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === 'Escape') {
              setDraftTime(currentTime);
              setDirty(false);
              event.currentTarget.blur();
            }
          }}
          className={`w-[108px] rounded-lg border px-2 py-2 font-mono text-xs font-semibold outline-none transition-colors focus:ring-2 focus:ring-blue-100 disabled:opacity-60 ${
            isUnused
              ? 'border-amber-300 bg-amber-50 text-amber-700'
              : activePunch?.source === 'manual'
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                : currentTime
                  ? 'border-slate-200 bg-white text-slate-700'
                  : 'border-dashed border-slate-300 bg-white text-slate-700'
          }`}
          aria-label={`${meta.label} time for ${record.employee_name} on ${record.date}`}
        />
        <div className="mt-0.5 text-center text-[9px] font-medium text-slate-400">
          {sourceLabel}
        </div>
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={() => onToggleUnused(slot, isUnused)}
        title={isUnused ? 'Return this slot to automatic mapping' : 'Mark this slot as not used'}
        aria-label={isUnused ? `Return ${meta.label} to automatic mapping` : `Mark ${meta.label} as not used`}
        aria-pressed={isUnused}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:opacity-50 ${
          isUnused
            ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
            : 'border-slate-200 bg-white text-slate-400 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700'
        }`}
      >
        {isUnused ? (
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h5M5.6 9A7.5 7.5 0 1112 19.5" />
          </svg>
        ) : (
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" strokeWidth="2" />
            <path strokeLinecap="round" strokeWidth="2" d="M6 6l12 12" />
          </svg>
        )}
      </button>
    </div>
  );
}


// One date input per field. The organization-wide AD/BS preference controls all
// date inputs, while API state remains canonical YYYY-MM-DD (AD).
function RecordDateField({ label, value, onChange, disabled = false, required = false }) {
  const { isBs } = useDateSystem();
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">
        {label} ({isBs ? 'BS' : 'AD'}){required ? ' *' : ''}
      </label>
      {isBs ? (
        <BsDatePicker
          value={value ? adToBs(value) : ''}
          onChange={(bs) => onChange(bsToAd(bs))}
          className="w-full"
          disabled={disabled}
        />
      ) : (
        <input
          aria-label={`${label} (AD)`}
          type="date"
          value={value || ''}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          required={required}
          className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-400"
        />
      )}
    </div>
  );
}

export default function FormattedAttendanceTable({
  initialFrom,
  initialTo,
  initialEmployeeId = '',
  initialDepartmentId = '',
  employees = [],
  departments = [],
  onAttendanceChanged,
  onDateRangeChange,
  onRefresh,
  refreshToken = 0,
}) {
  const toast = useToast();
  const { dateSystem } = useDateSystem();
  const [filters, setFilters] = useState({
    from: initialFrom || '',
    to: initialTo || '',
    employeeId: initialEmployeeId || '',
    departmentId: initialDepartmentId || '',
  });
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const requestSequence = useRef(0);
  const lastRefreshToken = useRef(refreshToken);
  const [tableTab, setTableTab] = useState('table');
  const [sort, setSort] = useState(DEFAULT_FORMATTED_SORT);
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);
  const [savingRow, setSavingRow] = useState('');
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [addModal, setAddModal] = useState({ open: false, row: null, slot: null });
  const [manageRow, setManageRow] = useState(null);
  const [timelineRow, setTimelineRow] = useState(null);
  const [editingPunch, setEditingPunch] = useState(null);
  const [savingPunch, setSavingPunch] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [confirmPunchDeletion, setConfirmPunchDeletion] = useState(false);
  const [addForm, setAddForm] = useState({
    employee_id: '',
    date: '',
    time: '',
    check_type: 'check_in',
    notes: '',
    override_reason: '',
  });
  const [editForm, setEditForm] = useState({
    date: '',
    time: '',
    check_type: 'check_in',
    notes: '',
  });

  useEffect(() => {
    setFilters((current) => (
      current.from === (initialFrom || '') && current.to === (initialTo || '')
        ? current
        : { ...current, from: initialFrom || '', to: initialTo || '' }
    ));
  }, [initialFrom, initialTo]);

  useEffect(() => {
    setFilters((current) => (
      current.employeeId === (initialEmployeeId || '') && current.departmentId === (initialDepartmentId || '')
        ? current
        : { ...current, employeeId: initialEmployeeId || '', departmentId: initialDepartmentId || '' }
    ));
  }, [initialEmployeeId, initialDepartmentId]);

  const rangeError = attendanceRangeError(filters.from, filters.to, 93);
  const selectedMonth = safeFullMonth(filters.from, dateSystem);

  function updateRange(boundary, value) {
    // Move the other endpoint when needed; every valid selection is applied immediately.
    const next = { ...filters, [boundary]: value };
    if (boundary === 'from' && value && next.to && value > next.to) next.to = value;
    if (boundary === 'to' && value && next.from && value < next.from) next.from = value;
    setFilters(next);
    onDateRangeChange?.(next.from, next.to);
  }

  const loadData = useCallback(async ({ silent = false } = {}) => {
    const requestId = ++requestSequence.current;
    if (attendanceRangeError(filters.from, filters.to, 93)) {
      setPayload(null);
      setLoading(false);
      return false;
    }
    try {
      if (!silent) {
        setLoading(true);
        setPayload(null);
      }
      const params = {
        from: filters.from,
        to: filters.to,
        sort_by: sort.field,
        sort_dir: sort.direction,
      };
      if (filters.employeeId) params.employee_id = filters.employeeId;
      if (filters.departmentId) params.department_id = filters.departmentId;
      const response = await api.get('/attendance/formatted', { params });
      if (requestId !== requestSequence.current) return false;
      setPayload(response.data);
      return true;
    } catch (error) {
      if (requestId !== requestSequence.current) return false;
      toast.error(error.response?.data?.error || 'Could not load formatted attendance.');
      if (!silent) setPayload(null);
      return false;
    } finally {
      // A silent refresh may supersede a pending full load; always release
      // the spinner when the most recent request settles.
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [filters, sort, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (lastRefreshToken.current === refreshToken) return;
    lastRefreshToken.current = refreshToken;
    loadData({ silent: true });
  }, [refreshToken, loadData]);

  async function refreshData() {
    setRefreshing(true);
    try {
      const [recordsLoaded, metaLoaded = true] = await Promise.all([
        loadData({ silent: true }),
        onRefresh ? onRefresh() : Promise.resolve(true),
      ]);
      if (recordsLoaded && metaLoaded !== false) toast.success('Attendance refreshed.');
      else if (metaLoaded === false) toast.error('Some attendance data could not be refreshed.');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not refresh attendance.');
    } finally {
      setRefreshing(false);
    }
  }


  function toggleSort(field) {
    setSort((current) => nextFormattedSort(current, field));
  }

  async function saveSlot(record, slot, value) {
    const rowKey = `${record.employee_id}|${record.date}`;
    setSavingRow(rowKey);
    try {
      const values = { ...record.selection_values, [slot]: value };
      await api.put('/attendance/formatted/selection', {
        employee_id: record.employee_id,
        date: record.date,
        expected_selection_values: record.selection_values,
        check_in: values.check_in ?? -1,
        out1: values.out1 ?? -1,
        in2: values.in2 ?? -1,
        out2: values.out2 ?? -1,
      });
      await loadData({ silent: true });
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not save attendance mapping.');
      await loadData({ silent: true });
    } finally {
      setSavingRow('');
    }
  }

  async function saveDirectSlotTime(record, slot, time, activeRecordId) {
    const checkType = SLOT_META[slot]?.type === 'OUT' ? 'check_out' : 'check_in';
    if (!(activeRecordId > 0)) {
      // Missing punch: show existing explicitly audited Add Time form.
      openAddPunch(record, slot);
      setAddForm((current) => ({ ...current, time, check_type: checkType }));
      return;
    }

    // An existing physical punch must never be silently overwritten by
    // changing a clock field. Open the explicit correction form with the
    // selected time prefilled and require an operator-entered reason.
    const existing = (record.punches || []).find((punch) => Number(punch.id) === Number(activeRecordId));
    if (!existing) {
      toast.error('Original punch is not available. Refresh before editing it.');
      return;
    }
    startPunchEdit(existing, record);
    setEditForm((current) => ({ ...current, date: record.date, time, check_type: checkType }));
  }

  async function toggleUnusedSlot(record, slot, isUnused) {
    await saveSlot(record, slot, isUnused ? -1 : 0);
  }

  function openAddPunch(row = null, slot = null) {
    const type = slot && SLOT_META[slot]?.type === 'OUT' ? 'check_out' : 'check_in';
    const fallbackTime = type === 'check_out'
      ? (row?.shift_end || payload?.settings?.standard_check_out || '18:00')
      : (row?.shift_start || payload?.settings?.standard_check_in || '10:00');

    setAddForm({
      employee_id: row ? String(row.employee_id) : (filters.employeeId || ''),
      date: row?.date || filters.to || filters.from,
      time: fallbackTime,
      check_type: type,
      notes: '',
      override_reason: '',
    });
    setAddModal({ open: true, row, slot });
  }

  async function addPunch(event) {
    event.preventDefault();
    if (!addForm.override_reason.trim()) {
      toast.error('An audit reason is required for a new punch.');
      return;
    }
    if (!addForm.employee_id || !addForm.date || !addForm.time) {
      toast.error('Employee, date and time are required.');
      return;
    }
    setSavingPunch(true);
    let punchCreated = false;
    try {
      const response = await api.post('/attendance', {
        employee_id: Number(addForm.employee_id),
        check_time: `${addForm.date} ${addForm.time}:00`,
        check_type: addForm.check_type,
        is_overtime: false,
        notes: addForm.notes.trim() || 'Manual attendance entry from formatted Records table',
        override_reason: addForm.override_reason,
      });

      punchCreated = true;
      if (addModal.row && addModal.slot && response.data?.record?.id) {
        const values = {
          ...addModal.row.selection_values,
          [addModal.slot]: Number(response.data.record.id),
        };
        await api.put('/attendance/formatted/selection', {
          employee_id: addModal.row.employee_id,
          date: addModal.row.date,
          expected_selection_values: addModal.row.selection_values,
          check_in: values.check_in ?? -1,
          out1: values.out1 ?? -1,
          in2: values.in2 ?? -1,
          out2: values.out2 ?? -1,
        });
      }

      setManageRow(null);
      setEditingPunch(null);
      setAddModal({ open: false, row: null, slot: null });
      toast.success('Attendance punch added.');
      await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
    } catch (error) {
      if (punchCreated) {
        setManageRow(null);
        setEditingPunch(null);
        setAddModal({ open: false, row: null, slot: null });
        toast.warning('Punch saved, but slot mapping was not saved. Review the refreshed row before trying again.');
        await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
      } else {
        toast.error(error.response?.data?.error || 'Could not add attendance punch.');
      }
    } finally {
      setSavingPunch(false);
    }
  }

  function startPunchEdit(punch, row = manageRow) {
    if (row) setManageRow(row);
    setEditingPunch(punch);
    setEditReason('');
    setEditForm({
      date: String(punch.check_time || '').slice(0, 10) || row?.date || '',
      time: timeInput(punch.check_time),
      check_type: punch.check_type,
      notes: punch.notes || '',
    });
  }


  async function savePunchEdit(event) {
    event.preventDefault();
    if (!editingPunch || !manageRow || !editForm.date || !editForm.time || !editReason.trim()) {
      toast.error('Date, time, and your reason for the correction are required.');
      return;
    }
    setSavingPunch(true);
    try {
      await api.put(`/attendance/${editingPunch.id}`, {
        expected_record: punchSnapshot(editingPunch),
        check_time: `${editForm.date} ${editForm.time}:00`,
        check_type: editForm.check_type,
        notes: editForm.notes,
        is_overtime: false,
        override_reason: editReason.trim(),
      });
      setEditingPunch(null);
      setEditReason('');
      toast.success('Attendance punch corrected with an audit reason.');
      await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
      const fresh = await api.get('/attendance/formatted', {
        params: {
          from: editForm.date,
          to: editForm.date,
          employee_id: manageRow.employee_id,
        },
      });
      setManageRow(fresh.data.records?.[0] || null);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not update attendance punch.');
      if (error.response?.data?.code === 'ATTENDANCE_RECORD_CONFLICT') {
        setEditingPunch(null); setConfirmPunchDeletion(false); setManageRow(null);
        await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
      }
    } finally {
      setSavingPunch(false);
    }
  }

  async function deletePunch() {
    if (!editingPunch || !confirmPunchDeletion || !deleteReason.trim() || savingPunch) return;
    setSavingPunch(true);
    try {
      await api.delete(`/attendance/${editingPunch.id}`, {
        data: { expected_record: punchSnapshot(editingPunch), override_reason: deleteReason.trim() },
      });
      setEditingPunch(null);
      setConfirmPunchDeletion(false);
      setDeleteReason('');
      toast.success('Attendance punch deleted with an audit reason.');
      await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
      setManageRow(null);
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not delete attendance punch.');
      if (error.response?.data?.code === 'ATTENDANCE_RECORD_CONFLICT') {
        setEditingPunch(null); setConfirmPunchDeletion(false); setManageRow(null);
        await Promise.all([loadData({ silent: true }), onAttendanceChanged?.()]);
      }
    } finally {
      setSavingPunch(false);
    }
  }


  async function exportTable() {
    setExporting(true);
    try {
      const params = {
        startDate: filters.from,
        endDate: filters.to,
        format: 'xlsx',
        sort_by: sort.field,
        sort_dir: sort.direction,
      };
      if (filters.employeeId) params.employee_id = filters.employeeId;
      if (filters.departmentId) params.department_id = filters.departmentId;
      const response = await api.get('/reports/export-formatted-attendance', {
        params, responseType: 'blob',
      });
      await downloadExcelResponse(response, `attendance_table_${filters.from}_to_${filters.to}.xlsx`);
      toast.success('Excel attendance table downloaded.');
    } catch (error) {
      toast.error(await excelExportError(error, 'Attendance table Excel export failed.'));
    } finally { setExporting(false); }
  }

  const allRows = payload?.records || [];
  const rows = visibleFormattedRecords(allRows, needsReviewOnly);
  const summary = payload?.summary || {};
  const total = payload?.total_row || {};
  const exceptions = payload?.exceptions || [];

  const sortedEmployees = useMemo(() => [...employees].sort((left, right) => {
    const leftName = `${left.first_name || ''} ${left.last_name || ''}`.trim();
    const rightName = `${right.first_name || ''} ${right.last_name || ''}`.trim();
    return leftName.localeCompare(rightName, undefined, { numeric: true, sensitivity: 'base' });
  }), [employees]);

  // Do not manufacture attendance rows for users who have no punches.
  const employeesWithoutPunches = employeesWithoutFormattedPunches(allRows, sortedEmployees, filters);
  const hasEmployeeFilter = Boolean(filters.employeeId || filters.departmentId);

  function clearEmployeeFilters() {
    setDraftEmployee('');
    setDraftDepartment('');
    setFilters((current) => ({ ...current, employeeId: '', departmentId: '' }));
  }

  return (
    <div className="space-y-4">
      <div className="relative z-20 rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="grid gap-3 rounded-t-xl p-5 md:grid-cols-2 xl:grid-cols-4">
          <RecordDateField label="From" value={filters.from} onChange={(value) => updateRange('from', value)} />
          <RecordDateField label="To" value={filters.to} onChange={(value) => updateRange('to', value)} />
          <div className="min-w-0">
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Employee</label>
            <select
              value={filters.employeeId}
              onChange={(event) => setFilters((current) => ({ ...current, employeeId: event.target.value }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-blue-400"
            >
              <option value="">All employees</option>
              {sortedEmployees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.first_name} {employee.last_name} ({employee.employee_id})
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Department</label>
            <select
              value={filters.departmentId}
              onChange={(event) => setFilters((current) => ({ ...current, departmentId: event.target.value }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-blue-400"
            >
              <option value="">All departments</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>{department.name}</option>
              ))}
            </select>
          </div>
        </div>
        {selectedMonth && <div className="px-5 pb-3"><Button variant="secondary" size="sm" onClick={() => { setFilters(current => ({ ...current, ...selectedMonth })); onDateRangeChange?.(selectedMonth.from, selectedMonth.to); }}>Full month of From date ({dateSystem})</Button></div>}
        {rangeError && <p role="alert" className="border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800">{rangeError}</p>}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5">
          <div className="flex flex-wrap">
            {[
              ['table', 'Attendance Table'],
              ['exceptions', 'Exceptions / Anomalies'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTableTab(key)}
                className={`border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                  tableTab === key
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
                {key === 'exceptions' && exceptions.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">{exceptions.length}</span>
                )}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 py-2">
            <Button size="sm" variant="secondary" onClick={refreshData} loading={refreshing}>
              {!refreshing && (
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              )}
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={exportTable}
              loading={exporting}
              disabled={loading || !!rangeError || allRows.length === 0}
            >
              Export Excel (.xlsx)
            </Button>
          </div>
        </div>
      </div>

      {tableTab === 'table' && (
        <>
          {!loading && (
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p>
                  <strong className="text-slate-900">{summary.total_employees || 0}</strong> employees with saved punches
                  {employeesWithoutPunches.length > 0 && (
                    <> · <strong className="text-amber-800">{employeesWithoutPunches.length}</strong> employees without punches in this range</>
                  )}.
                  Only days with actual punches appear in the editable table. Use Monthly Summary → Attendance coverage to review holidays, weekends and missing regular punches.
                </p>
                {hasEmployeeFilter && (
                  <button
                    type="button"
                    onClick={clearEmployeeFilters}
                    className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    Clear employee / department filters
                  </button>
                )}
              </div>
              {employeesWithoutPunches.length > 0 && (
                <details open={employeesWithoutPunches.length <= 20} className="mt-2 border-t border-slate-100 pt-2">
                  <summary className="cursor-pointer select-none text-xs font-semibold text-amber-800">
                    Show {employeesWithoutPunches.length} employee{employeesWithoutPunches.length === 1 ? '' : 's'} without attendance punches
                  </summary>
                  <div className="mt-3 grid max-h-48 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
                    {employeesWithoutPunches.map((employee) => (
                      <div key={employee.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                        <span className="font-semibold text-slate-800">{employee.first_name} {employee.last_name}</span>
                        <span className="ml-2 font-mono text-slate-500">{employee.employee_id}</span>
                        <span className="block text-slate-500">No attendance punches in selected dates</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-200 px-5 py-3 text-sm text-slate-500">
              <span><strong className="text-slate-900">{summary.total_records || 0}</strong> records</span>
              <span><strong className="text-slate-900">{summary.complete_records || 0}</strong> complete</span>
              <span className="text-amber-700"><strong>{summary.needs_review_records || 0}</strong> needs review</span>
              {(summary.in_progress_records || 0) > 0 && <span className="text-sky-700"><strong>{summary.in_progress_records}</strong> in progress</span>}
              {(summary.upcoming_records || 0) > 0 && <span><strong>{summary.upcoming_records}</strong> upcoming</span>}
              <span><strong className="text-slate-900">{summary.half_days || 0}</strong> half-days</span>
              <span><strong className="text-slate-900">{summary.manual_records || 0}</strong> manual mappings</span>
              <span><strong className="text-slate-900">{summary.total_employees || 0}</strong> employees</span>
              {needsReviewOnly && <span role="status"><strong className="text-amber-800">{rows.length}</strong> shown of {allRows.length}</span>}
              <button
                type="button"
                aria-pressed={needsReviewOnly}
                onClick={() => setNeedsReviewOnly((current) => !current)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${needsReviewOnly ? 'border-amber-400 bg-amber-100 text-amber-900' : 'border-amber-200 bg-white text-amber-800 hover:bg-amber-50'}`}
              >
                {needsReviewOnly ? 'Show all records' : `Needs review only (${summary.needs_review_records || 0})`}
              </button>
              <span>Range: <strong className="text-slate-900">{summary.date_range?.from || filters.from} → {summary.date_range?.to || filters.to}</strong></span>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-slate-50 px-5 py-3 text-xs text-slate-500">
              <span><strong className="text-emerald-700">● IN fields</strong> show only IN logs.</span>
              <span><strong className="text-red-600">● OUT fields</strong> show only OUT logs.</span>
              <span>The crossed-circle button excludes a slot; the restore button returns it to automatic mapping.</span>
              <span>To show a first-half day, exclude <strong>In 2</strong> and <strong>Out 2</strong>; for a second-half day, exclude <strong>Check-in</strong> and <strong>Out 1</strong>. This changes slot mapping, not leave approval.</span>
              {needsReviewOnly && <span>Export still includes all records in the selected date range, not only review rows.</span>}
            </div>
          </div>

          {rangeError ? (
            <div className="card p-6 text-sm text-slate-600">Choose a valid From and To range to display attendance.</div>
          ) : loading ? (
            <div className="card"><LoadingScreen message="Loading formatted attendance..." /></div>
          ) : rows.length === 0 ? (
            <div className="card">
              <EmptyState
                title={needsReviewOnly ? 'No records need review' : 'No formatted attendance rows'}
                message={needsReviewOnly
                  ? 'No incomplete attendance days were found for the selected filters. Select Show all records to see complete days.'
                  : 'This table is built from saved attendance punches, not the employee directory. Imported employees without punches, or punches outside this selected date range, will not appear. Choose the correct dates, or open Punch Details to view all saved punches.'}
              />
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="min-w-[2140px] w-full border-collapse">
                  <thead>
                    <tr>
                      {SORTABLE_COLUMNS.slice(0, 4).map(([field, label]) => (
                        <TableHead
                          key={field}
                          field={field}
                          label={label}
                          sort={sort}
                          onSort={toggleSort}
                          className={field === 'employee' ? 'sticky left-0 z-20 min-w-[230px] !bg-slate-50/95 backdrop-blur-xl shadow-[8px_0_18px_-16px_rgba(15,23,42,0.8)]' : ''}
                        />
                      ))}
                      {SORTABLE_COLUMNS.slice(4).map(([field, label]) => (
                        <TableHead key={field} field={field} label={label} sort={sort} onSort={toggleSort} />
                      ))}
                      <th className="border-b border-slate-200 bg-slate-50 px-3 py-3 text-right text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500">ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((record) => {
                      const rowKey = `${record.employee_id}|${record.date}`;
                      const saving = savingRow === rowKey;
                      const rowTone = record.needs_review
                        ? 'bg-amber-100/70'
                        : record.in_progress
                          ? 'bg-sky-50/70'
                          : record.selection_manual
                            ? 'bg-indigo-50/60'
                            : 'bg-white';
                      const employeeStickyTone = record.needs_review
                        ? 'bg-amber-50/95'
                        : record.in_progress
                          ? 'bg-sky-50/95'
                          : record.selection_manual
                            ? 'bg-indigo-50/95'
                            : 'bg-white/95';

                      return (
                        <tr key={rowKey} className={`${rowTone} hover:bg-blue-50/40`}>
                          <td className={`sticky left-0 z-10 border-b border-r border-slate-200 ${employeeStickyTone} px-4 py-3 backdrop-blur-xl shadow-[8px_0_18px_-16px_rgba(15,23,42,0.8)]`}>
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                                {(record.employee_name || '?')[0]?.toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900">{record.employee_name}</p>
                                <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                                  ID {record.emp_code}{record.department_name ? <span className="font-sans"> · {record.department_name}</span> : null}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="border-b border-r border-slate-200 px-3 py-3 text-center">
                            <p className="font-mono text-xs font-semibold text-slate-700">{isoToDisplay(record.date)}</p>
                            <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              record.needs_review ? 'bg-amber-50 text-amber-700' : record.in_progress ? 'bg-sky-100 text-sky-800' : 'bg-blue-50 text-blue-700'
                            }`}>
                              {record.selection_note}
                            </span>
                            {record.regular_evidence && (
                              <p className="mt-1 text-[10px] text-slate-600" title="Paired time from the original regular punches, before manual slot selection or policy adjustments. Uncertain sequences may only have partial paired time.">
                                Raw paired: {record.regular_evidence.paired_seconds == null ? '—' : Math.floor(record.regular_evidence.paired_seconds / 3600) + 'h ' + String(Math.floor(record.regular_evidence.paired_seconds / 60) % 60).padStart(2, '0') + 'm'}
                                {record.regular_evidence.state === 'needs_review' && <span className="block text-amber-700">Evidence needs review</span>}
                              </p>
                            )}
                            {(Number(record.punch_count || 0) > 4 || (record.anomalies || []).length > 0) && (
                              <button
                                type="button"
                                onClick={() => setTimelineRow(record)}
                                className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                {Number(record.punch_count || 0) > 4
                                  ? `${record.punch_count} punches (+${record.punch_count - 4})`
                                  : record.anomalies[0]?.label}
                              </button>
                            )}
                          </td>
                          <td className="border-b border-r border-slate-200 px-3 py-3 text-center font-mono text-xs font-semibold text-slate-700">{record.date_bs}</td>
                          <td className="border-b border-r border-slate-200 px-3 py-3 text-center text-xs text-slate-600">{record.day}</td>

                          {['check_in', 'out1', 'in2', 'out2'].map((slot) => (
                            <td key={slot} className="border-b border-r border-slate-200 px-2 py-2 text-center">
                              <SlotTimeInput
                                record={record}
                                slot={slot}
                                saving={saving}
                                onSaveTime={(changedSlot, time, recordId) => saveDirectSlotTime(record, changedSlot, time, recordId)}
                                onToggleUnused={(changedSlot, isUnused) => toggleUnusedSlot(record, changedSlot, isUnused)}
                              />
                            </td>
                          ))}

                          {[
                            ['d1', record.d1],
                            ['d2', record.d2],
                            ['d3', record.d3],
                            ['e', record.e],
                            ['working_hour_excl', record.working_hour_excl],
                            ['working_hour_incl', record.working_hour_incl],
                            ['total_diff', record.total_diff],
                          ].map(([key, value]) => (
                            <td key={key} className={`border-b border-r border-slate-200 px-3 py-3 text-center font-mono text-xs font-bold ${record.incomplete ? 'text-slate-400' : signedTone(value)}`}>
                              {record.incomplete ? '—' : (value || '—')}
                            </td>
                          ))}

                          <td className="border-b border-slate-200 px-3 py-3 text-right">
                            <Button size="xs" variant="secondary" onClick={() => setManageRow(record)}>
                              Manage
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-900 text-white">
                      <td colSpan="8" className="px-4 py-3 text-sm font-bold">TOTAL</td>
                      {[total.d1, total.d2, total.d3, total.e, total.working_hour_excl, total.working_hour_incl, total.total_diff].map((value, index) => (
                        <td key={index} className={`border-l border-slate-700 px-3 py-3 text-center font-mono text-xs font-bold ${signedTone(value).replace('text-slate-400', 'text-slate-200')}`}>
                          {value || '—'}
                        </td>
                      ))}
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {tableTab === 'exceptions' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <p className="border-b border-slate-100 px-5 py-3 text-xs text-slate-600">
            Device status is the original K40 punch state saved during import (0 = Check In, 1 = Check Out).
            An anomaly means the stored punch differs from the table’s expected sequence;
            it does not prove a user pressed the wrong button.
            If the K40 state was Check Out but the stored type is Check In, report a mapping discrepancy.
          </p>
          {exceptions.length === 0 ? (
            <EmptyState title="No attendance anomalies" message="The automatic four-slot mapping found no anomalies in this range." />
          ) : (
            <div className="overflow-x-auto">
              <table className="table min-w-[900px]">
                <thead>
                  <tr>
                    <th className="th">Date</th>
                    <th className="th">Employee</th>
                    <th className="th">Time</th>
                    <th className="th">Stored Type</th>
                    <th className="th">K40 Raw State</th>
                    <th className="th">Slot</th>
                    <th className="th">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {exceptions.map((exception, index) => (
                    <tr key={`${exception.employee_id}-${exception.date}-${exception.timestamp}-${index}`} className="tr-hover">
                      <td className="td font-mono text-xs">{exception.date}<span className="block text-[10px] text-slate-400">{exception.date_bs}</span></td>
                      <td className="td"><span className="font-medium text-slate-800">{exception.employee_name}</span><span className="ml-2 font-mono text-[10px] text-slate-400">{exception.emp_code}</span></td>
                      <td className="td font-mono text-xs">{timeInput(exception.timestamp) || '—'}</td>
                      <td className="td text-xs">{exception.type || '—'}</td>
                      <td className="td text-xs">
                        {exception.device_raw_state === null || exception.device_raw_state === undefined
                          ? 'Not available'
                          : `${exception.device_raw_state} · ${K40_STATUS_LABELS[Number(exception.device_raw_state)] || 'Unknown'}`}
                      </td>
                      <td className="td font-mono text-xs">{exception.slot || '—'}</td>
                      <td className="td text-sm text-slate-600">{exception.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal
        open={!!manageRow && !addModal.open}
        title="Manage attendance punches"
        subtitle={manageRow ? `${manageRow.employee_name} · ${manageRow.emp_code} · ${manageRow.date}` : ''}
        onClose={() => {
          if (!savingPunch) {
            setManageRow(null);
            setEditingPunch(null);
          }
        }}
        width="max-w-3xl"
      >
        {manageRow && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">Edit an existing time/type or manually add a time the device missed.</p>
              <Button size="sm" onClick={() => {
                 setEditingPunch(null);
                 openAddPunch(manageRow);
               }}>+ Add Manual Time</Button>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="table">
                <thead>
                  <tr>
                    <th className="th">Time</th>
                    <th className="th">Type</th>
                    <th className="th">Source</th>
                    <th className="th">Notes</th>
                    <th className="th text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(manageRow.punches || []).map((punch) => (
                    <tr key={punch.id} className="tr-hover">
                      <td className="td font-mono text-xs">{punch.time}</td>
                      <td className="td"><span className={punch.check_type === 'check_in' ? 'badge-green' : 'badge-blue'}>{punch.check_type === 'check_in' ? 'Check In' : 'Check Out'}</span></td>
                      <td className="td text-xs text-slate-500">{punch.verification_type} · {punch.source}</td>
                      <td className="td text-xs text-slate-500">{punch.notes || '—'}</td>
                      <td className="td text-right"><Button size="xs" variant="secondary" onClick={() => startPunchEdit(punch)}>Edit</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {editingPunch && (
              <form onSubmit={savePunchEdit} className="space-y-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900">Correct punch #{editingPunch.id}</h4>
                  <button type="button" onClick={() => setEditingPunch(null)} className="text-xs font-medium text-slate-500 hover:text-slate-800">Close editor</button>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <RecordDateField
                    label="Date"
                    value={editForm.date}
                    onChange={(value) => setEditForm((current) => ({ ...current, date: value }))}
                    required
                  />
                  <Input
                    label="Time *"
                    type="time"
                    value={editForm.time}
                    onChange={(event) => setEditForm((current) => ({ ...current, time: event.target.value }))}
                    required
                  />
                  <Select
                    label="Punch type *"
                    value={editForm.check_type}
                    onChange={(event) => setEditForm((current) => ({ ...current, check_type: event.target.value }))}
                  >
                    <option value="check_in">Check In</option>
                    <option value="check_out">Check Out</option>
                  </Select>
                </div>
                <Textarea
                  label="Notes"
                  rows={2}
                  value={editForm.notes}
                  onChange={(event) => setEditForm((current) => ({ ...current, notes: event.target.value }))}
                />
                <Input
                  label="Reason for correction *"
                  required
                  value={editReason}
                  onChange={(event) => setEditReason(event.target.value)}
                  placeholder="Explain why this saved K40 punch must be corrected"
                />
                <div className="flex flex-wrap items-end justify-between gap-3 border-t border-blue-100 pt-3">
                  <p className="text-xs text-slate-500">
                    Original K40 evidence remains in the raw device-event log; this correction is audit-logged.
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" variant="danger" onClick={() => { setDeleteReason(''); setConfirmPunchDeletion(true); }} disabled={savingPunch}>Delete Punch</Button>
                    <Button type="submit" loading={savingPunch}>Save Correction</Button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>

      <DayPunchTimelineDrawer
        record={timelineRow}
        onClose={() => setTimelineRow(null)}
        onAddPunch={(row) => {
          setTimelineRow(null);
          openAddPunch(row, null);
        }}
        onEditPunch={(punch, row) => {
          setTimelineRow(null);
          startPunchEdit(punch, row);
        }}
      />

      <ConfirmDialog
        open={confirmPunchDeletion}
        title={`Delete attendance punch #${editingPunch?.id || ''}?`}
        message="This will remove the stored attendance punch and recalculate attendance. Enter the exact reason for this irreversible change."
        confirmLabel="Delete punch"
        confirmColor="red"
        inputRequired
        showInput
        inputLabel="Reason for deletion (required)"
        inputValue={deleteReason}
        onInputChange={setDeleteReason}
        onConfirm={deletePunch}
        onCancel={() => { if (!savingPunch) { setConfirmPunchDeletion(false); setDeleteReason(''); } }}
      />

      <Modal
        open={addModal.open}
        title="Add manual attendance time"
        subtitle={addModal.row ? `${addModal.row.employee_name} · ${addModal.row.date}` : 'Create a punch that was not logged by the device'}
        onClose={() => !savingPunch && setAddModal({ open: false, row: null, slot: null })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddModal({ open: false, row: null, slot: null })} disabled={savingPunch}>Cancel</Button>
            <Button type="submit" form="formattedAddPunch" loading={savingPunch}>Add Time</Button>
          </>
        }
      >
        <form id="formattedAddPunch" onSubmit={addPunch} className="space-y-4">
          <Select
            label="Employee *"
            value={addForm.employee_id}
            onChange={(event) => setAddForm((current) => ({ ...current, employee_id: event.target.value }))}
            disabled={!!addModal.row}
            required
          >
            <option value="">Select employee</option>
            {sortedEmployees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.first_name} {employee.last_name} ({employee.employee_id})
              </option>
            ))}
          </Select>
          <div className="grid gap-4 sm:grid-cols-2">
            <RecordDateField
              label="Date"
              value={addForm.date}
              onChange={(value) => setAddForm((current) => ({ ...current, date: value }))}
              disabled={!!addModal.row}
              required
            />
            <Input
              label="Time *"
              type="time"
              value={addForm.time}
              onChange={(event) => setAddForm((current) => ({ ...current, time: event.target.value }))}
              required
            />
          </div>
          <Select
            label="Punch type *"
            value={addForm.check_type}
            onChange={(event) => setAddForm((current) => ({ ...current, check_type: event.target.value }))}
            disabled={!!addModal.slot}
          >
            <option value="check_in">Check In</option>
            <option value="check_out">Check Out</option>
          </Select>
          <Textarea
            label="Notes (optional)"
            rows={3}
            value={addForm.notes}
            onChange={(event) => setAddForm((current) => ({ ...current, notes: event.target.value }))}
            placeholder="Optional note"
          />
          <Input
            label="Audit reason *"
            required
            value={addForm.override_reason}
            onChange={(event) => setAddForm((current) => ({ ...current, override_reason: event.target.value }))}
            placeholder="Why is this missing punch being added?"
          />
        </form>
      </Modal>
    </div>
  );
}
