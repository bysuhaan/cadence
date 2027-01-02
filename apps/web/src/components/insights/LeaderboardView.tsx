'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ChevronDown, Flame, Info } from 'lucide-react';
import type { LeaderboardBreakdown } from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { DepthCarousel } from '@/components/motion/DepthCarousel';
import {
  OriginAwareDrawer,
  type OriginRect,
} from '@/components/motion/OriginAwareDrawer';
import {
  captureElementOrigin,
  ElasticAvatar,
} from '@/components/motion/PhysicsPrimitives';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { TrackingAvatar } from '@/components/tracking/TrackingAvatar';
import { MOTION_EASING, scaleSquashValue, SPRINGS } from '@/styles/motion';

type StandingsPeriod = 'week' | 'rolling';

interface LeaderboardViewProps {
  entries: LeaderboardBreakdown[];
  weeklySummary?: {
    weekStart: string;
    weekEnd: string;
    memberSummaries: Array<{
      userId: string;
      name: string;
      completedCount: number;
      onTimeCount: number;
      slipsCount: number;
      focusedMinutes: number;
      distractedMinutes: number;
    }>;
  };
}

let confirmedLeaderIdCache: string | null = null;

/** Custom sculptural champagne-gold vector crown (40x28px, crisp silhouette & highlight) */
function PodiumCrown({ animateDrop }: { animateDrop: boolean }) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reduced = Boolean(osReduced) || isReduced;

  return (
    <motion.div
      initial={
        !reduced && animateDrop
          ? {
              y: -8,
              scaleX: scaleSquashValue(0.88, intensity),
              scaleY: scaleSquashValue(1.18, intensity),
              opacity: 0,
            }
          : false
      }
      animate={
        reduced || !animateDrop
          ? { y: 0, scaleX: 1, scaleY: 1, opacity: 1 }
          : {
              y: [1, -6, 0],
              scaleX: [
                scaleSquashValue(1.06, intensity),
                scaleSquashValue(0.92, intensity),
                scaleSquashValue(1.1, intensity),
                1,
              ],
              scaleY: [
                scaleSquashValue(0.94, intensity),
                scaleSquashValue(1.12, intensity),
                scaleSquashValue(0.9, intensity),
                1,
              ],
              opacity: 1,
            }
      }
      transition={{ duration: 0.3, ease: MOTION_EASING.entrance }}
      className="relative -mb-1.5 inline-flex items-center justify-center"
      style={{ filter: 'drop-shadow(0 3px 6px rgba(176, 132, 42, 0.28))' }}
      aria-hidden="true"
    >
      <svg width="40" height="28" viewBox="0 0 40 28" fill="none">
        <defs>
          <linearGradient id="podium-crown-gold" x1="4" y1="3" x2="36" y2="25" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFF2CB" />
            <stop offset="42%" stopColor="#E5C887" />
            <stop offset="100%" stopColor="#B88B34" />
          </linearGradient>
        </defs>
        <path
          d="M5.5 21.5L3.2 8.2C3.0 7.2 4.2 6.6 5.0 7.3L12.1 13.6L19.0 3.6C19.5 2.9 20.5 2.9 21.0 3.6L27.9 13.6L35.0 7.3C35.8 6.6 37.0 7.2 36.8 8.2L34.5 21.5C34.3 22.4 33.5 23.0 32.6 23.0H7.4C6.5 23.0 5.7 22.4 5.5 21.5Z"
          fill="url(#podium-crown-gold)"
          stroke="#9E7322"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M8 25.2H32"
          stroke="#C89B42"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M8.5 19.5L20 11L31.5 19.5"
          stroke="#FFF9E6"
          strokeOpacity="0.65"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </motion.div>
  );
}

/** Refined Silver (#2) and Warm Bronze (#3) medal emblems matching the Crown's visual weight */
function RankMedalEmblem({ rank, isSharedFirst }: { rank: number; isSharedFirst?: boolean }) {
  if (isSharedFirst || rank === 1) {
    return null; // 1st place uses PodiumCrown cleanly above avatar
  }
  const isSilver = rank === 2;
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold tracking-tight text-[var(--text-primary)]"
      style={{
        background: isSilver ? 'var(--avatar-tone-silver)' : 'var(--avatar-tone-bronze)',
        border: isSilver
          ? '1px solid rgba(154, 168, 186, 0.55)'
          : '1px solid rgba(200, 153, 120, 0.55)',
      }}
    >
      <span
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: isSilver ? '#94A3B8' : '#C89978' }}
        aria-hidden="true"
      />
      <span>{isSilver ? '2nd' : '3rd'}</span>
    </span>
  );
}

