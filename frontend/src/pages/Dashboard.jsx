import { useEffect, useState, useRef, useCallback } from 'react';
import api from '../services/api';
import { useDateSystem } from '../context/DateSystemContext';
import { getSocket } from '../services/socket';
import { todayLocal, toDateStrLocal } from '../utils/date';
import { adToBs, bsToAd } from '../utils/bikramSambat';
import BsDatePicker from '../components/ui/BsDatePicker';
import StatCard from '../components/ui/StatCard';
import Button from '../components/ui/Button';
import { LoadingScreen } from '../components/ui/Spinner';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, BarChart, Bar, Legend,
} from 'recharts';

const PIE_COLORS = { present: '#10b981', absent: '#ef4444', partial: '#f59e0b' };

function lastNDays(n) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (n - 1 - i));
    return toDateStrLocal(d);
  });
}

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [summary, setSummary] = useState([]);
  const [recentRecords, setRecentRecords] = useState([]);
  const [trend, setTrend] = useState([]);
  const [dayInfo, setDayInfo] = useState({ is_weekend: false, is_holiday: false });
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(todayLocal());
  const [deviceInfo, setDeviceInfo] = useState({ status: 'offline', lastSyncAt: null, lastSyncCount: 0, deviceName: null });
  const [settings, setSettings] = useState(null);
  const [liveFeed, setLiveFeed] = useState([]);
  const { isBs, fmtDate, fmtDateShort } = useDateSystem();
  const feedRef = useRef(null);

  const loadDashboardData = useCallback(async () => {
    try {
      const [statsRes, summaryRes, recordsRes, settingsRes, trendRes, devicesRes] = await Promise.allSettled([
        api.get('/attendance/stats', { params: { date } }),
        api.get('/attendance/summary', { params: { date } }),
        api.get('/attendance', { params: { date } }),
        api.get('/settings'),
        Promise.all(lastNDays(7).map((d) => api.get('/attendance/stats', { params: { date: d } }))),
        api.get('/devices'),
      ]);

      [
        ['attendance stats', statsRes],
        ['attendance summary', summaryRes],
        ['attendance records', recordsRes],
        ['settings', settingsRes],
        ['attendance trend', trendRes],
        ['device status', devicesRes],
      ].forEach(([resource, result]) => {
        if (result.status === 'rejected') {
          console.error(`[Dashboard] Failed to load ${resource}:`, result.reason);
        }
      });

      if (statsRes.status === 'fulfilled') setStats(statsRes.value.data);
      if (summaryRes.status === 'fulfilled') {
        setSummary(summaryRes.value.data.summary || []);
        setDayInfo({
          is_weekend: !!summaryRes.value.data.is_weekend,
          is_holiday: !!summaryRes.value.data.is_holiday,
        });
      }
      if (recordsRes.status === 'fulfilled') setRecentRecords(recordsRes.value.data.records || []);
      if (settingsRes.status === 'fulfilled') setSettings(settingsRes.value.data.settings);

      if (trendRes.status === 'fulfilled') {
        const days = lastNDays(7);
        setTrend(days.map((d, i) => {
          const s = trendRes.value[i]?.data || {};
          return {
            day: new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
            date: d,
            Present: s.presentCount || 0,
            Absent: (s.is_weekend || s.is_holiday) ? 0 : (s.absentCount || 0),
          };
        }));
      }

      if (devicesRes.status === 'fulfilled') {
        const devices = devicesRes.value.data.devices || [];
        const device = devices.find((item) => item.is_online) || devices[0];
        setDeviceInfo(device ? {
          status: device.sync_status?.status && device.sync_status.status !== 'inactive'
            ? device.sync_status.status
            : device.connection_status || (device.is_online ? 'connected' : 'offline'),
          lastSyncAt: device.sync_status?.lastSyncAt || device.last_sync_at || null,
          lastSyncCount: device.sync_status?.lastSyncCount || 0,
          deviceName: device.name,
        } : { status: 'offline', lastSyncAt: null, lastSyncCount: 0, deviceName: null });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    function onAttendanceNew(data) {
      const { record } = data;
      if (!record) return;

      const recDate = record.check_time ? toDateStrLocal(new Date(record.check_time)) : null;
      if (recDate === date) {
        setRecentRecords(prev => {
          const exists = prev.some(r => r.id === record.id);
          if (exists) return prev;
          return [record, ...prev].slice(0, 100);
        });
      }

      setLiveFeed(prev => {
        const item = {
          id: record.id + '-' + Date.now(),
          emp_name: record.emp_name,
          emp_code: record.emp_code,
          check_type: record.check_type,
          check_time: record.check_time,
          source: record.source,
          device_name: data.deviceInfo?.name || null,
        };
        return [item, ...prev].slice(0, 50);
      });

      if (recDate === date) loadDashboardData();
    }

    function onDeviceStatus(data) {
      setDeviceInfo({
        status: data.status,
        lastSyncAt: data.lastSyncAt,
        lastSyncCount: data.lastSyncCount || 0,
        deviceName: data.deviceName,
      });
      if (data.status === 'offline' || data.status === 'disconnected') {
        setTimeout(() => loadDashboardData(), 1000);
      }
    }

    socket.on('attendance:new', onAttendanceNew);
    socket.on('device:status', onDeviceStatus);

    return () => {
      socket.off('attendance:new', onAttendanceNew);
      socket.off('device:status', onDeviceStatus);
    };
  }, [date, loadDashboardData]);

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = 0;
  }, [liveFeed]);

  function formatTime(dt) {
    if (!dt) return '---';
    return new Date(dt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  function formatDateTime(dt) {
    if (!dt) return '---';
    return new Date(dt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  }

  function statusBadge() {
    const s = deviceInfo.status;
    if (s === 'realtime' || s === 'connected') return { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', label: 'Device Connected' };
    if (s === 'syncing' || s === 'polling') return { color: 'bg-blue-50 text-blue-700 border-blue-200', dot: 'bg-blue-500 animate-pulse', label: s === 'syncing' ? 'Syncing...' : 'Watching...' };
    if (s === 'connecting') return { color: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500 animate-pulse', label: 'Connecting...' };
    if (s === 'error') return { color: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500', label: 'Device Error' };
    return { color: 'bg-gray-100 text-gray-500 border-gray-200', dot: 'bg-gray-400', label: 'Device Offline' };
  }

  if (loading) return <LoadingScreen message="Loading dashboard..." />;

  const badge = statusBadge();
  const isNonWorking = dayInfo.is_weekend || dayInfo.is_holiday;
  const presentList = summary.filter(s => ['present', 'partial', 'half_day'].includes(s.status));
  const absentList = summary.filter(s => s.status === 'absent');
  const partialList = summary.filter(s => s.status === 'partial' || s.status === 'half_day');
  const presentCount = stats?.presentCount ?? 0;
  const totalEmployees = stats?.totalEmployees ?? 0;
  const absentCount = stats?.absentCount ?? absentList.length;
  const lateCount = stats?.lateCount ?? 0;
  const onTimeCount = stats?.onTimeCount ?? 0;
  const attendanceRate = totalEmployees > 0 ? Math.round((presentCount / totalEmployees) * 100) : 0;
  const checkedInNow = presentList.filter(s => s.first_check_in && !s.last_check_out).length;

  const pieData = [
    { name: 'Present', value: presentList.filter(s => s.status === 'present').length, color: PIE_COLORS.present },
    { name: 'Partial', value: partialList.length, color: PIE_COLORS.partial },
    { name: 'Absent', value: absentList.length, color: PIE_COLORS.absent },
  ].filter(d => d.value > 0);

  const barData = [
    { name: 'Present', value: presentCount, color: '#10b981' },
    { name: 'Late', value: lateCount, color: '#f59e0b' },
    { name: 'Absent', value: absentCount, color: '#ef4444' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="page-title">{settings?.company_name || 'Dashboard'}</h2>
          <p className="page-subtitle">
            {fmtDate(date)}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border ${badge.color}`}>
            <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
            {badge.label}
            {deviceInfo.deviceName && <span className="opacity-60 font-normal">({deviceInfo.deviceName})</span>}
          </span>
          {deviceInfo.lastSyncAt && (
            <span className="text-xs text-gray-400 hidden sm:inline">Last sync: {formatDateTime(deviceInfo.lastSyncAt)}</span>
          )}
          {isBs ? (
            <BsDatePicker value={date ? adToBs(date) : ''} onChange={(bs) => setDate(bsToAd(bs))} className="!w-auto" />
          ) : (
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="input !w-auto" />
          )}
          <Button variant="secondary" size="sm" onClick={loadDashboardData} title="Refresh">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh
          </Button>
        </div>
      </div>

      {settings && (
        <div className="card !rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-100 p-4 flex flex-wrap items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center shadow-sm">
            <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="flex-1 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div><span className="text-gray-500">Shift:</span><span className="ml-1.5 font-semibold text-gray-800">{settings.shift_start} – {settings.shift_end}</span></div>
            <div className="w-px h-4 bg-blue-200 hidden sm:block" />
            <div><span className="text-gray-500">Late after:</span><span className="ml-1.5 font-semibold text-gray-800">{settings.late_threshold_minutes} min</span></div>
            <div className="w-px h-4 bg-blue-200 hidden sm:block" />
            <div><span className="text-gray-500">Full day:</span><span className="ml-1.5 font-semibold text-gray-800">{settings.working_hours_full_day || 8}h</span></div>
          </div>
          <div className="text-right">
            {isNonWorking ? (
              <>
                <p className="text-2xl font-bold text-purple-600">{dayInfo.is_holiday ? 'Holiday' : 'Weekend'}</p>
                <p className="text-[10px] text-gray-500 uppercase tracking-wide">No attendance expected</p>
              </>
            ) : (
              <>
                <p className="text-2xl font-bold text-blue-600">{attendanceRate}%</p>
                <p className="text-[10px] text-gray-500 uppercase tracking-wide">Attendance rate</p>
              </>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <StatCard label="Total Staff" value={totalEmployees}
          accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
        <StatCard label="Present" value={presentCount} accent="green"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="Absent" value={absentCount} accent="red"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l2-2m-2 2l-2-2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="Late" value={lateCount} accent="amber"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="On Time" value={onTimeCount} accent="indigo"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>} />
        <StatCard label="Checked In Now" value={checkedInNow} accent={checkedInNow > 0 ? 'green' : 'blue'}
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" /></svg>} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="card sm:col-span-2">
            <div className="card-header">
              <div>
                <h3 className="card-title">Attendance Trend</h3>
                <p className="card-subtitle">Present vs absent over the last 7 days (weekends/holidays excluded from absent)</p>
              </div>
              <div className="flex gap-3 text-xs text-gray-500">
                <span className="flex items-center gap-1.5"><span className="dot bg-emerald-500" />Present</span>
                <span className="flex items-center gap-1.5"><span className="dot bg-red-400" />Absent</span>
              </div>
            </div>
            <div className="p-4 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                  <defs>
                    <linearGradient id="gPresent" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gAbsent" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f87171" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#f87171" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12, fill: '#94a3b8' }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} labelFormatter={(_, p) => { const d = p?.[0]?.payload?.date; return d ? fmtDateShort(d) : ''; }} />
                  <Area type="monotone" dataKey="Present" stroke="#10b981" strokeWidth={2} fill="url(#gPresent)" />
                  <Area type="monotone" dataKey="Absent" stroke="#f87171" strokeWidth={2} fill="url(#gAbsent)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <p className="px-4 pb-3 text-[10px] text-gray-400">Weekends and holidays show no absent count.</p>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Today's Status</h3>
                <p className="card-subtitle">Present, partial and absent split</p>
              </div>
            </div>
            <div className="p-4 h-56 flex items-center justify-center">
              {pieData.length === 0 ? (
                <p className="text-sm text-gray-400">{isNonWorking ? 'No attendance expected today' : 'No data for today yet'}</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={3} strokeWidth={0}>
                      {pieData.map(entry => <Cell key={entry.name} fill={entry.color} />)}
                    </Pie>
                    <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Daily Comparison</h3>
                <p className="card-subtitle">Present, late and absent counts</p>
              </div>
            </div>
            <div className="p-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12, fill: '#94a3b8' }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 }} cursor={{ fill: '#f8fafc' }} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={56}>
                    {barData.map(entry => <Cell key={entry.name} fill={entry.color} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="card overflow-hidden">
            <div className="card-header">
              <div className="flex items-center gap-2">
                <span className="dot bg-purple-500 animate-pulse" />
                <h3 className="card-title">Live Activity Feed</h3>
              </div>
              {liveFeed.length > 0 && <span className="badge-purple animate-pulse">LIVE</span>}
            </div>
            <div ref={feedRef} className="max-h-[26rem] overflow-y-auto">
              {liveFeed.length === 0 ? (
                <div className="empty">Waiting for live scans…</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {liveFeed.map((item) => (
                    <div key={item.id} className="px-5 py-3 hover:bg-blue-50/40 transition-colors">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${item.check_type === 'check_in' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}>
                          {(item.emp_name || '?')[0]}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-800 truncate">{item.emp_name}</p>
                          <p className="text-[10px] text-gray-400">{item.emp_code}</p>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <span className={`badge ${item.check_type === 'check_in' ? 'badge-green' : 'badge-blue'} !text-[10px]`}>
                            {item.check_type === 'check_in' ? 'In' : 'Out'}
                          </span>
                          <p className="text-[10px] text-gray-400 mt-0.5">{formatTime(item.check_time)}</p>
                        </div>
                      </div>
                      {item.device_name && <p className="text-[10px] text-gray-300 mt-1 ml-11">{item.device_name}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {recentRecords.length > 0 && (
            <div className="card overflow-hidden">
              <div className="card-header">
                <h3 className="card-title">Today's Records ({recentRecords.length})</h3>
              </div>
              <div className="max-h-64 overflow-y-auto">
                <table className="table">
                  <thead>
                    <tr><th className="th">Employee</th><th className="th">Type</th><th className="th">Time</th></tr>
                  </thead>
                  <tbody>
                    {recentRecords.slice(0, 12).map((rec) => (
                      <tr key={rec.id} className="tr-hover">
                        <td className="td">
                          <span className="text-gray-400 text-xs mr-2 font-mono">{rec.emp_code}</span>
                          <span className="font-medium text-gray-800 text-sm">{rec.emp_name}</span>
                        </td>
                        <td className="td">
                          <span className={`badge ${rec.check_type === 'check_in' ? 'badge-green' : 'badge-blue'} !text-[10px]`}>
                            {rec.check_type === 'check_in' ? (rec.is_overtime ? 'Overtime In' : 'Check In') : (rec.is_overtime ? 'Overtime Out' : 'Check Out')}
                          </span>
                        </td>
                        <td className="td font-mono text-xs text-gray-600">{formatTime(rec.check_time)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card overflow-hidden">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <span className="dot bg-emerald-500" />
              <h3 className="card-title">Present Today ({presentList.length})</h3>
            </div>
            {partialList.length > 0 && <span className="badge-yellow">{partialList.length} partial</span>}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {presentList.length === 0 ? (
              <div className="empty">No one present yet</div>
            ) : (
              <table className="table">
                <thead>
                  <tr><th className="th">Employee</th><th className="th">Dept</th><th className="th">In</th><th className="th">Out</th><th className="th">Hours</th><th className="th">OT</th><th className="th">Status</th></tr>
                </thead>
                <tbody>
                  {presentList.map((s) => (
                    <tr key={s.employee_id} className="tr-hover">
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 text-xs font-bold">{(s.emp_name || '?')[0]}</div>
                          <div>
                            <p className="font-medium text-gray-800 text-sm">{s.emp_name}</p>
                            <p className="text-gray-400 text-[11px]">{s.emp_code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="td text-gray-500 text-xs">{s.department_name || '—'}</td>
                      <td className="td font-mono text-xs text-emerald-600">{formatTime(s.first_check_in)}</td>
                      <td className="td font-mono text-xs text-blue-600">{s.last_check_out ? formatTime(s.last_check_out) : <span className="text-gray-300">—</span>}</td>
                      <td className={`td text-xs font-medium ${s.working_hours >= parseFloat(settings?.working_hours_full_day ?? 8) ? 'text-emerald-600' : s.working_hours >= parseFloat(settings?.working_hours_half_day ?? 4) ? 'text-amber-600' : s.working_hours ? 'text-red-500' : ''}`}>
                        {s.working_hours ? `${s.working_hours}h` : '—'}
                      </td>
                      <td className="td font-mono text-xs font-semibold">{s.ot_hours > 0 ? <span className="text-orange-600">{s.ot_hours.toFixed(2)}h</span> : <span className="text-gray-300">—</span>}</td>
                      <td className="td">
                        {s.is_late ? <span className="badge-yellow !text-[10px]">Late</span> : s.status === 'partial' ? <span className="badge-orange !text-[10px]">Partial</span> : <span className="badge-green !text-[10px]">On Time</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="card overflow-hidden">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <span className={`dot ${isNonWorking ? 'bg-purple-500' : 'bg-red-500'}`} />
              <h3 className="card-title">Absent Today ({absentList.length})</h3>
            </div>
            {isNonWorking && <span className="badge-purple">{dayInfo.is_holiday ? 'Holiday' : 'Weekend'}</span>}
          </div>
          <div className={`max-h-72 overflow-y-auto ${isNonWorking ? 'opacity-60' : ''}`}>
            {absentList.length === 0 ? (
              isNonWorking ? (
                <div className="empty">{dayInfo.is_holiday ? 'Holiday' : 'Weekend'} — no attendance required</div>
              ) : (
                <div className="empty">{totalEmployees === 0 ? 'No employee data available' : 'Everyone is present'}</div>
              )
            ) : (
              <table className="table">
                <thead>
                  <tr><th className="th">Employee</th><th className="th">Dept</th><th className="th">Designation</th></tr>
                </thead>
                <tbody>
                  {absentList.map((s) => (
                    <tr key={s.employee_id} className="tr-hover">
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-red-100 flex items-center justify-center text-red-600 text-xs font-bold">{(s.emp_name || '?')[0]}</div>
                          <div>
                            <p className="font-medium text-gray-800 text-sm">{s.emp_name}</p>
                            <p className="text-gray-400 text-[11px]">{s.emp_code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="td text-gray-500 text-xs">{s.department_name || '—'}</td>
                      <td className="td text-gray-400 text-xs">{s.designation || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
