'use client';

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { MOTION_EASING, scaleSquashValue, SPRINGS } from '@/styles/motion';

interface PriorityFlagProps {
  active: boolean;
  progress?: number; // 0..1 while dragging left
  size?: number;
}

export function PriorityFlag({ active, progress, size = 15 }: PriorityFlagProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reduced = Boolean(osReduced) || isReduced;

  const fillOpacity =
    progress !== undefined ? Math.min(1, Math.max(0.15, progress)) : active ? 1 : 0.25;
  const thresholdPop =
    progress !== undefined && progress >= 0.98
      ? {
          scaleX: scaleSquashValue(1.24, intensity),
          scaleY: scaleSquashValue(0.88, intensity),
          rotate: -6,
        }
      : progress !== undefined
        ? { scale: 0.84 + Math.min(1, progress) * 0.24, rotate: 0 }
        : active
          ? { scale: 1, rotate: 0 }
          : { scale: 1, rotate: 0 };

  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      animate={reduced ? undefined : thresholdPop}
      transition={SPRINGS.expressive}
      aria-hidden="true"
    >
      <path d="M5 21V4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <motion.path
        d="M5 4.5H17.5L15 9.5L17.5 14.5H5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        initial={false}
        animate={{
          pathLength: active || (progress ?? 0) > 0.2 ? 1 : 0.85,
          fill: active || (progress ?? 0) >= 0.85 ? 'currentColor' : 'transparent',
          fillOpacity,
        }}
        transition={{ duration: reduced ? 0.05 : 0.22, ease: MOTION_EASING.entrance }}
      />
    </motion.svg>
  );
}
