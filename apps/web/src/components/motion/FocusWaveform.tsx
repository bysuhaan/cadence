'use client';

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { FocusVerdict } from '@tracker/shared';

interface FocusWaveformProps {
  verdict: FocusVerdict | 'paused' | 'disconnected';
  compact?: boolean;
}

const VERDICT_CONFIG: Record<
  FocusVerdict | 'paused' | 'disconnected',
  { label: string; color: string; soft: string; active: boolean }
> = {
  productive: {
    label: 'Productive',
    color: 'var(--status-productive)',
    soft: 'var(--status-productive-soft)',
    active: true,
  },
  neutral: {
    label: 'Active',
    color: 'var(--status-progress)',
    soft: 'var(--status-progress-soft)',
    active: true,
  },
  distracting: {
    label: 'Distracted',
    color: 'var(--status-distracted)',
    soft: 'var(--status-distracted-soft)',
    active: true,
  },
  idle: {
    label: 'Idle',
    color: 'var(--status-idle)',
    soft: 'var(--status-idle-soft)',
    active: false,
  },
  unverified: {
    label: 'Unverified',
    color: 'var(--status-approval)',
    soft: 'var(--status-approval-soft)',
    active: false,
  },
  paused: {
    label: 'Paused',
    color: 'var(--status-idle)',
    soft: 'var(--status-idle-soft)',
    active: false,
  },
  disconnected: {
    label: 'Companion offline',
    color: 'var(--text-tertiary)',
    soft: 'var(--surface-secondary)',
    active: false,
  },
};

export function FocusWaveform({ verdict, compact = false }: FocusWaveformProps) {
  const reducedMotion = useReducedMotion();
  const cfg = VERDICT_CONFIG[verdict] ?? VERDICT_CONFIG.neutral;
  const bars = [0.45, 0.9, 0.65, 0.8];

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-2 py-1 text-[12px] font-medium transition-colors duration-200"
      style={{ backgroundColor: cfg.soft, color: cfg.color }}
    >
      <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden="true">
        {bars.map((h, i) => (
          <motion.span
            key={i}
            animate={
              cfg.active && !reducedMotion
                ? {
                    transform: [`scaleY(${h * 0.6})`, `scaleY(${h})`, `scaleY(${h * 0.5})`],
                  }
                : { transform: `scaleY(${cfg.active ? h : 0.35})` }
            }
            transition={
              cfg.active && !reducedMotion
                ? {
                    duration: 1.15 + i * 0.14,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }
                : { duration: 0.2 }
            }
            className="h-3 w-[2px] origin-bottom rounded-full"
            style={{ backgroundColor: cfg.color }}
          />
        ))}
      </span>
      {!compact && <span>{cfg.label}</span>}
    </span>
  );
}
