import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useDateSystem } from '../../context/DateSystemContext';
import { getSocket } from '../../services/socket';
import StatusPulse from '../ui/StatusPulse';

const TITLES = {
  '/': 'Dashboard',
  '/employees': 'Employees',
  '/departments': 'Departments',
  '/attendance': 'Daily Records',
  '/punctuality': 'Punctuality Leaderboard',
  '/monthly-summary': 'Monthly Summary',
  '/holidays': 'Holidays',
  '/leaves': 'Leave (Auto-Derived)',
  '/devices': 'Devices',
  '/settings': 'Settings',
};

export default function Topbar({ onToggleSidebar }) {
  const { fmtDate } = useDateSystem();
  const location = useLocation();
  const [devices, setDevices] = useState({});

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = (payload) => {
      setDevices((prev) => {
        const next = { ...prev };
        if (payload && payload.deviceId) {
          next[payload.deviceId] = payload.status || 'disconnected';
        }
        return next;
      });
    };
    socket.on('device:status', handler);
    return () => socket.off('device:status', handler);
  }, []);

  const statuses = Object.values(devices);
  const online = statuses.filter((s) => s === 'realtime' || s === 'connected' || s === 'polling' || s === 'syncing').length;
  const total = statuses.length;
  const title = TITLES[location.pathname] || 'Dashboard';

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between h-16 px-4 bg-white/80 backdrop-blur-xl border-b border-slate-200/70 sm:px-6 supports-[backdrop-filter]:bg-white/70">
      <div className="flex items-center gap-3">
        <button onClick={onToggleSidebar} className="p-2 -ml-2 rounded-lg hover:bg-gray-100 lg:hidden" aria-label="Toggle sidebar">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
        <div>
          <p className="text-[10px] uppercase tracking-[0.16em] font-bold text-slate-400">Attendance Management</p>
          <h1 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-slate-950">{title}</h1>
        </div>
      </div>
      <div className="flex items-center gap-4">
        {total > 0 && (
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/85 border border-slate-200 shadow-sm">
            <StatusPulse
              active={online > 0}
              label={`${online}/${total} device${total !== 1 ? 's' : ''} online`}
              className="text-xs font-semibold text-slate-600"
            />
          </div>
        )}
        <div className="flex items-center gap-2 text-sm font-medium text-slate-500 bg-white/70 border border-slate-200 rounded-xl px-3 py-1.5 shadow-sm">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
          <span className="hidden sm:inline">{fmtDate(new Date())}</span>
        </div>
      </div>
    </header>
  );
}
