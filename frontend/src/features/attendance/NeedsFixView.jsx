import { LoadState } from './common';
import DayCard, { DayList } from './DayCard';

export default function NeedsFixView({ state, onEdit, onHistory }) {
  const days = state.data?.days || [];
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">Wrong punches from the last 31 days. These days are left out of totals until fixed.</p>
      <LoadState state={state} empty={state.data && !days.length ? 'Nothing to fix. 🎉' : ''}>
        <DayList>
          {days.map((day) => <DayCard key={`${day.employee_id}-${day.date}`} day={day} title="both" onEdit={onEdit} onHistory={onHistory} />)}
        </DayList>
      </LoadState>
    </div>
  );
}
