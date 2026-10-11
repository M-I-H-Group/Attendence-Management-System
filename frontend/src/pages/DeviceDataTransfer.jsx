import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { Select } from '../components/ui/Input';
import { useToast } from '../context/ToastContext';

const DEVICE_DATA_TYPE = 'application/vnd.mih.ams-device-data+json';
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function number(value) {
  return Number(value || 0).toLocaleString();
}

function downloadBytes(data, filename) {
  let bytes;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (data instanceof Uint8Array) bytes = data;
  else if (typeof data === 'string') bytes = new TextEncoder().encode(data);
  else bytes = new TextEncoder().encode(JSON.stringify(data, null, 2));

  const url = URL.createObjectURL(new Blob([bytes], { type: DEVICE_DATA_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function packageFilename(deviceName) {
  const safe = String(deviceName || 'device')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'device';
  return `${safe}-${new Date().toISOString().slice(0, 10)}.ams-device-data.json`;
}

function responseErrorMessage(error, fallback) {
  const data = error?.response?.data;
  if (data?.error) return data.error;
  if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(data)));
      if (parsed?.error) return parsed.error;
    } catch {
      // Fall through to the user-facing operation message.
    }
  }
  return fallback;
}

async function sendPackage(path, packageData, params = {}) {
  return api.post(path, JSON.stringify(packageData), {
    params,
    headers: { 'Content-Type': DEVICE_DATA_TYPE },
    timeout: 360000,
  });
}

