import { useState } from 'react';
import api from '../../services/api';
import Modal from '../../components/ui/Modal';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import { useToast } from '../../context/ToastContext';
import { DateField } from './common';

export default function BulkMarkModal({ employees, today, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ ids: [], date: today, checkIn: '10:00', checkOut: '18:00', reason: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  const toggle = (id) => set({ ids: form.ids.includes(id) ? form.ids.filter((item) => item !== id) : [...form.ids, id] });

  async function save() {
    if (!form.ids.length) return setError('Select at least one employee.');
    if (form.reason.trim().length < 3) return setError('Write a short reason.');
    setSaving(true);
    try {
      await api.post('/attendance/bulk-mark', {
        employee_ids: form.ids, date: form.date, check_in_time: form.checkIn || undefined,
        check_out_time: form.checkOut || undefined, override_reason: form.reason.trim(),
      });
      toast.success('Punches added.');
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add punches.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open title="Add punches for several people" subtitle="Use when the terminal was off or a team worked outside." onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={saving}>Add punches</Button></>}>
      <div className="space-y-3">
        {error && <Alert variant="error">{error}</Alert>}
        <DateField label="Date" value={form.date} onChange={(date) => set({ date })} />
        <div className="flex gap-3">
          <label><span className="label">Check In</span><input type="time" className="input" value={form.checkIn} onChange={(e) => set({ checkIn: e.target.value })} /></label>
          <label><span className="label">Check Out</span><input type="time" className="input" value={form.checkOut} onChange={(e) => set({ checkOut: e.target.value })} /></label>
        </div>
        <div>
          <button type="button" className="mb-1 text-xs font-semibold text-blue-700" onClick={() => set({ ids: form.ids.length === employees.length ? [] : employees.map((e) => e.id) })}>Select / clear all</button>
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {employees.map((e) => (
              <label key={e.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.ids.includes(e.id)} onChange={() => toggle(e.id)} /> {e.first_name} {e.last_name} ({e.employee_id})
              </label>
            ))}
          </div>
        </div>
        <label className="block"><span className="label">Reason</span><input className="input" value={form.reason} maxLength={500} onChange={(e) => set({ reason: e.target.value })} /></label>
      </div>
    </Modal>
  );
}
