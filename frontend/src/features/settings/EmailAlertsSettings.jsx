import { useEffect, useState } from 'react';
import api from '../../services/api';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import { Input, Select } from '../../components/ui/Input';
import { useToast } from '../../context/ToastContext';

const STATUS_CLASS = { sent: 'badge-green', pending: 'badge-blue', failed: 'badge-red', skipped: 'badge-gray' };
const PROVIDERS = {
  gmail: { label: 'Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls' },
  microsoft: { label: 'Microsoft 365', host: 'smtp.office365.com', port: 587, security: 'starttls' },
  other: { label: 'Other server' },
};
const providerOf = (host) => Object.keys(PROVIDERS).find((key) => PROVIDERS[key].host === host) || 'other';

function Section({ title, children }) {
  return (
    <section className="space-y-4 px-5 py-5">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {children}
    </section>
  );
}

export default function EmailAlertsSettings() {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [provider, setProvider] = useState('gmail');
  const [password, setPassword] = useState('');
  const [testTo, setTestTo] = useState('');
  const [emails, setEmails] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const loadLog = () => api.get('/alerts/log').then((res) => setEmails(res.data.emails || [])).catch(() => {});
  useEffect(() => {
    api.get('/alerts/settings')
      .then((res) => {
        setForm(res.data);
        setProvider(res.data.host ? providerOf(res.data.host) : 'gmail');
      })
      .catch((err) => setError(err.response?.data?.error || 'Could not load email settings.'));
    loadLog();
  }, []);

  if (!form) return error ? <Alert variant="error">{error}</Alert> : <p className="card p-5 text-sm text-slate-500">Loading email settings…</p>;

  const set = (patch) => setForm((old) => ({ ...old, ...patch }));
  const field = (key) => ({ value: form[key] ?? '', onChange: (e) => set({ [key]: e.target.value }) });
  const check = (key, label) => (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={Boolean(form[key])} onChange={(e) => set({ [key]: e.target.checked })} /> {label}
    </label>
  );

  async function run(name, work) {
    setError('');
    setBusy(name);
    try {
      await work();
    } catch (err) {
      setError(err.response?.data?.error || 'Request failed.');
    } finally {
      setBusy('');
    }
  }

  async function store() {
    const preset = PROVIDERS[provider];
    const server = preset.host ? { host: preset.host, port: preset.port, security: preset.security } : { host: form.host, port: form.port, security: form.security };
    const res = await api.put('/alerts/settings', {
      ...form, ...server, port: Number(server.port), from_email: form.from_email || form.username, password,
    });
    setForm(res.data);
    setPassword('');
  }

  const save = () => run('save', async () => {
    await store();
    toast.success('Email settings saved.');
  });
  const test = () => run('test', async () => {
    await store();
    const res = await api.post('/alerts/test', { to: testTo.trim() });
    toast.success(res.data.message);
    await loadLog();
  });
  const retry = (id) => run(`retry-${id}`, async () => {
    await api.post(`/alerts/log/${id}/retry`);
    toast.success('Will be sent again within a minute.');
    await loadLog();
  });

  return (
    <div className="max-w-2xl space-y-4">
      <div className="card divide-y divide-slate-100">
        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <div>
            <h2 className="font-semibold text-slate-900">Email alerts</h2>
            <p className="text-sm text-slate-500">One email for each wrong punch: name, employee ID, mistake and what to do.</p>
          </div>
          <button
            type="button" role="switch" aria-checked={Boolean(form.enabled)} aria-label="Send email alerts"
            onClick={() => set({ enabled: !form.enabled })}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${form.enabled ? 'bg-blue-600' : 'bg-slate-300'}`}
          >
            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${form.enabled ? 'translate-x-5' : ''}`} />
          </button>
        </div>

        <Section title="1. Sending account">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Mail provider">
            {Object.entries(PROVIDERS).map(([key, item]) => (
              <button key={key} type="button" aria-pressed={provider === key} className={provider === key ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setProvider(key)}>{item.label}</button>
            ))}
          </div>
          {provider === 'other' && (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_90px_180px]">
              <Input label="SMTP server" placeholder="mail.company.com" {...field('host')} />
              <Input label="Port" type="number" {...field('port')} />
              <Select label="Security" {...field('security')}>
                <option value="starttls">STARTTLS</option>
                <option value="tls">SSL/TLS</option>
                <option value="none">None (testing only)</option>
              </Select>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Email / username" autoComplete="off" {...field('username')} />
            <Input label="Password" type="password" revealable autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder={form.has_password ? 'Saved (leave empty to keep)' : ''} hint={provider === 'other' ? undefined : 'Use an app password, not your normal one.'} />
            <Input label="Sender name" placeholder="MIH Attendance" {...field('from_name')} />
            <Input label="Sender email" type="email" placeholder="Same as username" {...field('from_email')} />
          </div>
        </Section>

        <Section title="2. Who receives it">
          {check('send_to_employee', 'The employee (needs an email on the Employees page)')}
          {check('send_to_admin', 'Admins')}
          {form.send_to_admin ? <Input label="Admin email addresses" placeholder="hr@company.com, lead@company.com" {...field('admin_emails')} /> : null}
        </Section>

        <Section title="3. Check that it works">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1"><Input label="Send a test email to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></div>
            <Button variant="secondary" onClick={test} loading={busy === 'test'} disabled={!testTo.trim()}>Save and send test</Button>
          </div>
          {error && <Alert variant="error">{error}</Alert>}
        </Section>

        <div className="flex justify-end px-5 py-4">
          <Button onClick={save} loading={busy === 'save'}>Save</Button>
        </div>
      </div>

      <details className="card px-5 py-4" onToggle={(e) => e.currentTarget.open && loadLog()}>
        <summary className="cursor-pointer text-sm font-semibold text-slate-900">Sent emails ({emails.length})</summary>
        {!emails.length && <p className="mt-3 text-sm text-slate-500">No emails yet.</p>}
        <ul className="mt-2 divide-y divide-slate-100">
          {emails.map((email) => (
            <li key={email.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate">{email.subject}</p>
                <p className="truncate text-xs text-slate-500">{email.recipients || ''} {email.last_error ? `· ${email.last_error}` : ''}</p>
              </div>
              <span className={STATUS_CLASS[email.status] || 'badge-gray'}>{email.status}</span>
              {['failed', 'skipped'].includes(email.status) && <Button size="xs" variant="secondary" onClick={() => retry(email.id)}>Send again</Button>}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
