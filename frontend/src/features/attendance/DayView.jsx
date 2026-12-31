import { useState } from 'react';
import { DateField, LoadState, STATUS, useLiveData } from './common';
import DayCard, { DayList } from './DayCard';

export default function DayView({ date, onDate, department, refresh, onEdit, onHistory }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const state = useLiveData('/workdays', { date, department_id: department || undefined, refresh });
  const all = state.data?.employees || [];
  const shown = all.filter((day) => (!status || day.status === status)
    && `${day.emp_name} ${day.emp_code}`.toLowerCase().includes(search.toLowerCase()));
  const counts = all.reduce((map, day) => ({ ...map, [day.status]: (map[day.status] || 0) + 1 }), {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <DateField label="Date" value={date} onChange={onDate} />
        <label>
          <span className="label">Search</span>
          <input className="input" placeholder="Name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by result">
        {[['', `All ${all.length}`], ...Object.keys(counts).map((key) => [key, `${STATUS[key]?.[0] || key} ${counts[key]}`])].map(([key, label]) => (
          <button type="button" key={key || 'all'} aria-pressed={status === key} className={status === key ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setStatus(key)}>{label}</button>
        ))}
      </div>
      <LoadState state={state} empty={state.data && !shown.length ? 'No employees to show.' : ''}>
        <DayList>
          {shown.map((day) => <DayCard key={day.employee_id} day={day} onEdit={onEdit} onHistory={onHistory} />)}
        </DayList>
      </LoadState>
    </div>
  );
}
