import { useEffect, useState } from 'react';
import api from '../services/api';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import { Input, Textarea } from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import { LoadingScreen } from '../components/ui/Spinner';

export default function Departments() {
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ name: '', code: '', description: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState({ open: false, id: null, name: '' });

  async function loadDepartments() {
    try {
      const res = await api.get('/departments');
      setDepartments(res.data.departments);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadDepartments(); }, []);

  function openCreate() {
    setEditingId(null);
    setForm({ name: '', code: '', description: '' });
    setShowForm(true);
    setError('');
  }

  function openEdit(dept) {
    setEditingId(dept.id);
    setForm({ name: dept.name, code: dept.code, description: dept.description || '' });
    setShowForm(true);
    setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (editingId) {
        await api.put(`/departments/${editingId}`, form);
      } else {
        await api.post('/departments', form);
      }
      setShowForm(false);
      loadDepartments();
    } catch (err) {
      setError(err.response?.data?.error || 'Operation failed');
    } finally {
      setSaving(false);
    }
  }

  function handleDelete(id, name) {
    setDeleteDialog({ open: true, id, name });
  }

  async function confirmDelete() {
    try {
      await api.delete(`/departments/${deleteDialog.id}`);
      setDeleteDialog({ open: false, id: null, name: '' });
      loadDepartments();
    } catch (err) {
      setError(err.response?.data?.error || 'Delete failed');
    }
  }

  const activeCount = departments.filter(d => d.is_active).length;
  const totalEmployees = departments.reduce((sum, d) => sum + (d.employee_count || 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Departments"
        subtitle="Organize employees into departments and teams"
        actions={
          <Button onClick={openCreate}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            Add Department
          </Button>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Departments" value={departments.length} accent="blue"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>} />
        <StatCard label="Active" value={activeCount} accent="green"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
        <StatCard label="Inactive" value={departments.length - activeCount} accent="red"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>} />
        <StatCard label="Assigned Employees" value={totalEmployees} accent="indigo"
          icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} />
      </div>

      {error && (
        <div className="card !p-4 flex items-center gap-3 border-red-200 bg-red-50">
          <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
          <p className="text-red-600 text-sm flex-1">{error}</p>
          <Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>
        </div>
      )}

      <Modal open={showForm} title={editingId ? 'Edit Department' : 'New Department'}
        subtitle={editingId ? 'Update department details' : 'Create a new department'}
        onClose={() => setShowForm(false)} width="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" form="deptForm" loading={saving}>{editingId ? 'Update' : 'Create'}</Button>
          </>
        }>
        <form id="deptForm" onSubmit={handleSubmit} className="space-y-4">
          <Input label="Name *" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Engineering" />
          <Input label="Code *" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. ENG" className="font-mono uppercase" />
          <Textarea label="Description" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional" />
        </form>
      </Modal>

      <div className="card overflow-hidden">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="th">Name</th>
                <th className="th">Code</th>
                <th className="th">Description</th>
                <th className="th">Employees</th>
                <th className="th">Status</th>
                <th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="6"><LoadingScreen message="Loading departments..." /></td></tr>
              ) : departments.length === 0 ? (
                <tr><td colSpan="6">
                  <EmptyState
                    icon={<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>}
                    title="No departments found"
                    message="Create your first department to organize employees" />
                </td></tr>
              ) : (
                departments.map((dept) => (
                  <tr key={dept.id} className="tr-hover">
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600 text-xs font-bold">{(dept.name || '?')[0]}</div>
                        <span className="font-medium text-gray-800">{dept.name}</span>
                      </div>
                    </td>
                    <td className="td"><span className="font-mono text-xs font-semibold text-gray-500">{dept.code}</span></td>
                    <td className="td text-gray-500 text-xs max-w-[260px] truncate">{dept.description || '—'}</td>
                    <td className="td"><span className="badge-blue">{dept.employee_count || 0}</span></td>
                    <td className="td">
                      {dept.is_active ? <Badge variant="green">Active</Badge> : <Badge variant="red">Inactive</Badge>}
                    </td>
                    <td className="td text-right whitespace-nowrap">
                      <button onClick={() => openEdit(dept)} className="text-blue-600 hover:underline text-sm font-medium mr-3">Edit</button>
                      <button onClick={() => handleDelete(dept.id, dept.name)} className="text-red-500 hover:underline text-sm font-medium">Delete</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog open={deleteDialog.open} title={`Delete Department "${deleteDialog.name}"`} message="Employees assigned to this department will have their department set to None." confirmLabel="Delete Department" confirmColor="red"
        onConfirm={confirmDelete} onCancel={() => setDeleteDialog({ open: false, id: null, name: '' })} />
    </div>
  );
}