interface ComparisonRow {
  key: string;
  label: string;
  description: string;
  higherIsBetter: boolean;
  getRaw: (e: LeaderboardBreakdown) => number;
  format: (e: LeaderboardBreakdown) => string;
}

const COMPARISON_ROWS: ComparisonRow[] = [
  {
    key: 'score',
    label: 'Reliability',
    description: 'Weighted accountability score out of 100 after slip and overdue penalties.',
    higherIsBetter: true,
    getRaw: (e) => e.accountabilityScore,
    format: (e) => String(e.accountabilityScore),
  },
  {
    key: 'ontime',
    label: 'On-time',
    description: 'Percentage of completed commitments finished before their exact deadline.',
    higherIsBetter: true,
    getRaw: (e) => e.onTimeRatePct,
    format: (e) => (e.sampleSize > 0 ? `${e.onTimeRatePct}%` : '—'),
  },
  {
    key: 'focus',
    label: 'Focus',
    description: 'Average verified session focus quality across tracked work (unverified sessions earn 0 credit).',
    higherIsBetter: true,
    getRaw: (e) => e.averageFocusScorePct ?? -1,
    format: (e) =>
      e.averageFocusScorePct !== null && e.averageFocusScorePct !== undefined
        ? `${e.averageFocusScorePct}%`
        : e.focusStatus === 'insufficient_data'
          ? 'Insufficient data'
          : 'Unverified',
  },
  {
    key: 'coverage',
    label: 'Tracking coverage',
    description: 'Percentage of active session time reliably observed by companions without gaps or overlaps.',
    higherIsBetter: true,
    getRaw: (e) => e.trackingCoveragePct ?? -1,
    format: (e) =>
      e.trackingCoveragePct !== null && e.trackingCoveragePct !== undefined
        ? `${e.trackingCoveragePct}%`
        : 'Unverified',
  },
  {
    key: 'estimate',
    label: 'Estimation',
    description: 'How closely actual work duration matches expected duration on completed tasks.',
    higherIsBetter: true,
    getRaw: (e) => e.estimateAccuracyPct,
    format: (e) => (e.sampleSize > 0 ? `${e.estimateAccuracyPct}%` : '—'),
  },
  {
    key: 'completed',
    label: 'Completed tasks',
    description: 'Total commitments completed and verified within the selected period.',
    higherIsBetter: true,
    getRaw: (e) => e.sampleSize,
    format: (e) => String(e.sampleSize),
  },
  {
    key: 'streak',
    label: 'Streak',
    description: 'Consecutive days meeting committed deadlines on time.',
    higherIsBetter: true,
    getRaw: (e) => e.activeStreakDays,
    format: (e) => `${e.activeStreakDays}d`,
  },
  {
    key: 'slips',
    label: 'Slips',
    description: 'Number of deadline extensions pushed after initial commitment.',
    higherIsBetter: false,
    getRaw: (e) => e.totalSlips,
    format: (e) => String(e.totalSlips),
  },
  {
    key: 'penalties',
    label: 'Penalties',
    description: 'Score deductions (-5 pts per slip, -2 pts per overdue hour).',
    higherIsBetter: false,
    getRaw: (e) => e.penalties.totalPenalty,
    format: (e) => (e.penalties.totalPenalty > 0 ? `-${e.penalties.totalPenalty}` : '0'),
  },
];

