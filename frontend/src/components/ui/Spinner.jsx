import { motion, useReducedMotion } from 'motion/react';

export default function Spinner({ className = '' }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.svg
      className={`h-5 w-5 text-blue-600 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      animate={reduceMotion ? undefined : { rotate: 360 }}
      transition={reduceMotion ? undefined : { duration: 0.9, repeat: Infinity, ease: 'linear' }}
      aria-hidden="true"
    >
      <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
      <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8V1C5.925 1 1 5.925 1 12h3z" />
    </motion.svg>
  );
}

export function LoadingScreen({ message = 'Loading…' }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 gap-3 text-slate-400" role="status" aria-live="polite">
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <Spinner className="h-7 w-7" />
      </div>
      <p className="text-sm font-medium">{message}</p>
    </div>
  );
}
