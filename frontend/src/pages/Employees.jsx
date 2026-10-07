import { useEffect, useState } from 'react';
import api from '../services/api';
import { useDateSystem } from '../context/DateSystemContext';
import { adToBs, bsToAd } from '../utils/bikramSambat';
import BsDatePicker from '../components/ui/BsDatePicker';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import { Input, Select } from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { LoadingScreen } from '../components/ui/Spinner';

export default function Employees() {
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    employee_id: '', first_name: '', last_name: '', email: '',
    phone: '', department_id: '', designation: '',
    device_enroll_id: '', device_display_name: '', hire_date: '',
    shift_start: '', shift_end: '',
    grace_period_minutes: '', late_threshold_minutes: '',
    working_hours_full_day: '', working_hours_half_day: '',
  });
  const [deleteDialog, setDeleteDialog] = useState({ open: false, id: null, name: '' });
  const [devicePush, setDevicePush] = useState({});
  const [notice, setNotice] = useState(null);
  const { isBs } = useDateSystem();

  async function loadEmployees() {
    try {
      setLoading(true);
      const params = {};
      if (filterDept) params.department_id = filterDept;
      if (search) params.search = search;
      const res = await api.get('/employees', { params });
      setEmployees(res.data.employees);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function loadDepartments() {
    try {
      const res = await api.get('/departments');
      setDepartments(res.data.departments);
    } catch (err) {
      console.error(err);
    }
  }

  useEffect(() => { loadDepartments(); }, []);
  useEffect(() => { loadEmployees(); }, [filterDept, search]);

  function handleSearch(e) {
    e.preventDefault();
    loadEmployees();
  }

  function openCreate() {
    setEditingId(null);
    setForm({
      employee_id: '', first_name: '', last_name: '', email: '',
      phone: '', department_id: '', designation: '',
      device_enroll_id: '', device_display_name: '', hire_date: '',
      shift_start: '', shift_end: '',
      grace_period_minutes: '', late_threshold_minutes: '',
      working_hours_full_day: '', working_hours_half_day: '',
    });
    setShowForm(true);
    setError('');
  }

  function openEdit(emp) {
    setEditingId(emp.id);
    setForm({
      employee_id: emp.employee_id,
      first_name: emp.first_name,
      last_name: emp.last_name,
      email: emp.email || '',
      phone: emp.phone || '',
      department_id: emp.department_id || '',
      designation: emp.designation || '',
      device_enroll_id: emp.device_enroll_id || '',
      device_display_name: emp.device_display_name || '',
      hire_date: emp.hire_date ? emp.hire_date.split('T')[0] : '',
      shift_start: emp.shift_start || '',
      shift_end: emp.shift_end || '',
      grace_period_minutes: emp.grace_period_minutes ?? '',
      late_threshold_minutes: emp.late_threshold_minutes ?? '',
      working_hours_full_day: emp.working_hours_full_day ?? '',
      working_hours_half_day: emp.working_hours_half_day ?? '',
    });
    setShowForm(true);
    setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = { ...form };
      if (payload.department_id === '') payload.department_id = null;
      if (payload.hire_date === '') payload.hire_date = null;

      if (editingId) {
        const res = await api.put(`/employees/${editingId}`, payload);
        const results = res.data?.device_push;
        if (Array.isArray(results) && results.length > 0) {
          const ok = results.filter(r => r.success).length;
          const failed = results.filter(r => !r.success);
          if (failed.length === 0) {
            setNotice({ type: 'success', text: `Employee updated and synced to ${ok} device(s): ${results.map(r => r.device_name || r.device_id).join(', ')}.` });
          } else {
            setNotice({ type: 'warning', text: `Employee updated. ${ok} device(s) synced, ${failed.length} failed: ${failed.map(f => `${f.device_name || 'device'} (${f.error})`).join('; ')}.` });
          }
        } else {
          setNotice({ type: 'success', text: 'Employee updated.' });
        }
      } else {
        await api.post('/employees', payload);
        setNotice({ type: 'success', text: 'Employee created.' });
      }
      setShowForm(false);
      loadEmployees();
    } catch (err) {
      setError(err.response?.data?.error || 'Operation failed');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(emp) {
    try {
      await api.put(`/employees/${emp.id}`, { is_active: !emp.is_active });
      loadEmployees();
    } catch (err) {
      alert(err.response?.data?.error || 'Toggle failed');
    }
  }

  function handleDelete(id, name) {
    setDeleteDialog({ open: true, id, name });
  }

  async function confirmDelete() {
    try {
      await api.delete(`/employees/${deleteDialog.id}`);
      setDeleteDialog({ open: false, id: null, name: '' });
      loadEmployees();
    } catch (err) {
      setError(err.response?.data?.error || 'Delete failed');
    }
  }

  async function pushToDevices(emp) {
    setDevicePush(prev => ({ ...prev, [emp.id]: { syncing: true } }));
    try {
      const res = await api.post(`/employees/${emp.id}/push-to-devices`);
      const results = res.data?.results || [];
      setDevicePush(prev => ({ ...prev, [emp.id]: { syncing: false } }));
      if (results.length === 0) {
        setNotice({ type: 'info', text: `${emp.first_name} ${emp.last_name} is not mapped to any device. Set a Device Enroll ID on the employee first.` });
      } else {
        const ok = results.filter(r => r.success).length;
        const failed = results.filter(r => !r.success);
        if (failed.length === 0) {
          setNotice({ type: 'success', text: `Synced ${emp.first_name} ${emp.last_name} to ${ok} device(s): ${results.map(r => r.device_name || r.device_id).join(', ')}.` });
        } else {
          setNotice({ type: 'warning', text: `Synced ${ok}/${results.length} device(s). Failed: ${failed.map(f => `${f.device_name || 'device'} (${f.error})`).join('; ')}.` });
        }
      }
    } catch (err) {
      setDevicePush(prev => ({ ...prev, [emp.id]: { syncing: false } }));
      setNotice({ type: 'error', text: err.response?.data?.error || err.message || 'Push to device failed' });
    }
  }

  const noticeStyles = {
    success: 'bg-emerald-50 border-emerald-200 text-emerald-700',
    warning: 'bg-amber-50 border-amber-200 text-amber-700',
    error: 'bg-red-50 border-red-200 text-red-600',
    info: 'bg-blue-50 border-blue-200 text-blue-700',
  };

  const activeCount = employees.filter(e => e.is_active).length;
  const inactiveCount = employees.filter(e => !e.is_active).length;
  const enrolledCount = employees.filter(e => e.device_enroll_id).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        subtitle="Manage employee records and device enrollment"
        actions={
          <Button onClick={openCreate}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            Add Employee
          </Button>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Total" value={employees.length} accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
        <StatCard label="Active" value={activeCount} accent="green"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="Inactive" value={inactiveCount} accent="red"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>} />
        <StatCard label="Device Enrolled" value={enrolledCount} accent="indigo"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" /></svg>} />
      </div>

      <div className="card p-4 flex flex-col sm:flex-row gap-3">
        <form onSubmit={handleSearch} className="flex gap-2 flex-1">
          <div className="relative flex-1">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or ID..."
              className="input !pl-10" />
          </div>
          <Button variant="secondary" type="submit">Search</Button>
        </form>
        <select value={filterDept} onChange={(e) => setFilterDept(e.target.value)} className="select sm:!w-52">
          <option value="">All Departments</option>
          {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>

      {notice && (
        <div className={`card !p-4 flex items-start justify-between gap-3 border ${noticeStyles[notice.type] || noticeStyles.info}`}>
          <p className="text-sm flex-1">{notice.text}</p>
          <Button variant="ghost" size="xs" onClick={() => setNotice(null)}>Dismiss</Button>
        </div>
      )}

      {error && (
        <div className="card !p-4 flex items-center gap-3 border-red-200 bg-red-50">
          <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
          <p className="text-red-600 text-sm flex-1">{error}</p>
          <Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>
        </div>
      )}

      <Modal open={showForm} title={editingId ? 'Edit Employee' : 'New Employee'}
        subtitle={editingId ? 'Update employee details and device sync' : 'Create a new employee record'}
        onClose={() => setShowForm(false)} width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" form="empForm" loading={saving}>{editingId ? 'Update Employee' : 'Create Employee'}</Button>
          </>
        }>
        <form id="empForm" onSubmit={handleSubmit} className="space-y-5">
          <div>
            <p className="label">Basic Information</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input label="Employee ID *" required value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} className="font-mono" />
              <Input label="First Name *" required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
              <Input label="Last Name *" required value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
              <Input label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <Select label="Department" value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
                <option value="">None</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <Input label="Designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
              <Input label="Device Enroll ID" value={form.device_enroll_id} onChange={(e) => setForm({ ...form, device_enroll_id: e.target.value })} className="font-mono" />
              <Input label="Name on Device" hint="Max 24 chars. Blank uses the employee's full name."
                value={form.device_display_name} onChange={(e) => setForm({ ...form, device_display_name: e.target.value })} />
              {isBs ? (
                <div>
                  <label className="label">Hire Date</label>
                  <BsDatePicker value={form.hire_date ? adToBs(form.hire_date) : ''} onChange={(bs) => setForm({ ...form, hire_date: bsToAd(bs) })} className="w-full" />
                </div>
              ) : (
                <Input label="Hire Date" type="date" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} />
              )}
            </div>
          </div>

          <div>
            <p className="label">Shift Settings <span className="normal-case font-normal text-gray-400">(leave blank to use global defaults)</span></p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input label="Shift Start" type="time" value={form.shift_start} onChange={(e) => setForm({ ...form, shift_start: e.target.value })} />
              <Input label="Shift End" type="time" value={form.shift_end} onChange={(e) => setForm({ ...form, shift_end: e.target.value })} />
              <Input label="Grace Period (min)" type="number" min="0" value={form.grace_period_minutes} onChange={(e) => setForm({ ...form, grace_period_minutes: e.target.value })} />
              <Input label="Late Threshold (min)" type="number" min="0" value={form.late_threshold_minutes} onChange={(e) => setForm({ ...form, late_threshold_minutes: e.target.value })} />
              <Input label="Full Day Hours" type="number" min="1" max="16" step="0.5" value={form.working_hours_full_day} onChange={(e) => setForm({ ...form, working_hours_full_day: e.target.value })} />
              <Input label="Half Day Hours" type="number" min="1" max="16" step="0.5" value={form.working_hours_half_day} onChange={(e) => setForm({ ...form, working_hours_half_day: e.target.value })} />
            </div>
          </div>
        </form>
      </Modal>

      <div className="card overflow-hidden">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="th">ID</th>
                <th className="th">Name</th>
                <th className="th">Department</th>
                <th className="th">Designation</th>
                <th className="th">Device Enroll</th>
                <th className="th">Contact</th>
                <th className="th">Shift</th>
                <th className="th">Status</th>
                <th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="9"><LoadingScreen message="Loading employees..." /></td></tr>
              ) : employees.length === 0 ? (
                <tr><td colSpan="9">
                  <EmptyState
                    icon={<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>}
                    title="No employees found"
                    message="Add your first employee to get started" />
                </td></tr>
              ) : (
                employees.map(emp => (
                  <tr key={emp.id} className="tr-hover">
                    <td className="td font-mono text-xs font-semibold text-gray-700">{emp.employee_id}</td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 text-xs font-bold">
                          {(emp.first_name || '?')[0]}
                        </div>
                        <div>
                          <p className="font-medium text-gray-800 text-sm">{emp.first_name} {emp.last_name}</p>
                          {emp.email && <p className="text-xs text-gray-400">{emp.email}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="td text-gray-600 text-xs">{emp.department_name || '—'}</td>
                    <td className="td text-gray-600 text-xs">{emp.designation || '—'}</td>
                    <td className="td font-mono text-xs">{emp.device_enroll_id ? <span className="badge-indigo">{emp.device_enroll_id}</span> : <span className="text-gray-400">—</span>}</td>
                    <td className="td text-gray-500 text-xs">{emp.phone || '—'}</td>
                    <td className="td text-xs">
                      {emp.shift_start && emp.shift_end ? (
                        <span className="font-mono text-blue-600">{emp.shift_start}–{emp.shift_end}</span>
                      ) : (
                        <span className="text-gray-400">Default</span>
                      )}
                    </td>
                    <td className="td">
                      <button onClick={() => toggleActive(emp)} title="Click to toggle" className="cursor-pointer">
                        {emp.is_active ? <Badge variant="green">Active</Badge> : <Badge variant="red">Inactive</Badge>}
                      </button>
                    </td>
                    <td className="td text-right whitespace-nowrap">
                      <button onClick={() => pushToDevices(emp)} disabled={devicePush[emp.id]?.syncing}
                        className="text-teal-600 hover:underline text-sm font-medium mr-3 disabled:opacity-50 disabled:cursor-wait">
                        {devicePush[emp.id]?.syncing ? 'Pushing...' : 'Push to Device'}
                      </button>
                      <button onClick={() => openEdit(emp)} className="text-blue-600 hover:underline text-sm font-medium mr-3">Edit</button>
                      <button onClick={() => handleDelete(emp.id, `${emp.first_name} ${emp.last_name}`)} className="text-red-500 hover:underline text-sm font-medium">Delete</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog open={deleteDialog.open} title={`Delete Employee "${deleteDialog.name}"`} message="This action cannot be undone. All associated attendance records will also be deleted." confirmLabel="Delete Employee" confirmColor="red"
        onConfirm={confirmDelete} onCancel={() => setDeleteDialog({ open: false, id: null, name: '' })} />
    </div>
  );
}
