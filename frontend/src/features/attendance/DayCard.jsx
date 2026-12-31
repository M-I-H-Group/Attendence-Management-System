import { useDateSystem } from '../../context/DateSystemContext';
import Button from '../../components/ui/Button';
import { STATUS, duration, halfDayText } from './common';

// Red circle = Check In, blue circle = Check Out. Solid line = at work,
// dashed line = away, dashed circle with "?" = a punch that is missing.
// Every column has the same label strip, circle row and time row, so the line
// runs straight through any number of punches.
function Node({ circle, caption, title }) {
  return (
    <div className="flex w-12 shrink-0 flex-col items-center" title={title}>
      <span className="h-4" />
      <span className="flex h-9 items-center">{circle}</span>
      <span className="mt-1 whitespace-nowrap text-xs font-semibold text-slate-800">{caption}</span>
    </div>
  );
}

function Punch({ item }) {
  const isIn = item.type === 'check_in';
  const edited = ['manual', 'override'].includes(item.source);
  return (
    <Node
      title={`${isIn ? 'Check In' : 'Check Out'} ${item.time}${edited ? ' (edited by admin)' : ''}`}
      caption={`${item.time}${edited ? ' *' : ''}`}
      circle={(
        <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[10px] font-bold text-white ring-4 ${isIn ? 'bg-red-600 ring-red-100' : 'bg-blue-600 ring-blue-100'}`}>
          {isIn ? 'IN' : 'OUT'}
        </span>
      )}
    />
  );
}

function Line({ label, className, tone = 'text-slate-500' }) {
  return (
    <div className="flex min-w-16 max-w-40 flex-1 flex-col items-center">
      <span className={`h-4 whitespace-nowrap px-1 text-[11px] ${tone}`}>{label}</span>
      <span className="flex h-9 w-full items-center"><span className={`w-full border-t-2 ${className}`} /></span>
    </div>
  );
}

export function Timeline({ day }) {
  const overtime = day.punches.filter((punch) => punch.overtime && !punch.ignored);
  if (!day.timeline.length && !overtime.length) return <p className="py-3 text-sm text-slate-400">No punches.</p>;
  return (
    <div className="flex flex-wrap items-start gap-y-2 px-1 pb-1">
      {day.timeline.map((item, index) => {
        if (item.kind === 'punch') return <Punch key={index} item={item} />;
        if (item.kind === 'missing') {
          const label = item.type === 'check_in' ? 'Check In' : 'Check Out';
          return (
            <div key={index} className="flex shrink-0 items-start">
              <Line className="border-dashed border-red-300" />
              <Node
                title={`Missing ${label}`}
                caption={<span className="text-[11px] text-red-700">no {item.type === 'check_in' ? 'IN' : 'OUT'}</span>}
                circle={<span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-dashed border-red-500 bg-white font-bold text-red-600">?</span>}
              />
            </div>
          );
        }
        if (item.kind === 'open') return <Line key={index} label="still in" tone="text-blue-700" className="border-dotted border-blue-400" />;
        if (item.kind === 'work') return <Line key={index} label={duration(item.minutes)} className="border-slate-400" />;
        return <Line key={index} label={`${item.lunch ? 'lunch' : 'away'} ${duration(item.minutes)}`} tone="font-semibold text-amber-700" className="border-dashed border-amber-500" />;
      })}
      {overtime.length > 0 && (
        <div className="ml-4 flex shrink-0 items-start gap-2 border-l border-slate-200 pl-3">
          <span className="mt-6 text-xs text-slate-500">Overtime</span>
          {overtime.map((punch, index) => <Punch key={index} item={punch} />)}
        </div>
      )}
    </div>
  );
}

/** Every time the person was away, with its own length. No limit on how many. */
function AwayList({ day }) {
  const gaps = day.timeline
    .map((item, index) => ({ item, from: day.timeline[index - 1]?.time, to: day.timeline[index + 1]?.time }))
    .filter(({ item }) => item.kind === 'away');
  if (!gaps.length) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
      <span>Away {gaps.length} {gaps.length === 1 ? 'time' : 'times'}:</span>
      {gaps.map(({ item, from, to }) => (
        <span key={from} className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
          {from}–{to} · {duration(item.minutes)}{item.lunch ? ' (lunch)' : ''}
        </span>
      ))}
    </p>
  );
}

export function DayList({ children }) {
  return <div className="card divide-y divide-slate-100">{children}</div>;
}

export default function DayCard({ day, title, onEdit, onHistory }) {
  const { fmtDate, isBs } = useDateSystem();
  const [statusLabel, statusClass] = STATUS[day.status] || [day.status, 'badge-gray'];
  const half = halfDayText(day);
  const editable = !['future', 'not_joined'].includes(day.status);
  const weekday = new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  const quiet = day.status === 'off' && !day.punches.length;
  const shortDate = isBs ? fmtDate(day.date)
    : new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  const heading = title === 'date' ? shortDate : day.emp_name;
  const sub = title === 'date' ? weekday : [day.emp_code, title === 'both' ? shortDate : day.department_name].filter(Boolean).join(' · ');

  return (
    <article className={`grid gap-3 px-4 lg:grid-cols-[170px_minmax(0,1fr)_170px] ${quiet ? 'py-2' : 'py-4'}`} aria-label={`${day.emp_name} ${day.date}`}>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-900">{heading}</p>
        <p className="truncate text-xs text-slate-500">{sub}</p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          <span className={statusClass}>{statusLabel}</span>
          {half && <span className="badge-indigo">{half}</span>}
          {day.isLate && <span className="badge-orange">Late {duration(day.lateMinutes)}</span>}
        </div>
      </div>

      <div className="min-w-0">
        {!quiet && <Timeline day={day} />}
        <AwayList day={day} />
        {day.issues.length > 0 && (
          <ul className="mt-2 space-y-1">
            {day.issues.map((issue, index) => (
              <li key={index} className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
                <span className="font-semibold">{issue.message}</span> <span className="text-red-700">{issue.suggestion}</span>
              </li>
            ))}
          </ul>
        )}
        {!quiet && day.notes.length > 0 && <p className="mt-2 text-xs leading-5 text-slate-400">{day.notes.map((note) => note.message).join(' ')}</p>}
        {day.dayStatusNote && <p className="mt-1 text-xs text-slate-500">Admin note: {day.dayStatusNote}</p>}
      </div>

      <div className="flex items-center justify-between gap-3 lg:flex-col lg:items-end lg:justify-start">
        <div className="lg:text-right">
          {day.kind === 'off' && day.extraMinutes > 0 && <p className="text-xs text-slate-500">Extra {duration(day.extraMinutes)}</p>}
          {['working', 'credited'].includes(day.kind) && day.status !== 'not_in' && (
            <>
              <p className="text-xs text-slate-500">{day.status === 'in_progress' ? 'So far' : 'Worked'} {duration(day.workedMinutes)} of {duration(day.requiredMinutes)}</p>
              {day.shortMinutes !== null && day.shortMinutes !== undefined && day.status !== 'in_progress' && (
                <p className={`text-base font-bold ${day.shortMinutes ? 'text-red-700' : 'text-emerald-700'}`}>
                  {day.shortMinutes ? `−${duration(day.shortMinutes)}` : 'No difference'}
                </p>
              )}
            </>
          )}
          {day.otMinutes > 0 && <p className="text-xs text-indigo-700">Overtime {duration(day.otMinutes)}</p>}
        </div>
        {editable && (
          <div className="flex gap-1">
            {onHistory && <Button variant="ghost" size="sm" onClick={() => onHistory(day)}>History</Button>}
            {onEdit && <Button variant={day.status === 'needs_fix' ? 'primary' : 'secondary'} size="sm" onClick={() => onEdit(day)}>{day.status === 'needs_fix' ? 'Fix' : 'Edit'}</Button>}
          </div>
        )}
      </div>
    </article>
  );
}