export default function DeviceDataTransfer() {
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [packageData, setPackageData] = useState(null);
  const [preview, setPreview] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [createUnmappedEmployees, setCreateUnmappedEmployees] = useState(false);
  const fileInputRef = useRef(null);
  const toast = useToast();

  async function loadPage() {
    setLoading(true);
    try {
      const [deviceResponse, historyResponse] = await Promise.all([
        api.get('/devices'),
        api.get('/device-data-transfer/imports'),
      ]);
      const nextDevices = deviceResponse.data?.devices || [];
      setDevices(nextDevices);
      setSelectedDeviceId((current) => current || String(nextDevices[0]?.id || ''));
      setHistory(historyResponse.data?.imports || []);
    } catch (loadError) {
      setError(loadError.response?.data?.error || 'Unable to load device transfer tools.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPage();
  }, []);

  async function exportDeviceData() {
    if (!selectedDeviceId) return;
    setExporting(true);
    setError('');
    try {
      const device = devices.find((item) => String(item.id) === String(selectedDeviceId));
      const response = await api.post(`/devices/${selectedDeviceId}/data-transfer/export`, {}, {
        responseType: 'arraybuffer',
        timeout: 360000,
      });
      downloadBytes(response.data, packageFilename(device?.name));
      toast.success('Device data exported. Move the downloaded file to the other PC.');
    } catch (exportError) {
      setError(responseErrorMessage(exportError, 'Unable to export device data. Confirm the device is reachable from this PC.'));
    } finally {
      setExporting(false);
    }
  }

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setReadingFile(true);
    setError('');
    setPreview(null);
    setPackageData(null);
    setImportResult(null);
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('The selected file is larger than the supported 25 MB limit.');
      const parsed = JSON.parse(await file.text());
      const response = await sendPackage('/device-data-transfer/preview', parsed);
      setPackageData(parsed);
      setPreview(response.data?.preview || null);
    } catch (fileError) {
      setError(responseErrorMessage(fileError, fileError.message || 'Unable to read this device-data file.'));
    } finally {
      setReadingFile(false);
    }
  }

  async function importData() {
    if (!packageData) return;
    setImporting(true);
    setError('');
    try {
      const response = await sendPackage('/device-data-transfer/import', packageData, {
        create_unmapped: createUnmappedEmployees,
      });
      setImportResult(response.data?.result || null);
      toast.success('Device users and attendance data imported.');
      await loadPage();
    } catch (importError) {
      setError(responseErrorMessage(importError, 'Unable to import this device-data file.'));
    } finally {
      setImporting(false);
    }
  }

  const unresolvedUsers = Number(preview?.users?.needs_review || 0);

  return (
    <div>
      <PageHeader
        title="Device Data Transfer"
        subtitle="Move biometric users and attendance logs between computers without a live remote connection."
      />

      {error && <Alert variant="danger" title="Device data transfer could not continue" className="mb-5">{error}</Alert>}

      <Alert variant="info" title="What this file contains" className="mb-5">
        Device user names, IDs, card numbers, mapping hints, and attendance punches. It never contains fingerprints, terminal PINs, AMS passwords, settings, or the receiving computer&apos;s database. Treat the exported file as confidential attendance data.
      </Alert>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card
          title="1. Export on the office PC"
          subtitle="Read the selected biometric device and download one transfer file."
        >
          {loading ? (
            <p className="text-sm text-slate-500">Loading devices…</p>
          ) : devices.length === 0 ? (
            <EmptyState
              title="No local biometric device is configured"
              message="Create the export on the office PC where the K40 is configured and reachable."
            />
          ) : (
            <div className="space-y-4">
              <Select
                label="Biometric device"
                value={selectedDeviceId}
                onChange={(event) => setSelectedDeviceId(event.target.value)}
              >
                {devices.map((device) => (
                  <option key={device.id} value={device.id}>{device.name} · {device.ip_address}</option>
                ))}
              </Select>
              <p className="text-sm leading-6 text-slate-500">
                Export first performs a fresh Pull Logs, so it can take a few minutes on a device with a large history.
              </p>
              <Button onClick={exportDeviceData} loading={exporting} disabled={!selectedDeviceId}>
                {exporting ? 'Reading and exporting…' : 'Export device data'}
              </Button>
            </div>
          )}
        </Card>

        <Card
          title="2. Import on the other PC"
          subtitle="Choose the transferred file, review it, then import it safely."
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.ams-device-data.json,application/json,application/vnd.mih.ams-device-data+json"
            hidden
            onChange={chooseFile}
          />
          <Button variant="secondary" onClick={() => fileInputRef.current?.click()} loading={readingFile}>
            {readingFile ? 'Checking file…' : 'Choose device-data file'}
          </Button>

          {preview && (
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{preview.source.name}</p>
                    <p className="mt-1 text-sm text-slate-500">Exported {new Date(preview.exported_at).toLocaleString()}</p>
                  </div>
                  <Badge variant="green" dot>File structure verified</Badge>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {[
                    ['Users', preview.counts.users],
                    ['Attendance logs', preview.counts.attendance],
                    ['New employees', Number(preview.users.create_from_hint || 0) + (createUnmappedEmployees ? unresolvedUsers : 0)],
                    ['Existing employees', preview.users.link_existing],
                    ['Need review', preview.users.needs_review + preview.users.conflicts],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="mt-1 font-semibold text-slate-900">{number(value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {unresolvedUsers > 0 && (
                <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 rounded border-amber-300"
                    checked={createUnmappedEmployees}
                    onChange={(event) => setCreateUnmappedEmployees(event.target.checked)}
                  />
                  <span>
                    <span className="block font-semibold">Create employees for {number(unresolvedUsers)} device-only user{unresolvedUsers === 1 ? '' : 's'}</span>
                    <span className="mt-1 block opacity-80">Leave this off if those people already exist under different employee IDs; their punches will remain safely staged for review.</span>
                  </span>
                </label>
              )}

              <Button onClick={importData} loading={importing}>
                {importing ? 'Importing data…' : 'Import into this AMS'}
              </Button>
            </div>
          )}

          {importResult && (
            <Alert variant="success" title="Import complete" className="mt-5">
              {number(importResult.attendance.imported)} new attendance record{Number(importResult.attendance.imported) === 1 ? '' : 's'} saved, {number(importResult.attendance.duplicate)} already present, and {number(importResult.attendance.unmatched)} staged for employee mapping.
            </Alert>
          )}
        </Card>
      </div>

      <Card
        title="Recent imports"
        subtitle="A local audit trail of device-data files imported on this computer."
        className="mt-5"
        bodyClassName="p-0"
      >
        {history.length === 0 ? (
          <EmptyState title="No device-data files imported yet" message="Completed imports will appear here." />
        ) : (
          <div className="divide-y divide-slate-100">
            {history.map((item) => (
              <div key={item.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium text-slate-900">{item.source_name}</p>
                  <p className="mt-1 text-sm text-slate-500">Imported {new Date(`${String(item.imported_at).replace(' ', 'T')}Z`).toLocaleString()}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="green">{number(item.attendance_imported)} new</Badge>
                  <Badge variant="gray">{number(item.attendance_duplicate)} already present</Badge>
                  {Number(item.attendance_unmatched) > 0 && <Badge variant="yellow">{number(item.attendance_unmatched)} need mapping</Badge>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
