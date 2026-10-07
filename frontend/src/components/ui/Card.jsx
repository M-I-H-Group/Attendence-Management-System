import { motion, useReducedMotion } from 'motion/react';

export default function Card({ title, subtitle, actions, className = '', bodyClassName = '', children, interactive = false }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={`${interactive ? 'interactive-card' : 'card'} ${className}`}
      whileHover={interactive && !reduceMotion ? { y: -2 } : undefined}
      transition={{ type: 'spring', stiffness: 320, damping: 28 }}
    >
      {(title || actions) && (
        <div className="card-header">
          <div>
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={title || actions ? bodyClassName || 'card-body' : bodyClassName || 'p-5'}>{children}</div>
    </motion.div>
  );
}