export function LeaderboardView({ entries, weeklySummary }: LeaderboardViewProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const { members, currentUserId, setSetupModalOpen, pushToast } = useWorkspace();
  const reduced = Boolean(osReduced) || isReduced;

  const [period, setPeriod] = useState<StandingsPeriod>('week');
  const [scoringInfoOpen, setScoringInfoOpen] = useState(false);
  const [comparisonExpanded, setComparisonExpanded] = useState(true);
  const [expandedMetricKey, setExpandedMetricKey] = useState<string | null>(null);
  const [inspectedEntry, setInspectedEntry] = useState<LeaderboardBreakdown | null>(null);
  const [inspectOrigin, setInspectOrigin] = useState<OriginRect | null>(null);
  const [retroIdx, setRetroIdx] = useState(0);
  const [hoveredUserId, setHoveredUserId] = useState<string | null>(null);

  const ranked = useMemo(() => {
    const sorted = [...entries].sort((a, b) => {
      if (b.accountabilityScore !== a.accountabilityScore) {
        return b.accountabilityScore - a.accountabilityScore;
      }
      if (b.onTimeRatePct !== a.onTimeRatePct) {
        return b.onTimeRatePct - a.onTimeRatePct;
      }
      return b.sampleSize - a.sampleSize;
    });

    const isSharedTop =
      sorted.length > 1 && sorted[0].accountabilityScore === sorted[1].accountabilityScore;

    let rank = 1;
    return sorted.map((entry, idx) => {
      if (idx > 0 && sorted[idx - 1].accountabilityScore !== entry.accountabilityScore) {
        rank = idx + 1;
      }
      return {
        entry,
        rank,
        slotIndex: idx, // 0 => 1st (centre), 1 => 2nd (left), 2 => 3rd (right)
        isSharedFirst: isSharedTop && entry.accountabilityScore === sorted[0].accountabilityScore,
      };
    });
  }, [entries]);

  const topLeaderId = ranked[0]?.entry.userId ?? null;
  const [crownAnimatedForId, setCrownAnimatedForId] = useState<string | null>(null);
  const prevTopRef = useRef<string | null>(confirmedLeaderIdCache);

  useEffect(() => {
    if (!topLeaderId) return;
    if (prevTopRef.current !== topLeaderId) {
      confirmedLeaderIdCache = topLeaderId;
      prevTopRef.current = topLeaderId;
      setCrownAnimatedForId(topLeaderId);
    }
  }, [topLeaderId]);

  const periodLabel =
    period === 'week'
      ? weeklySummary
        ? `${weeklySummary.weekStart} – ${weeklySummary.weekEnd}`
        : 'This week'
      : '30-day rolling';

  return (
    <div className="space-y-9">
      {/* SECTION 2: Cohesive Centered 3-Person Podium (max 1120px, max ~350px height) */}
      <section className="mx-auto max-w-[1120px] space-y-5" aria-label="Weekly standings">
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Weekly standings
            </h2>
            <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--glass-interactive-bg)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
              {periodLabel}
            </span>
          </div>

          <div className="relative flex items-center gap-2">
            <div className="glass-interactive inline-flex rounded-[11px] p-0.5 text-[12px] font-medium">
              {(
                [
                  { id: 'week', label: 'This week' },
                  { id: 'rolling', label: 'Rolling' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriod(opt.id)}
                  className="rounded-[9px] px-2.5 py-1 transition-colors"
                  style={{
                    backgroundColor:
                      period === opt.id ? 'var(--surface-primary)' : 'transparent',
                    color:
                      period === opt.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setScoringInfoOpen((v) => !v)}
              aria-expanded={scoringInfoOpen}
              className="glass-interactive glass-interactive-hover inline-flex h-8 items-center gap-1.5 rounded-[11px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Info className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">How scoring works</span>
            </button>

            <AnimatePresence>
              {scoringInfoOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setScoringInfoOpen(false)}
                    aria-hidden="true"
                  />
                  <motion.div
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.92 }}
                    animate={
                      reduced
                        ? { opacity: 1 }
                        : { opacity: 1, y: 0, scale: [0.92, 1.015, 1] }
                    }
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.95 }}
                    transition={SPRINGS.snappy}
                    style={{ transformOrigin: 'top right' }}
                    className="modal-surface absolute top-full right-0 z-40 mt-2 w-[min(340px,90vw)] !rounded-[20px] p-4 shadow-xl"
                  >
                    <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                      How reliability is scored
                    </h3>
                    <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                      Period: {periodLabel}
                    </p>
                    <dl className="mt-3 space-y-1.5 text-[12.5px]">
                      <div className="flex justify-between">
                        <dt className="text-[var(--text-secondary)]">On-time completion</dt>
                        <dd className="tabular-nums font-medium">40%</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[var(--text-secondary)]">Session focus quality</dt>
                        <dd className="tabular-nums font-medium">30%</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[var(--text-secondary)]">Active streak consistency</dt>
                        <dd className="tabular-nums font-medium">15%</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[var(--text-secondary)]">Estimation accuracy</dt>
                        <dd className="tabular-nums font-medium">15%</dd>
                      </div>
                      <div className="flex justify-between border-t border-[var(--hairline)] pt-1.5 text-[var(--status-overdue)]">
                        <dt>Deadline slips &amp; overdue hours</dt>
                        <dd className="tabular-nums font-medium">-5 / -2 pts</dd>
                      </div>
                    </dl>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Centered Podium Presentation: Same Internal Layout for All 3 Cards (2nd | 1st Hero | 3rd) */}
        <LayoutGroup id="weekly-podium">
          <div className="flex flex-col items-center justify-center gap-4 pt-3 md:min-h-[324px] md:flex-row md:items-end md:gap-0">
            {ranked.slice(0, 3).map(({ entry, rank, slotIndex, isSharedFirst }) => {
              const isHero = slotIndex === 0 || isSharedFirst;
              const isSecond = slotIndex === 1 && !isSharedFirst;

              // Visual slot order: Left (#2), Centre (#1), Right (#3) while keeping logical DOM focus order
              const orderClass = isSharedFirst
                ? slotIndex === 0
                  ? 'md:order-2 z-20 md:-translate-y-2'
                  : slotIndex === 1
                    ? 'md:order-1 z-20 md:-translate-y-2'
                    : 'md:order-3 z-10 md:-ml-5'
                : slotIndex === 0
                  ? 'md:order-2 z-20 md:-translate-y-2.5'
                  : slotIndex === 1
                    ? 'md:order-1 z-10 md:-mr-5'
                    : 'md:order-3 z-10 md:-ml-5';

              const surfaceClass = isHero
                ? 'podium-first w-full max-w-[360px] min-h-[304px] md:w-[356px] px-7 py-6'
                : isSecond
                  ? 'podium-second w-full max-w-[320px] min-h-[256px] md:w-[306px] px-6 py-5'
                  : 'podium-third w-full max-w-[320px] min-h-[256px] md:w-[306px] px-6 py-5';

              const avatarTone = isHero ? 'gold' : isSecond ? 'silver' : 'bronze';
              const rankText = isSharedFirst
                ? 'Joint 1st'
                : rank === 1
                  ? '1st Place'
                  : rank === 2
                    ? '2nd Place'
                    : '3rd Place';

              const hovered = hoveredUserId === entry.userId;

              return (
                <motion.article
                  key={entry.userId}
                  layout
                  layoutId={`podium-card-${entry.userId}`}
                  transition={{ ...SPRINGS.precise, duration: reduced ? 0.05 : 0.34 }}
                  whileHover={
                    reduced
                      ? undefined
                      : {
                          y: isHero ? -13 : -4,
                          scale: scaleSquashValue(1.012, intensity),
                        }
                  }
                  whileTap={
                    reduced
                      ? undefined
                      : {
                          scaleX: scaleSquashValue(1.006, intensity),
                          scaleY: scaleSquashValue(0.985, intensity),
                        }
                  }
                  onMouseEnter={() => setHoveredUserId(entry.userId)}
                  onMouseLeave={() => setHoveredUserId(null)}
                  onClick={(e) => {
                    setInspectOrigin(
                      captureElementOrigin(e.currentTarget, {
                        clientX: e.clientX,
                        clientY: e.clientY,
                      })
                    );
                    setInspectedEntry(entry);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setInspectOrigin(captureElementOrigin(e.currentTarget));
                      setInspectedEntry(entry);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={`${rankText}: ${entry.name}, reliability score ${entry.accountabilityScore}`}
                  className={`${orderClass} ${surfaceClass} flex shrink-0 cursor-pointer flex-col items-center justify-between text-center outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-[var(--status-progress)]`}
                  style={{ zIndex: hovered ? 30 : undefined }}
                >
                  {/* 1. Unified Rank Emblem */}
                  <div className="flex h-7 items-center justify-center">
                    {isHero ? (
                      <PodiumCrown animateDrop={crownAnimatedForId === entry.userId} />
                    ) : (
                      <RankMedalEmblem rank={rank} />
                    )}
                  </div>

                  {/* 2. Centered Circular Avatar with Tonal Backdrop & Champagne Halo on 1st */}
                  <div className="relative mt-1 flex items-center justify-center">
                    {isHero && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -inset-3 rounded-full"
                        style={{
                          background:
                            'radial-gradient(circle, rgba(229,200,135,0.42) 0%, rgba(255,242,203,0) 72%)',
                        }}
                      />
                    )}
                    <ElasticAvatar
                      userId={`podium-${entry.userId}`}
                      initials={entry.name.slice(0, 2).toUpperCase()}
                      size={isHero ? 82 : 64}
                      tone={avatarTone}
                      className={
                        isHero
                          ? 'relative z-10 !border-[2px] !border-[#E5C887] !text-[21px]'
                          : isSecond
                            ? 'relative z-10 !border-[1.5px] !border-[#B7C1CE] !text-[17px]'
                            : 'relative z-10 !border-[1.5px] !border-[#C89978] !text-[17px]'
                      }
                    />
                  </div>

                  {/* 3. Centered Teammate Name + Rank Designation */}
                  <div className="mt-2.5 flex items-center justify-center gap-2">
                    <h3
                      className={
                        isHero
                          ? 'text-[21px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]'
                          : 'text-[18px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]'
                      }
                    >
                      {entry.name}
                    </h3>
                    <TrackingAvatar
                      member={members.find((m) => m.id === entry.userId) ?? { id: entry.userId, name: entry.name }}
                      currentUserId={currentUserId}
                      size="xs"
                      strongGlow={false}
                      onOpenSetup={() => setSetupModalOpen(true)}
                      onReminderSent={(msg) => pushToast({ type: 'tracking_setup_reminder', title: msg })}
                    />
                  </div>

                  {/* 4. Centered Rolling Reliability Score */}
                  <div className="mt-1">
                    <OdometerNumber
                      value={String(entry.accountabilityScore)}
                      numericValue={entry.accountabilityScore}
                      durationMs={620}
                      className={
                        isHero
                          ? 'text-[58px] font-semibold leading-none tracking-[-0.04em] text-[var(--text-primary)]'
                          : 'text-[42px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]'
                      }
                    />
                  </div>

                  {/* 5. Compact 1-line Summary + 6. Streak Indicator */}
                  <div className="mt-2.5 space-y-1">
                    <p className="tabular-nums text-[12.5px] text-[var(--text-secondary)]">
                      {entry.sampleSize} completed ·{' '}
                      {entry.sampleSize > 0 ? `${entry.onTimeRatePct}% on time` : 'no logs'}
                    </p>
                    <p className="inline-flex items-center justify-center gap-1 tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
                      <Flame className="h-3.5 w-3.5 text-[var(--status-approval)]" />
                      <span>{entry.activeStreakDays}-day streak</span>
                    </p>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </LayoutGroup>
        {ranked.length > 3 && (
          <div className="mt-4 space-y-2">
            {ranked.slice(3).map(({ entry, rank }) => (
              <button key={entry.userId} type="button"
                className="glass-interactive flex w-full items-center gap-4 rounded-xl px-4 py-3 text-sm"
                onClick={(event) => {
                  setInspectOrigin(captureElementOrigin(event.currentTarget));
                  setInspectedEntry(entry);
                }}>
                <span>#{rank}</span>
                <span className="flex-1 truncate text-left">{entry.name}</span>
                <span className="tabular-nums">{entry.accountabilityScore}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 3: Detailed Performance Comparison Table (Single Continuous Frosted Surface) */}
      <section className="mx-auto max-w-[1120px]">
        <div className="glass-primary overflow-hidden !rounded-[24px]">
          <button
            type="button"
            onClick={() => setComparisonExpanded((v) => !v)}
            aria-expanded={comparisonExpanded}
            className="flex w-full items-center justify-between px-6 py-4 text-left transition-colors hover:bg-[var(--glass-interactive-bg)]"
          >
            <div>
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Performance comparison
              </h3>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                Click any metric to inspect how each score is earned
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[var(--text-secondary)] transition-transform duration-200 ${
                comparisonExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          <AnimatePresence initial={false}>
            {comparisonExpanded && (
              <motion.div
                initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={SPRINGS.precise}
                className="overflow-x-auto border-t border-[var(--hairline)]"
              >
                <table className="w-full min-w-[520px] border-collapse text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[var(--hairline)] text-[12px] font-medium text-[var(--text-tertiary)]">
                      <th className="px-6 py-3 font-medium">Metric</th>
                      {entries.map((entry) => (
                        <th key={entry.userId} className="px-5 py-3 text-right font-semibold text-[var(--text-primary)]">
                          {entry.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--hairline)]">
                    {COMPARISON_ROWS.map((row) => {
                      const rawValues = entries.map((e) => row.getRaw(e)).filter((v) => v >= 0);
                      const bestValue =
                        rawValues.length > 0
                          ? row.higherIsBetter
                            ? Math.max(...rawValues)
                            : Math.min(...rawValues)
                          : Number.NaN;
                      const isOpen = expandedMetricKey === row.key;

                      return (
                        <React.Fragment key={row.key}>
                          <tr
                            onClick={() =>
                              setExpandedMetricKey((prev) => (prev === row.key ? null : row.key))
                            }
                            className="cursor-pointer transition-colors hover:bg-[var(--glass-interactive-bg)]"
                          >
                            <td className="px-6 py-3 font-medium text-[var(--text-secondary)]">
                              <span className="inline-flex items-center gap-1.5">
                                <span>{row.label}</span>
                                <Info className="h-3 w-3 opacity-45" />
                              </span>
                            </td>
                            {entries.map((entry) => {
                              const val = row.getRaw(entry);
                              const isBest =
                                entries.length > 1 && Number.isFinite(bestValue) && val >= 0 && val === bestValue;
                              return (
                                <td
                                  key={`${row.key}-${entry.userId}`}
                                  className="px-5 py-3 text-right tabular-nums"
                                >
                                  <span
                                    className={
                                      isBest
                                        ? 'inline-block rounded-md px-2 py-0.5 font-semibold'
                                        : 'text-[var(--text-primary)]'
                                    }
                                    style={
                                      isBest
                                        ? {
                                            backgroundColor:
                                              row.higherIsBetter || bestValue === 0
                                                ? 'var(--status-completed-soft)'
                                                : 'var(--glass-interactive-bg)',
                                            color:
                                              row.higherIsBetter || bestValue === 0
                                                ? 'var(--status-completed)'
                                                : 'var(--text-primary)',
                                          }
                                        : undefined
                                    }
                                  >
                                    {row.format(entry)}
                                  </span>
                                </td>
                              );
                            })}
                          </tr>
                          {isOpen && (
                            <tr className="bg-[var(--surface-secondary)]">
                              <td
                                colSpan={entries.length + 1}
                                className="px-6 py-2.5 text-[12px] text-[var(--text-secondary)]"
                              >
                                <div className="max-w-[calc(100vw-80px)] whitespace-normal leading-relaxed sm:max-w-none">
                                  {row.description}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>

      {/* Depth-Aware Weekly Retrospective Carousel */}
      {weeklySummary && weeklySummary.memberSummaries.length > 0 && (
        <section className="mx-auto max-w-[1120px] space-y-3">
          <div>
            <h2 className="text-[19px] font-semibold tracking-[-0.015em]">
              Weekly retrospective
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              {weeklySummary.weekStart} to {weeklySummary.weekEnd} — swipe or use arrow keys to inspect each teammate.
            </p>
          </div>

          <DepthCarousel
            items={weeklySummary.memberSummaries}
            activeIndex={retroIdx}
            onChangeIndex={setRetroIdx}
            getKey={(m) => m.userId}
            ariaLabel="Weekly retrospective per teammate"
            renderItem={(summary) => (
              <div className="glass-primary mx-auto max-w-xl p-6">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-[20px] font-semibold">{summary.name}&apos;s week</h3>
                  <span className="tabular-nums text-[13px] text-[var(--text-secondary)]">
                    {summary.onTimeCount}/{summary.completedCount} on time
                  </span>
                </div>
                <div className="mt-5 grid grid-cols-3 gap-4 border-t pt-4">
                  <div>
                    <span className="text-[12px] text-[var(--text-tertiary)]">Focused</span>
                    <p className="mt-0.5 tabular-nums text-[22px] font-medium text-[var(--status-productive)]">
                      {Math.round((summary.focusedMinutes / 60) * 10) / 10}h
                    </p>
                  </div>
                  <div>
                    <span className="text-[12px] text-[var(--text-tertiary)]">Distracted</span>
                    <p className="mt-0.5 tabular-nums text-[22px] font-medium text-[var(--status-distracted)]">
                      {summary.distractedMinutes}m
                    </p>
                  </div>
                  <div>
                    <span className="text-[12px] text-[var(--text-tertiary)]">Deadline slips</span>
                    <p className="mt-0.5 tabular-nums text-[22px] font-medium text-[var(--status-approval)]">
                      {summary.slipsCount}×
                    </p>
                  </div>
                </div>
              </div>
            )}
          />
        </section>
      )}

      {/* Origin-Aware Standing Detail Inspector */}
      <OriginAwareDrawer
        open={Boolean(inspectedEntry)}
        onClose={() => setInspectedEntry(null)}
        originRect={inspectOrigin}
        title={
          inspectedEntry
            ? `${inspectedEntry.name} — Rank #${
                ranked.find((r) => r.entry.userId === inspectedEntry.userId)?.rank ?? 1
              }`
            : ''
        }
        subtitle={`${periodLabel} · ${inspectedEntry?.sampleSize ?? 0} evaluated tasks`}
        maxWidthClass="max-w-lg"
      >
        {inspectedEntry && (
          <div className="space-y-5">
            <div className="flex items-center justify-between rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4">
              <div>
                <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Accountability score
                </p>
                <p className="mt-0.5 tabular-nums text-[12px] text-[var(--text-tertiary)]">
                  Streak: {inspectedEntry.activeStreakDays} days
                </p>
              </div>
              <OdometerNumber
                value={String(inspectedEntry.accountabilityScore)}
                numericValue={inspectedEntry.accountabilityScore}
                className="text-[42px] font-semibold tracking-tight text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'On-time rate (40%)', val: `${inspectedEntry.onTimeRatePct}%` },
                {
                  label: 'Average focus (30%)',
                  val:
                    inspectedEntry.averageFocusScorePct !== null &&
                    inspectedEntry.averageFocusScorePct !== undefined
                      ? `${inspectedEntry.averageFocusScorePct}%`
                      : 'Unverified',
                },
                { label: 'Estimate accuracy (15%)', val: `${inspectedEntry.estimateAccuracyPct}%` },
                { label: 'Active streak (15%)', val: `${inspectedEntry.activeStreakDays}d` },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3"
                >
                  <span className="text-[11.5px] text-[var(--text-tertiary)]">{stat.label}</span>
                  <p className="mt-1 tabular-nums text-[18px] font-semibold text-[var(--text-primary)]">
                    {stat.val}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4 text-[13px]">
              <h4 className="font-semibold text-[var(--text-primary)]">Penalty breakdown</h4>
              <div className="mt-2.5 flex justify-between text-[var(--text-secondary)]">
                <span>Deadline slips ({inspectedEntry.totalSlips}×)</span>
                <span className="tabular-nums font-medium text-[var(--status-overdue)]">
                  -{inspectedEntry.penalties.slipPenalty} pts
                </span>
              </div>
              <div className="mt-1.5 flex justify-between text-[var(--text-secondary)]">
                <span>Overdue hours ({inspectedEntry.totalOverdueHours}h)</span>
                <span className="tabular-nums font-medium text-[var(--status-overdue)]">
                  -{inspectedEntry.penalties.overduePenalty} pts
                </span>
              </div>
              <div className="mt-2 flex justify-between border-t border-[var(--hairline)] pt-2 font-semibold text-[var(--text-primary)]">
                <span>Total penalty</span>
                <span className="tabular-nums text-[var(--status-overdue)]">
                  -{inspectedEntry.penalties.totalPenalty} pts
                </span>
              </div>
            </div>
          </div>
        )}
      </OriginAwareDrawer>
    </div>
  );
}
