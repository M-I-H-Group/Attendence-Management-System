import { useEffect, useState } from 'react';
import api from '../services/api';
import PageHeader from '../components/ui/PageHeader';
import Button from '../components/ui/Button';
import { LoadingScreen } from '../components/ui/Spinner';
import { useDateSystem } from '../context/DateSystemContext';

const WEEKDAYS = [
  { label: 'Sun', value: 0 }, { label: 'Mon', value: 1 }, { label: 'Tue', value: 2 },
  { label: 'Wed', value: 3 }, { label: 'Thu', value: 4 }, { label: 'Fri', value: 5 }, { label: 'Sat', value: 6 },
];

export default function Settings() {
  const [settings, setSettings] = useState({});
  const [meta, setMeta] = useState({});
  const [groups, setGroups] = useState([]);
  const [activeGroup, setActiveGroup] = useState('work_schedule');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const { load: reloadDateSystem } = useDateSystem();

  useEffect(() => {
    api.get('/settings').then(res => {
      setSettings(res.data.settings);
      setMeta(res.data.meta || {});
      setGroups(res.data.groups || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const res = await api.put('/settings', settings);
      setSettings(res.data.settings);
      reloadDateSystem();
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  function update(key, value) {
    setSettings(s => ({ ...s, [key]: value }));
    setSaved(false);
  }

  function toggleWeekendDay(dayValue) {
    const current = (settings.weekend_days || '0,6').split(',').map(Number);
    const next = current.includes(dayValue)
      ? current.filter(v => v !== dayValue)
      : [...current, dayValue];
    update('weekend_days', next.sort().join(','));
  }

  function renderField(key, field) {
    if (!field) return null;
    const value = settings[key] ?? '';

    switch (field.type) {
      case 'text':
        return (
          <input type="text" value={value} onChange={(e) => update(key, e.target.value)}
            placeholder={field.placeholder || ''} className="input" />
        );
      case 'time':
        return (
          <input type="time" value={value} onChange={(e) => update(key, e.target.value)} className="input" />
        );
      case 'number':
        return (
          <input type="number" value={value} onChange={(e) => update(key, e.target.value)}
            min={field.min} max={field.max} step={field.step || 1} className="input" />
        );
      case 'toggle':
        return (
          <label className="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" checked={value === 'true'} onChange={(e) => update(key, e.target.checked ? 'true' : 'false')} className="sr-only peer" />
            <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
          </label>
        );
      case 'select': {
        const options = field.options || [];
        return (
          <select value={value} onChange={(e) => update(key, e.target.value)} className="select">
            {options.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        );
      }
      case 'weekdays':
        return (
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map(day => {
              const selected = (settings.weekend_days || '0,6').split(',').map(Number).includes(day.value);
              return (
                <button key={day.value} type="button" onClick={() => toggleWeekendDay(day.value)}
                  className={`w-10 h-10 rounded-xl text-sm font-medium border transition-colors ${
                    selected ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-gray-50 text-gray-500 border-gray-200 hover:border-gray-300 hover:bg-gray-100'
                  }`}>
                  {day.label}
                </button>
              );
            })}
          </div>
        );
      default:
        return (
          <input type="text" value={value} onChange={(e) => update(key, e.target.value)} className="input" />
        );
    }
  }

  if (loading) return <LoadingScreen message="Loading settings..." />;

  const currentGroup = groups.find(g => g.id === activeGroup);
  const groupFields = Object.entries(meta).filter(([, f]) => f.group === activeGroup);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="System Configuration"
        subtitle="Customize all organization-wide settings and preferences"
        actions={
          <Button onClick={handleSave} loading={saving}>Save All Settings</Button>
        }
      />

      {error && (
        <div className="card !p-4 flex items-center gap-3 border-red-200 bg-red-50">
          <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
          <p className="text-red-600 text-sm flex-1">{error}</p>
          <Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button>
        </div>
      )}

      {saved && (
        <div className="card !p-4 flex items-center gap-3 bg-emerald-50 border-emerald-200">
          <svg className="w-5 h-5 text-emerald-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          <p className="text-emerald-700 text-sm font-medium">All settings saved successfully</p>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-6">
        <div className="lg:w-56 flex-shrink-0 space-y-1">
          {groups.map(group => {
            const count = Object.values(meta).filter(f => f.group === group.id).length;
            return (
              <button key={group.id} onClick={() => setActiveGroup(group.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${
                  activeGroup === group.id ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'text-gray-600 hover:bg-gray-50 border border-transparent'
                }`}>
                <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={group.icon} />
                </svg>
                <div className="flex-1 min-w-0">
                  <p className="truncate">{group.label}</p>
                  <p className="text-[10px] text-gray-400">{count} settings</p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-w-0">
          <div className="card overflow-hidden">
            <div className="card-header">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center">
                  <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={currentGroup?.icon || 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z'} />
                  </svg>
                </div>
                <div>
                  <h3 className="font-semibold text-gray-800">{currentGroup?.label || 'Settings'}</h3>
                  <p className="text-xs text-gray-400">{groupFields.length} configuration options</p>
                </div>
              </div>
            </div>
            <div className="p-6">
              {groupFields.length === 0 ? (
                <div className="empty">No settings in this group</div>
              ) : (
                <div className="space-y-5">
                  {groupFields.map(([key, field]) => (
                    <div key={key} className={field.type === 'toggle' ? 'flex items-center justify-between gap-4 py-2' : ''}>
                      {field.type === 'toggle' ? (
                        <>
                          <div>
                            <p className="text-sm font-medium text-gray-700">{field.label}</p>
                            {field.help && <p className="text-xs text-gray-400 mt-0.5">{field.help}</p>}
                          </div>
                          {renderField(key, field)}
                        </>
                      ) : (
                        <div>
                          <label className="label">{field.label}</label>
                          {renderField(key, field)}
                          {field.help && <p className="text-xs text-gray-400 mt-1">{field.help}</p>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {activeGroup === 'work_schedule' && settings.shift_start && settings.shift_end && (
            <div className="card overflow-hidden mt-6 space-y-4">
              <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="font-semibold text-blue-800">Split-shift punch policy</h4>
                    <p className="text-sm text-blue-700 mt-1">
                      {settings.enable_split_shift_punching === 'true'
                        ? `Enabled for up to ${settings.max_daily_punch_sessions || '1'} session${(settings.max_daily_punch_sessions || '1') === '1' ? '' : 's'} per day.`
                        : 'Disabled. The system will use a single check-in/check-out pair per day.'}
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${settings.enable_split_shift_punching === 'true' ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 border border-blue-200'}`}>
                    {settings.enable_split_shift_punching === 'true' ? 'Enabled' : 'Single session'}
                  </span>
                </div>
              </div>
              <div className="card-header">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center">
                    <svg className="w-4 h-4 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <h3 className="font-semibold text-gray-800">Shift Summary</h3>
                </div>
              </div>
              <div className="p-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <span className="dot bg-emerald-500" />
                    <div>
                      <p className="text-xs text-gray-500">On Time</p>
                      <p className="text-sm font-medium text-gray-800">Check-in before {settings.shift_start}{settings.enable_grace_period === 'true' ? ` + ${settings.grace_period_minutes} min grace` : ''}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <span className="dot bg-amber-500" />
                    <div>
                      <p className="text-xs text-gray-500">Late</p>
                      <p className="text-sm font-medium text-gray-800">Check-in after {settings.shift_start} + {settings.late_threshold_minutes} min</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <span className="dot bg-blue-500" />
                    <div>
                      <p className="text-xs text-gray-500">Full Day</p>
                      <p className="text-sm font-medium text-gray-800">{settings.shift_start} to {settings.shift_end} ({settings.working_hours_full_day}h)</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <span className="dot bg-purple-500" />
                    <div>
                      <p className="text-xs text-gray-500">Overtime</p>
                      <p className="text-sm font-medium text-gray-800">More than {settings.overtime_threshold_hours} hours</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl sm:col-span-2">
                    <span className="dot bg-gray-400" />
                    <div>
                      <p className="text-xs text-gray-500">Weekends</p>
                      <p className="text-sm font-medium text-gray-800">
                        {WEEKDAYS.filter(d => (settings.weekend_days || '0,6').split(',').map(Number).includes(d.value)).map(d => d.label).join(', ') || 'None'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card overflow-hidden border-red-200">
        <div className="card-header">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center">
              <svg className="w-4 h-4 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <div>
              <h3 className="font-semibold text-gray-800">Danger Zone</h3>
              <p className="text-xs text-gray-400">Irreversible actions</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
