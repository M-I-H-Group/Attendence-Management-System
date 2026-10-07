import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../services/api';
import { getSocket } from '../../services/socket';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import Modal from '../../components/ui/Modal';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import { Input, Select } from '../../components/ui/Input';
import { LoadingScreen } from '../../components/ui/Spinner';
import Toolbar from '../../components/ui/Toolbar';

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
  const realtimeRefreshTimer = useRef(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [createForm, setCreateForm] = useState({ device_user_id: '', name: '', privilege: '0', card_no: '' });
  const [showEdit, setShowEdit] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState('');
  const [editOriginalId, setEditOriginalId] = useState('');
  const [editForm, setEditForm] = useState({ device_user_id: '', name: '', privilege: '0', card_no: '' });
  const [deleteUserDialog, setDeleteUserDialog] = useState({ open: false, user: null });
  const [deletingUser, setDeletingUser] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkEmployeeId, setLinkEmployeeId] = useState('');
  const [unmappedEmployees, setUnmappedEmployees] = useState([]);
  const [showImport, setShowImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importForm, setImportForm] = useState({ employee_id: '', first_name: '', last_name: '' });
  const [reconcileError, setReconcileError] = useState('');
  const [unlinkDialog, setUnlinkDialog] = useState({ open: false, user: null });
  const [reconciling, setReconciling] = useState(false);
  const loadSequence = useRef(0);

  async function loadUsers() {
    const sequence = ++loadSequence.current;
    if (!device?.id || !device?.is_online) {
      setResult({ users: [], summary: null });
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await api.get(`/devices/${device.id}/reconciliation`);
      if (sequence !== loadSequence.current) return;
      setResult({ users: res.data.users || [], summary: res.data.summary || null });
    } catch (err) {
      if (sequence !== loadSequence.current) return;
      onError?.(err.response?.data?.error || 'Failed to read users from device');
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }





  async function openLinkUser(user) {
    setSelectedId(user.device_user_id);
    setReconcileError('');
    setLinkEmployeeId('');
    setShowLink(true);
    try {
      const res = await api.get(`/devices/${device.id}/unmapped-employees`);
      setUnmappedEmployees(res.data.employees || []);
    } catch (err) {
      setReconcileError(err.response?.data?.error || 'Failed to load available AMS employees');
    }
  }

  async function linkUser(e) {
    e.preventDefault();
    if (!selected || !linkEmployeeId) return;
    setLinking(true);
    setReconcileError('');
    try {
      await api.post(
        `/devices/${device.id}/users/${encodeURIComponent(selected.device_user_id)}/link`,
        { employee_id: Number(linkEmployeeId) }
      );
      setShowLink(false);
      await loadUsers();
    } catch (err) {
      setReconcileError(err.response?.data?.error || 'Failed to link device user');
    } finally {
      setLinking(false);
    }
  }

  function openImportUser(user) {
    const parts = String(user?.name || '').trim().split(/\s+/).filter(Boolean);
    const first = parts.shift() || 'Device';
    setSelectedId(user.device_user_id);
    setImportForm({ employee_id: '', first_name: first, last_name: parts.join(' ') || 'User' });
    setReconcileError('');
    setShowImport(true);
  }

  async function importUser(e) {
    e.preventDefault();
    if (!selected) return;
    setImporting(true);
    setReconcileError('');
    try {
      await api.post(
        `/devices/${device.id}/users/${encodeURIComponent(selected.device_user_id)}/import`,
        importForm
      );
      setShowImport(false);
      await loadUsers();
    } catch (err) {
      setReconcileError(err.response?.data?.error || 'Failed to import device user');
    } finally {
      setImporting(false);
    }
  }

  async function confirmUnlinkUser() {
    const user = unlinkDialog.user;
    if (!user) return;
    setReconciling(true);
    try {
      await api.delete(`/devices/${device.id}/users/${encodeURIComponent(user.device_user_id)}/link`);
      setUnlinkDialog({ open: false, user: null });
      await loadUsers();
    } catch (err) {
      onError?.(err.response?.data?.error || 'Failed to unlink user');
    } finally {
      setReconciling(false);
    }
  }

  async function pushMappedUser(user) {
    const employeeId = user?.mapping?.employee_id;
    if (!employeeId) return;
    setReconciling(true);
    try {
      const res = await api.post(`/devices/${device.id}/sync-employee/${employeeId}`);
      if (res.data?.success === false) throw new Error(res.data.error || 'Device sync failed');
      await loadUsers();
    } catch (err) {
      onError?.(err.response?.data?.error || err.message || 'Failed to push AMS employee to device');
    } finally {
      setReconciling(false);
    }
  }

  function askDeleteUser(user) {
    if (!user || user.mapping_status === 'ams_only') return;
    setDeleteUserDialog({ open: true, user });
  }

  async function confirmDeleteUser() {
    const user = deleteUserDialog.user;
    if (!user) return;
    setDeletingUser(true);
    try {
      await api.delete(`/devices/${device.id}/users/${encodeURIComponent(user.device_user_id)}`);
      setDeleteUserDialog({ open: false, user: null });
      setSelectedId(null);
      await loadUsers();
    } catch (err) {
      onError?.(err.response?.data?.error || 'Failed to delete device user');
    } finally {
      setDeletingUser(false);
    }
  }

  function openEditUser(user) {
    if (!user || user.mapping_status === 'ams_only') return;
    setEditOriginalId(user.device_user_id);
    setEditForm({
      device_user_id: String(user.device_user_id || ''),
      name: user.name || '',
      privilege: String(user.privilege ?? 0),
      card_no: user.card_no == null ? '' : String(user.card_no),
    });
    setEditError('');
    setShowEdit(true);
  }

  async function updateUser(e) {
    e.preventDefault();
    setEditing(true);
    setEditError('');
    try {
      const payload = {
        device_user_id: editForm.device_user_id,
        name: editForm.name,
        privilege: Number(editForm.privilege),
        card_no: editForm.card_no === '' ? 0 : Number(editForm.card_no),
      };
      const res = await api.put(
        `/devices/${device.id}/users/${encodeURIComponent(editOriginalId)}`,
        payload
      );
      setShowEdit(false);
      setSelectedId(res.data?.user?.device_user_id || editForm.device_user_id);
      await loadUsers();
    } catch (err) {
      const details = err.response?.data?.details;
      const firstDetail = details && Object.values(details)[0];
      setEditError(firstDetail || err.response?.data?.error || 'Failed to update device user');
    } finally {
      setEditing(false);
    }
  }

  function openCreateUser() {
    setCreateForm({ device_user_id: '', name: '', privilege: '0', card_no: '' });
    setFormError('');
    setShowCreate(true);
  }

  async function createUser(e) {
    e.preventDefault();
    setCreating(true);
    setFormError('');
    try {
      const payload = {
        device_user_id: createForm.device_user_id,
        name: createForm.name,
        privilege: Number(createForm.privilege),
        card_no: createForm.card_no === '' ? 0 : Number(createForm.card_no),
      };
      await api.post(`/devices/${device.id}/users`, payload);
      setShowCreate(false);
      await loadUsers();
    } catch (err) {
      const details = err.response?.data?.details;
      const firstDetail = details && Object.values(details)[0];
      setFormError(firstDetail || err.response?.data?.error || 'Failed to create device user');
    } finally {
      setCreating(false);
    }
  }


  useEffect(() => {
    const socket = getSocket();
    if (!socket || !device?.id) return undefined;

    const events = [
      'device:user-created',
      'device:user-updated',
      'device:user-deleted',
      'device:user-mapped',
      'device:user-unmapped',
      'device:user-imported',
    ];

    const handleDeviceUserChange = (data) => {
      if (Number(data?.deviceId) !== Number(device.id)) return;
      if (realtimeRefreshTimer.current) window.clearTimeout(realtimeRefreshTimer.current);
      realtimeRefreshTimer.current = window.setTimeout(() => {
        realtimeRefreshTimer.current = null;
        loadUsers();
      }, 180);
    };

    events.forEach((event) => socket.on(event, handleDeviceUserChange));
    return () => {
      events.forEach((event) => socket.off(event, handleDeviceUserChange));
      if (realtimeRefreshTimer.current) {
        window.clearTimeout(realtimeRefreshTimer.current);
        realtimeRefreshTimer.current = null;
      }
    };
    // The handler intentionally tracks the selected device, not filter state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id]);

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
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="card-title">Users & mappings</h3>
            {device.is_online
              ? <Badge variant="green" dot>Live device data</Badge>
              : <Badge variant="gray">Offline</Badge>}
          </div>
          <p className="card-subtitle">
            Physical biometric users compared with AMS employee mappings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={loadUsers} loading={loading} disabled={!device.is_online}>
            Refresh
          </Button>
          <Button size="sm" onClick={openCreateUser} disabled={!device.is_online}>
            Add device user
          </Button>
        </div>
      </div>

      {!device.is_online ? (
        <EmptyState title="Connect the device to read users" message="User data is read directly from the biometric terminal and is not inferred from attendance logs." />
      ) : loading && !result.users.length ? (
        <LoadingScreen message="Reading users from biometric device..." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 border-b border-slate-100 bg-slate-50 p-4 sm:grid-cols-5">
            {[
              ['Total users', result.summary?.total || 0],
              ['Mapped', result.summary?.mapped || 0],
              ['Device only', result.summary?.device_only || 0],
              ['AMS only', result.summary?.ams_only || 0],
              ['Name mismatch', result.summary?.name_mismatch || 0],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                <p className="text-xs font-medium text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-950">{value}</p>
              </div>
            ))}
          </div>

          <Toolbar className="!rounded-none !border-x-0 !border-t-0 !shadow-none">
            <input
              type="search"
              className="input flex-1"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search user ID, UID, device name, or AMS employee"
              aria-label="Search device users"
            />
            <select
              className="select sm:!w-52"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              aria-label="Filter mapping state"
            >
              <option value="">All mapping states</option>
              <option value="mapped">Mapped</option>
              <option value="device_only">Device only</option>
              <option value="ams_only">AMS only</option>
              <option value="name_mismatch">Name mismatch</option>
            </select>
          </Toolbar>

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
            <div className="border-t border-slate-100 bg-slate-50 p-5">
              <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <p className="text-xs uppercase tracking-wide font-semibold text-gray-400">Selected device user</p>
                  <h4 className="text-lg font-semibold text-gray-900">{selected.name || `User ${selected.device_user_id}`}</h4>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selected.mapping_status === 'device_only' && (
                    <>
                      <Button variant="success" size="xs" onClick={() => openLinkUser(selected)}>Link AMS employee</Button>
                      <Button variant="secondary" size="xs" onClick={() => openImportUser(selected)}>Import to AMS</Button>
                    </>
                  )}
                  {selected.mapping && selected.mapping_status !== 'ams_only' && (
                    <Button variant="ghost" size="xs" onClick={() => setUnlinkDialog({ open: true, user: selected })}>Unlink mapping</Button>
                  )}
                  {selected.mapping_status === 'ams_only' && (
                    <Button variant="success" size="xs" loading={reconciling} onClick={() => pushMappedUser(selected)}>Push to device</Button>
                  )}
                  {selected.mapping_status !== 'ams_only' && (
                    <>
                      <Button variant="secondary" size="xs" onClick={() => openEditUser(selected)}>Edit device user</Button>
                      <Button variant="danger" size="xs" onClick={() => askDeleteUser(selected)}>Delete from device</Button>
                    </>
                  )}
                  <Button variant="ghost" size="xs" onClick={() => setSelectedId(null)}>Close</Button>
                </div>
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




      <ConfirmDialog
        open={unlinkDialog.open}
        title="Unlink device user from AMS employee?"
        message="This removes only the relationship between the two records. It does not delete the physical device user, AMS employee, or attendance history."
        confirmLabel={reconciling ? 'Unlinking...' : 'Unlink Mapping'}
        confirmColor="red"
        onConfirm={confirmUnlinkUser}
        onCancel={() => !reconciling && setUnlinkDialog({ open: false, user: null })}
      />

      <Modal
        open={showLink}
        title="Link to Existing AMS Employee"
        subtitle="Connect this physical device user to an existing active employee."
        onClose={() => !linking && setShowLink(false)}
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowLink(false)} disabled={linking}>Cancel</Button>
            <Button type="submit" form="linkDeviceUserForm" loading={linking} disabled={!linkEmployeeId}>Link Employee</Button>
          </>
        }
      >
        <form id="linkDeviceUserForm" onSubmit={linkUser} className="space-y-4">
          {reconcileError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{reconcileError}</div>}
          <Select label="AMS Employee *" value={linkEmployeeId} onChange={(e) => setLinkEmployeeId(e.target.value)}>
            <option value="">Select an employee</option>
            {unmappedEmployees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.employee_id} · {employee.first_name} {employee.last_name}
              </option>
            ))}
          </Select>
        </form>
      </Modal>

      <Modal
        open={showImport}
        title="Import Device User to AMS"
        subtitle="Create a new AMS employee from this physical device user. Attendance history is not modified."
        onClose={() => !importing && setShowImport(false)}
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowImport(false)} disabled={importing}>Cancel</Button>
            <Button type="submit" form="importDeviceUserForm" loading={importing}>Create AMS Employee</Button>
          </>
        }
      >
        <form id="importDeviceUserForm" onSubmit={importUser} className="space-y-4">
          {reconcileError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{reconcileError}</div>}
          <Input label="Employee ID" value={importForm.employee_id} onChange={(e) => setImportForm({ ...importForm, employee_id: e.target.value })} hint="Optional. Leave blank to generate the next EMP code." />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="First Name *" required value={importForm.first_name} onChange={(e) => setImportForm({ ...importForm, first_name: e.target.value })} />
            <Input label="Last Name *" required value={importForm.last_name} onChange={(e) => setImportForm({ ...importForm, last_name: e.target.value })} />
          </div>
        </form>
      </Modal>


      <ConfirmDialog
        open={deleteUserDialog.open}
        title={`Delete "${deleteUserDialog.user?.name || deleteUserDialog.user?.device_user_id || 'user'}" from biometric device?`}
        message="This removes only the physical device user. The AMS employee, attendance history, and mapping are preserved so the user can be reviewed or pushed back later."
        confirmLabel={deletingUser ? 'Deleting...' : 'Delete from Device'}
        confirmColor="red"
        onConfirm={confirmDeleteUser}
        onCancel={() => !deletingUser && setDeleteUserDialog({ open: false, user: null })}
      />


      <Modal
        open={showEdit}
        title="Edit Biometric Device User"
        subtitle={`Update the physical record on ${device.name}. The terminal is read again before success is reported.`}
        onClose={() => !editing && setShowEdit(false)}
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowEdit(false)} disabled={editing}>Cancel</Button>
            <Button type="submit" form="editDeviceUserForm" loading={editing}>Update & Verify</Button>
          </>
        }
      >
        <form id="editDeviceUserForm" onSubmit={updateUser} className="space-y-4">
          {editError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{editError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Device User ID *" required className="font-mono" value={editForm.device_user_id} onChange={(e) => setEditForm({ ...editForm, device_user_id: e.target.value })} />
            <Input label="Name on Device *" required maxLength={24} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            <Select label="Privilege" value={editForm.privilege} onChange={(e) => setEditForm({ ...editForm, privilege: e.target.value })}>
              <option value="0">User</option>
              <option value="2">Registrar</option>
              <option value="6">Administrator</option>
              <option value="14">Super Admin</option>
            </Select>
            <Input label="Card Number" type="number" min="0" max="65535" value={editForm.card_no} onChange={(e) => setEditForm({ ...editForm, card_no: e.target.value })} />
          </div>
          {editOriginalId !== editForm.device_user_id && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-700">
              Changing the Device User ID also updates this device's AMS mapping after the device confirms the new ID.
            </div>
          )}
        </form>
      </Modal>


      <Modal
        open={showCreate}
        title="Add User to Biometric Device"
        subtitle={`Create a physical user on ${device.name}. This does not create attendance records.`}
        onClose={() => !creating && setShowCreate(false)}
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowCreate(false)} disabled={creating}>Cancel</Button>
            <Button type="submit" form="createDeviceUserForm" loading={creating}>Create & Verify</Button>
          </>
        }
      >
        <form id="createDeviceUserForm" onSubmit={createUser} className="space-y-4">
          {formError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{formError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Device User ID *" required className="font-mono" value={createForm.device_user_id} onChange={(e) => setCreateForm({ ...createForm, device_user_id: e.target.value })} hint="Numeric ID between 1 and 3000." />
            <Input label="Name on Device *" required maxLength={24} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} hint="Maximum 24 characters." />
            <Select label="Privilege" value={createForm.privilege} onChange={(e) => setCreateForm({ ...createForm, privilege: e.target.value })}>
              <option value="0">User</option>
              <option value="2">Registrar</option>
              <option value="6">Administrator</option>
              <option value="14">Super Admin</option>
            </Select>
            <Input label="Card Number" type="number" min="0" max="65535" value={createForm.card_no} onChange={(e) => setCreateForm({ ...createForm, card_no: e.target.value })} hint="Optional. Leave blank for none." />
          </div>
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-xs text-blue-700">
            The backend writes this user to the physical device, reads the device again, and only reports success after the new user is confirmed.
          </div>
        </form>
      </Modal>

    </section>
  );
}
