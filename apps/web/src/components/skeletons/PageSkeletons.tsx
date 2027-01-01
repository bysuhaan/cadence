'use client';

import React from 'react';
import {
  SkeletonAvatar,
  SkeletonBlock,
  SkeletonChart,
  SkeletonReportRow,
  SkeletonRing,
  SkeletonSurface,
  SkeletonTaskRow,
  SkeletonTimer,
} from '@/components/skeletons/SkeletonPrimitives';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import type { TaskItem } from '@/lib/types';

function TodayColumnSkeleton({
  delayOffset = 0,
  paused = false,
  activeTask,
  serverClockOffsetMs = 0,
}: {
  delayOffset?: number;
  paused?: boolean;
  activeTask?: TaskItem | null;
  serverClockOffsetMs?: number;
}) {
  return (
    <SkeletonSurface className="flex flex-col p-6">
      {/* Header matching TeammateColumn proportions */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <SkeletonAvatar size={44} delayMs={delayOffset} paused={paused} />
          <div className="space-y-2">
            <SkeletonBlock
              delayMs={delayOffset + 35}
              paused={paused}
              className="h-[15px] w-20 rounded-md"
            />
            <SkeletonBlock
              delayMs={delayOffset + 65}
              paused={paused}
              className="h-[11px] w-28 rounded-md"
            />
          </div>
        </div>
        <SkeletonRing size={44} strokeWidth={3.2} />
      </div>

      {/* Active task surface — preserves real running timer when already present */}
      <SkeletonSurface variant="interactive" className="mb-5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <SkeletonBlock
              delayMs={delayOffset + 85}
              paused={paused}
              className="h-[14px] w-[78%] rounded-md"
            />
            <SkeletonBlock
              delayMs={delayOffset + 115}
              paused={paused}
              className="h-[11px] w-[46%] rounded-md"
            />
          </div>
          {activeTask?.activeSession?.isActive ? (
            <div className="text-[19px] font-medium tabular-nums text-[var(--text-primary)]">
              <OdometerTimer
                baseSeconds={activeTask.actualSeconds}
                activeStartedAt={activeTask.activeSession.startedAt}
                serverClockOffsetMs={serverClockOffsetMs}
              />
            </div>
          ) : (
            <SkeletonTimer width={84} height={24} delayMs={delayOffset + 125} paused={paused} />
          )}
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <SkeletonBlock
            delayMs={delayOffset + 145}
            paused={paused}
            className="h-[22px] w-24 rounded-full"
          />
          <SkeletonBlock
            delayMs={delayOffset + 165}
            paused={paused}
            className="h-8 w-20 rounded-[10px]"
          />
        </div>
      </SkeletonSurface>

      {/* Remaining commitments */}
      <div className="divide-y divide-[var(--hairline)]">
        <SkeletonTaskRow delayMs={delayOffset + 120} paused={paused} />
        <SkeletonTaskRow delayMs={delayOffset + 170} paused={paused} />
        <SkeletonTaskRow delayMs={delayOffset + 220} paused={paused} />
      </div>

      {/* Collapsed completed footer */}
      <div className="mt-5 flex items-center justify-between border-t border-[var(--hairline)] pt-3.5">
        <SkeletonBlock
          delayMs={delayOffset + 260}
          paused={paused}
          className="h-[12px] w-24 rounded-md"
        />
        <SkeletonBlock
          delayMs={delayOffset + 280}
          paused={paused}
          className="h-[12px] w-10 rounded-md"
        />
      </div>
    </SkeletonSurface>
  );
}

export function TodaySkeleton({
  paused = false,
  existingActiveTasks,
  serverClockOffsetMs = 0,
}: {
  paused?: boolean;
  existingActiveTasks?: Array<TaskItem | null | undefined>;
  serverClockOffsetMs?: number;
}) {
  return (
    <div>
      {/* Editorial header skeleton matching AccountabilityBoardWorkspace */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.03em] text-[var(--text-primary)] sm:text-[38px]">
            Today
          </h1>
          <SkeletonBlock paused={paused} delayMs={20} className="h-[14px] w-44 rounded-md" />
        </div>
        <div className="flex items-center gap-2.5">
          <SkeletonBlock paused={paused} delayMs={45} className="h-10 w-32 rounded-[12px]" />
          <SkeletonBlock paused={paused} delayMs={75} className="h-10 w-28 rounded-[12px]" />
          <SkeletonBlock paused={paused} delayMs={105} className="h-10 w-28 rounded-[12px]" />
        </div>
      </div>

      {/* Desktop 3 equal frosted columns */}
      <div className="hidden grid-cols-3 gap-6 lg:grid">
        {[0, 1, 2].map((idx) => (
          <TodayColumnSkeleton
            key={idx}
            delayOffset={idx * 90}
            paused={paused}
            activeTask={existingActiveTasks?.[idx]}
            serverClockOffsetMs={serverClockOffsetMs}
          />
        ))}
      </div>

      {/* Mobile teammate strip + primary column */}
      <div className="space-y-4 lg:hidden">
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2.5"
            >
              <SkeletonBlock
                paused={paused}
                delayMs={idx * 40}
                className="h-[13px] w-14 rounded-md"
              />
              <SkeletonBlock
                paused={paused}
                delayMs={idx * 40 + 30}
                className="mt-1.5 h-[10px] w-10 rounded-md"
              />
            </div>
          ))}
        </div>
        <TodayColumnSkeleton
          paused={paused}
          activeTask={existingActiveTasks?.[0]}
          serverClockOffsetMs={serverClockOffsetMs}
        />
      </div>
    </div>
  );
}

