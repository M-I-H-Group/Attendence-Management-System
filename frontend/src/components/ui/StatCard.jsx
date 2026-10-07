import { motion, useReducedMotion } from 'motion/react';

export default function StatCard({ label, value, sub, icon, accent = 'blue', loading }) {
  const reduceMotion = useReducedMotion();
  const accents = {
    blue: 'bg-blue-50 text-blue-600',
    green: 'bg-emerald-50 text-emerald-600',
    red: 'bg-red-50 text-red-600',
    amber: 'bg-amber-50 text-amber-600',
    purple: 'bg-purple-50 text-purple-600',
    indigo: 'bg-indigo-50 text-indigo-600',
    gray: 'bg-gray-100 text-gray-500',
  };

  return (
    <motion.div
      className="interactive-card p-5 flex items-start gap-4 overflow-hidden relative"
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={reduceMotion ? undefined : { y: -3, scale: 1.006 }}
      transition={reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 320, damping: 28 }}
    >
      {icon && (
        <motion.div
          className={`shrink-0 w-11 h-11 rounded-2xl flex items-center justify-center ${accents[accent] || accents.blue}`}
          whileHover={reduceMotion ? undefined : { rotate: -4, scale: 1.08 }}
          transition={{ type: 'spring', stiffness: 360, damping: 22 }}
        >
          {icon}
        </motion.div>
      )}
      <div className="min-w-0">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{label}</p>
        {loading ? (
          <div className="h-7 w-16 bg-gray-200 animate-pulse rounded-md mt-1" />
        ) : (
          <motion.p
            key={String(value ?? '')}
            className="text-2xl font-bold text-gray-900 mt-0.5 truncate"
            initial={reduceMotion ? false : { opacity: 0.4, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {value ?? '–'}
          </motion.p>
        )}
        {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </motion.div>
  );
}
