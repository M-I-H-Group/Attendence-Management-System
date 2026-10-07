import { useRef } from 'react';
import { motion } from 'motion/react';

/**
 * React-Bits-inspired spotlight surface, implemented locally so the app owns
 * its behavior and can keep the effect subtle for an administrative UI.
 */
export default function SpotlightCard({ as: Tag = 'div', className = '', children, ...props }) {
  const ref = useRef(null);

  function handlePointerMove(event) {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    node.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
    node.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
  }

  const MotionTag = motion.create(Tag);

  return (
    <MotionTag
      ref={ref}
      onPointerMove={handlePointerMove}
      whileHover={{ y: -2 }}
      className={`spotlight-card ${className}`}
      {...props}
    >
      {children}
    </MotionTag>
  );
}