export function ReportsSkeleton({ paused = false }: { paused?: boolean }) {
  return (
    <div className="mx-auto max-w-[1200px]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.03em] text-[var(--text-primary)] sm:text-[38px]">
          Reports
        </h1>
        <SkeletonBlock paused={paused} delayMs={40} className="h-10 w-36 rounded-[12px]" />
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="glass-interactive inline-flex h-10 items-center gap-2 px-2">
          <SkeletonBlock paused={paused} delayMs={30} className="h-7 w-12 rounded-[10px]" />
          <SkeletonBlock paused={paused} delayMs={55} className="h-7 w-20 rounded-[10px]" />
          <SkeletonBlock paused={paused} delayMs={80} className="h-7 w-14 rounded-[10px]" />
          <SkeletonBlock paused={paused} delayMs={105} className="h-7 w-24 rounded-[10px]" />
        </div>
        <SkeletonBlock paused={paused} delayMs={90} className="h-10 w-60 rounded-[12px]" />
      </div>

      <SkeletonSurface className="divide-y divide-[var(--hairline)] overflow-hidden">
        {[0, 1, 2, 3].map((idx) => (
          <SkeletonReportRow key={idx} paused={paused} delayMs={idx * 65} />
        ))}
      </SkeletonSurface>
    </div>
  );
}

