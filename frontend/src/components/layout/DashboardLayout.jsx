import { Suspense, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import { LoadingScreen } from '../ui/Spinner';

export default function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <div className="min-h-dvh bg-slate-50 lg:pl-64">
      <a
        href="#main-content"
        className="fixed left-4 top-3 z-[100] -translate-y-20 rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform focus:translate-y-0 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
      >
        Skip to main content
      </a>

      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-h-dvh min-w-0 flex-col">
        <Topbar onToggleSidebar={() => setSidebarOpen(true)} />

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-x-hidden px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-7"
        >
          <motion.div
            key={location.pathname}
            className="content-shell"
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0.01 : 0.16, ease: 'easeOut' }}
          >
            <Suspense fallback={<LoadingScreen message="Loading page..." />}>
              <Outlet />
            </Suspense>
          </motion.div>
        </main>

        <footer className="px-4 pb-5 text-center text-[11px] text-slate-400 sm:px-6 lg:px-8">
          Made with <span aria-label="love" role="img">❤️</span> by{' '}
          <a
            href="https://www.mihgroup.com.np/"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-slate-500 transition-colors hover:text-blue-600"
          >
            MIH Group
          </a>
        </footer>
      </div>
    </div>
  );
}
