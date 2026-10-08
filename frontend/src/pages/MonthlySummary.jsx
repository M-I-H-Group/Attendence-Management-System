import { useEffect, useState } from 'react';
import api from '../services/api';
import { useDateSystem } from '../context/DateSystemContext';
import { daysInBsMonth, bsToAd, adToBs } from '../utils/bikramSambat';
import DateRangeSelector from '../components/ui/DateRangeSelector';
import PageHeader from '../components/ui/PageHeader';
import Button from '../components/ui/Button';
import StatCard from '../components/ui/StatCard';
import { Select } from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { LoadingScreen } from '../components/ui/Spinner';
import { useToast } from '../context/ToastContext';
import AttendanceDetailTable from '../features/reports/AttendanceDetailTable';

const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const pad = (n) => String(n).padStart(2, '0');

export default function MonthlySummary() {
  const { isBs, yearOptions, bsToday, bsMonthNames } = useDateSystem();
  const toast = useToast();
  const [summary, setSummary] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [filterDept, setFilterDept] = useState('');
  const [exportDateFrom, setExportDateFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [exportDateTo, setExportDateTo] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, '0')}`;
  });
  const [exportData, setExportData] = useState('both');
  const [reportView, setReportView] = useState('details');
  const [detailSort, setDetailSort] = useState({ field: 'employee', direction: 'asc' });
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  useEffect(() => {
    api.get('/settings').then(res => setSettings(res.data.settings)).catch(() => {});
  }, []);

  useEffect(() => {
    const now = new Date();
    if (isBs) {
      const parts = bsToday().split('-').map(Number);
      setYear(parts[0]);
      setMonth(parts[1]);
      const days = daysInBsMonth(parts[0], parts[1]);
      setExportDateFrom(bsToAd(`${parts[0]}-${pad(parts[1])}-01`));
      setExportDateTo(bsToAd(`${parts[0]}-${pad(parts[1])}-${pad(days)}`));
    } else {
      setYear(now.getFullYear());
      setMonth(now.getMonth() + 1);
      setExportDateFrom(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`);
      setExportDateTo(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`);
    }
  }, [isBs, bsToday]);

  function monthRangeFrom(y, m) {
    if (isBs) {
      return {
        from: bsToAd(`${y}-${pad(m)}-01`),
        to: bsToAd(`${y}-${pad(m)}-${pad(daysInBsMonth(y, m))}`),
      };
    }
    return {
      from: `${y}-${pad(m)}-01`,
      to: `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`,
    };
  }

  function syncMonthFromDate(adDate) {
    if (!adDate) return;
    if (isBs) {
      const [by, bm] = adToBs(adDate).split('-').map(Number);
      setYear(by);
      setMonth(bm);
    } else {
      const [ay, am] = adDate.split('-').map(Number);
      setYear(ay);
      setMonth(am);
    }
  }

  function handleRangeStart(d) {
    setExportDateFrom(d);
    syncMonthFromDate(d);
  }

  function handleRangeEnd(d) {
    setExportDateTo(d);
  }

  function handleYearChange(e) {
    const y = parseInt(e.target.value, 10);
    setYear(y);
    const { from, to } = monthRangeFrom(y, month);
    setExportDateFrom(from);
    setExportDateTo(to);
  }

  function handleMonthChange(e) {
    const m = parseInt(e.target.value, 10);
    setMonth(m);
    const { from, to } = monthRangeFrom(year, m);
    setExportDateFrom(from);
    setExportDateTo(to);
  }

  async function load() {
    try {
      setLoading(true);
      const params = { startDate: exportDateFrom, endDate: exportDateTo };
      if (filterDept) params.department_id = filterDept;
      const res = await api.get('/reports/monthly-summary', { params });
      setSummary(res.data);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }

  async function loadDepts() {
    try { const res = await api.get('/departments'); setDepartments(res.data.departments); }
    catch (err) { console.error(err); }
  }

  useEffect(() => { loadDepts(); }, []);
  useEffect(() => { load(); }, [exportDateFrom, exportDateTo, filterDept, isBs]);

  async function handleExport(format) {
    setExporting(true);
    try {
      const params = {
        year,
        month,
        format,
        data: exportData,
        view: reportView,
        sort_by: detailSort.field,
        sort_dir: detailSort.direction,
      };
      if (exportDateFrom) params.startDate = exportDateFrom;
      if (exportDateTo) params.endDate = exportDateTo;
      if (filterDept) params.department_id = filterDept;
      const res = await api.get('/reports/export-monthly', { params, responseType: 'blob' });
      const blob = new Blob([res.data], { type: format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportDateFrom && exportDateTo
        ? `attendance_${exportDateFrom}_to_${exportDateTo}.${format === 'csv' ? 'csv' : 'xlsx'}`
        : `monthly_summary_${year}_${month}.${format === 'csv' ? 'csv' : 'xlsx'}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`${format.toUpperCase()} monthly summary downloaded.`);
    } catch (err) {
      console.error('Export failed', err);
      toast.error('Monthly summary export failed. Please try again.');
    }
    finally { setExporting(false); }
  }

  const monthList = isBs ? bsMonthNames : monthNames;
  const subtitleRange = isBs
    ? `${adToBs(exportDateFrom)} to ${adToBs(exportDateTo)}`
    : `${exportDateFrom} to ${exportDateTo}`;

  function rateBadge(rate) {
    if (settings && rate >= parseFloat(settings.attendance_rate_excellent || 90)) return 'green';
    if (settings && rate >= parseFloat(settings.attendance_rate_good || 75)) return 'yellow';
    return 'red';
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Summary"
        subtitle={`${subtitleRange} attendance overview`}
        actions={
          <>
            <DateRangeSelector
              startDate={exportDateFrom}
              endDate={exportDateTo}
              onStartChange={handleRangeStart}
              onEndChange={handleRangeEnd}
            />
            <label className="flex items-center gap-1.5 bg-white border border-gray-200 rounded-lg p-1.5">
              <span className="text-[10px] font-medium text-gray-400 uppercase pl-1">Data</span>
              <select value={exportData} onChange={(e) => setExportData(e.target.value)}
                className="text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500">
                <option value="both">Organized + Raw</option>
                <option value="organized">Organized</option>
                <option value="raw">Raw</option>
              </select>
            </label>
            <div className="relative">
              <Button
                variant="secondary"
                onClick={() => setExportMenuOpen((open) => !open)}
                loading={exporting}
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14a2 2 0 002-2v-4M3 15v4a2 2 0 002 2" /></svg>
                Export
                <span className="text-xs text-slate-400">▾</span>
              </Button>
              {exportMenuOpen && !exporting && (
                <div role="menu" className="absolute right-0 z-30 mt-2 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      handleExport('xlsx');
                    }}
                    className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">X</span>
                    <span>
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        Excel (.xlsx)
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">Recommended</span>
                      </span>
                      <span className="mt-0.5 block text-xs leading-4 text-slate-500">
                        Formatted workbook with the organized report and optional raw punches.
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      handleExport('csv');
                    }}
                    className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">C</span>
                    <span>
                      <span className="text-sm font-semibold text-slate-900">CSV (.csv)</span>
                      <span className="mt-0.5 block text-xs leading-4 text-slate-500">
                        Plain sorted table data for imports and integrations.
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          </>
        }
      />

      <div className="card p-4 flex flex-wrap gap-4 items-end">
        <div className="w-36">
          <Select label="Year" value={year} onChange={handleYearChange}>
            {yearOptions().map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
        </div>
        <div className="w-44">
          <Select label="Month" value={month} onChange={handleMonthChange}>
            {monthList.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
          </Select>
        </div>
        <div className="w-48">
          <Select label="Department" value={filterDept} onChange={(e) => setFilterDept(e.target.value)}>
            <option value="">All</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <StatCard label="Working Days" value={summary.total_working_days} accent="blue"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>} />
          <StatCard label="Total Days" value={summary.days_in_month} accent="gray" sub="In the month"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>} />
          <StatCard label="Holidays" value={summary.holiday_count} accent="purple"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>} />
          <StatCard label="Employees" value={summary.summary.length} accent="green"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
        </div>
      )}

      {summary && summary.sandwich?.enabled && (
        <div className="card !p-4 flex items-center gap-3 bg-amber-50 border-amber-200">
          <svg className="w-5 h-5 text-amber-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
          <p className="text-sm text-amber-800">
            Sandwich policy active — a holiday/weekend block becomes <strong>Sandwich Unpaid</strong> when the
            employee has no attendance (or is corrected as away) on the working days before and after it.
            Uncorrected absences are reported as <strong>Unpaid Leave (Absence)</strong> and both count toward
            <strong> Total Absent</strong>.
            {summary.sandwich.max_block_days > 0 ? (
              <> Blocks longer than <strong>{summary.sandwich.max_block_days} days</strong> are protected and stay paid.</>
            ) : (
              <> Applies to holiday blocks of <strong>any length</strong>, including long festivals.</>
            )}
          </p>
        </div>
      )}

      {summary && summary.raw_punch_log && (() => {
        const n = summary.raw_punch_log.filter(p => p.fixed).length;
        if (!n) return null;
        return (
          <div className="card !p-3 flex items-center gap-3 border-amber-200 bg-amber-50">
            <svg className="w-5 h-5 text-amber-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            <p className="text-amber-700 text-sm flex-1">
              {n} mis-typed device punch{n === 1 ? '' : 'es'} auto-fixed in this period. Open the <button onClick={() => setReportView('raw')} className="underline font-semibold">Raw Punch Log</button> tab to see each original entry and why it was fixed.
            </p>
          </div>
        );
      })()}

      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap bg-gray-100 rounded-lg p-0.5">
          <button onClick={() => setReportView('details')} className={`${reportView === 'details' ? 'tab tab-active' : 'tab'}`}>Attendance Details</button>
          <button onClick={() => setReportView('summary')} className={`${reportView === 'summary' ? 'tab tab-active' : 'tab'}`}>Monthly Summary</button>
          <button onClick={() => setReportView('raw')} className={`${reportView === 'raw' ? 'tab tab-active' : 'tab'}`}>Raw Punch Log</button>
        </div>
        <p className="text-[11px] text-gray-400 leading-snug max-w-xl">
          {reportView === 'raw'
            ? 'Raw view — every stored punch, including the original type and any automatic interpretation.'
            : reportView === 'details'
              ? 'Detailed view — one employee/day per row with punch slots, working hours, status, sorting, and correction actions.'
              : 'Monthly summary — employee totals for attendance, lateness, absence, and working hours.'}
        </p>
      </div>

      {reportView === 'raw' ? (
        <div className="card overflow-hidden">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="th">Date</th>
                  <th className="th">ID</th>
                  <th className="th">Name</th>
                  <th className="th">Department</th>
                  <th className="th">Punch Time</th>
                  <th className="th">Type</th>
                  <th className="th">Fixed</th>
                  <th className="th">Source</th>
                  <th className="th">Device IP</th>
                  <th className="th">Notes</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="10"><LoadingScreen message="Loading punch log..." /></td></tr>
                ) : !summary || summary.raw_punch_log.length === 0 ? (
                  <tr><td colSpan="10">
                    <EmptyState title="No raw punches" message="No device punches were recorded in this period" />
                  </td></tr>
                ) : summary.raw_punch_log.map((p, i) => (
                  <tr key={i} className={`tr-hover ${p.fixed ? '!bg-amber-50' : ''}`}>
                    <td className="td text-gray-500 text-xs font-mono">{p.date}</td>
                    <td className="td text-gray-500 font-mono text-xs">{p.emp_code}</td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 text-xs font-bold">
                          {(p.emp_name || '?')[0]}
                        </div>
                        <span className="font-medium text-gray-800">{p.emp_name}</span>
                      </div>
                    </td>
                    <td className="td text-gray-600 text-xs">{p.department_name || '—'}</td>
                    <td className="td font-mono text-xs text-gray-600">{new Date(p.punch_time).toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}</td>
                    <td className="td">
                      <span className={`badge !text-[10px] ${
                        p.check_type === 'check_in'
                          ? (p.is_overtime ? 'badge-orange' : 'badge-green')
                          : (p.is_overtime ? 'badge-orange' : 'badge-blue')
                      }`}>
                        {p.check_type === 'check_in' ? (p.is_overtime ? 'OT In' : 'Check In') : (p.is_overtime ? 'OT Out' : 'Check Out')}
                      </span>
                    </td>
                    <td className="td">
                      {p.fixed === 'excluded' ? (
                        <span title={p.fixed_reason || ''} className="badge-red !text-[10px] cursor-help">Excluded (not OT)</span>
                      ) : p.fixed ? (
                        <span title={p.fixed_reason || ''} className="badge-yellow !text-[10px] cursor-help">
                          {p.fixed === 'check_in' ? 'Treated as Check In' : 'Treated as Check Out'}
                        </span>
                      ) : (
                        <span className="text-gray-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="td text-xs font-medium text-purple-600">{p.source}</td>
                    <td className="td text-gray-400 text-xs font-mono">{p.device_ip || '—'}</td>
                    <td className="td text-gray-400 text-xs">{p.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : reportView === 'details' ? (
        <AttendanceDetailTable
          summary={summary}
          loading={loading}
          sort={detailSort}
          onSortChange={setDetailSort}
          onRefresh={load}
        />
      ) : (
        <div className="card overflow-hidden">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="th">ID</th>
                <th className="th">Name</th>
                <th className="th">Department</th>
                <th className="th text-center">Present</th>
                <th className="th text-center">Late</th>
                <th className="th text-center">Unpaid (Absence)</th>
                <th className="th text-center">Sandwich</th>
                <th className="th text-center">Total Absent</th>
                <th className="th text-center">Late Hrs</th>
                <th className="th text-center">Owed Hrs</th>
                <th className="th text-center">Regular Hrs</th>
                <th className="th text-center">OT Hrs</th>
                <th className="th text-center">Total Hrs</th>
                <th className="th text-center">Rate</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="14"><LoadingScreen message="Loading monthly summary..." /></td></tr>
              ) : !summary || summary.summary.length === 0 ? (
                <tr><td colSpan="14">
                  <EmptyState title="No data for this period" message="Try a different month or department filter" />
                </td></tr>
              ) : summary.summary.map(row => (
                <tr key={row.employee_id} className="tr-hover">
                  <td className="td text-gray-500 font-mono text-xs">{row.emp_code}</td>
                  <td className="td">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 text-xs font-bold">
                        {(row.emp_name || '?')[0]}
                      </div>
                      <span className="font-medium text-gray-800">{row.emp_name}</span>
                    </div>
                  </td>
                  <td className="td text-gray-600 text-xs">{row.department_name || '—'}</td>
                  <td className="td text-center"><span className="badge-green">{row.days_present}</span></td>
                  <td className="td text-center"><span className="badge-yellow">{row.late_count}</span></td>
                  <td className="td text-center">{row.unpaid_leave_days > 0 ? <span className="badge-red">{row.unpaid_leave_days}</span> : <span className="text-gray-300 text-sm">0</span>}</td>
                  <td className="td text-center">{row.sandwich_unpaid_days > 0 ? <span className="badge-orange">{row.sandwich_unpaid_days}</span> : <span className="text-gray-300 text-sm">0</span>}</td>
                  <td className="td text-center"><span className="badge-red font-semibold">{row.total_absent_days}</span></td>
                  <td className="td text-center text-xs font-mono">{row.late_hours > 0 ? <span className="text-amber-600">{row.late_hours.toFixed(2)}h</span> : <span className="text-gray-300">0.00h</span>}</td>
                  <td className="td text-center text-xs font-mono">{row.owed_hours > 0 ? <span className="badge-red font-semibold">{row.owed_hours.toFixed(2)}h</span> : <span className="text-gray-300 text-sm">0.00h</span>}</td>
                  <td className="td text-center text-xs font-mono text-gray-700">{row.regular_hours != null ? row.regular_hours.toFixed(2) + 'h' : '—'}</td>
                  <td className="td text-center text-xs font-mono font-semibold">{row.ot_hours > 0 ? <span className="text-orange-600">{row.ot_hours.toFixed(2)}h</span> : <span className="text-gray-300">0.00h</span>}</td>
                  <td className="td text-center text-xs font-mono font-semibold text-gray-800">{row.total_hours != null ? row.total_hours.toFixed(2) + 'h' : '—'}</td>
                  <td className="td text-center"><Badge variant={rateBadge(row.attendance_rate)}>{row.attendance_rate}%</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}
