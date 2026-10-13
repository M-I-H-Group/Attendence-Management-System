import { useEffect, useState } from 'react';
import api from '../../services/api';
import Modal from '../../components/ui/Modal';
import Button from '../../components/ui/Button';

const REASONS = {
  invalid_device_user_id: 'Unsupported ID',
  duplicate_device_user_id: 'Duplicate device ID',
  already_mapped: 'Already linked to AMS',
  enrollment_id_conflict: 'Enrollment ID already used locally',
  missing_name: 'Missing user name',
};

export default function DeviceBulkImportModal({ open, device, onClose, onImported }) {
  const [preview, setPreview] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    if (!open || !device?.id) return;
    let canceled = false;
    setPreview(null);
    setSelectedIds([]);
    setSummary(null);
    setError('');
    setLoading(true);
    api.get(`/devices/${device.id}/import-users/preview`).then((res) => {
      if (canceled) return;
      const next = res.data.preview;
      setPreview(next);
      setSelectedIds(next.rows.filter((item) => item.status === 'eligible')
        .map((item) => item.device_user_id));
    }).catch((err) => {
      if (!canceled) setError(err.response?.data?.error || 'Could not read the device users.');
    }).finally(() => {
      if (!canceled) setLoading(false);
    });
    return () => { canceled = true; };
  }, [open, device?.id]);

  async function importSelected() {
    if (!preview || !selectedIds.length || importing) return;
    setImporting(true);
    setError('');
    try {
      const res = await api.post(`/devices/${device.id}/import-users/bulk`, {
        preview_token: preview.preview_token,
        selected_user_ids: selectedIds,
      });
      setSummary(res.data);
      setSelectedIds([]);
      onImported?.(res.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Import failed. No partial import should be applied.');
    } finally {
      setImporting(false);
    }
  }

  const eligible = preview?.rows.filter((row) => row.status === 'eligible') || [];
  const allSelected = eligible.length > 0 && selectedIds.length === eligible.length;
  const busy = loading || importing;
  return (
    <Modal open={open} title="Bulk import K40 users into AMS"
      subtitle="Review identities before creating local employee records. The device and attendance logs remain unchanged."
      onClose={() => { if (!busy) onClose(); }}
      width="max-w-4xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button>
          {!summary && (
            <Button onClick={importSelected} loading={importing}
              disabled={busy || !preview || selectedIds.length === 0}>
              Import {selectedIds.length} selected users
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {loading && <p className="text-sm text-slate-600">Reading live K40 users and AMS employee mappings...</p>}
        {preview && !summary && (
          <>
            <p className="text-sm text-slate-700">
              {preview.total} device users reviewed · {preview.eligible} eligible · {preview.skipped} skipped.
              Confirm names against real personnel records; a matching numeric ID does not establish identity.
            </p>
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={allSelected}
                onChange={(event) => setSelectedIds(event.target.checked
                  ? eligible.map((row) => row.device_user_id) : [])}/>
              Select all eligible users ({eligible.length})
            </label>
            <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50">
                  <tr>
                    <th className="p-2">Select</th>
                    <th className="p-2">Device ID</th>
                    <th className="p-2">Device name</th>
                    <th className="p-2">New AMS ID / status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.device_user_id + ':' + row.status} className="border-t border-slate-100">
                      <td className="p-2">
                        {row.status === 'eligible' && (
                          <input type="checkbox" aria-label={`Import device user ${row.device_user_id}`}
                            checked={selectedIds.includes(row.device_user_id)}
                            onChange={(event) => setSelectedIds((previous) =>
                              event.target.checked ? [...previous, row.device_user_id] :
                                previous.filter((id) => id !== row.device_user_id))} />
                        )}
                      </td>
                      <td className="p-2 font-mono">{row.device_user_id}</td>
                      <td className="p-2">{row.device_name || 'Unnamed'}</td>
                      <td className="p-2">
                        {row.status === 'eligible'
                          ? <span className="font-mono text-emerald-700">{row.employee_id}</span>
                          : <span className="text-amber-700">{row.reasons.map((reason) => REASONS[reason] || reason).join(', ')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Import is atomic: if the device user list or employee list changes since preview,
              AMS refuses the import and asks for a fresh preview. Attendance records, fingerprints,
              and device user accounts are not modified.
            </p>
          </>
        )}
        {summary && (
          <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
            <p className="font-semibold text-emerald-900">{summary.created} AMS employees created and mapped.</p>
            <p className="text-sm text-emerald-800">
              {summary.attendance?.imported || 0} previously unmatched attendance punches added to Records
              from local staged K40 data ({summary.attendance?.retried || 0} reviewed).
              {summary.attendance?.errors > 0 && (
                <span className="ml-1 font-semibold text-amber-800">
                  {summary.attendance.errors} reconciliation errors; review Records and backend logs.
                </span>
              )}
            </p>
            <p className="text-xs text-emerald-800">
              To import attendance still stored only on the physical K40, use Devices → Pull logs after closing this dialog.
              No K40 user or fingerprint was modified.
            </p>
            <div className="max-h-44 overflow-auto rounded-lg border border-emerald-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50">
                  <tr>
                    <th className="p-2">Device ID</th>
                    <th className="p-2">AMS employee</th>
                    <th className="p-2">Code</th>
                    <th className="p-2">Recovered logs</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary.results || []).map((row) => (
                    <tr key={row.device_user_id} className="border-t border-slate-100">
                      <td className="p-2 font-mono">{row.device_user_id}</td>
                      <td className="p-2">{row.employee_name}</td>
                      <td className="p-2 font-mono">{row.employee_id}</td>
                      <td className="p-2">{row.attendance_reconciliation?.imported || 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
