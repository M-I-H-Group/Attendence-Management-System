import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import { useDateSystem } from '../context/DateSystemContext';
import { safeFullMonth } from '../utils/calendarPreference';
import { todayLocal, toDateStrLocal } from '../utils/date';
import AttendanceHistoryPanel from '../features/attendance/AttendanceHistoryPanel';
import BulkMarkModal from '../features/attendance/BulkMarkModal';
import DayEditor from '../features/attendance/DayEditor';
import DayView from '../features/attendance/DayView';
import MonthlyView from '../features/attendance/MonthlyView';
import NeedsFixView from '../features/attendance/NeedsFixView';
import PersonView from '../features/attendance/PersonView';
import { useLiveData } from '../features/attendance/common';

const TABS = [['day', 'Day'], ['person', 'Person'], ['fix', 'Needs fix'], ['month', 'Monthly report']];

export default function Attendance() {
  const [query, setQuery] = useSearchParams();
  const { dateSystem } = useDateSystem();
  const today = todayLocal();
  const linked = query.get('from') && query.get('to');
  // Old links used view=records / view=formatted for a date range.
  const requested = query.get('view');
  const [tab, setTab] = useState(TABS.some(([key]) => key === requested) ? requested : linked ? 'person' : 'day');
  const [date, setDate] = useState(today);
  const [range, setRange] = useState(() => (linked ? { from: query.get('from'), to: query.get('to') } : safeFullMonth(today, dateSystem) || { from: today, to: today }));
  const [employeeId, setEmployeeId] = useState(query.get('employee_id') || '');
  const [department, setDepartment] = useState('');
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    api.get('/employees', { params: { page: 1, page_size: 5000 } })
      .then((res) => setEmployees((res.data.employees || []).filter((e) => e.is_active)))
      .catch(() => setEmployees([]));
    api.get('/departments').then((res) => setDepartments(res.data.departments || [])).catch(() => setDepartments([]));
  }, [refresh]);

  const start = new Date(`${today}T12:00:00`);
  start.setDate(start.getDate() - 30);
  const fixState = useLiveData('/workdays/needs-fix', { from: toDateStrLocal(start), to: today, department_id: department || undefined, refresh });
  const fixCount = fixState.data?.days.length || 0;

  const openTab = (key) => {
    setTab(key);
    setQuery({ view: key }, { replace: true });
  };
  const saved = () => setRefresh((value) => value + 1);
  const showHistory = (day) => setHistory({ mode: 'employee', employeeId: day.employee_id, date: day.date, employeeName: day.emp_name });

  return (
    <div>
      <PageHeader
        title="Attendance"
        subtitle="Red circle = Check In, blue circle = Check Out."
        actions={<Button variant="secondary" onClick={() => setBulk(true)}>Add for several people</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist">
          {TABS.map(([key, label]) => (
            <button type="button" role="tab" aria-selected={tab === key} key={key} className={`tab ${tab === key ? 'tab-active' : ''}`} onClick={() => openTab(key)}>
              {label}
              {key === 'fix' && fixCount > 0 && <span className="badge-red ml-2">{fixCount}</span>}
            </button>
          ))}
        </div>
        {tab !== 'person' && (
          <select aria-label="Department" className="select w-52" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
      </div>

      {tab === 'day' && <DayView date={date} onDate={setDate} department={department} refresh={refresh} onEdit={setEditing} onHistory={showHistory} />}
      {tab === 'person' && (
        <PersonView employees={employees} employeeId={employeeId} onEmployee={setEmployeeId} range={range} onRange={setRange}
          today={today} refresh={refresh} onEdit={setEditing} onHistory={showHistory} />
      )}
      {tab === 'fix' && <NeedsFixView state={fixState} onEdit={setEditing} onHistory={showHistory} />}
      {tab === 'month' && <MonthlyView today={today} department={department} refresh={refresh} onEdit={setEditing} />}

      {editing && <DayEditor target={editing} onClose={() => setEditing(null)} onSaved={saved} />}
      {bulk && <BulkMarkModal employees={employees} today={today} onClose={() => setBulk(false)} onSaved={saved} />}
      {history && <AttendanceHistoryPanel key={`${history.employeeId}-${history.date}`} target={history} onClose={() => setHistory(null)} />}
    </div>
  );
}
