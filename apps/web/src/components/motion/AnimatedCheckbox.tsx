'use client';

import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import {
  MOTION_EASING,
  scaleSquashValue,
  SPRINGS,
} from '@/styles/motion';

interface AnimatedCheckboxProps {
  checked: boolean;
  pendingSignoff?: boolean;
  disabled?: boolean;
  label: string;
  onTrigger: () => void | Promise<void>;
}

export function AnimatedCheckbox({
  checked,
  pendingSignoff = false,
  disabled = false,
  label,
  onTrigger,
}: AnimatedCheckboxProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;

  const [animatingPhase, setAnimatingPhase] = useState<'idle' | 'anticipate' | 'impact'>('idle');

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled || checked) return;

    if (!reducedMotion) {
      setAnimatingPhase('anticipate');
      
      window.setTimeout(() => setAnimatingPhase('idle'), 150);
    }
    await onTrigger();
  };

  const isCompletedVisual = checked;
  const ringColor = pendingSignoff
    ? 'var(--status-approval)'
    : isCompletedVisual
      ? 'var(--status-completed)'
      : 'var(--border-hover)';

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={handleClick}
      className="relative -m-3 flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--status-progress)] disabled:opacity-45"
    >
      <motion.span
        animate={
          reducedMotion
            ? undefined
            : animatingPhase === 'anticipate'
              ? {
                  scaleX: scaleSquashValue(0.88, intensity),
                  scaleY: scaleSquashValue(0.86, intensity),
                }
              : animatingPhase === 'impact'
                ? {
                    scaleX: [
                      scaleSquashValue(1.15, intensity),
                      scaleSquashValue(0.92, intensity),
                      1,
                    ],
                    scaleY: [
                      scaleSquashValue(0.85, intensity),
                      scaleSquashValue(1.12, intensity),
                      1,
                    ],
                  }
                : { scaleX: 1, scaleY: 1 }
        }
        transition={
          animatingPhase === 'impact'
            ? { duration: 0.34, times: [0, 0.48, 1], ease: MOTION_EASING.entrance }
            : SPRINGS.expressive
        }
        className="relative flex h-5 w-5 items-center justify-center"
      >
        {/* Phase 6: Soft radial hairline ripple */}
        {!reducedMotion && animatingPhase === 'impact' && !pendingSignoff && (
          <motion.span
            initial={{ scale: 0.75, opacity: 0.6 }}
            animate={{ scale: 2.35, opacity: 0 }}
            transition={{ duration: 0.46, ease: MOTION_EASING.entrance }}
            className="pointer-events-none absolute inset-0 rounded-full border"
            style={{ borderColor: 'var(--status-completed)' }}
          />
        )}

        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="9.5"
            stroke="var(--border-subtle)"
            strokeWidth="1.6"
          />

          {/* Phase 2 & 3: Circumference stroke draw + semantic fill */}
          <motion.circle
            cx="12"
            cy="12"
            r="9.5"
            stroke={ringColor}
            strokeWidth="1.75"
            strokeDasharray={pendingSignoff ? '42 18' : '60'}
            initial={false}
            animate={{
              strokeDashoffset: isCompletedVisual || pendingSignoff ? 0 : 60,
              fill:
                isCompletedVisual && !pendingSignoff
                  ? 'var(--status-completed)'
                  : 'transparent',
            }}
            transition={{ duration: reducedMotion ? 0.05 : 0.22, ease: MOTION_EASING.entrance }}
          />

          {/* Phase 4: Left-to-right expressive SVG checkmark */}
          {!pendingSignoff && (
            <motion.path
              d="M7.5 12.4 L10.7 15.5 L16.7 9.2"
              stroke="#ffffff"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={false}
              animate={{
                pathLength: isCompletedVisual ? 1 : 0,
                opacity: isCompletedVisual ? 1 : 0,
              }}
              transition={{
                duration: reducedMotion ? 0.05 : 0.2,
                delay: reducedMotion ? 0 : isCompletedVisual ? 0.12 : 0,
                ease: MOTION_EASING.entrance,
              }}
            />
          )}

          {/* Pending peer sign-off inner amber dot */}
          {pendingSignoff && (
            <motion.circle
              cx="12"
              cy="12"
              r="3.1"
              fill="var(--status-approval)"
              initial={reducedMotion ? false : { scale: 0.4 }}
              animate={{ scale: 1 }}
              transition={SPRINGS.expressive}
            />
          )}
        </svg>
      </motion.span>
    </button>
  );
}
