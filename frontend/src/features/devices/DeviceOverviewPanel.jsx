import { useEffect, useState } from 'react';
import api from '../../services/api';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import { LoadingScreen } from '../../components/ui/Spinner';

function displayValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (value instanceof Date) return value.toLocaleString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function DeviceOverviewPanel({ device, onError }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);

  async function loadInfo() {
    if (!device?.id || !device?.is_online) {
      setInfo(null);
      return;
    }

    setLoading(true);
    try {
      const res = await api.get(`/devices/${device.id}/info`);
      setInfo(res.data.info || null);
    } catch (err) {
      onError?.(err.response?.data?.error || 'Unable to read device information');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInfo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id, device?.is_online]);

  if (!device) return null;

  if (!device.is_online) {
    return (
      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h3 className="card-title">Device overview</h3>
            <p className="card-subtitle">{device.name} · {device.ip_address}:{device.port}</p>
          </div>
          <Badge variant="gray">Offline</Badge>
        </div>
        <EmptyState
          title="Connect the device to read live information"
          message="Connection testing is non-destructive and does not import attendance."
        />
      </section>
    );
  }

  const facts = [
    ['Transport', info?.transport === 'bridge' ? 'Office Bridge' : 'Direct TCP'],
    ['Bridge', info?.transport === 'bridge' ? (info?.bridge?.connected ? 'Connected' : 'Offline') : 'Not required'],
    ['Configured model', device.model],
    ['Device name', info?.device_name],
    ['Firmware', info?.version],
    ['Platform', info?.platform],
    ['Operating system', info?.os],
    ['Vendor', info?.vendor],
    ['MAC address', info?.mac_address],
    ['Attendance records', info?.attendance_size],
  ];

  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="card-title">Device overview</h3>
            <Badge variant="green" dot>Live information</Badge>
          </div>
          <p className="card-subtitle">{device.name} · {device.ip_address}:{device.port}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={loadInfo} loading={loading}>
          Refresh info
        </Button>
      </div>

      {loading && !info ? (
        <LoadingScreen message="Reading device information..." />
      ) : (
        <div className="p-5">
          <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0 border-b border-slate-100 pb-4">
                <dt className="text-xs font-medium text-slate-500">{label}</dt>
                <dd className="mt-1 break-words text-sm font-semibold text-slate-900">
                  {displayValue(value)}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-slate-500">Device clock</p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {info?.device_time ? new Date(info.device_time).toLocaleString() : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Last heartbeat</p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {info?.connection?.lastPingAt ? new Date(info.connection.lastPingAt).toLocaleString() : '—'}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
