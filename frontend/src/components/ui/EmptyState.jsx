import { motion, useReducedMotion } from 'motion/react';

export default function EmptyState({ icon, title = 'Nothing here yet', message, action }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className="empty flex flex-col items-center gap-2 px-6"
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0.01 : 0.22 }}
    >
      {icon && (
        <motion.div
          className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center border border-slate-200"
          whileHover={reduceMotion ? undefined : { rotate: -3, scale: 1.04 }}
        >
          {icon}
        </motion.div>
      )}
      <p className="font-semibold text-slate-600">{title}</p>
      {message && <p className="text-xs text-slate-400 max-w-lg text-center leading-relaxed">{message}</p>}
      {action && <div className="mt-3">{action}</div>}
    </motion.div>
  );
}
