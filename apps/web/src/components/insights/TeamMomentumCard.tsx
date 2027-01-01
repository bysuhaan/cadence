'use client';

import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Award, CheckCircle2, HelpCircle } from 'lucide-react';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { MOTION_EASING } from '@/styles/motion';

export interface TeamMomentumData {
  date: string;
  combinedCommitments: number;
  combinedDone: number;
  combinedCompletionPct: number;
  allThreeDelivered: boolean;
  zeroOverdue: boolean;
  pendingVerifications: number;
  segments: Array<{
    userId: string;
    name: string;
    doneCount: number;
    totalCount: number;
    overdueCount: number;
    completionPct: number;
    allCompletedToday: boolean;
  }>;
  milestones: Array<{
    id: string;
    milestoneKey: string;
    date: string;
    title: string;
    description: string;
  }>;
}

const SEGMENT_COLORS = [
  'var(--status-productive)',
  'var(--status-progress)',
  'var(--status-approval)',
];

export function TeamMomentumCard({ data }: { data: TeamMomentumData }) {
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const size = 62;
  const cx = size / 2;
  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const denom = Math.max(1, data.combinedCommitments);

  // Build proportional contiguous progress segments starting at 12 o'clock (-90deg)
  let offsetAccum = 0;
  const proportionalSegments = data.segments.slice(0, 3).map((seg, i) => {
    const segLen = (seg.doneCount / denom) * circumference;
    const item = {
      ...seg,
      color: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
      length: segLen,
      offset: offsetAccum,
    };
    offsetAccum += segLen;
    return item;
  });

  const earnedBadges: Array<{ key: string; label: string; color: string; bg: string; icon: 'award' | 'check' }> = [];
  if (data.allThreeDelivered) {
    earnedBadges.push({
      key: 'all-delivered',
      label: 'All three delivered',
      color: 'var(--status-completed)',
      bg: 'var(--status-completed-soft)',
      icon: 'award',
    });
  }
  if (data.zeroOverdue) {
    earnedBadges.push({
      key: 'zero-overdue',
      label: 'Zero overdue',
      color: 'var(--status-productive)',
      bg: 'var(--status-productive-soft)',
      icon: 'check',
    });
  }
  for (const m of data.milestones.slice(0, 2)) {
    earnedBadges.push({
      key: m.id,
      label: m.title,
      color: 'var(--status-completed)',
      bg: 'var(--status-completed-soft)',
      icon: 'award',
    });
  }

  return (
    <section
      aria-label="Team momentum"
      className="glass-primary mx-auto max-w-[1120px] !rounded-[22px] px-5 py-3.5 sm:px-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Continuous Ring + Overall % + Committed Summary + Per-Teammate Dots */}
        <div className="flex min-w-0 items-center gap-4">
          <div className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
              {/* Continuous subtle track */}
              <circle
                cx={cx}
                cy={cx}
                r={radius}
                fill="none"
                stroke="var(--hairline)"
                strokeWidth="5"
              />
              {/* Proportional teammate contribution arcs */}
              {proportionalSegments.map((seg) => {
                if (seg.length <= 0) return null;
                return (
                  <motion.circle
                    key={seg.userId}
                    cx={cx}
                    cy={cx}
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={`${Math.max(2, seg.length - 1)} ${circumference}`}
                    strokeDashoffset={-seg.offset}
                    transform={`rotate(-90 ${cx} ${cx})`}
                    initial={false}
                    animate={{
                      strokeDasharray: `${Math.max(2, seg.length - 1)} ${circumference}`,
                    }}
                    transition={{ duration: 0.45, ease: MOTION_EASING.entrance }}
                  />
                );
              })}
            </svg>
            <span className="tabular-nums absolute text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
              <OdometerNumber
                value={`${data.combinedCompletionPct}%`}
                numericValue={data.combinedCompletionPct}
              />
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Team momentum
              </h2>
              <div className="relative">
                <button
                  type="button"
                  onMouseEnter={() => setTooltipOpen(true)}
                  onMouseLeave={() => setTooltipOpen(false)}
                  onFocus={() => setTooltipOpen(true)}
                  onBlur={() => setTooltipOpen(false)}
                  onClick={() => setTooltipOpen((v) => !v)}
                  aria-label="How team momentum is calculated"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </button>
                {tooltipOpen && (
                  <div
                    role="tooltip"
                    className="modal-surface absolute left-0 top-full z-30 mt-1.5 w-60 !rounded-[14px] p-3 text-[11.5px] leading-relaxed text-[var(--text-secondary)] shadow-lg"
                  >
                    Combines today&apos;s completed commitments across all three teammates. Each ring segment shows one teammate&apos;s share.
                  </div>
                )}
              </div>
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--text-secondary)]">
              <span className="tabular-nums">
                {data.combinedDone} of {data.combinedCommitments} done today
                {data.pendingVerifications > 0
                  ? ` · ${data.pendingVerifications} awaiting sign-off`
                  : ''}
              </span>
              <span className="inline-flex flex-wrap items-center gap-2.5">
                {proportionalSegments.map((seg) => (
                  <span key={seg.userId} className="inline-flex items-center gap-1">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="font-medium text-[var(--text-primary)]">{seg.name}</span>
                    <span className="tabular-nums text-[var(--text-tertiary)]">
                      {seg.doneCount}/{seg.totalCount}
                    </span>
                  </span>
                ))}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Show only genuinely achieved milestones (never show unachieved as earned) */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {earnedBadges.length > 0 ? (
            earnedBadges.map((badge) => (
              <span
                key={badge.key}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium"
                style={{ backgroundColor: badge.bg, color: badge.color }}
              >
                {badge.icon === 'award' ? (
                  <Award className="h-3.5 w-3.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>{badge.label}</span>
              </span>
            ))
          ) : (
            <span className="text-[12px] text-[var(--text-tertiary)]">
              Day in progress
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
