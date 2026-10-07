import { useEffect, useState, useMemo, useRef } from 'react';
import api from '../services/api';
import { useDateSystem } from '../context/DateSystemContext';
import { adToBs, bsToAd } from '../utils/bikramSambat';
import BsDatePicker from '../components/ui/BsDatePicker';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { getSocket } from '../services/socket';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import { Input } from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { LoadingScreen } from '../components/ui/Spinner';
import { useToast } from '../context/ToastContext';
import DeviceUsersPanel from '../features/devices/DeviceUsersPanel';
import DeviceOverviewPanel from '../features/devices/DeviceOverviewPanel';

const SYNC_BADGE = {
  realtime: { variant: 'green', dot: true, label: 'Real-time' },
  polling: { variant: 'blue', dot: false, label: 'Auto-sync' },
  syncing: { variant: 'yellow', dot: true, label: 'Syncing...' },
  connecting: { variant: 'yellow', dot: true, label: 'Connecting...' },
  error: { variant: 'red', dot: false, label: 'Error' },
};

export default function Devices() {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', ip_address: '192.168.1.72', port: '4370', model: 'ZKTeco K40 Pro', location: '' });
  const [activeDevice, setActiveDevice] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [deviceLogs, setDeviceLogs] = useState([]);
  const [logSummary, setLogSummary] = useState(null);
  const [empSummary, setEmpSummary] = useState([]);
  const [syncResult, setSyncResult] = useState(null);
  const [liveFeed, setLiveFeed] = useState([]);
  const [sortField, setSortField] = useState('checkTime');
  const [sortDir, setSortDir] = useState('desc');
  const [filterType, setFilterType] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [activeTab, setActiveTab] = useState('employees');
  const [deviceSection, setDeviceSection] = useState('overview');
  const [connectionTest, setConnectionTest] = useState(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState({ open: false, id: null, name: '' });
  const feedRef = useRef(null);
  const { isBs, fmtDateTime, fmtDateShortDisp } = useDateSystem();
  const toast = useToast();

  async function loadDevices() {
    try {
      const res = await api.get('/devices');
      setDevices(res.data.devices);
      const online = res.data.devices.find((d) => d.is_online || (d.sync_status && d.sync_status.status !== 'disconnected'));
      if (online) setActiveDevice(online);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }

  useEffect(() => { loadDevices(); }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    function onDeviceStatus(data) {
      setDevices(prev => prev.map(d =>
        d.id === data.deviceId
          ? { ...d, is_online: data.status !== 'disconnected' && data.status !== 'offline', sync_status: { status: data.status, lastSyncAt: data.lastSyncAt, lastSyncCount: data.lastSyncCount || 0, lastError: data.error || null } }
          : d
      ));
      if (data.deviceId === activeDevice?.id) {
        setActiveDevice(prev => prev ? { ...prev, is_online: data.status !== 'disconnected' && data.status !== 'offline', sync_status: { status: data.status, lastSyncAt: data.lastSyncAt, lastSyncCount: data.lastSyncCount || 0, lastError: data.error || null } } : prev);
      }
    }

    function onAttendanceNew(data) {
      if (data.deviceInfo) {
        setLiveFeed(prev => {
          const item = {
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            enrollId: data.record.emp_code,
            employeeName: data.record.emp_name,
            checkTime: data.record.check_time,
            checkType: data.record.check_type,
            isOvertime: !!data.record.is_overtime,
            deviceId: data.deviceInfo.id || data.deviceInfo.deviceId || data.deviceId || null,
            deviceName: data.deviceInfo.name,
          };
          return [item, ...prev].slice(0, 100);
        });
      }
    }

    socket.on('device:status', onDeviceStatus);
    socket.on('attendance:new', onAttendanceNew);
    return () => {
      socket.off('device:status', onDeviceStatus);
      socket.off('attendance:new', onAttendanceNew);
    };
  }, [activeDevice?.id]);

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = 0;
  }, [liveFeed]);

  function openCreate() {
    setEditingId(null);
    setForm({ name: '', ip_address: '192.168.1.72', port: '4370', model: 'ZKTeco K40 Pro', location: '' });
    setShowForm(true); setError('');
  }

  function openEdit(d) {
    setEditingId(d.id);
    setForm({ name: d.name, ip_address: d.ip_address, port: String(d.port), model: d.model || '', location: d.location || '' });
    setShowForm(true); setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault(); setError(''); setSaving(true);
    try {
      const payload = { ...form, port: parseInt(form.port, 10) };
      if (editingId) {
        await api.put(`/devices/${editingId}`, payload);
        toast.success('Device updated.');
      } else {
        await api.post('/devices', payload);
        toast.success('Device added.');
      }
      setShowForm(false); loadDevices();
    } catch (err) { setError(err.response?.data?.error || 'Operation failed'); }
    finally { setSaving(false); }
  }


  async function testSavedConnection(device) {
    setTestingConnection(true);
    setConnectionTest({ deviceId: device.id, status: 'testing', message: 'Testing connection...' });
    try {
      const res = await api.post(`/devices/${device.id}/test-connection`);
      const result = res.data?.result || {};
      setConnectionTest({
        deviceId: device.id,
        status: 'success',
        message: result.reused_connection
          ? 'Connected · managed real-time session is healthy'
          : `Reachable · ZKTeco handshake OK${result.latency_ms != null ? ` · ${result.latency_ms} ms` : ''}`,
      });
    } catch (err) {
      setConnectionTest({
        deviceId: device.id,
        status: 'error',
        message: err.response?.data?.error || 'Connection test failed',
      });
    } finally {
      setTestingConnection(false);
    }
  }

  async function testFormConnection() {
    setTestingConnection(true);
    setConnectionTest({ deviceId: 'form', status: 'testing', message: 'Testing connection...' });
    try {
      const existing = editingId ? devices.find((device) => Number(device.id) === Number(editingId)) : null;
      const sameSavedEndpoint = !!(
        existing &&
        existing.is_online &&
        existing.ip_address === form.ip_address &&
        Number(existing.port || 4370) === Number(form.port || 4370)
      );
      const res = sameSavedEndpoint
        ? await api.post(`/devices/${editingId}/test-connection`)
        : await api.post('/devices/test-connection', {
            ip_address: form.ip_address,
            port: Number(form.port || 4370),
          });
      const result = res.data?.result || {};
      setConnectionTest({
        deviceId: 'form',
        status: 'success',
        message: result.reused_connection
          ? 'Connected · managed real-time session is healthy'
          : `Reachable · ZKTeco handshake OK${result.latency_ms != null ? ` · ${result.latency_ms} ms` : ''}`,
      });
    } catch (err) {
      setConnectionTest({
        deviceId: 'form',
        status: 'error',
        message: err.response?.data?.error || 'Connection test failed',
      });
    } finally {
      setTestingConnection(false);
    }
  }

  function handleDelete(id, name) {
    setDeleteDialog({ open: true, id, name });
  }

  async function confirmDelete() {
    try {
      await api.delete(`/devices/${deleteDialog.id}`);
      setDeleteDialog({ open: false, id: null, name: '' });
      toast.success('Device removed from AMS.');
      loadDevices();
    } catch (err) { setError(err.response?.data?.error || 'Delete failed'); }
  }

  async function handleConnect(device) {
    setConnecting(true); setError('');
    try {
      const res = await api.post(`/devices/${device.id}/connect`);
      const updated = { ...device, is_online: true, ...res.data };
      setActiveDevice(updated);
      setDeviceSection('overview');
      toast.success(`${device.name} connected.`);
      loadDevices();
    } catch (err) {
      setError(err.response?.data?.error || 'Connection failed');
    } finally { setConnecting(false); }
  }

  async function handleDisconnect(device) {
    try {
      await api.post(`/devices/${device.id}/disconnect`);
      if (activeDevice?.id === device.id) { setActiveDevice(null); setDeviceLogs([]); setSyncResult(null); setLogSummary(null); setEmpSummary([]); }
      toast.info(`${device.name} disconnected.`);
      loadDevices();
    } catch (err) { setError(err.response?.data?.error || 'Disconnect failed'); }
  }

  async function handlePullLogs(device) {
    setPulling(true); setDeviceLogs([]); setSyncResult(null); setLogSummary(null); setEmpSummary([]);
    try {
      const res = await api.get(`/devices/${device.id}/pull-logs`);
      setDeviceLogs(res.data.records || []);
      setLogSummary(res.data.summary || null);
      setEmpSummary(res.data.employeeSummary || []);
      if (res.data.sync) setSyncResult(res.data.sync);
      const imported = res.data.sync?.imported || 0;
      toast.success(`Pulled ${(res.data.records || []).length} device log${(res.data.records || []).length === 1 ? '' : 's'}${imported ? ` · ${imported} new attendance record${imported === 1 ? '' : 's'} saved` : ''}.`);
    } catch (err) { setError(err.response?.data?.error || 'Failed to pull logs'); }
    finally { setPulling(false); }
  }

  function toggleSort(field) {
    if (sortField === field) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDir('asc'); }
  }

  function sortIcon(field) {
    if (sortField !== field) return '\u2195';
    return sortDir === 'asc' ? '\u2191' : '\u2193';
  }

  const dateRange = useMemo(() => {
    if (!deviceLogs.length) return '';
    const times = deviceLogs.map(l => new Date(l.checkTime).getTime()).filter(t => !isNaN(t));
    if (!times.length) return '';
    const min = new Date(Math.min(...times));
    const max = new Date(Math.max(...times));
    return `${isBs ? fmtDateShortDisp(min) : min.toLocaleDateString()} \u2013 ${isBs ? fmtDateShortDisp(max) : max.toLocaleDateString()}`;
  }, [deviceLogs, isBs, fmtDateShortDisp]);

  const filteredLogs = deviceLogs
    .filter((l) => {
      if (filterType && l.checkType !== filterType) return false;
      if (filterDate) {
        const logDate = l.checkTime ? l.checkTime.split(' ')[0] : '';
        if (logDate !== filterDate) return false;
      }
      if (filterSearch) {
        const s = filterSearch.toLowerCase();
        const matchId = (l.enrollId || '').toLowerCase().includes(s);
        const matchName = (l.employeeName || '').toLowerCase().includes(s);
        if (!matchId && !matchName) return false;
      }
      return true;
    })
    .sort((a, b) => {
      let av, bv;
      if (sortField === 'checkTime') { av = new Date(a.checkTime).getTime(); bv = new Date(b.checkTime).getTime(); }
      else if (sortField === 'employeeName') { av = (a.employeeName || 'zzz').toLowerCase(); bv = (b.employeeName || 'zzz').toLowerCase(); }
      else { av = a[sortField] || ''; bv = b[sortField] || ''; }
      if (av < bv) return sortDir === 'asc' ? -1 : 1;
      if (av > bv) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });

  const tabBtn = (t) => `${activeTab === t ? 'tab tab-active' : 'tab'}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Biometric Devices"
        subtitle="Connect, monitor and sync fingerprint attendance devices"
        actions={
          <>
            {activeDevice && (
        <div className="card p-2 flex flex-wrap items-center gap-2">
          <button className={deviceSection === 'overview' ? 'tab tab-active' : 'tab'} onClick={() => setDeviceSection('overview')}>Overview</button>
          <button className={deviceSection === 'users' ? 'tab tab-active' : 'tab'} onClick={() => setDeviceSection('users')}>Users & Mappings</button>
          <div className="ml-auto px-3 text-xs text-gray-400">
            Managing: <span className="font-semibold text-gray-700">{activeDevice.name}</span>
          </div>
        </div>
      )}

      {deviceSection === 'overview'
        ? <DeviceOverviewPanel device={activeDevice} onError={setError} />
        : <DeviceUsersPanel device={activeDevice} onError={setError} />}

      {activeDevice && liveFeed.length > 0 && (
              <span className="flex items-center gap-2 px-3 py-1.5 bg-purple-50 rounded-full">
                <span className="dot bg-purple-500 animate-pulse" />
                <span className="text-xs font-medium text-purple-700">{liveFeed.length} live scans</span>
              </span>
            )}
            <Button onClick={openCreate}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
              Add Device
            </Button>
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

      <Modal open={showForm} title={editingId ? 'Edit Device' : 'Add New Device'}
        subtitle={editingId ? 'Update device connection settings' : 'Register a new biometric device'}
        onClose={() => setShowForm(false)} width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button variant="secondary" onClick={testFormConnection} loading={testingConnection}>Test Connection</Button>
            <Button type="submit" form="deviceForm" loading={saving}>{editingId ? 'Update' : 'Create'}</Button>
          </>
        }>
        <form id="deviceForm" onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Name *" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Front Door" />
            <Input label="IP Address *" required value={form.ip_address} onChange={(e) => setForm({ ...form, ip_address: e.target.value })} className="font-mono" />
            <Input label="Port" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} className="font-mono" />
            <Input label="Model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </div>
          {connectionTest?.deviceId === 'form' && (
            <div className={`rounded-xl border px-3 py-2 text-xs ${connectionTest.status === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : connectionTest.status === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-200 bg-blue-50 text-blue-700'}`}>
              {connectionTest.message}
            </div>
          )}
          <Input label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Main Entrance" />
        </form>
      </Modal>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {loading ? (
          <div className="col-span-full"><LoadingScreen message="Loading devices..." /></div>
        ) : devices.length === 0 ? (
          <div className="col-span-full">
            <EmptyState
              icon={<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" /></svg>}
              title="No devices configured"
              message="Click Add Device to get started" />
          </div>
        ) : devices.map((d) => {
          const syncBadge = d.sync_status && d.sync_status.status !== 'disconnected' ? SYNC_BADGE[d.sync_status.status] : null;
          return (
          <div key={d.id} className={`card p-5 transition-all duration-200 ${activeDevice?.id === d.id ? 'border-emerald-300 ring-2 ring-emerald-100' : 'hover:border-gray-300'}`}>
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${d.is_online ? 'bg-emerald-50' : 'bg-gray-100'}`}>
                  <svg className={`w-5 h-5 ${d.is_online ? 'text-emerald-600' : 'text-gray-400'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" /></svg>
                </div>
                <div>
                  <h4 className="font-semibold text-gray-800">{d.name}</h4>
                  <p className="text-xs text-gray-400 font-mono">{d.ip_address}:{d.port}</p>
                </div>
              </div>
              {d.is_online ? <Badge variant="green" dot>Online</Badge> : <Badge variant="gray">Offline</Badge>}
            </div>
            <p className="text-xs text-gray-500 mb-2">{d.model}{d.location ? ` \u2022 ${d.location}` : ''}</p>
            {syncBadge && (
              <div className="flex items-center gap-2 mb-2">
                <Badge variant={syncBadge.variant} dot={syncBadge.dot}>{syncBadge.label}</Badge>
                {d.sync_status.lastSyncAt && (
                  <span className="text-[10px] text-gray-400">{new Date(d.sync_status.lastSyncAt).toLocaleTimeString()}</span>
                )}
              </div>
            )}
            {d.sync_status?.lastError && (
              <p className="text-[10px] text-red-400 mb-2 truncate" title={d.sync_status.lastError}>Error: {d.sync_status.lastError}</p>
            )}
            {connectionTest?.deviceId === d.id && (
              <p className={`text-[11px] mb-2 ${connectionTest.status === 'success' ? 'text-emerald-600' : connectionTest.status === 'error' ? 'text-red-500' : 'text-blue-600'}`}>
                {connectionTest.message}
              </p>
            )}
            {d.last_sync_at && !d.sync_status && <p className="text-xs text-gray-400 mb-3">Last sync: {isBs ? fmtDateTime(d.last_sync_at) : new Date(d.last_sync_at).toLocaleString()}</p>}
            <div className="flex gap-2 flex-wrap">
              {!d.is_online ? (
                <Button variant="success" size="sm" onClick={() => handleConnect(d)} loading={connecting}>
                  Connect
                </Button>
              ) : (
                <>
                  <Button variant="secondary" size="sm" className="!bg-indigo-600 !text-white !border-transparent hover:!bg-indigo-700"
                    onClick={() => handlePullLogs(d)} loading={pulling}>
                    Pull Logs
                  </Button>
                  {deviceLogs.length > 0 && (
                    <Button variant="success" size="sm" onClick={() => handlePullLogs(d)} loading={pulling}>
                      Re-sync
                    </Button>
                  )}
                  <Button variant="danger" size="sm" onClick={() => handleDisconnect(d)}>
                    Disconnect
                  </Button>
                </>
              )}
              <Button variant="secondary" size="sm" onClick={() => testSavedConnection(d)} loading={testingConnection && connectionTest?.deviceId === d.id}>Test</Button>
              <Button variant="ghost" size="sm" onClick={() => { setActiveDevice(d); setDeviceSection('users'); }}>Manage Users</Button>
              <Button variant="ghost" size="sm" onClick={() => openEdit(d)}>Edit</Button>
              <Button variant="ghost" size="sm" className="!text-red-600 hover:!bg-red-50" onClick={() => handleDelete(d.id, d.name)}>Delete</Button>
            </div>
          </div>
          );
        })}
      </div>

      {activeDevice && liveFeed.length > 0 && (
        <div className="card overflow-hidden">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <span className="dot bg-purple-500 animate-pulse" />
              <h3 className="card-title">Live Scan Feed</h3>
            </div>
            <span className="badge-purple animate-pulse">{liveFeed.length} recent</span>
          </div>
          <div ref={feedRef} className="max-h-60 overflow-y-auto">
            <table className="table">
              <thead>
                <tr>
                  <th className="th">Employee</th>
                  <th className="th">Type</th>
                  <th className="th">Time</th>
                  <th className="th">Device</th>
                </tr>
              </thead>
              <tbody>
                {liveFeed.map((item) => (
                  <tr key={item.id} className="tr-hover">
                    <td className="td">
                      <span className="font-medium text-gray-800 text-xs">{item.employeeName}</span>
                      <span className="text-gray-400 text-[10px] ml-2 font-mono">{item.enrollId}</span>
                    </td>
                    <td className="td">
                      <Badge variant={item.checkType === 'check_in' ? (item.isOvertime ? 'orange' : 'green') : (item.isOvertime ? 'orange' : 'blue')}>
                        {item.checkType === 'check_in' ? (item.isOvertime ? 'Overtime In' : 'Check In') : (item.isOvertime ? 'Overtime Out' : 'Check Out')}
                      </Badge>
                    </td>
                    <td className="td text-gray-600 font-mono text-[11px]">{new Date(item.checkTime).toLocaleTimeString()}</td>
                    <td className="td text-[10px] text-gray-400">{item.deviceName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {deviceLogs.length > 0 && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <StatCard label="Total Records" value={logSummary?.totalRecords || deviceLogs.length} accent="blue"
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>} />
            <StatCard label="Employees" value={logSummary?.totalEmployees || empSummary.length} accent="indigo"
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
            <StatCard label="Check-ins" value={logSummary?.totalCheckIns || deviceLogs.filter(l => l.checkType === 'check_in').length} accent="green"
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" /></svg>} />
            <StatCard label="Check-outs" value={logSummary?.totalCheckOuts || deviceLogs.filter(l => l.checkType === 'check_out').length} accent="amber"
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H3m5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>} />
            <StatCard label="Date Range" value={dateRange || '—'} accent="purple"
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>} />
            <StatCard label="Synced" value={syncResult ? `${syncResult.imported} OK` : 'Not yet'} accent={syncResult ? 'green' : 'gray'}
              icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>} />
          </div>

          {syncResult && (
            <div className="card !p-4 flex items-center gap-3 bg-emerald-50 border-emerald-200">
              <svg className="w-5 h-5 text-emerald-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              <p className="text-emerald-700 text-sm font-medium">
                Auto-synced: {syncResult.imported} new records saved to database.
                {syncResult.skipped > 0 ? ` ${syncResult.skipped} already existed.` : ''}
                {syncResult.unmatched > 0 ? ` ${syncResult.unmatched} records had no matching employee.` : ''}
              </p>
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex bg-gray-100 rounded-lg p-0.5 m-4 mb-0 w-fit">
              <button onClick={() => setActiveTab('employees')} className={tabBtn('employees')}>
                Employee Summary ({empSummary.length})
              </button>
              <button onClick={() => setActiveTab('details')} className={tabBtn('details')}>
                Detailed Logs ({filteredLogs.length})
              </button>
            </div>

            {activeTab === 'employees' && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="th">#</th>
                      <th className="th">Enroll ID</th>
                      <th className="th">Employee Name</th>
                      <th className="th text-center">Total</th>
                      <th className="th text-center">Check-ins</th>
                      <th className="th text-center">Check-outs</th>
                      <th className="th text-center">Active Days</th>
                      <th className="th">First Seen</th>
                      <th className="th">Last Seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {empSummary.map((e, i) => (
                      <tr key={e.enrollId} className="tr-hover">
                        <td className="td text-gray-400 text-xs">{i + 1}</td>
                        <td className="td font-mono text-xs font-semibold text-gray-700">{e.enrollId}</td>
                        <td className="td">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 text-xs font-bold">
                              {(e.employeeName || '?')[0].toUpperCase()}
                            </div>
                            <div>
                              <p className="font-medium text-gray-800 text-sm">{e.employeeName || 'Unknown'}</p>
                              {e.employeeCode && <p className="text-xs text-gray-400">{e.employeeCode}</p>}
                            </div>
                          </div>
                        </td>
                        <td className="td text-center"><span className="badge-blue">{e.total}</span></td>
                        <td className="td text-center"><span className="badge-green">{e.checkIns}</span></td>
                        <td className="td text-center"><span className="badge-orange">{e.checkOuts}</span></td>
                        <td className="td text-center"><span className="badge-purple">{e.uniqueDays}</span></td>
                        <td className="td text-gray-600 text-xs">{isBs ? fmtDateShortDisp(e.firstDate) : (e.firstDate || '—')}</td>
                        <td className="td text-gray-600 text-xs">{isBs ? fmtDateShortDisp(e.lastDate) : (e.lastDate || '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'details' && (
              <div>
                <div className="px-5 py-3 border-b border-gray-100 flex items-center gap-3 flex-wrap bg-gray-50">
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                    <input type="text" value={filterSearch} onChange={(e) => setFilterSearch(e.target.value)} placeholder="Search by ID or name..." className="input !py-1.5 !pl-9 !text-xs" />
                  </div>
                  {isBs ? (
                    <BsDatePicker value={filterDate ? adToBs(filterDate) : ''} onChange={(bs) => setFilterDate(bsToAd(bs))} className="!w-32" placeholder="All dates" />
                  ) : (
                    <input type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} className="input !py-1.5 !w-auto !text-xs" />
                  )}
                  <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="select !py-1.5 !w-auto !text-xs">
                    <option value="">All Types</option>
                    <option value="check_in">Check In</option>
                    <option value="check_out">Check Out</option>
                  </select>
                  {(filterSearch || filterDate || filterType) && (
                    <button onClick={() => { setFilterSearch(''); setFilterDate(''); setFilterType(''); }} className="text-xs text-red-500 hover:text-red-700 font-medium">Clear</button>
                  )}
                </div>
                <div className="overflow-x-auto max-h-[32rem] overflow-y-auto">
                  <table className="table">
                    <thead className="bg-gray-50 sticky top-0 z-10">
                      <tr>
                        <th onClick={() => toggleSort('enrollId')} className="th cursor-pointer hover:bg-gray-100 select-none">
                          ID {sortIcon('enrollId')}
                        </th>
                        <th onClick={() => toggleSort('employeeName')} className="th cursor-pointer hover:bg-gray-100 select-none">
                          Name {sortIcon('employeeName')}
                        </th>
                        <th onClick={() => toggleSort('checkTime')} className="th cursor-pointer hover:bg-gray-100 select-none">
                          Date & Time {sortIcon('checkTime')}
                        </th>
                        <th onClick={() => toggleSort('checkType')} className="th cursor-pointer hover:bg-gray-100 select-none">
                          Type {sortIcon('checkType')}
                        </th>
                        <th className="th">Verify</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredLogs.length === 0 ? (
                        <tr><td colSpan={5}><EmptyState title="No records match filters" /></td></tr>
                      ) : filteredLogs.map((log, i) => (
                        <tr key={i} className="tr-hover">
                          <td className="td font-mono text-xs font-semibold text-gray-700">{log.enrollId}</td>
                          <td className="td text-sm text-gray-700">{log.employeeName || <span className="text-gray-400 italic">Unknown</span>}</td>
                          <td className="td text-gray-600 text-xs whitespace-nowrap">
                            {isBs ? fmtDateTime(log.checkTime) : (log.checkTimeFormatted || new Date(log.checkTime).toLocaleString())}
                          </td>
                          <td className="td">
                            <Badge variant={log.checkType === 'check_in' ? 'green' : 'blue'}>{log.typeLabel || log.checkType}</Badge>
                          </td>
                          <td className="td text-gray-500 text-xs">{log.verifyMode}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog open={deleteDialog.open} title={`Delete Device "${deleteDialog.name}"`} message="This action cannot be undone. The device configuration will be permanently removed." confirmLabel="Delete Device" confirmColor="red"
        onConfirm={confirmDelete} onCancel={() => setDeleteDialog({ open: false, id: null, name: '' })} />
    </div>
  );
}
