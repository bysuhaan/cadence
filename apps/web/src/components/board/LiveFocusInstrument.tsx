'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Pause, Play } from 'lucide-react';
import type { TaskItem } from '@/lib/types';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { AnimatedCheckbox } from '@/components/motion/AnimatedCheckbox';
import { ElasticButton, SquashableIcon } from '@/components/motion/PhysicsPrimitives';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { MOTION_EASING, scaleSquashValue, SPRINGS } from '@/styles/motion';

function humanizeAppName(rawApp: string | null | undefined, rawDomain: string | null | undefined): string {
  if (!rawApp && !rawDomain) return 'Connected';
  const app = (rawApp || '').toLowerCase();
  if (app.includes('code') || app.includes('cursor')) return 'VS Code';
  if (app.includes('figma')) return 'Figma';
  if (app.includes('winword') || app.includes('word')) return 'Word';
  if (app.includes('excel')) return 'Excel';
  if (app.includes('terminal') || app.includes('iterm')) return 'Terminal';

  if (app.includes('chrome') || app.includes('edge') || app.includes('brave') || app.includes('arc')) {
    const dom = (rawDomain || '').toLowerCase();
    if (dom.includes('youtube')) return 'YouTube';
    if (dom.includes('github')) return 'GitHub';
    if (dom.includes('figma')) return 'Figma';
    if (dom.includes('docs.google')) return 'Google Docs';
    if (dom.includes('notion')) return 'Notion';
    if (dom.includes('reddit')) return 'Reddit';
    return app.includes('edge') ? 'Edge' : app.includes('arc') ? 'Arc' : 'Chrome';
  }
  return (rawApp || 'Desktop').replace(/\.exe$/i, '');
}

interface LiveFocusInstrumentProps {
  task: TaskItem | null;
  nextTask?: TaskItem | null;
  isOwner: boolean;
  isAway?: boolean;
  serverClockOffsetMs?: number;
  onStartTask?: (task: TaskItem) => void;
  onPause: (task: TaskItem) => void;
  onComplete: (task: TaskItem) => void;
  onOpenDetail: (task: TaskItem, el: HTMLElement) => void;
}

