import { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export default function Modal({ open = true, title, subtitle, onClose, footer, children, width = 'max-w-lg' }) {
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return undefined;
    const handler = (e) => e.key === 'Escape' && onClose && onClose();
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.18 }}
        >
          <motion.div
            className={`modal ${width}`}
            role="dialog"
            aria-modal="true"
            initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
            transition={reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 390, damping: 32, mass: 0.8 }}
          >
            <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-950 tracking-tight">{title}</h3>
                {subtitle && <p className="text-sm text-slate-500 mt-1">{subtitle}</p>}
              </div>
              {onClose && (
                <motion.button
                  type="button"
                  onClick={onClose}
                  whileHover={reduceMotion ? undefined : { rotate: 4, scale: 1.06 }}
                  whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                  aria-label="Close"
                >
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </motion.button>
              )}
            </div>
            <div className="px-6 py-5">{children}</div>
            {footer && <div className="px-6 py-4 bg-slate-50/80 rounded-b-3xl border-t border-slate-100 flex items-center justify-end gap-2">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
