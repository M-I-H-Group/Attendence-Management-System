import { useEffect, useState, useRef } from 'react';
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
import DeviceUsersPanel from '../features/devices/DeviceUsersPanel';
import DeviceOverviewPanel from '../features/devices/DeviceOverviewPanel';
import Alert from '../components/ui/Alert';
import Card from '../components/ui/Card';
import Toolbar from '../components/ui/Toolbar';
import { useToast } from '../context/ToastContext';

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
        message: `Reachable · ZKTeco handshake OK${result.latency_ms != null ? ` · ${result.latency_ms} ms` : ''}`,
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
      const res = await api.post('/devices/test-connection', {
        ip_address: form.ip_address,
        port: Number(form.port || 4370),
      });
      const result = res.data?.result || {};
      setConnectionTest({
        deviceId: 'form',
        status: 'success',
        message: `Reachable · ZKTeco handshake OK${result.latency_ms != null ? ` · ${result.latency_ms} ms` : ''}`,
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
      selectDevice(updated, 'overview');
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

  function selectDevice(device, section = 'overview') {
    if (activeDevice?.id !== device.id) {
      setDeviceLogs([]);
      setLogSummary(null);
      setEmpSummary([]);
      setSyncResult(null);
      setFilterType('');
      setFilterDate('');
      setFilterSearch('');
      setActiveTab('employees');
    }
    setActiveDevice(device);
    setDeviceSection(section);
  }

  function toggleSort(field) {
    if (sortField === field) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDir('asc'); }
  }

  function sortIcon(field) {
    if (sortField !== field) return '\u2195';
    return sortDir === 'asc' ? '\u2191' : '\u2193';
  }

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

  const onlineCount = devices.filter((device) => device.is_online).length;
  const offlineCount = devices.length - onlineCount;
  const activeLiveFeed = activeDevice
    ? liveFeed.filter((item) =>
        item.deviceId != null
          ? Number(item.deviceId) === Number(activeDevice.id)
          : item.deviceName === activeDevice.name
      )
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Devices"
        subtitle="Connect biometric terminals, manage physical users, and review synchronization activity."
        actions={
          <Button onClick={openCreate}>
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Add device
          </Button>
        }
      />

      {error && (
        <Alert
          variant="danger"
          title="Device action failed"
          actions={<Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>}
        >
          {error}
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Configured devices" value={devices.length} accent="blue" />
        <StatCard label="Online" value={onlineCount} accent="green" />
        <StatCard label="Offline" value={offlineCount} accent={offlineCount > 0 ? 'amber' : 'gray'} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card
          title="Device list"
          subtitle={loading ? 'Loading configured devices…' : 'Choose a device to manage.'}
          bodyClassName="p-0"
        >
          {loading ? (
            <LoadingScreen message="Loading devices..." />
          ) : devices.length === 0 ? (
            <EmptyState
              title="No devices configured"
              message="Add the first biometric device, test connectivity, then connect it."
              action={<Button size="sm" onClick={openCreate}>Add device</Button>}
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {devices.map((device) => {
                const syncBadge =
                  device.sync_status && device.sync_status.status !== 'disconnected'
                    ? SYNC_BADGE[device.sync_status.status]
                    : null;
                const selected = activeDevice?.id === device.id;

                return (
                  <div
                    key={device.id}
                    className={`p-4 ${selected ? 'bg-blue-50/60' : 'bg-white'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => selectDevice(device)}
                            className="truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-700"
                          >
                            {device.name}
                          </button>
                          {device.is_online
                            ? <Badge variant="green" dot>Online</Badge>
                            : <Badge variant="gray">Offline</Badge>}
                        </div>
                        <p className="mt-1 font-mono text-xs text-slate-500">
                          {device.ip_address}:{device.port}
                        </p>
                        <p className="mt-1 truncate text-xs text-slate-500">
                          {device.model || 'Unknown model'}
                          {device.location ? ` · ${device.location}` : ''}
                        </p>
                      </div>
                    </div>

                    {syncBadge && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Badge variant={syncBadge.variant} dot={syncBadge.dot}>
                          {syncBadge.label}
                        </Badge>
                        {device.sync_status.lastSyncAt && (
                          <span className="text-[11px] text-slate-400">
                            {new Date(device.sync_status.lastSyncAt).toLocaleTimeString()}
                          </span>
                        )}
                      </div>
                    )}

                    {device.sync_status?.lastError && (
                      <p className="mt-2 truncate text-[11px] text-red-600" title={device.sync_status.lastError}>
                        {device.sync_status.lastError}
                      </p>
                    )}

                    {connectionTest?.deviceId === device.id && (
                      <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${connectionTest.status === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : connectionTest.status === 'error'
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-blue-200 bg-blue-50 text-blue-700'}`}>
                        {connectionTest.message}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Button variant={selected ? 'primary' : 'secondary'} size="xs" onClick={() => selectDevice(device)}>
                        Manage
                      </Button>

                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => testSavedConnection(device)}
                        loading={testingConnection && connectionTest?.deviceId === device.id}
                      >
                        Test
                      </Button>

                      {!device.is_online ? (
                        <Button variant="success" size="xs" onClick={() => handleConnect(device)} loading={connecting}>
                          Connect
                        </Button>
                      ) : (
                        <Button variant="ghost" size="xs" onClick={() => handleDisconnect(device)}>
                          Disconnect
                        </Button>
                      )}

                      <Button variant="ghost" size="xs" onClick={() => openEdit(device)}>Edit</Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                        onClick={() => handleDelete(device.id, device.name)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <div className="min-w-0 space-y-4">
          {!activeDevice ? (
            <Card>
              <EmptyState
                title="Select a device"
                message="Choose a configured biometric device to view live information, manage users, or inspect activity."
              />
            </Card>
          ) : (
            <>
              <Card bodyClassName="p-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-base font-semibold text-slate-950">{activeDevice.name}</h3>
                      {activeDevice.is_online
                        ? <Badge variant="green" dot>Connected</Badge>
                        : <Badge variant="gray">Offline</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeDevice.ip_address}:{activeDevice.port}
                      {activeDevice.location ? ` · ${activeDevice.location}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!activeDevice.is_online ? (
                      <Button
                        variant="success"
                        size="sm"
                        onClick={() => handleConnect(activeDevice)}
                        loading={connecting}
                      >
                        Connect
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handlePullLogs(activeDevice)}
                          loading={pulling}
                        >
                          Pull & sync logs
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => handleDisconnect(activeDevice)}>
                          Disconnect
                        </Button>
                      </>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => testSavedConnection(activeDevice)}
                      loading={testingConnection && connectionTest?.deviceId === activeDevice.id}
                    >
                      Test connection
                    </Button>
                  </div>
                </div>
              </Card>

              <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
                {[
                  ['overview', 'Overview'],
                  ['users', 'Users & mappings'],
                  ['activity', 'Activity'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDeviceSection(key)}
                    aria-pressed={deviceSection === key}
                    className={deviceSection === key ? 'tab tab-active' : 'tab'}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {connectionTest?.deviceId === activeDevice.id && (
                <Alert
                  variant={connectionTest.status === 'success'
                    ? 'success'
                    : connectionTest.status === 'error'
                      ? 'danger'
                      : 'info'}
                  title="Connection test"
                >
                  {connectionTest.message}
                </Alert>
              )}

              {deviceSection === 'overview' && (
                <DeviceOverviewPanel device={activeDevice} onError={setError} />
              )}

              {deviceSection === 'users' && (
                <DeviceUsersPanel device={activeDevice} onError={setError} />
              )}

              {deviceSection === 'activity' && (
                <div className="space-y-6">
                  <Card
                    title="Live scan feed"
                    subtitle={`Attendance scans received from ${activeDevice.name} while this page is open.`}
                    actions={activeLiveFeed.length > 0 ? <Badge variant="purple">{activeLiveFeed.length} recent</Badge> : null}
                    bodyClassName="p-0"
                  >
                    {activeLiveFeed.length === 0 ? (
                      <EmptyState
                        title="No live scans yet"
                        message="New biometric scans will appear here in real time."
                      />
                    ) : (
                      <div ref={feedRef} className="table-wrap max-h-72 overflow-y-auto">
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
                            {activeLiveFeed.map((item) => (
                              <tr key={item.id} className="tr-hover">
                                <td className="td">
                                  <p className="text-sm font-medium text-slate-900">{item.employeeName}</p>
                                  <p className="font-mono text-xs text-slate-500">{item.enrollId}</p>
                                </td>
                                <td className="td">
                                  <Badge variant={item.isOvertime ? 'orange' : item.checkType === 'check_in' ? 'green' : 'blue'}>
                                    {item.checkType === 'check_in'
                                      ? (item.isOvertime ? 'Overtime in' : 'Check in')
                                      : (item.isOvertime ? 'Overtime out' : 'Check out')}
                                  </Badge>
                                </td>
                                <td className="td font-mono text-xs text-slate-600">
                                  {new Date(item.checkTime).toLocaleTimeString()}
                                </td>
                                <td className="td text-xs text-slate-500">{item.deviceName || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>

                  <Card
                    title="Pulled device logs"
                    subtitle={deviceLogs.length > 0
                      ? `${deviceLogs.length} record${deviceLogs.length === 1 ? '' : 's'} loaded from the selected device.`
                      : 'Use Pull & sync logs to read attendance directly from this device.'}
                    actions={
                      activeDevice.is_online ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handlePullLogs(activeDevice)}
                          loading={pulling}
                        >
                          {deviceLogs.length > 0 ? 'Refresh logs' : 'Pull logs'}
                        </Button>
                      ) : null
                    }
                    bodyClassName={deviceLogs.length > 0 ? 'p-0' : 'p-5'}
                  >
                    {deviceLogs.length === 0 ? (
                      <EmptyState
                        title="No pulled logs loaded"
                        message="Reading logs is explicit. Nothing is fetched from the physical device until you request it."
                      />
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-3 border-b border-slate-100 p-4 sm:grid-cols-4">
                          <StatCard label="Records" value={logSummary?.totalRecords || deviceLogs.length} accent="blue" />
                          <StatCard label="Employees" value={logSummary?.totalEmployees || empSummary.length} accent="indigo" />
                          <StatCard
                            label="Check-ins"
                            value={logSummary?.totalCheckIns || deviceLogs.filter((log) => log.checkType === 'check_in').length}
                            accent="green"
                          />
                          <StatCard
                            label="Check-outs"
                            value={logSummary?.totalCheckOuts || deviceLogs.filter((log) => log.checkType === 'check_out').length}
                            accent="amber"
                          />
                        </div>

                        {syncResult && (
                          <div className="border-b border-slate-100 p-4">
                            <Alert variant={syncResult.unmatched > 0 ? 'warning' : 'success'} title="Attendance sync complete">
                              {syncResult.imported} new record{syncResult.imported === 1 ? '' : 's'} saved.
                              {syncResult.skipped > 0 ? ` ${syncResult.skipped} duplicate record${syncResult.skipped === 1 ? '' : 's'} skipped.` : ''}
                              {syncResult.unmatched > 0 ? ` ${syncResult.unmatched} record${syncResult.unmatched === 1 ? '' : 's'} could not be matched to an employee.` : ''}
                            </Alert>
                          </div>
                        )}

                        <div className="border-b border-slate-100 p-4">
                          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
                            <button type="button" onClick={() => setActiveTab('employees')} className={tabBtn('employees')}>
                              Employee summary ({empSummary.length})
                            </button>
                            <button type="button" onClick={() => setActiveTab('details')} className={tabBtn('details')}>
                              Detailed logs ({filteredLogs.length})
                            </button>
                          </div>
                        </div>

                        {activeTab === 'employees' && (
                          <div className="table-wrap">
                            <table className="table">
                              <thead>
                                <tr>
                                  <th className="th">#</th>
                                  <th className="th">Enroll ID</th>
                                  <th className="th">Employee</th>
                                  <th className="th text-center">Total</th>
                                  <th className="th text-center">Check-ins</th>
                                  <th className="th text-center">Check-outs</th>
                                  <th className="th text-center">Active days</th>
                                  <th className="th">First seen</th>
                                  <th className="th">Last seen</th>
                                </tr>
                              </thead>
                              <tbody>
                                {empSummary.map((employee, index) => (
                                  <tr key={employee.enrollId} className="tr-hover">
                                    <td className="td text-xs text-slate-400">{index + 1}</td>
                                    <td className="td font-mono text-xs font-semibold text-slate-700">{employee.enrollId}</td>
                                    <td className="td">
                                      <p className="text-sm font-medium text-slate-900">{employee.employeeName || 'Unknown'}</p>
                                      {employee.employeeCode && <p className="text-xs text-slate-500">{employee.employeeCode}</p>}
                                    </td>
                                    <td className="td text-center"><Badge variant="blue">{employee.total}</Badge></td>
                                    <td className="td text-center"><Badge variant="green">{employee.checkIns}</Badge></td>
                                    <td className="td text-center"><Badge variant="orange">{employee.checkOuts}</Badge></td>
                                    <td className="td text-center"><Badge variant="purple">{employee.uniqueDays}</Badge></td>
                                    <td className="td text-xs text-slate-600">
                                      {isBs ? fmtDateShortDisp(employee.firstDate) : (employee.firstDate || '—')}
                                    </td>
                                    <td className="td text-xs text-slate-600">
                                      {isBs ? fmtDateShortDisp(employee.lastDate) : (employee.lastDate || '—')}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {activeTab === 'details' && (
                          <div>
                            <Toolbar
                              className="!rounded-none !border-x-0 !border-t-0 !shadow-none"
                              trailing={
                                (filterSearch || filterDate || filterType) ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setFilterSearch('');
                                      setFilterDate('');
                                      setFilterType('');
                                    }}
                                  >
                                    Clear filters
                                  </Button>
                                ) : null
                              }
                            >
                              <input
                                type="search"
                                value={filterSearch}
                                onChange={(event) => setFilterSearch(event.target.value)}
                                placeholder="Search employee ID or name"
                                className="input sm:max-w-xs"
                              />
                              {isBs ? (
                                <BsDatePicker
                                  value={filterDate ? adToBs(filterDate) : ''}
                                  onChange={(bs) => setFilterDate(bsToAd(bs))}
                                  className="!w-36"
                                  placeholder="All dates"
                                />
                              ) : (
                                <input
                                  type="date"
                                  value={filterDate}
                                  onChange={(event) => setFilterDate(event.target.value)}
                                  className="input !w-auto"
                                  aria-label="Filter log date"
                                />
                              )}
                              <select
                                value={filterType}
                                onChange={(event) => setFilterType(event.target.value)}
                                className="select sm:!w-40"
                                aria-label="Filter punch type"
                              >
                                <option value="">All types</option>
                                <option value="check_in">Check in</option>
                                <option value="check_out">Check out</option>
                              </select>
                            </Toolbar>

                            <div className="table-wrap max-h-[32rem] overflow-y-auto">
                              <table className="table">
                                <thead className="sticky top-0 z-10 bg-slate-50">
                                  <tr>
                                    <th onClick={() => toggleSort('enrollId')} className="th cursor-pointer select-none">
                                      ID {sortIcon('enrollId')}
                                    </th>
                                    <th onClick={() => toggleSort('employeeName')} className="th cursor-pointer select-none">
                                      Name {sortIcon('employeeName')}
                                    </th>
                                    <th onClick={() => toggleSort('checkTime')} className="th cursor-pointer select-none">
                                      Date & time {sortIcon('checkTime')}
                                    </th>
                                    <th onClick={() => toggleSort('checkType')} className="th cursor-pointer select-none">
                                      Type {sortIcon('checkType')}
                                    </th>
                                    <th className="th">Verify</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {filteredLogs.length === 0 ? (
                                    <tr>
                                      <td colSpan={5}><EmptyState title="No records match the current filters" /></td>
                                    </tr>
                                  ) : filteredLogs.map((log, index) => (
                                    <tr key={index} className="tr-hover">
                                      <td className="td font-mono text-xs font-semibold text-slate-700">{log.enrollId}</td>
                                      <td className="td text-sm text-slate-700">
                                        {log.employeeName || <span className="italic text-slate-400">Unknown</span>}
                                      </td>
                                      <td className="td whitespace-nowrap text-xs text-slate-600">
                                        {isBs ? fmtDateTime(log.checkTime) : (log.checkTimeFormatted || new Date(log.checkTime).toLocaleString())}
                                      </td>
                                      <td className="td">
                                        <Badge variant={log.checkType === 'check_in' ? 'green' : 'blue'}>
                                          {log.typeLabel || log.checkType}
                                        </Badge>
                                      </td>
                                      <td className="td text-xs text-slate-500">{log.verifyMode}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </Card>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        open={showForm}
        title={editingId ? 'Edit device' : 'Add device'}
        subtitle={editingId
          ? 'Update the saved device connection details.'
          : 'Register a biometric terminal. Test the IP and port before saving when possible.'}
        onClose={() => setShowForm(false)}
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button variant="secondary" onClick={testFormConnection} loading={testingConnection}>Test connection</Button>
            <Button type="submit" form="deviceForm" loading={saving}>
              {editingId ? 'Save changes' : 'Add device'}
            </Button>
          </>
        }
      >
        <form id="deviceForm" onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <Alert variant="danger" title="Unable to save device">
              {error}
            </Alert>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Device name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Front Door" />
            <Input label="IP address" required value={form.ip_address} onChange={(event) => setForm({ ...form, ip_address: event.target.value })} className="font-mono" />
            <Input label="Port" type="number" min="1" max="65535" value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })} className="font-mono" />
            <Input label="Model" value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} />
          </div>

          {connectionTest?.deviceId === 'form' && (
            <Alert
              variant={connectionTest.status === 'success'
                ? 'success'
                : connectionTest.status === 'error'
                  ? 'danger'
                  : 'info'}
              title="Connection test"
            >
              {connectionTest.message}
            </Alert>
          )}

          <Input label="Location" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} placeholder="Main Entrance" />

          <p className="text-xs leading-5 text-slate-500">
            Direct mode requires the AMS backend computer to reach this terminal on the same Wi-Fi/router or reachable local network. Do not expose the biometric device port publicly.
          </p>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteDialog.open}
        title={`Delete device "${deleteDialog.name}"`}
        message="This removes the saved AMS device configuration. It does not erase physical device users or attendance history already stored in AMS."
        confirmLabel="Delete device"
        confirmColor="red"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteDialog({ open: false, id: null, name: '' })}
      />
    </div>
  );
}
