import { useRef } from 'react';
import { motion } from 'motion/react';

/**
 * React-Bits-inspired spotlight surface, implemented locally so the app owns
 * the interaction and keeps it subtle for an administrative interface.
 */
export default function SpotlightCard({ className = '', children, ...props }) {
  const ref = useRef(null);

  function handlePointerMove(event) {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    node.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
    node.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
  }

  return (
    <motion.div
      ref={ref}
      onPointerMove={handlePointerMove}
      whileHover={{ y: -2 }}
      className={`spotlight-card ${className}`}
      {...props}
    >
      {children}
    </motion.div>
  );
}
