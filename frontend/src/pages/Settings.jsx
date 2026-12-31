import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import { Input, Select } from '../components/ui/Input';
import PageHeader from '../components/ui/PageHeader';
import { LoadingScreen } from '../components/ui/Spinner';
import { useDateSystem } from '../context/DateSystemContext';
import { useToast } from '../context/ToastContext';
import RemoteAccessSettings from '../features/devices/RemoteAccessSettings';
import ChangePasswordCard from '../components/settings/ChangePasswordCard';
import DateConverter from '../features/settings/DateConverter';
import EmailAlertsSettings from '../features/settings/EmailAlertsSettings';
import { settingsPatch } from '../utils/editSnapshots';

const WEEKDAYS = [
  { label: 'Sun', value: 0 },
  { label: 'Mon', value: 1 },
  { label: 'Tue', value: 2 },
  { label: 'Wed', value: 3 },
  { label: 'Thu', value: 4 },
  { label: 'Fri', value: 5 },
  { label: 'Sat', value: 6 },
];

const GROUP_FALLBACKS = {
  company: {
    id: 'company',
    label: 'Organization',
    icon: 'M3 21h18M6 21V5a2 2 0 012-2h8a2 2 0 012 2v16M9 7h1m-1 4h1m4-4h1m-1 4h1M9 15h1m4 0h1',
  },
  attendance_rules: {
    id: 'attendance_rules',
    label: 'Office hours and rules',
    icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7',
  },
  email_alerts: {
    id: 'email_alerts',
    label: 'Email alerts',
    icon: 'M3 8l9 6 9-6M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  },
  leave: {
    id: 'leave',
    label: 'Leave & Sandwich',
    icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5',
  },
  device: {
    id: 'device',
    label: 'Device Integration',
    icon: 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14',
  },
  regional: {
    id: 'regional',
    label: 'Regional',
    icon: 'M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M21 12a9 9 0 11-18 0',
  },
  rating: {
    id: 'rating',
    label: 'Attendance Rating',
    icon: 'M11.049 2.927l1.519 4.674a1 1 0 00.95.69h4.915l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888 1.518-4.674a1 1 0 00-.363-1.118L3.665 8.29H8.58a1 1 0 00.95-.69l1.519-4.674z',
  },
};

const GROUP_ORDER = [
  'company',
  'attendance_rules',
  'email_alerts',
  'leave',
  'device',
  'regional',
  'rating',
];

const GROUP_DESCRIPTIONS = {
  company: 'Organization identity used throughout the AMS interface and reports.',
  attendance_rules: 'Office hours, lunch, half days and how wrong punches are detected. Changes apply to all days, including past ones. Punches are never altered.',
  email_alerts: 'Mail server and who receives a message about each wrong punch.',
  leave: 'Sandwich-leave behavior that affects attendance classification and deductions.',
  device: 'Connection, polling, retry, and synchronization defaults for biometric terminals.',
  regional: 'Timezone and calendar/date presentation used throughout the application.',
  rating: 'Thresholds used when classifying attendance quality.',
};

function stableStringify(value) {
  return JSON.stringify(
    Object.keys(value || {})
      .sort()
      .reduce((accumulator, key) => {
        accumulator[key] = value[key];
        return accumulator;
      }, {})
  );
}

export default function Settings() {
  const [settings, setSettings] = useState({});
  const [savedSettings, setSavedSettings] = useState({});
  const [meta, setMeta] = useState({});
  const [groups, setGroups] = useState([]);
  const [activeGroup, setActiveGroup] = useState('company');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { load: reloadDateSystem, organizationDefault, preference, setDisplayCalendar } = useDateSystem();
  const toast = useToast();

  useEffect(() => {
    let mounted = true;

    api.get('/settings')
      .then((res) => {
        if (!mounted) return;
        const nextSettings = res.data.settings || {};
        setSettings(nextSettings);
        setSavedSettings(nextSettings);
        setMeta(res.data.meta || {});
        setGroups(res.data.groups || []);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err.response?.data?.error || 'Unable to load settings.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const effectiveGroups = useMemo(() => {
    const serverGroups = new Map((groups || []).map((group) => [group.id, group]));
    const groupsWithFields = new Set(Object.values(meta).map((field) => field.group).filter(Boolean));

    return GROUP_ORDER
      .filter((id) => id === 'email_alerts' || groupsWithFields.has(id))
      .map((id) => ({
        ...(GROUP_FALLBACKS[id] || { id, label: id }),
        ...serverGroups.get(id),
      }));
  }, [groups, meta]);

  useEffect(() => {
    if (effectiveGroups.length === 0) return;
    if (activeGroup !== 'account' && !effectiveGroups.some((group) => group.id === activeGroup)) {
      setActiveGroup(effectiveGroups[0].id);
    }
  }, [activeGroup, effectiveGroups]);

  const dirty = useMemo(
    () => stableStringify(settings) !== stableStringify(savedSettings),
    [savedSettings, settings]
  );

  useEffect(() => {
    if (!dirty) return undefined;

    const handler = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  async function handleSave() {
    if (!dirty) return;

    setSaving(true);
    setError('');

    try {
      const res = await api.put('/settings', settingsPatch(settings, savedSettings));
      const nextSettings = res.data.settings || settings;
      setSettings(nextSettings);
      setSavedSettings(nextSettings);
      await Promise.resolve(reloadDateSystem());
      toast.success('Settings saved successfully.');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  function discardChanges() {
    setSettings(savedSettings);
    setError('');
    toast.info('Unsaved settings changes were discarded.');
  }

  function update(key, value) {
    setSettings((previous) => ({ ...previous, [key]: value }));
  }

  function toggleWeekendDay(dayValue) {
    const current = (settings.weekend_days || '0,6')
      .split(',')
      .map(Number)
      .filter(Number.isFinite);

    const next = current.includes(dayValue)
      ? current.filter((value) => value !== dayValue)
      : [...current, dayValue];

    update('weekend_days', next.sort((a, b) => a - b).join(','));
  }

  function renderField(key, field) {
    if (!field) return null;

    const value = settings[key] ?? '';

    if (field.type === 'toggle') {
      const checked = value === 'true';
      return (
        <div className="flex items-center justify-between gap-5 rounded-xl border border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900">{field.label}</p>
            {field.help && <p className="mt-1 text-xs leading-5 text-slate-500">{field.help}</p>}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={field.label}
            onClick={() => update(key, checked ? 'false' : 'true')}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${checked ? 'bg-blue-600' : 'bg-slate-300'}`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`}
            />
          </button>
        </div>
      );
    }

    if (field.type === 'weekdays') {
      const selectedDays = (settings.weekend_days || '0,6').split(',').map(Number);
      return (
        <div>
          <p className="label">{field.label}</p>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((day) => {
              const selected = selectedDays.includes(day.value);
              return (
                <button
                  key={day.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleWeekendDay(day.value)}
                  className={`h-10 min-w-10 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${selected
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {day.label}
                </button>
              );
            })}
          </div>
          {field.help && <p className="mt-1.5 text-xs leading-5 text-slate-500">{field.help}</p>}
        </div>
      );
    }

    if (field.type === 'select') {
      return (
        <Select
          label={field.label}
          hint={field.help}
          value={value}
          onChange={(event) => update(key, event.target.value)}
        >
          {(field.options || []).map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </Select>
      );
    }

    return (
      <Input
        label={field.label}
        hint={field.help}
        type={field.type === 'number' ? 'number' : field.type === 'time' ? 'time' : 'text'}
        value={value}
        min={field.min}
        max={field.max}
        step={field.step || (field.type === 'number' ? 1 : undefined)}
        placeholder={field.placeholder || ''}
        onChange={(event) => update(key, event.target.value)}
      />
    );
  }

  if (loading) return <LoadingScreen message="Loading settings..." />;

  const currentGroup = effectiveGroups.find((group) => group.id === activeGroup);
  const groupFields = Object.entries(meta).filter(([, field]) => field.group === activeGroup);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Choose a section, change it, then save."
      />

      {error && (
        <Alert
          variant="danger"
          title="Settings action failed"
          actions={<Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>}
        >
          {error}
        </Alert>
      )}

      <nav className="flex flex-wrap gap-2" aria-label="Settings sections">
        {[...effectiveGroups, { id: 'account', label: 'My password' }].map((group) => (
          <button
            key={group.id}
            type="button"
            aria-current={activeGroup === group.id ? 'page' : undefined}
            onClick={() => setActiveGroup(group.id)}
            className={`tab ${activeGroup === group.id ? 'tab-active' : ''}`}
          >
            {group.label}
          </button>
        ))}
      </nav>

        <div className="max-w-4xl space-y-4">
          {activeGroup === 'account' && <ChangePasswordCard />}
          {activeGroup === 'email_alerts' && <EmailAlertsSettings />}
          {!['account', 'email_alerts'].includes(activeGroup) && <Card
            title={currentGroup?.label || 'Settings'}
            subtitle={GROUP_DESCRIPTIONS[activeGroup] || 'Organization-wide configuration.'}
          >
            {groupFields.length === 0 ? (
              <div className="empty">No implemented settings are available in this section.</div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2">
                {groupFields.map(([key, field]) => (
                  <div
                    key={key}
                    className={field.type === 'toggle' || field.type === 'weekdays' ? 'md:col-span-2' : ''}
                  >
                    {renderField(key, field)}
                  </div>
                ))}
              </div>
            )}
          </Card>}

          {activeGroup === 'regional' && (
            <>
              <Card title="Display calendar" subtitle="The header switch affects this browser only. Organization Date System remains the default and report export setting.">
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
                  <span>{preference ? `This browser: ${preference}` : `Using organization default: ${organizationDefault}`}</span>
                  <Button variant="secondary" size="sm" disabled={!preference} onClick={() => setDisplayCalendar(null)}>Use organization default</Button>
                </div>
              </Card>
              <DateConverter />
            </>
          )}

          {activeGroup === 'device' && (
            <>
              <Card
                title="Physical device management"
                subtitle="Connection defaults live here. Device users, mappings, live state, and log pulls are managed in Devices."
              >
                <Link to="/devices" className="btn-secondary btn-sm">Open Devices</Link>
              </Card>
              <RemoteAccessSettings />
            </>
          )}
        </div>

      {dirty && (
        <div className="sticky bottom-4 z-20 rounded-xl border border-blue-200 bg-white p-3 shadow-lg">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-900">Unsaved settings changes</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Save these organization-wide changes or discard them to restore the last saved configuration.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={discardChanges} disabled={saving}>Discard</Button>
              <Button onClick={handleSave} loading={saving}>Save changes</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
