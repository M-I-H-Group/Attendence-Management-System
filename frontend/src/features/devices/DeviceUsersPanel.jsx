import { useEffect, useMemo, useState } from 'react';
import api from '../../services/api';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import { LoadingScreen } from '../../components/ui/Spinner';

const STATUS_META = {
  mapped: { label: 'Mapped', variant: 'green' },
  device_only: { label: 'Device only', variant: 'yellow' },
  ams_only: { label: 'AMS only', variant: 'blue' },
  name_mismatch: { label: 'Name mismatch', variant: 'orange' },
};

function statusMeta(status) {
  return STATUS_META[status] || { label: status || 'Unknown', variant: 'gray' };
}

export default function DeviceUsersPanel({ device, onError }) {
  const [result, setResult] = useState({ users: [], summary: null });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  async function loadUsers() {
    if (!device?.id || !device?.is_online) {
      setResult({ users: [], summary: null });
      return;
    }
    setLoading(true);
    try {
      const res = await api.get(`/devices/${device.id}/reconciliation`);
      setResult({ users: res.data.users || [], summary: res.data.summary || null });
    } catch (err) {
      onError?.(err.response?.data?.error || 'Failed to read users from device');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedId(null);
    loadUsers();
    // device id/status are the only automatic refresh triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id, device?.is_online]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (result.users || []).filter((user) => {
      if (status && user.mapping_status !== status) return false;
      if (!query) return true;
      return [
        user.device_user_id,
        user.uid,
        user.name,
        user.mapping?.employee_code,
        user.mapping?.employee_name,
      ].some((value) => String(value ?? '').toLowerCase().includes(query));
    });
  }, [result.users, search, status]);

  const selected = (result.users || []).find((user) => String(user.device_user_id) === String(selectedId)) || null;

  if (!device) return null;

  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="card-title">Device Users</h3>
            {device.is_online ? <Badge variant="green" dot>Live device data</Badge> : <Badge variant="gray">Offline</Badge>}
          </div>
          <p className="card-subtitle">
            {device.name} · {device.ip_address}:{device.port} · physical users compared with AMS mappings
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={loadUsers} loading={loading} disabled={!device.is_online}>
          Refresh from device
        </Button>
      </div>

      {!device.is_online ? (
        <EmptyState title="Connect the device to read users" message="User data is read directly from the biometric terminal and is not inferred from attendance logs." />
      ) : loading && !result.users.length ? (
        <LoadingScreen message="Reading users from biometric device..." />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-4 border-b border-gray-100 bg-gray-50/60">
            {[
              ['Total', result.summary?.total || 0],
              ['Mapped', result.summary?.mapped || 0],
              ['Device only', result.summary?.device_only || 0],
              ['AMS only', result.summary?.ams_only || 0],
              ['Mismatch', result.summary?.name_mismatch || 0],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-gray-200 bg-white px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold">{label}</p>
                <p className="text-lg font-bold text-gray-900">{value}</p>
              </div>
            ))}
          </div>

          <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3">
            <input
              className="input flex-1"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user ID, UID, device name or AMS employee..."
            />
            <select className="select sm:!w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All mapping states</option>
              <option value="mapped">Mapped</option>
              <option value="device_only">Device only</option>
              <option value="ams_only">AMS only</option>
              <option value="name_mismatch">Name mismatch</option>
            </select>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="th">User ID</th>
                  <th className="th">UID</th>
                  <th className="th">Name on Device</th>
                  <th className="th">AMS Employee</th>
                  <th className="th">Privilege</th>
                  <th className="th">Card No.</th>
                  <th className="th">Mapping</th>
                  <th className="th">Sync</th>
                  <th className="th text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={9}><EmptyState title="No device users match the filters" /></td></tr>
                ) : filtered.map((user) => {
                  const meta = statusMeta(user.mapping_status);
                  return (
                    <tr key={`${user.mapping_status}-${user.device_user_id}`} className="tr-hover">
                      <td className="td font-mono font-semibold text-gray-800">{user.device_user_id || '—'}</td>
                      <td className="td font-mono text-gray-500">{user.uid ?? '—'}</td>
                      <td className="td">
                        <p className="font-medium text-gray-800">{user.name || 'Unnamed user'}</p>
                        {user.expected_device_name && <p className="text-[11px] text-amber-600">Expected: {user.expected_device_name}</p>}
                      </td>
                      <td className="td">
                        {user.mapping ? (
                          <div>
                            <p className="font-medium text-gray-700">{user.mapping.employee_name}</p>
                            <p className="text-[11px] font-mono text-gray-400">{user.mapping.employee_code}</p>
                          </div>
                        ) : <span className="text-gray-400">Not linked</span>}
                      </td>
                      <td className="td text-xs text-gray-600">{user.privilege_label || '—'}</td>
                      <td className="td font-mono text-xs text-gray-500">{user.card_no || '—'}</td>
                      <td className="td"><Badge variant={meta.variant}>{meta.label}</Badge></td>
                      <td className="td">
                        {user.mapping?.sync_status ? (
                          <Badge variant={user.mapping.sync_status === 'synced' ? 'green' : user.mapping.sync_status === 'failed' ? 'red' : 'yellow'}>
                            {user.mapping.sync_status}
                          </Badge>
                        ) : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="td text-right">
                        <Button variant="ghost" size="xs" onClick={() => setSelectedId(user.device_user_id)}>View</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selected && (
            <div className="border-t border-gray-100 bg-slate-50 p-5">
              <div className="flex items-start justify-between gap-4 mb-4">
                <div>
                  <p className="text-xs uppercase tracking-wide font-semibold text-gray-400">Selected device user</p>
                  <h4 className="text-lg font-semibold text-gray-900">{selected.name || `User ${selected.device_user_id}`}</h4>
                </div>
                <Button variant="ghost" size="xs" onClick={() => setSelectedId(null)}>Close</Button>
              </div>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div><dt className="text-xs text-gray-400">Device User ID</dt><dd className="font-mono font-semibold mt-1">{selected.device_user_id}</dd></div>
                <div><dt className="text-xs text-gray-400">Internal UID</dt><dd className="font-mono font-semibold mt-1">{selected.uid ?? '—'}</dd></div>
                <div><dt className="text-xs text-gray-400">Privilege</dt><dd className="font-medium mt-1">{selected.privilege_label || '—'}</dd></div>
                <div><dt className="text-xs text-gray-400">Card number</dt><dd className="font-mono font-medium mt-1">{selected.card_no || '—'}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-gray-400">AMS employee</dt><dd className="font-medium mt-1">{selected.mapping ? `${selected.mapping.employee_name} (${selected.mapping.employee_code})` : 'Not linked to AMS'}</dd></div>
                <div><dt className="text-xs text-gray-400">Mapping state</dt><dd className="mt-1"><Badge variant={statusMeta(selected.mapping_status).variant}>{statusMeta(selected.mapping_status).label}</Badge></dd></div>
                <div><dt className="text-xs text-gray-400">Sync state</dt><dd className="font-medium mt-1">{selected.mapping?.sync_status || '—'}</dd></div>
              </dl>
            </div>
          )}
        </>
      )}
    </section>
  );
}
