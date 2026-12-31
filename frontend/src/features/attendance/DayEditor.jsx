import { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import Modal from '../../components/ui/Modal';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import { useToast } from '../../context/ToastContext';
import { useDateSystem } from '../../context/DateSystemContext';
import { STATUS, duration, halfDayText } from './common';
import { Timeline } from './DayCard';

const DAY_TYPES = [
  ['', 'Automatic (from the punches)'],
  ['present', 'Full day'],
  ['half_day:first', 'Half day – first half worked'],
  ['half_day:second', 'Half day – second half worked'],
  ['leave', 'Leave'],
  ['absent', 'Absent'],
  ['official_duty', 'Official duty'],
  ['work_from_home', 'Work from home'],
  ['training', 'Training'],
  ['business_trip', 'Business trip'],
];

let rowKey = 0;
const newRow = (data) => ({ key: ++rowKey, id: null, time: '', type: 'check_in', overtime: false, ...data });

export default function DayEditor({ target, onClose, onSaved }) {
  const toast = useToast();
  const { fmtDate } = useDateSystem();
  const [rows, setRows] = useState([]);
  const [dayType, setDayType] = useState('');
  const [reason, setReason] = useState('');
  const [day, setDay] = useState(null);
  const [preview, setPreview] = useState(null);
  const [expected, setExpected] = useState(null);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const previewRequest = useRef(0);
  const url = `/workdays/${target.employee_id}/${target.date}`;

  function load() {
    setError('');
    setExpected(null);
    api.get(url).then((res) => {
      const stored = res.data.expected;
      const ignored = new Set(res.data.day.punches.filter((p) => p.ignored).map((p) => p.id));
      setDay(res.data.day);
      setPreview(res.data.day);
      setExpected(stored);
      setRows(stored.punches.filter((p) => !ignored.has(p.id)).map((p) => newRow({ id: p.id, time: p.time.slice(11, 16), type: p.type, overtime: p.overtime })));
      setDayType(stored.day_status === 'half_day' ? `half_day:${stored.half_session || res.data.day.halfSession || 'second'}` : stored.day_status || '');
      setTouched(false);
    }).catch((err) => setError(err.response?.data?.error || 'Could not open this day.'));
  }
  useEffect(load, [url]);

  function body() {
    const [status, half] = dayType.split(':');
    return {
      punches: rows.map(({ id, time, type, overtime }) => ({ id, time, type, overtime })),
      day_status: status || null,
      half_session: half || null,
    };
  }

  const complete = rows.every((row) => row.time);
  useEffect(() => {
    if (!expected || !complete || !touched) return undefined;
    const id = ++previewRequest.current;
    const timer = window.setTimeout(() => {
      api.post(`${url}/preview`, body())
        .then((res) => { if (id === previewRequest.current) setPreview(res.data.day); })
        .catch((err) => { if (id === previewRequest.current) setError(err.response?.data?.error || 'Preview failed.'); });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [rows, dayType]);

  const change = (key, patch) => { setTouched(true); setError(''); setRows((list) => list.map((row) => (row.key === key ? { ...row, ...patch } : row))); };
  const add = (patch) => { setTouched(true); setRows((list) => [...list, newRow(patch)]); };
  const remove = (key) => { setTouched(true); setRows((list) => list.filter((row) => row.key !== key)); };
  const sortByTime = () => setRows((list) => [...list].sort((a, b) => (a.time || '99').localeCompare(b.time || '99')));

  function applyFix(fix) {
    setTouched(true);
    if (fix.action === 'add') add({ time: fix.time || '', type: fix.type });
    else setRows((list) => list.map((row) => (row.id === fix.punchId ? { ...row, type: fix.to, overtime: false } : row)));
  }

  async function save() {
    setError('');
    if (!complete) return setError('Enter a time for every punch, or remove the empty line.');
    if (reason.trim().length < 3) return setError('Write a short reason for the change.');
    setSaving(true);
    try {
      await api.put(url, { ...body(), expected, reason: reason.trim() });
      toast.success('Day saved.');
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const lastType = rows.length ? rows[rows.length - 1].type : 'check_out';

  return (
    <Modal
      open
      width="max-w-2xl"
      title={`Edit day – ${target.emp_name}`}
      subtitle={`${target.emp_code} · ${fmtDate(target.date)}`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!expected}>Save day</Button>
        </>
      )}
    >
      <div className="space-y-4">
        {error && (
          <Alert variant="error">
            {error} <button type="button" className="font-semibold underline" onClick={load}>Reload</button>
          </Alert>
        )}

        {day?.issues.some((issue) => issue.fix) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
            {day.issues.filter((issue) => issue.fix).map((issue, index) => (
              <div key={index} className="flex flex-wrap items-center justify-between gap-2">
                <span>{issue.message}</span>
                <Button size="sm" variant="secondary" onClick={() => applyFix(issue.fix)}>
                  {issue.fix.action === 'add'
                    ? `Add Check Out${issue.fix.time ? ` at ${issue.fix.time}` : ''}`
                    : `Make ${issue.fix.time} a ${issue.fix.to === 'check_in' ? 'Check In' : 'Check Out'}`}
                </Button>
              </div>
            ))}
          </div>
        )}

        <label className="block">
          <span className="label">Day type</span>
          <select className="select" value={dayType} onChange={(e) => { setTouched(true); setDayType(e.target.value); }}>
            {DAY_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>

        <div>
          <p className="label">Punches, in order</p>
          <div className="space-y-2">
            {rows.map((row, index) => (
              <div key={row.key} className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-sm text-slate-500">{index + 1}.</span>
                <span className={`h-3 w-3 rounded-full ${row.type === 'check_in' ? 'bg-red-600' : 'bg-blue-600'}`} />
                <select aria-label={`Punch ${index + 1} type`} className="select w-36" value={row.type} onChange={(e) => change(row.key, { type: e.target.value })}>
                  <option value="check_in">Check In</option>
                  <option value="check_out">Check Out</option>
                </select>
                <input aria-label={`Punch ${index + 1} time`} type="time" className="input w-32" value={row.time} onChange={(e) => change(row.key, { time: e.target.value })} onBlur={sortByTime} />
                <label className="flex items-center gap-1 text-xs text-slate-600">
                  <input type="checkbox" checked={row.overtime} onChange={(e) => change(row.key, { overtime: e.target.checked })} /> overtime
                </label>
                <Button size="xs" variant="ghost" onClick={() => remove(row.key)} aria-label={`Remove punch ${index + 1}`}>Remove</Button>
              </div>
            ))}
            {!rows.length && <p className="text-sm text-slate-500">No punches on this day.</p>}
          </div>
          <Button className="mt-2" size="sm" variant="secondary" onClick={() => add({ type: lastType === 'check_in' ? 'check_out' : 'check_in' })}>+ Add punch</Button>
        </div>

        {preview && (
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="mb-2 text-sm font-semibold">
              After saving: {STATUS[preview.status]?.[0]} {halfDayText(preview) && `· ${halfDayText(preview)}`}
              {preview.kind === 'working' && preview.status !== 'needs_fix' && ` · worked ${duration(preview.workedMinutes)} · short ${duration(preview.shortMinutes)}`}
            </p>
            <Timeline day={preview} />
            {preview.issues.map((issue, index) => <p key={index} className="mt-1 text-xs text-red-700">{issue.message}</p>)}
          </div>
        )}

        <label className="block">
          <span className="label">Reason (required, saved in history)</span>
          <input className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Example: forgot to punch out, confirmed by phone" />
        </label>
      </div>
    </Modal>
  );
}
