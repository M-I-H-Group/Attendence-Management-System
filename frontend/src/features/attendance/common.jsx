import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { getSocket } from '../../services/socket';
import { useDateSystem } from '../../context/DateSystemContext';
import BsDatePicker from '../../components/ui/BsDatePicker';
import Alert from '../../components/ui/Alert';

export function duration(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export const STATUS = {
  ok: ['Complete', 'badge-green'],
  short: ['Short', 'badge-yellow'],
  needs_fix: ['Needs fix', 'badge-red'],
  in_progress: ['Working', 'badge-blue'],
  not_in: ['Not in yet', 'badge-gray'],
  absent: ['Absent', 'badge-orange'],
  leave: ['Leave', 'badge-purple'],
  off: ['Day off', 'badge-gray'],
  credited: ['Credited', 'badge-indigo'],
  not_joined: ['Not joined', 'badge-gray'],
  future: ['—', 'badge-gray'],
};

export function halfDayText(day) {
  if (day.dayType !== 'half' || !day.halfSession) return '';
  return day.halfSession === 'first' ? 'Half day · first half' : 'Half day · second half';
}

/** Loads a URL, ignores stale answers, and reloads when punches change. */
export function useLiveData(url, params, enabled = true) {
  const [state, setState] = useState({ data: null, loading: enabled, error: '' });
  const [token, setToken] = useState(0);
  const request = useRef(0);
  const key = JSON.stringify([url, params, enabled]);

  useEffect(() => {
    if (!enabled) { setState({ data: null, loading: false, error: '' }); return; }
    const id = ++request.current;
    setState((old) => ({ ...old, data: old.key === key ? old.data : null, loading: true, error: '' }));
    api.get(url, { params })
      .then((res) => { if (id === request.current) setState({ data: res.data, loading: false, error: '', key }); })
      .catch((err) => {
        if (id === request.current) setState({ data: null, loading: false, error: err.response?.data?.error || 'Could not load attendance.' });
      });
  }, [key, token]);

  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    let timer = null;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 250);
    };
    const events = ['connect', 'attendance:new', 'attendance:changed', 'device:user-imported', 'device:users-bulk-imported', 'device:user-mapped', 'device:user-unmapped'];
    events.forEach((name) => socket.on(name, refresh));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => socket.off(name, refresh));
    };
  }, [reload]);

  return { ...state, reload };
}

export function DateField({ label, value, onChange }) {
  const { isBs, adToBs, bsToAd } = useDateSystem();
  return (
    <div>
      <span className="label">{label}</span>
      {isBs ? (
        <BsDatePicker ariaLabel={label} value={value ? adToBs(value) : ''} onChange={(bs) => onChange(bsToAd(bs))} className="min-w-40" />
      ) : (
        <input aria-label={label} type="date" className="input" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

export function LoadState({ state, empty, children }) {
  if (state.error) return <Alert variant="error">{state.error}</Alert>;
  if (!state.data) return <p className="p-6 text-center text-sm text-slate-500" role="status">Loading…</p>;
  if (empty) return <p className="card p-8 text-center text-sm text-slate-500">{empty}</p>;
  return children;
}
