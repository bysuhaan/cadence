'use client';

import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Bell,
  Check,
  Clock,
  EyeOff,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Pin,
  Play,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type { BoardResponse, TaskItem } from '@/lib/types';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { FocusWaveform } from '@/components/motion/FocusWaveform';
import { applyRubberBand, MOTION_SPRING } from '@/styles/motion';

type IslandState = 'collapsed' | 'expanded' | 'team';

interface LiveFocusIslandPreviewProps {
  open: boolean;
  board: BoardResponse;
  currentUserId: string;
  serverClockOffsetMs?: number;
  onStartTask: (task: TaskItem) => void;
  onPauseTask: (task: TaskItem) => void;
  onCompleteTask: (task: TaskItem) => void;
  onOpenReschedule: (task: TaskItem) => void;
  onDeclareBlocker: (task: TaskItem) => void;
  onNudgeTeammate: (task: TaskItem) => void;
  onClose: () => void;
}

export function LiveFocusIslandPreview({
  open,
  board,
  currentUserId,
  serverClockOffsetMs = 0,
  onStartTask,
  onPauseTask,
  onCompleteTask,
  onOpenReschedule,
  onDeclareBlocker,
  onNudgeTeammate,
  onClose,
}: LiveFocusIslandPreviewProps) {
  const reducedMotion = useReducedMotion();
  const [islandState, setIslandState] = useState<IslandState>('collapsed');
  const [opacity, setOpacity] = useState(0.96);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [presentationHidden, setPresentationHidden] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 24, y: 76 });
  const dragOriginRef = React.useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('tracker_island_pos') || 'null');
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
        setPos({
          x: Math.max(12, Math.min(window.innerWidth - 320, saved.x)),
          y: Math.max(64, Math.min(window.innerHeight - 100, saved.y)),
        });
      }
    } catch {
      // ignore
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIslandState((s) => (s === 'collapsed' ? 'expanded' : 'collapsed'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!open || presentationHidden) {
    if (open && presentationHidden) {
      return (
        <button
          type="button"
          onClick={() => setPresentationHidden(false)}
          className="fixed top-16 right-4 z-40 rounded-full border bg-[var(--surface-overlay)] px-3 py-1 text-[11.5px] text-[var(--text-secondary)] backdrop-blur-md"
        >
          Show Focus Island
        </button>
      );
    }
    return null;
  }

  const myCol = board.columns.find((c) => c.member.id === currentUserId) ?? board.columns[0];
  const activeTask = myCol?.inProgress?.[0] ?? null;
  const nextSuggested = myCol?.committedToday?.[0] ?? myCol?.overdue?.[0] ?? null;
  const session = activeTask?.activeSession;

  const isDeadlineSoon =
    activeTask && new Date(activeTask.dueAt).getTime() - Date.now() < 2 * 3_600_000;

  return (
    <motion.div
      layout
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.92)' }}
      animate={{ opacity, transform: 'scale(1)' }}
      transition={reducedMotion ? { duration: 0.05 } : MOTION_SPRING.smooth}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button, input')) return;
        dragOriginRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          origX: pos.x,
          origY: pos.y,
        };
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(e) => {
        if (!dragOriginRef.current) return;
        const maxX = Math.max(16, window.innerWidth - 360);
        const maxY = Math.max(72, window.innerHeight - 120);
        const rawX = dragOriginRef.current.origX + (e.clientX - dragOriginRef.current.startX);
        const rawY = dragOriginRef.current.origY + (e.clientY - dragOriginRef.current.startY);
        const clampedX =
          rawX < 12
            ? applyRubberBand(rawX - 12, 0, 0.25) + 12
            : rawX > maxX
              ? maxX + applyRubberBand(rawX - maxX, 0, 0.25)
              : rawX;
        const clampedY = Math.max(64, Math.min(maxY, rawY));
        setPos({ x: clampedX, y: clampedY });
      }}
      onPointerUp={() => {
        if (!dragOriginRef.current) return;
        dragOriginRef.current = null;
        // Snap magnetically near screen edges
        const maxX = Math.max(16, window.innerWidth - 360);
        const snappedX = pos.x < 40 ? 16 : pos.x > maxX - 40 ? maxX : pos.x;
        const nextPos = { x: snappedX, y: pos.y };
        setPos(nextPos);
        window.localStorage.setItem('tracker_island_pos', JSON.stringify(nextPos));
      }}
      style={{
        left: pos.x,
        top: pos.y,
        borderColor: isDeadlineSoon ? 'var(--status-approval)' : undefined,
        width: islandState === 'collapsed' ? 308 : 372,
      }}
      className="glass-floating fixed z-40 cursor-grab rounded-[22px] p-3 active:cursor-grabbing"
    >
      {/* Collapsed Header Strip (always visible) */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FocusWaveform
            verdict={activeTask ? session?.liveVerdict ?? 'neutral' : 'paused'}
            compact
          />
          {activeTask ? (
            <OdometerTimer
              baseSeconds={activeTask.actualSeconds}
              activeStartedAt={session?.startedAt}
              serverClockOffsetMs={serverClockOffsetMs}
              className="text-[15px] font-semibold text-[var(--text-primary)]"
            />
          ) : (
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">Ready</span>
          )}
          <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
            {activeTask ? activeTask.title : nextSuggested ? nextSuggested.title : 'No active task'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {activeTask && (
            <span className="tabular-nums text-[11.5px] font-medium text-[var(--status-productive)]">
              {session?.focusScore !== null && session?.focusScore !== undefined
                ? `${session.focusScore}%`
                : 'Unverified'}
            </span>
          )}
          <button
            type="button"
            onClick={() =>
              setIslandState((s) => (s === 'collapsed' ? 'expanded' : 'collapsed'))
            }
            aria-label={islandState === 'collapsed' ? 'Expand Focus Island' : 'Collapse Focus Island'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            {islandState === 'collapsed' ? (
              <Maximize2 className="h-3.5 w-3.5" />
            ) : (
              <Minimize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expanded / Team Body */}
      {islandState !== 'collapsed' && (
        <div className="mt-3 space-y-3 border-t pt-3">
          {/* State Switcher */}
          <div className="flex items-center justify-between gap-2 text-[11.5px]">
            <div className="inline-flex rounded-lg border bg-[var(--surface-secondary)] p-0.5">
              <button
                type="button"
                onClick={() => setIslandState('expanded')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  islandState === 'expanded'
                    ? 'bg-[var(--surface-primary)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Focus
              </button>
              <button
                type="button"
                onClick={() => setIslandState('team')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                  islandState === 'team'
                    ? 'bg-[var(--surface-primary)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Users className="h-3 w-3" />
                <span>Team</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Toggle always-on-top"
                onClick={() => setAlwaysOnTop((v) => !v)}
                className={`rounded p-1 ${alwaysOnTop ? 'text-[var(--status-progress)]' : 'text-[var(--text-tertiary)]'}`}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Hide during presentations"
                onClick={() => setPresentationHidden(true)}
                className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)]"
              >
                Close
              </button>
            </div>
          </div>

          {islandState === 'expanded' ? (
            activeTask ? (
              <div className="space-y-2.5">
                <p className="text-[13.5px] font-semibold leading-snug text-[var(--text-primary)]">
                  {activeTask.title}
                </p>
                <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <Monitor className="h-3.5 w-3.5" />
                    <span>{session?.liveAppName || 'Waiting companion'}</span>
                  </span>
                  <span className="tabular-nums">
                    {session?.focusScore !== null && session?.focusScore !== undefined ? (
                      <>
                        <OdometerNumber
                          value={`${session.focusScore}%`}
                          numericValue={session.focusScore}
                        />{' '}
                        focus
                      </>
                    ) : (
                      <span>Unverified</span>
                    )}{' '}
                    · {activeTask.expectedMinutes}m est.
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onPauseTask(activeTask)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] text-[12px] font-medium"
                  >
                    <Pause className="h-3.5 w-3.5" />
                    <span>Pause</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompleteTask(activeTask)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-control)] bg-[var(--status-completed)] text-[12px] font-medium text-white"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Complete</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenReschedule(activeTask)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-control)] border bg-[var(--surface-secondary)] text-[12px] font-medium"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>+Time</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeclareBlocker(activeTask)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-control)] border bg-[var(--surface-secondary)] text-[12px] font-medium text-[var(--status-approval)]"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Blocker</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 py-2 text-center">
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                  No task is currently active.
                </p>
                {nextSuggested && (
                  <button
                    type="button"
                    onClick={() => onStartTask(nextSuggested)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--action-primary)] px-3.5 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Start: {nextSuggested.title.slice(0, 24)}</span>
                  </button>
                )}
              </div>
            )
          ) : (
            /* Team View inside Focus Island */
            <div className="space-y-2">
              {board.columns.map((col) => {
                const peerActive = col.inProgress[0];
                const peerTarget = peerActive ?? col.overdue[0] ?? col.committedToday[0];
                return (
                  <div
                    key={col.member.id}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-2.5 py-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--text-primary)]">
                        {col.member.name}{' '}
                        <span className="font-normal text-[var(--text-tertiary)]">
                          · {col.member.availabilityStatus}
                        </span>
                      </p>
                      <p className="truncate text-[11.5px] text-[var(--text-secondary)]">
                        {peerActive
                          ? `${peerActive.title} (${
                              peerActive.activeSession?.focusScore !== null &&
                              peerActive.activeSession?.focusScore !== undefined
                                ? `${peerActive.activeSession.focusScore}%`
                                : 'Unverified'
                            })`
                          : col.overdue.length > 0
                            ? `${col.overdue.length} overdue`
                            : 'Idle between tasks'}
                      </p>
                    </div>
                    {col.member.id !== currentUserId && peerTarget && (
                      <button
                        type="button"
                        onClick={() => onNudgeTeammate(peerTarget)}
                        aria-label={`Nudge ${col.member.name}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border hover:bg-[var(--surface-secondary)]"
                      >
                        <Bell className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Adjustable Opacity Slider */}
          <label className="flex items-center justify-between gap-3 text-[11px] text-[var(--text-tertiary)]">
            <span>Island opacity</span>
            <input
              type="range"
              min={0.55}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="w-28 accent-[var(--action-primary)]"
            />
          </label>
        </div>
      )}
    </motion.div>
  );
}