export function InsightsSkeleton({ paused = false }: { paused?: boolean }) {
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
          Insights
        </h1>
        <div className="glass-interactive inline-flex h-10 items-center gap-2 px-2">
          {[116, 76, 86, 68, 72].map((w, idx) => (
            <SkeletonBlock
              key={idx}
              paused={paused}
              delayMs={idx * 35}
              className="h-7 rounded-[10px]"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>
      </div>

      <div className="space-y-8">
        {/* Compact Horizontal Team Momentum Skeleton (~92px) */}
        <SkeletonSurface className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 !rounded-[22px] px-5 py-3.5 sm:px-6">
          <div className="flex items-center gap-4">
            <SkeletonRing size={62} strokeWidth={5} />
            <div className="space-y-2">
              <SkeletonBlock paused={paused} delayMs={35} className="h-[15px] w-32 rounded-md" />
              <SkeletonBlock paused={paused} delayMs={65} className="h-[12px] w-64 max-w-full rounded-md" />
            </div>
          </div>
          <SkeletonBlock paused={paused} delayMs={90} className="h-6 w-28 rounded-full" />
        </SkeletonSurface>

        {/* Centered Cohesive 3-Card Podium Skeleton */}
        <div className="mx-auto flex max-w-[1120px] flex-col items-center justify-center gap-4 md:flex-row md:items-end md:gap-0">
          {/* 2nd Left */}
          <div className="podium-second flex h-[258px] w-full max-w-[320px] flex-col items-center justify-center space-y-3 p-6 md:order-1 md:-mr-5 md:w-[306px]">
            <SkeletonBlock paused={paused} delayMs={50} className="h-5 w-16 rounded-full" />
            <SkeletonAvatar size={64} paused={paused} delayMs={70} />
            <SkeletonBlock paused={paused} delayMs={90} className="h-[18px] w-16 rounded-md" />
            <SkeletonBlock paused={paused} delayMs={110} className="h-10 w-14 rounded-lg" />
            <SkeletonBlock paused={paused} delayMs={130} className="h-[12px] w-36 rounded-md" />
          </div>

          {/* 1st Centre Hero */}
          <div className="podium-first z-20 flex h-[308px] w-full max-w-[360px] flex-col items-center justify-center space-y-3 p-7 md:order-2 md:-translate-y-2.5 md:w-[356px]">
            <SkeletonBlock paused={paused} delayMs={30} className="h-6 w-9 rounded-md" />
            <SkeletonAvatar size={82} paused={paused} delayMs={55} />
            <SkeletonBlock paused={paused} delayMs={80} className="h-[20px] w-20 rounded-md" />
            <SkeletonBlock paused={paused} delayMs={100} className="h-12 w-16 rounded-xl" />
            <SkeletonBlock paused={paused} delayMs={120} className="h-[12px] w-40 rounded-md" />
          </div>

          {/* 3rd Right */}
          <div className="podium-third flex h-[258px] w-full max-w-[320px] flex-col items-center justify-center space-y-3 p-6 md:order-3 md:-ml-5 md:w-[306px]">
            <SkeletonBlock paused={paused} delayMs={65} className="h-5 w-16 rounded-full" />
            <SkeletonAvatar size={64} paused={paused} delayMs={85} />
            <SkeletonBlock paused={paused} delayMs={105} className="h-[18px] w-16 rounded-md" />
            <SkeletonBlock paused={paused} delayMs={125} className="h-10 w-14 rounded-lg" />
            <SkeletonBlock paused={paused} delayMs={145} className="h-[12px] w-36 rounded-md" />
          </div>
        </div>

        {/* Comparison Table Skeleton */}
        <SkeletonSurface className="mx-auto max-w-[1120px] space-y-3 !rounded-[24px] p-6">
          <div className="flex items-center justify-between pb-2">
            <SkeletonBlock paused={paused} delayMs={90} className="h-[16px] w-44 rounded-md" />
            <SkeletonBlock paused={paused} delayMs={110} className="h-6 w-20 rounded-md" />
          </div>
          {[0, 1, 2, 3, 4].map((r) => (
            <SkeletonBlock
              key={r}
              paused={paused}
              delayMs={120 + r * 35}
              className="h-9 w-full rounded-lg"
            />
          ))}
        </SkeletonSurface>
      </div>
    </div>
  );
}

export function UpcomingSkeleton({ paused = false }: { paused?: boolean }) {
  return (
    <div>
      <div className="mb-6 space-y-2">
        <h1 className="text-[30px] font-semibold tracking-[-0.025em]">Upcoming &amp; Backlog</h1>
        <SkeletonBlock paused={paused} delayMs={30} className="h-[13px] w-72 max-w-full rounded-md" />
      </div>

      <SkeletonSurface className="divide-y divide-[var(--hairline)] overflow-hidden">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <SkeletonBlock
                paused={paused}
                delayMs={idx * 55}
                className="h-[14px] w-[48%] rounded-md"
              />
              <div className="flex items-center gap-2">
                <SkeletonBlock
                  paused={paused}
                  delayMs={idx * 55 + 35}
                  className="h-3.5 w-3.5 rounded-full"
                />
                <SkeletonBlock
                  paused={paused}
                  delayMs={idx * 55 + 60}
                  className="h-[11px] w-56 max-w-full rounded-md"
                />
              </div>
            </div>
            <SkeletonBlock
              paused={paused}
              delayMs={idx * 55 + 95}
              className="h-8 w-28 rounded-[10px]"
            />
          </div>
        ))}
      </SkeletonSurface>
    </div>
  );
}

export function TaskDrawerSkeleton({ paused = false }: { paused?: boolean }) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading task timeline and history"
      className="space-y-3 border-t border-[var(--hairline)] pt-4"
    >
      <SkeletonBlock paused={paused} delayMs={20} className="h-[12px] w-32 rounded-md" />
      <div className="space-y-3 border-l border-[var(--border-subtle)] pl-4">
        {[0, 1].map((idx) => (
          <div key={idx} className="space-y-1.5">
            <SkeletonBlock
              paused={paused}
              delayMs={50 + idx * 55}
              className="h-[13px] w-[72%] rounded-md"
            />
            <SkeletonBlock
              paused={paused}
              delayMs={80 + idx * 55}
              className="h-[11px] w-[48%] rounded-md"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
