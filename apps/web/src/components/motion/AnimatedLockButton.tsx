'use client';

import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { MOTION_EASING, MOTION_SPRING } from '@/styles/motion';

interface AnimatedLockButtonProps {
  locked: boolean;
  disabled?: boolean;
  label?: string;
  lockedLabel?: string;
  onLock: () => void | Promise<void>;
}

export function AnimatedLockButton({
  locked,
  disabled = false,
  label = 'Lock in commitments',
  lockedLabel = 'Committed for today',
  onLock,
}: AnimatedLockButtonProps) {
  const reducedMotion = useReducedMotion();
  const [locking, setLocking] = useState(false);

  const handleClick = async () => {
    if (disabled || locked || locking) return;
    setLocking(true);
    await onLock();
    setTimeout(() => setLocking(false), 550);
  };

  return (
    <motion.button
      type="button"
      disabled={disabled || locked}
      onClick={handleClick}
      whileTap={reducedMotion ? undefined : { transform: 'scale(0.97)' }}
      animate={
        reducedMotion
          ? undefined
          : locking
            ? { transform: ['scale(1)', 'scale(0.95)', 'scale(1.02)', 'scale(1)'] }
            : undefined
      }
      transition={MOTION_SPRING.expressive}
      className="inline-flex h-11 items-center gap-2.5 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-5 text-[14px] font-medium text-[var(--action-primary-fg)] transition-opacity disabled:opacity-45"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {/* Shackle */}
        <motion.path
          d="M8 11V7.5a4 4 0 0 1 8 0V11"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          initial={false}
          animate={{
            transform: locked || locking ? 'translate3d(0, 0px, 0)' : 'translate3d(0, -3px, 0)',
          }}
          transition={{ duration: 0.24, ease: MOTION_EASING.entrance }}
        />
        {/* Lock body */}
        <motion.rect
          x="5.5"
          y="11"
          width="13"
          height="9.5"
          rx="2.6"
          stroke="currentColor"
          strokeWidth="1.9"
          initial={false}
          animate={{
            fill: locked ? 'currentColor' : 'transparent',
          }}
          transition={{ duration: 0.2 }}
        />
      </svg>
      <span>{locked ? lockedLabel : label}</span>
    </motion.button>
  );
}
