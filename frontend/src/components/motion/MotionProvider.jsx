import { MotionConfig } from 'motion/react';

export default function MotionProvider({ children }) {
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.8 }}
    >
      {children}
    </MotionConfig>
  );
}
