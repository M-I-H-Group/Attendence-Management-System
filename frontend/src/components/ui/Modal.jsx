import { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export default function Modal({ open = true, title, subtitle, onClose, footer, children, width = 'max-w-lg' }) {
  const reduceMotion = useReducedMotion();
  const modalRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const subtitleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;

    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const node = modalRef.current;
      if (!node) return;
      const preferred = node.querySelector('[autofocus]') || node.querySelector(FOCUSABLE);
      (preferred || node).focus?.();
    }, 0);

    const handler = (event) => {
      if (event.key === 'Escape') {
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;

      const node = modalRef.current;
      if (!node) return;
      const focusable = [...node.querySelectorAll(FOCUSABLE)].filter(
        (element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true'
      );

      if (focusable.length === 0) {
        event.preventDefault();
        node.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handler);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handler);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && document.contains(previousFocus)) {
        previousFocus.focus();
      }
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && onCloseRef.current?.()}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.18 }}
        >
          <motion.div
            ref={modalRef}
            tabIndex={-1}
            className={`modal ${width}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            aria-describedby={subtitle ? subtitleId : undefined}
            initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
            transition={reduceMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 390, damping: 32, mass: 0.8 }}
          >
            <div className="px-6 pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-4">
              <div>
                {title && <h3 id={titleId} className="text-lg font-bold text-slate-950 tracking-tight">{title}</h3>}
                {subtitle && <p id={subtitleId} className="text-sm text-slate-500 mt-1">{subtitle}</p>}
              </div>
              {onClose && (
                <motion.button
                  type="button"
                  onClick={onClose}
                  whileHover={reduceMotion ? undefined : { rotate: 4, scale: 1.06 }}
                  whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                  aria-label="Close dialog"
                >
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </motion.button>
              )}
            </div>
            <div className="px-6 py-5">{children}</div>
            {footer && <div className="px-6 py-4 bg-slate-50/80 rounded-b-3xl border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