export function LiveFocusInstrument({
  task,
  nextTask,
  isOwner,
  isAway = false,
  serverClockOffsetMs = 0,
  onStartTask,
  onPause,
  onComplete,
  onOpenDetail,
}: LiveFocusInstrumentProps) {
  const [nowMs, setNowMs] = useState<number | null>(null);
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reduced = Boolean(osReduced) || isReduced;

  const [timerPulse, setTimerPulse] = useState<'idle' | 'expand' | 'compress'>('idle');
  const prevTaskIdRef = useRef<string | null>(task?.id ?? null);

  useEffect(() => {
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    if (reduced) {
      prevTaskIdRef.current = task?.id ?? null;
      return;
    }
    if (task?.id && task.id !== prevTaskIdRef.current) {
      setTimerPulse('expand');
      const t = window.setTimeout(() => setTimerPulse('idle'), 260);
      prevTaskIdRef.current = task.id;
      return () => window.clearTimeout(t);
    }
    prevTaskIdRef.current = task?.id ?? null;
  }, [task?.id, reduced]);

  if (!task) {
    return (
      <div className="glass-interactive flex flex-col items-center justify-center px-5 py-7 text-center">
        <p className="text-[13px] font-medium text-[var(--text-secondary)]">
          {isAway ? 'Away' : 'No active task'}
        </p>
        {isOwner && nextTask && onStartTask && (
          <button
            type="button"
            onClick={() => onStartTask(nextTask)}
            className="glass-interactive glass-interactive-hover mt-3 inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium text-[var(--text-primary)]"
          >
            <Play className="h-3 w-3" />
            <span>Start next</span>
          </button>
        )}
      </div>
    );
  }

  const session = task.activeSession;
  const verdict = session?.liveVerdict ?? 'unverified';
  const focusScore = session?.focusScore ?? null;
  const focusStatus = session?.focusStatus ?? (focusScore !== null ? 'verified' : 'unverified');
  const coveragePct = session?.trackingCoveragePct ?? null;

  const expectedSeconds = task.expectedMinutes * 60;
  const currentTotalSeconds =
    task.actualSeconds +
    (session
      ? Math.max(
          session.durationSeconds,
          nowMs !== null
            ? Math.floor((nowMs + serverClockOffsetMs - new Date(session.startedAt).getTime()) / 1000)
            : session.durationSeconds
        )
      : 0);
  const actualMinutes = Math.floor(currentTotalSeconds / 60);
  const progressPct = Math.min(100, Math.round((currentTotalSeconds / Math.max(1, expectedSeconds)) * 100));

  const isOverdue =
    nowMs !== null && new Date(task.dueAt).getTime() + serverClockOffsetMs < nowMs;
  const overdueMin = isOverdue && nowMs !== null
    ? Math.max(1, Math.floor((nowMs + serverClockOffsetMs - new Date(task.dueAt).getTime()) / 60_000))
    : 0;

  const appDisplay = humanizeAppName(
    session?.liveAppName,
    session?.liveIsBackgroundAudio ? null : session?.liveDomain
  );

  const focusDotColor =
    verdict === 'distracting'
      ? 'var(--status-distracted)'
      : verdict === 'unverified'
        ? 'var(--status-approval)'
        : verdict === 'idle'
          ? 'var(--status-idle)'
          : 'var(--status-productive)';

  const focusLabel =
    focusScore !== null
      ? `${focusScore}% focus${coveragePct !== null && coveragePct < 90 ? ` · ${coveragePct}% cov` : ''}`
      : focusStatus === 'insufficient_data'
        ? 'Insufficient data'
        : 'Unverified';

  const focusText =
    verdict === 'distracting'
      ? `${appDisplay} · Distracted (${focusLabel})`
      : verdict === 'unverified'
        ? `${appDisplay} · Unverified`
        : verdict === 'idle'
          ? `Idle · ${focusLabel}`
          : `${appDisplay} · ${focusLabel}`;

  return (
    <motion.div
      data-task-card-id={task.id}
      whileTap={reduced ? undefined : { scaleX: scaleSquashValue(1.006, intensity), scaleY: scaleSquashValue(0.985, intensity) }}
      animate={
        reduced
          ? undefined
          : timerPulse === 'expand'
            ? { scale: scaleSquashValue(1.015, intensity) }
            : timerPulse === 'compress'
              ? { scale: scaleSquashValue(0.985, intensity) }
              : { scale: 1 }
      }
      transition={SPRINGS.snappy}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onOpenDetail(task, e.currentTarget);
      }}
      className="glass-interactive glass-interactive-hover relative cursor-pointer px-5 py-5"
    >
      {/* Top Row: Contextual Status + Completion Control */}
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[12.5px] font-medium"
          style={{
            color: isOverdue ? 'var(--status-overdue)' : 'var(--status-progress)',
          }}
        >
          {isOverdue
            ? `In progress · ${Math.floor(overdueMin / 60) > 0 ? `${Math.floor(overdueMin / 60)}h ${overdueMin % 60}m` : `${overdueMin}m`} overdue`
            : 'In progress'}
        </span>

        {isOwner && (
          <AnimatedCheckbox
            checked={false}
            label={`Complete ${task.title}`}
            onTrigger={() => onComplete(task)}
          />
        )}
      </div>

      {/* Hero Title */}
      <h3 className="mt-2 line-clamp-2 text-[18px] font-medium leading-snug tracking-[-0.015em] text-[var(--text-primary)]">
        {task.title}
      </h3>

      {/* Hero Odometer Timer */}
      <div className="mt-4">
        <OdometerTimer
          baseSeconds={task.actualSeconds}
          activeStartedAt={session?.startedAt}
          serverClockOffsetMs={serverClockOffsetMs}
          className="text-[44px] font-normal tracking-[-0.03em] text-[var(--text-primary)] sm:text-[48px]"
        />
        <p className="mt-1 tabular-nums text-[13px] text-[var(--text-secondary)]">
          {actualMinutes} min of {task.expectedMinutes} min
        </p>
      </div>

      {/* Subtle 1.5px Tonal Progress Hairline */}
      <div className="mt-4 h-[1.5px] w-full overflow-hidden rounded-full bg-[var(--hairline)]">
        <motion.div
          className="h-full rounded-full"
          style={{
            backgroundColor: isOverdue
              ? 'var(--status-overdue)'
              : progressPct > 100
                ? 'var(--status-approval)'
                : 'var(--status-progress)',
          }}
          initial={false}
          animate={{ width: `${progressPct}%` }}
          transition={{ duration: 0.45, ease: MOTION_EASING.entrance }}
        />
      </div>

      {/* Concise Focus Indicator + Single Pause Control */}
      <div className="mt-3.5 flex items-center justify-between gap-3">
        <span className="inline-flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: focusDotColor }}
          />
          <span className="truncate">{focusText}</span>
        </span>

        {isOwner && (
          <ElasticButton
            type="button"
            preset="icon"
            onClick={(e) => {
              e.stopPropagation();
              if (!reduced) {
                setTimerPulse('compress');
                window.setTimeout(() => setTimerPulse('idle'), 140);
              }
              onPause(task);
            }}
            aria-label="Pause task"
            className="glass-interactive glass-interactive-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)]"
          >
            <SquashableIcon triggerKey={Boolean(session?.isActive)}>
              <Pause className="h-3.5 w-3.5" />
            </SquashableIcon>
          </ElasticButton>
        )}
      </div>
    </motion.div>
  );
}
