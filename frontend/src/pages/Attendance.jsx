import { useEffect, useState } from 'react';
import api from '../services/api';
import { useDateSystem } from '../context/DateSystemContext';
import { todayLocal } from '../utils/date';
import { adToBs, bsToAd } from '../utils/bikramSambat';
import BsDatePicker from '../components/ui/BsDatePicker';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import DateRangeSelector from '../components/ui/DateRangeSelector';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import { Input, Select } from '../components/ui/Input';
import EmptyState from '../components/ui/EmptyState';
import { LoadingScreen } from '../components/ui/Spinner';

const ICONS = {
  add: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>,
  bulk: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>,
  trash: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>,
  refresh: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>,
};

export default function Attendance() {
  const [records, setRecords] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(todayLocal());
  const [filterDept, setFilterDept] = useState('');
  const [filterEmp, setFilterEmp] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ check_time: '', check_type: '', notes: '', override_reason: '' });
  const [showAdd, setShowAdd] = useState(false);
  const [showBulkMark, setShowBulkMark] = useState(false);
  const [error, setError] = useState('');
  const [deleteDialog, setDeleteDialog] = useState({ open: false, id: null });
  const [bulkDeleteDialog, setBulkDeleteDialog] = useState({ open: false });
  const [deleteReason, setDeleteReason] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportDateFrom, setExportDateFrom] = useState(todayLocal());
  const [exportDateTo, setExportDateTo] = useState(todayLocal());
  const [showSummary, setShowSummary] = useState(true);
  const [dailySummary, setDailySummary] = useState([]);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [expandedEmp, setExpandedEmp] = useState(null);
  const [exportData, setExportData] = useState('both');

  const [addForm, setAddForm] = useState({
    employee_id: '', check_time: '', check_type: 'check_in', notes: '', is_overtime: false,
  });
  const [bulkForm, setBulkForm] = useState({
    employee_ids: [], date: todayLocal(),
    check_in_time: '09:00', check_out_time: '17:00', notes: '', is_overtime: false,
  });
  const [bulkSearch, setBulkSearch] = useState('');
  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [correctionForm, setCorrectionForm] = useState({ status: '', note: '' });
  const [savingCorrection, setSavingCorrection] = useState(false);
  const { isBs, fmtDate, fmtShortDateTime } = useDateSystem();
  const canCorrect = true;

  // Day-status corrections HR can apply to an employee-day. Present-like
  // statuses count the day as present; away-like ones count it as unpaid leave.
  const CORRECTION_OPTIONS = [
    { value: 'present', label: 'Present' },
    { value: 'half_day', label: 'Half Day' },
    { value: 'official_duty', label: 'Official Duty' },
    { value: 'work_from_home', label: 'Work From Home' },
    { value: 'training', label: 'Training' },
    { value: 'business_trip', label: 'Business Trip' },
    { value: 'absent', label: 'Unpaid Leave (Absence)' },
    { value: 'leave', label: 'Leave' },
  ];
  const STATUS_META = {
    present: { label: 'Present', bg: 'bg-emerald-50 border-emerald-200', badge: 'badge-green' },
    late: { label: 'Late', bg: 'bg-amber-50 border-amber-200', badge: 'badge-yellow' },
    partial: { label: 'Partial', bg: 'bg-orange-50 border-orange-200', badge: 'badge-orange' },
    absent: { label: 'Unpaid Leave (Absence)', bg: 'bg-red-50 border-red-200', badge: 'badge-red' },
    leave: { label: 'Leave', bg: 'bg-purple-50 border-purple-200', badge: 'badge-purple' },
    half_day: { label: 'Half Day', bg: 'bg-emerald-50 border-emerald-200', badge: 'badge-green' },
    official_duty: { label: 'Official Duty', bg: 'bg-indigo-50 border-indigo-200', badge: 'badge-purple' },
    work_from_home: { label: 'WFH', bg: 'bg-indigo-50 border-indigo-200', badge: 'badge-purple' },
    training: { label: 'Training', bg: 'bg-indigo-50 border-indigo-200', badge: 'badge-purple' },
    business_trip: { label: 'Business Trip', bg: 'bg-indigo-50 border-indigo-200', badge: 'badge-purple' },
    weekend: { label: 'Weekend', bg: 'bg-slate-50 border-slate-200', badge: 'badge-gray' },
    holiday: { label: 'Holiday (Paid)', bg: 'bg-indigo-50 border-indigo-200', badge: 'badge-purple' },
    not_joined: { label: 'Not Joined', bg: 'bg-gray-50 border-gray-200', badge: 'badge-gray' },
  };

  // Signed minutes → readable suffix ("12m early", "5m late", "on time").
  function addDays(adDate, delta) {
    if (!adDate) return null;
    const [y, m, d] = adDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d + delta);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  async function loadRecords() {
    try {
      setLoading(true);
      const params = {};
      if (date) params.date = date;
      if (filterEmp) params.employee_id = filterEmp;
      if (filterDept) params.department_id = filterDept;
      const res = await api.get('/attendance', { params });
      setRecords(res.data.records);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function loadDailySummary() {
    try {
      setLoadingSummary(true);
      const params = { date };
      if (filterDept) params.department_id = filterDept;
      const res = await api.get('/attendance/summary', { params });
      setDailySummary(res.data.summary || []);
    } catch (err) {
      console.error(err);
      setDailySummary([]);
    } finally {
      setLoadingSummary(false);
    }
  }

  async function loadMeta() {
    try {
      const [empRes, deptRes, settingsRes] = await Promise.all([
        api.get('/employees'),
        api.get('/departments'),
        api.get('/settings').catch(() => ({ data: { settings: {} } })),
      ]);
      setEmployees(empRes.data.employees);
      setDepartments(deptRes.data.departments);
      setSettings(settingsRes.data.settings);
    } catch (err) {
      console.error(err);
    }
  }

  useEffect(() => { loadMeta(); }, []);
  useEffect(() => { loadRecords(); }, [date, filterDept, filterEmp]);
  useEffect(() => { loadDailySummary(); }, [date, filterDept]);
  useEffect(() => {
    if (settings) {
      setBulkForm(prev => ({
        ...prev,
        check_in_time: settings.shift_start || '09:00',
        check_out_time: settings.shift_end || '17:00',
      }));
    }
  }, [settings]);

  function formatTime(dt) {
    if (!dt) return '---';
    if (isBs) return fmtShortDateTime(dt);
    return new Date(dt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function formatDateTimeLocal(dt) {
    if (!dt) return '';
    const d = new Date(dt);
    const offset = d.getTimezoneOffset();
    const local = new Date(d.getTime() - offset * 60000);
    return local.toISOString().slice(0, 16);
  }

  function getRecordStatus(rec) {
    if (rec.check_type !== 'check_in') return null;
    const shiftStart = settings?.shift_start || '09:00';
    const lateThreshold = parseInt(settings?.late_threshold_minutes || '15', 10);
    const checkTime = new Date(rec.check_time);
    const [h, m] = shiftStart.split(':').map(Number);
    const threshold = new Date(checkTime);
    threshold.setHours(h, m + lateThreshold, 0, 0);
    return checkTime > threshold ? 'late' : 'on_time';
  }

  function toggleSelectAll() {
    if (selected.size === records.length) setSelected(new Set());
    else setSelected(new Set(records.map(r => r.id)));
  }

  function toggleSelect(id) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  }

  function toggleBulkEmp(id) {
    const next = new Set(bulkForm.employee_ids);
    if (next.has(id)) next.delete(id); else next.add(id);
    setBulkForm({ ...bulkForm, employee_ids: [...next] });
  }

  const filteredBulkEmployees = employees.filter((emp) => {
    const q = bulkSearch.trim().toLowerCase();
    if (!q) return true;
    return `${emp.employee_id} ${emp.first_name} ${emp.last_name}`.toLowerCase().includes(q);
  });

  function selectAllBulk() {
    const ids = new Set(bulkForm.employee_ids);
    filteredBulkEmployees.forEach(emp => ids.add(emp.id));
    setBulkForm({ ...bulkForm, employee_ids: [...ids] });
  }

  function clearBulk() {
    const ids = new Set(bulkForm.employee_ids);
    filteredBulkEmployees.forEach(emp => ids.delete(emp.id));
    setBulkForm({ ...bulkForm, employee_ids: [...ids] });
  }

  function startEdit(rec) {
    setEditingId(rec.id);
    setEditForm({ check_time: formatDateTimeLocal(rec.check_time), check_type: rec.check_type, notes: rec.notes || '', override_reason: '', is_overtime: !!rec.is_overtime });
  }

  function cancelEdit() {
    setEditingId(null);
    setEditForm({ check_time: '', check_type: '', notes: '', override_reason: '' });
  }

  async function saveEdit(id) {
    if (!editForm.override_reason.trim()) { setError('Override reason is required for audit trail'); return; }
    setError('');
    try {
      await api.put(`/attendance/${id}`, { check_time: editForm.check_time, check_type: editForm.check_type, notes: editForm.notes || undefined, override_reason: editForm.override_reason, is_overtime: !!editForm.is_overtime });
      cancelEdit();
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Update failed'); }
  }

  function handleDelete(id) {
    setDeleteDialog({ open: true, id });
    setDeleteReason('');
  }

  async function confirmDelete() {
    if (!deleteReason.trim()) { setError('Reason is required'); return; }
    try {
      await api.delete(`/attendance/${deleteDialog.id}`, { data: { override_reason: deleteReason } });
      setDeleteDialog({ open: false, id: null });
      setDeleteReason('');
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Delete failed'); }
  }

  function handleBulkDelete() {
    if (selected.size === 0) return;
    setBulkDeleteDialog({ open: true });
    setDeleteReason('');
  }

  async function confirmBulkDelete() {
    if (!deleteReason.trim()) { setError('Reason is required'); return; }
    try {
      await api.post('/attendance/bulk-delete', { ids: [...selected], override_reason: deleteReason });
      setSelected(new Set());
      setBulkDeleteDialog({ open: false });
      setDeleteReason('');
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Bulk delete failed'); }
  }

  async function reloadData() {
    loadRecords();
    if (showSummary) loadDailySummary();
  }

  async function handleAdd(e) {
    e.preventDefault(); setError('');
    try {
      await api.post('/attendance', { employee_id: parseInt(addForm.employee_id, 10), check_time: addForm.check_time, check_type: addForm.check_type, notes: addForm.notes || undefined, is_overtime: addForm.is_overtime });
      setShowAdd(false);
      setAddForm({ employee_id: '', check_time: '', check_type: 'check_in', notes: '', is_overtime: false });
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Add failed'); }
  }

  async function handleBulkMark(e) {
    e.preventDefault(); setError('');
    if (bulkForm.employee_ids.length === 0) { setError('Select at least one employee'); return; }
    try {
      await api.post('/attendance/bulk-mark', { employee_ids: bulkForm.employee_ids, date: bulkForm.date, check_in_time: bulkForm.check_in_time || undefined, check_out_time: bulkForm.check_out_time || undefined, notes: bulkForm.notes || undefined, is_overtime: bulkForm.is_overtime });
      setShowBulkMark(false);
      setBulkForm({ employee_ids: [], date: todayLocal(), check_in_time: '09:00', check_out_time: '17:00', notes: '', is_overtime: false });
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Bulk mark failed'); }
  }

  function openCorrection(emp) {
    setCorrectionTarget(emp);
    setCorrectionForm({ status: emp.day_status_correction || '', note: emp.day_status_note || '' });
  }

  async function saveCorrection(e) {
    e.preventDefault();
    setError('');
    setSavingCorrection(true);
    try {
      await api.put('/attendance/day-status', {
        employee_id: correctionTarget.employee_id,
        date,
        status: correctionForm.status || undefined,
        note: correctionForm.note || undefined,
      });
      setCorrectionTarget(null);
      reloadData();
    } catch (err) { setError(err.response?.data?.error || 'Failed to save day status'); }
    finally { setSavingCorrection(false); }
  }

  async function handleExportAttendance(format) {
    setExporting(true);
    try {
      const params = { format, data: exportData };
      if (exportDateFrom && exportDateTo) {
        params.startDate = exportDateFrom + ' 00:00:00';
        params.endDate = exportDateTo + ' 23:59:59';
      }
      if (filterDept) params.department_id = filterDept;
      if (filterEmp) params.employee_id = filterEmp;
      const res = await api.get('/reports/export-attendance', { params, responseType: 'blob' });
      const blob = new Blob([res.data], { type: format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_${exportDateFrom}_to_${exportDateTo}.${format === 'csv' ? 'csv' : 'xlsx'}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) { console.error('Export failed', err); setError('Export failed'); }
    finally { setExporting(false); }
  }

  const totalCheckIns = records.filter(r => r.check_type === 'check_in').length;
  const totalCheckOuts = records.filter(r => r.check_type === 'check_out').length;
  const uniqueEmployees = new Set(records.map(r => r.employee_id)).size;

  const repairLookup = {};
  let totalRepairs = 0;
  for (const emp of dailySummary) {
    for (const r of (emp.repairs || [])) {
      repairLookup[`${emp.employee_id}|${new Date(r.time).getTime()}`] = r;
      totalRepairs++;
    }
  }

  const tabBtn = (active) => `${active ? 'tab tab-active' : 'tab'}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Records"
        subtitle={fmtDate(date)}
        actions={
          <>
            {selected.size > 0 && (
              <Button variant="danger" size="sm" onClick={handleBulkDelete}>{ICONS.trash} Delete ({selected.size})</Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => { setBulkSearch(''); setShowBulkMark(true); }} className="!text-purple-700 !border-purple-300 !bg-purple-50 hover:!bg-purple-100">{ICONS.bulk} Bulk Mark</Button>
            <Button variant="primary" size="sm" onClick={() => setShowAdd(true)}>{ICONS.add} Add Record</Button>
            <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg p-1">
              <DateRangeSelector
                startDate={exportDateFrom}
                endDate={exportDateTo}
                onStartChange={setExportDateFrom}
                onEndChange={setExportDateTo}
                dayNav={false}
              />
              <div className="w-px h-6 bg-gray-200" />
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] font-medium text-gray-400 uppercase">Data</span>
                <select value={exportData} onChange={(e) => setExportData(e.target.value)}
                  className="text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500">
                  <option value="both">Organized + Raw</option>
                  <option value="organized">Organized</option>
                  <option value="raw">Raw</option>
                </select>
              </label>
              <button onClick={() => handleExportAttendance('xlsx')} disabled={exporting}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded disabled:opacity-50">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                {exporting ? '...' : 'Excel'}
              </button>
              <button onClick={() => handleExportAttendance('csv')} disabled={exporting}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded disabled:opacity-50">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                CSV
              </button>
            </div>
          </>
        }
      />

      {error && (
        <div className="card !p-4 flex items-center gap-3 border-red-200 bg-red-50">
          <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
          <p className="text-red-600 text-sm flex-1">{error}</p>
          <Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Total Records" value={records.length} accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>} />
        <StatCard label="Employees" value={uniqueEmployees} accent="indigo"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
        <StatCard label="Check Ins" value={totalCheckIns} accent="green"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="Check Outs" value={totalCheckOuts} accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l2-2m-2 2l-2-2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex bg-gray-100 rounded-lg p-0.5">
            <button onClick={() => setShowSummary(false)} className={tabBtn(!showSummary)}>Raw Records</button>
            <button onClick={() => setShowSummary(true)} className={tabBtn(showSummary)}>Daily Summary</button>
          </div>
          <p className="text-[11px] text-gray-400 leading-snug max-w-xs">
            {showSummary
              ? 'Organized view — device mistakes like a second check-in where a check-out was intended are auto-fixed, and overtime counts only after office hours.'
              : 'Raw view — every punch exactly as recorded by the device, with auto-fixed and excluded entries flagged.'}
          </p>
          <div className="flex-1" />
          <div className="w-48">
            <label className="label">Date</label>
            <div className="flex items-center rounded-lg border border-gray-200 bg-white overflow-hidden">
              <button type="button" onClick={() => setDate(addDays(date, -1))} title="Previous day" aria-label="Previous day" className="px-2 py-1.5 text-gray-500 hover:bg-gray-100 transition-colors">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
              </button>
              {isBs ? (
                <BsDatePicker value={date ? adToBs(date) : ''} onChange={(bs) => setDate(bsToAd(bs))} className="flex-1" />
              ) : (
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1 px-1.5 py-1.5 text-xs focus:outline-none" />
              )}
              <button type="button" onClick={() => setDate(addDays(date, 1))} title="Next day" aria-label="Next day" className="px-2 py-1.5 text-gray-500 hover:bg-gray-100 border-l border-gray-200 transition-colors">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
              </button>
            </div>
          </div>
          <div className="w-44">
            <label className="label">Department</label>
            <select value={filterDept} onChange={(e) => setFilterDept(e.target.value)} className="select">
              <option value="">All departments</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          {!showSummary && (
            <div className="w-48">
              <label className="label">Employee</label>
              <select value={filterEmp} onChange={(e) => setFilterEmp(e.target.value)} className="select">
                <option value="">All employees</option>
                {employees.map(e => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
              </select>
            </div>
          )}
          <Button variant="secondary" size="sm" className="mt-5" onClick={showSummary ? loadDailySummary : loadRecords}>
            {ICONS.refresh} Refresh
          </Button>
        </div>
      </div>

      <Modal open={showAdd} title="Add Attendance Record" subtitle="Manually create a single attendance entry" onClose={() => setShowAdd(false)} footer={
        <>
          <Button variant="secondary" onClick={() => setShowAdd(false)}>Cancel</Button>
          <Button type="submit" form="addForm">Add Record</Button>
        </>
      }>
        <form id="addForm" onSubmit={handleAdd} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select label="Employee *" required value={addForm.employee_id} onChange={(e) => setAddForm({ ...addForm, employee_id: e.target.value })}>
              <option value="">Select employee</option>
              {employees.map(e => <option key={e.id} value={e.id}>{e.employee_id} – {e.first_name} {e.last_name}</option>)}
            </Select>
            {isBs ? (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="label">Date *</label>
                  <BsDatePicker value={addForm.check_time ? adToBs(addForm.check_time.split('T')[0]) : ''} onChange={(bs) => setAddForm({ ...addForm, check_time: bsToAd(bs) + (addForm.check_time?.split('T')[1] ? 'T' + addForm.check_time.split('T')[1] : '') })} className="w-full" />
                </div>
                <div className="w-32">
                  <Input label="Time *" type="time" required value={addForm.check_time?.split('T')[1] || ''} onChange={(e) => setAddForm({ ...addForm, check_time: (addForm.check_time?.split('T')[0] || todayLocal()) + 'T' + e.target.value })} />
                </div>
              </div>
            ) : (
              <Input label="Date & Time *" type="datetime-local" required value={addForm.check_time} onChange={(e) => setAddForm({ ...addForm, check_time: e.target.value })} />
            )}
            <Select label="Type *" value={addForm.check_type === 'check_out' ? (addForm.is_overtime ? 'ot_out' : 'check_out') : (addForm.is_overtime ? 'ot_in' : 'check_in')} onChange={(e) => { const v = e.target.value; if (v === 'ot_in') setAddForm({ ...addForm, check_type: 'check_in', is_overtime: true }); else if (v === 'ot_out') setAddForm({ ...addForm, check_type: 'check_out', is_overtime: true }); else setAddForm({ ...addForm, check_type: v, is_overtime: false }); }}>
              <option value="check_in">Check In</option>
              <option value="check_out">Check Out</option>
              <option value="ot_in">Overtime In</option>
              <option value="ot_out">Overtime Out</option>
            </Select>
          </div>
          <Input label="Notes" value={addForm.notes} onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })} placeholder="Optional" />
        </form>
      </Modal>

      <Modal open={showBulkMark} title="Bulk Mark Attendance" subtitle="Mark check-in/out for multiple employees at once" onClose={() => setShowBulkMark(false)} footer={
        <>
          <Button variant="secondary" onClick={() => setShowBulkMark(false)}>Cancel</Button>
          <Button variant="success" type="submit" form="bulkForm">Mark Attendance</Button>
        </>
      }>
        <form id="bulkForm" onSubmit={handleBulkMark} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {isBs ? (
              <div>
                <label className="label">Date *</label>
                <BsDatePicker value={bulkForm.date ? adToBs(bulkForm.date) : ''} onChange={(bs) => setBulkForm({ ...bulkForm, date: bsToAd(bs) })} className="w-full" />
              </div>
            ) : (
              <Input label="Date *" type="date" required value={bulkForm.date} onChange={(e) => setBulkForm({ ...bulkForm, date: e.target.value })} />
            )}
            <Input label="Check In Time" type="time" value={bulkForm.check_in_time} onChange={(e) => setBulkForm({ ...bulkForm, check_in_time: e.target.value })} />
            <Input label="Check Out Time" type="time" value={bulkForm.check_out_time} onChange={(e) => setBulkForm({ ...bulkForm, check_out_time: e.target.value })} />
          </div>
          <div>
            <label className="label">Mode</label>
            <div className="flex bg-gray-100 rounded-lg p-0.5">
              <button type="button" onClick={() => setBulkForm({ ...bulkForm, is_overtime: false })} className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${!bulkForm.is_overtime ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>Standard</button>
              <button type="button" onClick={() => setBulkForm({ ...bulkForm, is_overtime: true })} className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${bulkForm.is_overtime ? 'bg-orange-500 text-white shadow-sm' : 'text-gray-500'}`}>Overtime</button>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="label !mb-0">Select Employees *</label>
              <div className="flex items-center gap-2">
                <button type="button" onClick={selectAllBulk} className="text-[11px] font-medium text-blue-600 hover:underline">Select All</button>
                <span className="text-gray-300">|</span>
                <button type="button" onClick={clearBulk} className="text-[11px] font-medium text-gray-500 hover:underline">Clear</button>
              </div>
            </div>
            <input
              type="search"
              value={bulkSearch}
              onChange={(e) => setBulkSearch(e.target.value)}
              placeholder="Search by name or employee ID..."
              className="w-full mb-2 px-3 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto border border-gray-200 rounded-lg p-3">
              {filteredBulkEmployees.map(emp => (
                <label key={emp.id} className="flex items-center gap-2 text-sm hover:bg-gray-50 p-1.5 rounded cursor-pointer min-w-0">
                  <input type="checkbox" checked={bulkForm.employee_ids.includes(emp.id)} onChange={() => toggleBulkEmp(emp.id)} className="shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                  <span className="shrink-0 font-mono text-xs text-gray-500">{emp.employee_id}</span>
                  <span className="flex-1 text-gray-700 truncate min-w-0">{emp.first_name} {emp.last_name}</span>
                </label>
              ))}
              {filteredBulkEmployees.length === 0 && (
                <p className="col-span-full text-xs text-gray-400 py-4 text-center">No employees match your search</p>
              )}
            </div>
            <p className="text-xs text-gray-400 mt-1.5">{bulkForm.employee_ids.length} of {employees.length} employees selected</p>
          </div>
        </form>
      </Modal>

      <Modal open={!!correctionTarget} title={`Correct Day Status`}
        subtitle={correctionTarget ? `${correctionTarget.emp_name} · ${fmtDate(date)}` : ''}
        onClose={() => setCorrectionTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCorrectionTarget(null)}>Cancel</Button>
            <Button type="submit" form="correctionForm" loading={savingCorrection}>Save Correction</Button>
          </>
        }>
        <form id="correctionForm" onSubmit={saveCorrection} className="space-y-4">
          <Select label="Day Status *" value={correctionForm.status} onChange={(e) => setCorrectionForm({ ...correctionForm, status: e.target.value })}>
            <option value="">No correction (auto-detected)</option>
            {CORRECTION_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Input label="Note" value={correctionForm.note} onChange={(e) => setCorrectionForm({ ...correctionForm, note: e.target.value })} placeholder="Optional note for the audit trail" />
          <p className="text-xs text-gray-400">
            Present-like statuses (Present, Half Day, Official Duty, WFH, Training, Business Trip) count the day as present;
            Absent and Leave count it as unpaid leave. Correcting a day re-runs the sandwich policy for this employee.
          </p>
        </form>
      </Modal>

      {showSummary && totalRepairs > 0 && (
        <div className="card !p-3 flex items-center gap-3 border-amber-200 bg-amber-50">
          <svg className="w-5 h-5 text-amber-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          <p className="text-amber-700 text-sm flex-1">
            {totalRepairs} mis-typed device punch{totalRepairs === 1 ? '' : 'es'} auto-fixed in this summary. View <button onClick={() => setShowSummary(false)} className="underline font-semibold">Raw Records</button> to see each original entry and why it was fixed.
          </p>
        </div>
      )}

      {showSummary ? (
        <div className="card overflow-hidden">
          {loadingSummary ? (
            <LoadingScreen message="Loading summary..." />
          ) : dailySummary.length === 0 ? (
            <EmptyState
              icon={<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>}
              title="No summary data"
              message="No summary data for this date" />
          ) : (
            <div className="p-4">
              {dailySummary.map((emp) => {
                const fmt = (dt) => dt ? new Date(dt).toLocaleString('en-US', { hour: '2-digit', minute: '2-digit' }) : '---';
                const fmtFull = (dt) => dt ? new Date(dt).toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '---';

                function parseEvents(csvStr, isOT) {
                  if (!csvStr || typeof csvStr !== 'string') return [];
                  return csvStr.split(',').map(s => s.trim()).filter(Boolean).map(t => ({
                    time: new Date(t),
                    label: isOT ? 'OT Out' : 'Check Out',
                    isOT,
                  }));
                }

                const events = [
                  ...parseEvents(emp.check_ins, false).map(e => ({ ...e, label: 'Check In' })),
                  ...parseEvents(emp.check_outs, false).map(e => ({ ...e, label: 'Check Out' })),
                  ...parseEvents(emp.ot_check_ins, true).map(e => ({ ...e, label: 'OT In' })),
                  ...parseEvents(emp.ot_check_outs, true).map(e => ({ ...e, label: 'OT Out' })),
                ].sort((a, b) => a.time - b.time);

                const isExpanded = expandedEmp === emp.employee_id;
                const meta = STATUS_META[emp.status] || STATUS_META.not_joined;
                const statusColor = { bg: meta.bg, badge: meta.badge };

                const eventBadge = (ev) => ({
                  'Check In': 'bg-emerald-50 text-emerald-600 border-emerald-200',
                  'Check Out': 'bg-blue-50 text-blue-600 border-blue-200',
                  'OT In': 'bg-orange-50 text-orange-600 border-orange-200',
                  'OT Out': 'bg-rose-50 text-rose-600 border-rose-200',
                }[ev.label] || 'bg-gray-50 text-gray-600 border-gray-200');

                const eventIcons = { 'Check In': '\u25B6', 'Check Out': '\u25C0', 'OT In': '\u2B06', 'OT Out': '\u2B07' };

                return (
                  <div key={emp.employee_id} className={`mb-3 rounded-xl border ${statusColor.bg} overflow-hidden transition-shadow hover:shadow-sm`}>
                    <div className="flex flex-wrap items-center gap-3 px-4 py-3 cursor-pointer select-none" onClick={() => setExpandedEmp(isExpanded ? null : emp.employee_id)}>
                      <div className="w-9 h-9 rounded-full bg-white border border-gray-200 flex items-center justify-center text-gray-600 text-sm font-bold shrink-0 shadow-sm">
                        {(emp.emp_name || '?')[0]}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-800 text-sm leading-tight">{emp.emp_name}</p>
                        <p className="text-gray-400 text-[11px] font-mono">{emp.emp_code} &middot; {emp.department_name || '---'}</p>
                      </div>

                      <div className="flex-1 min-w-0 px-2">
                        {events.length === 0 ? (
                          <span className="text-gray-300 text-xs italic">No operations recorded</span>
                        ) : (
                          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                            {events.map((ev, i) => (
                              <div key={i} className="flex items-center gap-1 shrink-0">
                                {i > 0 && <div className="w-4 h-px bg-gray-200" />}
                                <span className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap border ${eventBadge(ev)}`}>
                                  {eventIcons[ev.label]} {fmt(ev.time)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="text-[10px] text-gray-400">Reg</div>
                          <div className="text-xs font-mono text-gray-700">{emp.regular_hours != null ? emp.regular_hours.toFixed(2) + 'h' : '---'}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-orange-400">OT</div>
                          <div className="text-xs font-mono text-orange-600">{emp.ot_hours != null ? emp.ot_hours.toFixed(2) + 'h' : '0.00h'}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-gray-400">Total</div>
                          <div className="text-xs font-mono text-gray-800 font-semibold">{emp.working_hours != null ? emp.working_hours.toFixed(2) + 'h' : '---'}</div>
                        </div>
                        <div className="w-14 text-right">
                          <span className={`badge !text-[10px] ${statusColor.badge}`}>
                            {meta.label}
                          </span>
                        </div>
                        {canCorrect && emp.status !== 'not_joined' && (
                          <button
                            type="button"
                            onClick={(ev) => { ev.stopPropagation(); openCorrection(emp); }}
                            className="shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
                          >
                            {emp.day_status_correction ? 'Edit' : 'Correct'}
                          </button>
                        )}
                        {events.length > 0 && (
                          <svg className={`w-4 h-4 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                          </svg>
                        )}
                      </div>
                    </div>
                    {isExpanded && events.length > 0 && (
                      <div className="bg-gray-50 px-4 py-3 border-t border-gray-100">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-gray-400 uppercase tracking-wider text-[10px]">
                              <th className="text-left py-1 pr-4">#</th>
                              <th className="text-left py-1 pr-4">Operation</th>
                              <th className="text-left py-1 pr-4">Mode</th>
                              <th className="text-left py-1 pr-4">Time</th>
                              <th className="text-left py-1 pr-4">Duration</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200">
                            {(() => {
                              const rows = [];
                              const regSessions = emp.sessions || [];
                              const otSessions = emp.ot_sessions || [];
                              let sessionIdx = 0;
                              let otIdx = 0;
                              for (let i = 0; i < events.length; i++) {
                                const ev = events[i];
                                let dur = '---';
                                if (!ev.isOT && ev.label === 'Check In' && regSessions[sessionIdx]) {
                                  const s = regSessions[sessionIdx];
                                  if (s.out) dur = ((new Date(s.out) - new Date(s.in)) / 3600000).toFixed(2) + 'h';
                                  sessionIdx++;
                                }
                                if (ev.isOT && ev.label === 'OT In' && otSessions[otIdx]) {
                                  const s = otSessions[otIdx];
                                  if (s.out) dur = ((new Date(s.out) - new Date(s.in)) / 3600000).toFixed(2) + 'h';
                                  otIdx++;
                                }
                                rows.push(
                                  <tr key={i} className="hover:bg-white">
                                    <td className="py-1.5 pr-4 text-gray-400">{i + 1}</td>
                                    <td className="py-1.5 pr-4">
                                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                        ev.label === 'Check In' ? 'bg-emerald-100 text-emerald-700' :
                                        ev.label === 'Check Out' ? 'bg-blue-100 text-blue-700' :
                                        ev.label === 'OT In' ? 'bg-orange-100 text-orange-700' :
                                        'bg-red-100 text-red-700'
                                      }`}>{ev.label}</span>
                                    </td>
                                    <td className="py-1.5 pr-4 text-gray-500">{ev.isOT ? 'Overtime' : 'Standard'}</td>
                                    <td className="py-1.5 pr-4 font-mono text-gray-600">{fmtFull(events[i].time)}</td>
                                    <td className="py-1.5 pr-4 font-mono text-gray-600">{dur}</td>
                                  </tr>
                                );
                              }
                              return rows;
                            })()}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="th w-10"><input type="checkbox" checked={selected.size === records.length && records.length > 0} onChange={toggleSelectAll} className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" /></th>
                  <th className="th">Employee</th>
                  <th className="th">Department</th>
                  <th className="th">Mode</th>
                  <th className="th">Type</th>
                  <th className="th">Status</th>
                  <th className="th">Time</th>
                  <th className="th">Source</th>
                  <th className="th">Notes</th>
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="10"><LoadingScreen message="Loading records..." /></td></tr>
                ) : records.length === 0 ? (
                  <tr><td colSpan="10">
                    <EmptyState
                      icon={<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>}
                      title="No attendance records"
                      message="No attendance records for this date" />
                  </td></tr>
                ) : (
                  records.map(rec => {
                    const status = getRecordStatus(rec);
                    return (
                      <tr key={rec.id} className={`tr-hover ${selected.has(rec.id) ? '!bg-blue-50' : ''}`}>
                        {editingId === rec.id ? (
                          <>
                            <td className="td"><input type="checkbox" checked className="rounded" disabled /></td>
                            <td className="td font-medium"><span className="text-gray-400 text-xs mr-1 font-mono">{rec.emp_code}</span>{rec.emp_name}</td>
                            <td className="td text-gray-500 text-xs">{rec.department_name || '—'}</td>
                            <td className="td">
                              <select
                                value={editForm.check_type === 'check_out' ? (editForm.is_overtime ? 'ot_out' : 'check_out') : (editForm.is_overtime ? 'ot_in' : 'check_in')}
                                onChange={(e) => { const v = e.target.value; if (v === 'ot_in') setEditForm({ ...editForm, check_type: 'check_in', is_overtime: true }); else if (v === 'ot_out') setEditForm({ ...editForm, check_type: 'check_out', is_overtime: true }); else setEditForm({ ...editForm, check_type: v, is_overtime: false }); }}
                                className="select !py-1.5 !text-xs !w-32"
                              >
                                <option value="check_in">Check In</option>
                                <option value="check_out">Check Out</option>
                                <option value="ot_in">Overtime In</option>
                                <option value="ot_out">Overtime Out</option>
                              </select>
                            </td>
                            <td className="td"><span className="text-gray-400 text-xs">—</span></td>
                            <td className="td">
                              {isBs ? (
                                <div className="flex items-center gap-1">
                                  <BsDatePicker value={editForm.check_time ? adToBs(editForm.check_time.split('T')[0]) : ''} onChange={(bs) => setEditForm({ ...editForm, check_time: bsToAd(bs) + (editForm.check_time?.split('T')[1] ? 'T' + editForm.check_time.split('T')[1] : '') })} className="!w-28" />
                                  <input type="time" value={editForm.check_time?.split('T')[1] || ''} onChange={(e) => setEditForm({ ...editForm, check_time: (editForm.check_time?.split('T')[0] || todayLocal()) + 'T' + e.target.value })} className="input !py-1.5 !text-xs !w-24" />
                                </div>
                              ) : (
                                <input type="datetime-local" value={editForm.check_time} onChange={(e) => setEditForm({ ...editForm, check_time: e.target.value })} className="input !py-1.5 !text-xs !w-44" />
                              )}
                            </td>
                            <td className="td"><input value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className="input !py-1.5 !text-xs !w-24" placeholder="Notes" /></td>
                            <td className="td"><input value={editForm.override_reason} onChange={(e) => setEditForm({ ...editForm, override_reason: e.target.value })} className="input !py-1.5 !text-xs !w-32 !border-red-300" placeholder="Reason *" required /></td>
                            <td className="td text-right space-x-2">
                              <button onClick={() => saveEdit(rec.id)} className="text-emerald-600 hover:underline text-sm font-medium">Save</button>
                              <button onClick={cancelEdit} className="text-gray-400 hover:underline text-sm">Cancel</button>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="td">
                              <input type="checkbox" checked={selected.has(rec.id)} onChange={() => toggleSelect(rec.id)} className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                            </td>
                            <td className="td">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 text-xs font-bold">{(rec.emp_name || '?')[0]}</div>
                                <div>
                                  <p className="font-medium text-gray-800 text-sm">{rec.emp_name}</p>
                                  <p className="text-gray-400 text-[10px] font-mono">{rec.emp_code}</p>
                                </div>
                              </div>
                            </td>
                            <td className="td text-gray-500 text-xs">{rec.department_name || '—'}</td>
                            <td className="td">
                              <span className={`badge !text-[10px] ${rec.is_overtime ? 'badge-orange' : 'badge-gray'}`}>{rec.is_overtime ? 'OT' : 'Std'}</span>
                            </td>
                            <td className="td">
                              <div className="flex items-center gap-1.5">
                                <span className={`badge !text-[10px] ${rec.check_type === 'check_in' ? (rec.is_overtime ? 'badge-orange' : 'badge-green') : (rec.is_overtime ? 'badge-orange' : 'badge-blue')}`}>
                                  {rec.check_type === 'check_in' ? (rec.is_overtime ? 'Overtime In' : 'Check In') : (rec.is_overtime ? 'Overtime Out' : 'Check Out')}
                                </span>
                                {repairLookup[`${rec.employee_id}|${new Date(rec.check_time).getTime()}`] && (
                                  <span
                                    title={repairLookup[`${rec.employee_id}|${new Date(rec.check_time).getTime()}`].reason}
                                    className={repairLookup[`${rec.employee_id}|${new Date(rec.check_time).getTime()}`].treated === 'excluded' ? 'badge-red !text-[10px] cursor-help' : 'badge-yellow !text-[10px] cursor-help'}
                                  >
                                    {repairLookup[`${rec.employee_id}|${new Date(rec.check_time).getTime()}`].treated === 'excluded' ? 'Not OT' : 'Auto-fixed'}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="td">
                              {status === 'late' ? <span className="badge-yellow !text-[10px]">Late</span> : status === 'on_time' ? <span className="badge-green !text-[10px]">On Time</span> : <span className="text-gray-400 text-xs">—</span>}
                            </td>
                            <td className="td font-mono text-xs text-gray-600">{formatTime(rec.check_time)}</td>
                            <td className="td">
                              <span className={`text-xs font-medium ${rec.source === 'device' ? 'text-purple-600' : rec.source === 'override' ? 'text-orange-600' : 'text-gray-500'}`}>{rec.source}</span>
                            </td>
                            <td className="td text-gray-400 text-xs">{rec.notes || '—'}</td>
                            <td className="td text-right whitespace-nowrap">
                              <button onClick={() => startEdit(rec)} className="text-blue-600 hover:underline text-sm font-medium mr-3">Edit</button>
                              <button onClick={() => handleDelete(rec.id)} className="text-red-500 hover:underline text-sm font-medium">Delete</button>
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog open={deleteDialog.open} title="Delete Attendance Record" message="This action will be logged in the audit trail." confirmLabel="Delete" confirmColor="red"
        onConfirm={confirmDelete} onCancel={() => setDeleteDialog({ open: false, id: null })}
        showInput inputLabel="Reason for deletion" inputValue={deleteReason} onInputChange={setDeleteReason} inputPlaceholder="Required: why is this being deleted?" inputRequired />

      <ConfirmDialog open={bulkDeleteDialog.open} title={`Delete ${selected.size} Records`} message="All selected records will be deleted and logged in the audit trail." confirmLabel={`Delete ${selected.size} Records`} confirmColor="red"
        onConfirm={confirmBulkDelete} onCancel={() => setBulkDeleteDialog({ open: false })}
        showInput inputLabel="Reason for bulk deletion" inputValue={deleteReason} onInputChange={setDeleteReason} inputPlaceholder="Required: reason for bulk delete" inputRequired />
    </div>
  );
}
