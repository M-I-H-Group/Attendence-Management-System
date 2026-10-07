import { lazy } from 'react';
import { Routes, Route } from 'react-router-dom';
import DashboardLayout from './components/layout/DashboardLayout';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Departments = lazy(() => import('./pages/Departments'));
const Employees = lazy(() => import('./pages/Employees'));
const Attendance = lazy(() => import('./pages/Attendance'));
const Holidays = lazy(() => import('./pages/Holidays'));
const Leaves = lazy(() => import('./pages/Leaves'));
const Devices = lazy(() => import('./pages/Devices'));
const MonthlySummary = lazy(() => import('./pages/MonthlySummary'));
const Punctuality = lazy(() => import('./pages/Punctuality'));
const Settings = lazy(() => import('./pages/Settings'));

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
