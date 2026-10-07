import { Routes, Route } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout';
import Dashboard from './pages/Dashboard';
import Departments from './pages/Departments';
import Employees from './pages/Employees';
import Attendance from './pages/Attendance';
import Holidays from './pages/Holidays';
import Leaves from './pages/Leaves';
import Devices from './pages/Devices';
import MonthlySummary from './pages/MonthlySummary';
import Punctuality from './pages/Punctuality';
import Settings from './pages/Settings';

export default function App() {
  return (
    <Routes>
      <Route element={<DashboardLayout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/departments" element={<Departments />} />
        <Route path="/employees" element={<Employees />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/monthly-summary" element={<MonthlySummary />} />
        <Route path="/punctuality" element={<Punctuality />} />
        <Route path="/holidays" element={<Holidays />} />
        <Route path="/leaves" element={<Leaves />} />
        <Route path="/devices" element={<Devices />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
    </Routes>
  );
}
