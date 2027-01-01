'use client';

import React from 'react';
import { getExpiryBucket } from '@tracker/shared';

interface ExpiryDepletionRingProps {
  expiresAt: string | null | undefined;
  nowMs?: number;
  size?: number;
  showLabel?: boolean;
}

const BUCKET_COLOR: Record<string, string> = {
  healthy: 'var(--status-productive)',
  warning: 'var(--status-approval)',
  urgent: 'var(--status-overdue)',
  critical: 'var(--status-overdue)',
  expired: 'var(--text-tertiary)',
};

export function ExpiryDepletionRing({
  expiresAt,
  nowMs = Date.now(),
  size = 18,
  showLabel = true,
}: ExpiryDepletionRingProps) {
  const info = getExpiryBucket(expiresAt, nowMs);
  const stroke = 2.2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - info.fractionRemaining);
  const color = BUCKET_COLOR[info.bucket] ?? 'var(--text-tertiary)';
  const isUrgentPulse = info.bucket === 'critical';

  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] tabular-nums"
      title={expiresAt ? `Expires ${new Date(expiresAt).toLocaleString()}` : 'Permanent'}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className={isUrgentPulse ? 'animate-pulse' : ''}
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border-subtle)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 280ms ease-out' }}
        />
      </svg>
      {showLabel && (
        <span
          className={
            info.bucket === 'critical' || info.bucket === 'urgent'
              ? 'font-medium text-[var(--status-overdue)]'
              : info.bucket === 'warning'
                ? 'font-medium text-[var(--status-approval)]'
                : info.bucket === 'expired'
                  ? 'text-[var(--text-tertiary)]'
                  : 'text-[var(--text-secondary)]'
          }
        >
          {info.label}
        </span>
      )}
    </span>
  );
}
