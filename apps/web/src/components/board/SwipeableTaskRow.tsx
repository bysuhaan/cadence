'use client';

import { useTaskCompletion } from '@/components/motion/TaskCompletion';

import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Bell,
  Clock,
  Pause,
  Play,
  RotateCcw,
  UploadCloud,
} from 'lucide-react';
import type { TaskItem } from '@/lib/types';
import {
  applyRubberBand,
  GESTURE_THRESHOLDS,
  MOTION_EASING,
  scaleSquashValue,
  SPRINGS,
} from '@/styles/motion';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { captureElementOrigin, usePointerOrigin } from '@/components/motion/PhysicsPrimitives';
import { AnimatedCheckbox } from '@/components/motion/AnimatedCheckbox';
import { PriorityFlag } from '@/components/motion/PriorityFlag';
import { ApproachingDeadlineBar } from '@/components/motion/SignatureMicrointeractions';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';

export interface TaskRowHandlers {
  onOpenDetail: (task: TaskItem, origin: OriginRect) => void;
  onTogglePriority: (task: TaskItem) => void;
  onStartOrContinue: (task: TaskItem) => void;
  onPause: (task: TaskItem) => void;
  onCompleteRequest: (task: TaskItem, origin: OriginRect) => void;
  onOpenReschedule: (task: TaskItem, origin: OriginRect) => void;
  onNudge: (task: TaskItem, message?: string) => void;
  onSignOff?: (task: TaskItem, decision: 'approve' | 'reject') => void;
}

interface SwipeableTaskRowProps {
  task: TaskItem;
  currentUserId: string;
  serverClockOffsetMs?: number;
  handlers: TaskRowHandlers;
  variant?: 'default' | 'overdue';
}

function formatRowTime(dateIso: string): string {
  return new Date(dateIso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatOverdueReadable(dueIso: string, nowMs: number): string {
  const diffMin = Math.max(1, Math.floor((nowMs - new Date(dueIso).getTime()) / 60_000));
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return h > 0 ? `${h}h ${m}m overdue` : `${m}m overdue`;
}

export function SwipeableTaskRow({
  task,
  currentUserId,
  serverClockOffsetMs = 0,
  handlers,
  variant = 'default',
}: SwipeableTaskRowProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;

  const rowRef = useRef<HTMLDivElement | null>(null);
  const deadlineBtnRef = useRef<HTMLButtonElement | null>(null);
  const { origin: ptrOrigin, capturePointerOrigin, resetKeyboardOrigin } = usePointerOrigin();
  const [dragX, setDragX] = useState(0);
  const [dragVelocity, setDragVelocity] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [rightTrayOpen, setRightTrayOpen] = useState(false);
  const [pressPhase, setPressPhase] = useState<'idle' | 'compress' | 'release' | 'anticipate'>('idle');
  const { entries } = useTaskCompletion();
  const entry = entries[task.id];
  const completingLine = entry?.result?.task.status === 'done';
  const [nudgeMenuOpen, setNudgeMenuOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  React.useEffect(() => {
    setNowMs(Date.now());
    if (variant !== 'overdue') return;
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [variant]);

  const startPtrRef = useRef<{
    x: number;
    y: number;
    lastX: number;
    lastTs: number;
    active: boolean;
    lockedHorizontal: boolean;
  } | null>(null);

  const isOwner = task.assigneeId === currentUserId;
  const isActive = task.status === 'in_progress';
  const isPendingSignoff = task.status === 'pending_signoff';
  const isDone = task.status === 'done';

  const getOriginRect = (el?: HTMLElement | null, pointer?: { clientX?: number; clientY?: number }): OriginRect =>
    captureElementOrigin(el ?? rowRef.current, pointer) ?? {
      left: 200,
      top: 200,
      width: 300,
      height: 48,
      borderRadius: 16,
    };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    capturePointerOrigin(e);
    startPtrRef.current = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastTs: performance.now(),
      active: true,
      lockedHorizontal: false,
    };
    setPressPhase('compress');
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const ptr = startPtrRef.current;
    if (!ptr?.active) return;
    const dx = e.clientX - ptr.x;
    const dy = e.clientY - ptr.y;
    const now = performance.now();
    const dt = Math.max(8, now - ptr.lastTs);
    const vx = (e.clientX - ptr.lastX) / dt;
    ptr.lastX = e.clientX;
    ptr.lastTs = now;

    if (!ptr.lockedHorizontal) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        ptr.active = false;
        setPressPhase('idle');
        return;
      }
      if (Math.abs(dx) > 8) {
        ptr.lockedHorizontal = true;
        setDragging(true);
        setPressPhase('idle');
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    }
    if (ptr.lockedHorizontal) {
      setDragVelocity(vx);
      const baseOffset = rightTrayOpen ? GESTURE_THRESHOLDS.swipeRightSnap : 0;
      const total = baseOffset + dx;
      if (total < 0) {
        setDragX(applyRubberBand(total, GESTURE_THRESHOLDS.swipeLeftRubberLimit, 0.25));
      } else {
        setDragX(applyRubberBand(total, 150, 0.25));
      }
    }
  };

  const handlePointerUp = () => {
    const ptr = startPtrRef.current;
    setDragging(false);
    setDragVelocity(0);
    if (!ptr) {
      setPressPhase('idle');
      return;
    }

    if (ptr.lockedHorizontal) {
      setPressPhase('idle');
      if (dragX <= -GESTURE_THRESHOLDS.swipeLeftActivate) {
        handlers.onTogglePriority(task);
        setRightTrayOpen(false);
        setDragX(0);
      } else if (dragX >= GESTURE_THRESHOLDS.swipeRightSnap) {
        setRightTrayOpen(true);
        setDragX(168);
      } else {
        setRightTrayOpen(false);
        setDragX(0);
      }
    } else {
      setPressPhase('release');
      window.setTimeout(() => setPressPhase('idle'), 150);
    }
    startPtrRef.current = null;
  };

  const handleCompleteTrigger = async (anchor?: HTMLElement) => {
    if (!isOwner || isDone || isPendingSignoff || entry) return;
    const source = anchor ?? rowRef.current?.querySelector<HTMLElement>('button[aria-label^="Complete"], button[aria-label^="Submit proof"]');
    await handlers.onCompleteRequest(task, getOriginRect(source));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('button, input, textarea')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      handlers.onOpenDetail(task, getOriginRect());
    } else if (e.key.toLowerCase() === 'p') {
      e.preventDefault();
      handlers.onTogglePriority(task);
    } else if (e.key.toLowerCase() === 't' && !isDone) {
      e.preventDefault();
      handlers.onOpenReschedule(task, getOriginRect(deadlineBtnRef.current));
    } else if (e.key.toLowerCase() === 's' && isOwner && !isDone && !isPendingSignoff) {
      e.preventDefault();
      if (isActive) handlers.onPause(task);
      else handlers.onStartOrContinue(task);
    }
  };

  const leftDragProgress =
    dragX < 0
      ? Math.min(1, Math.max(0, (Math.abs(dragX) - 12) / (GESTURE_THRESHOLDS.swipeLeftActivate - 12)))
      : 0;
  const leftThresholdMet = dragX <= -GESTURE_THRESHOLDS.swipeLeftActivate;

  const actualMin = Math.floor(task.actualSeconds / 60);
  const durationLabel =
    actualMin > 0 ? `${actualMin} of ${task.expectedMinutes} min` : `${task.expectedMinutes} min`;

  const openTaskWithAnticipation = (pointer?: { clientX?: number; clientY?: number }) => {
    if (reducedMotion) {
      handlers.onOpenDetail(task, getOriginRect(rowRef.current, pointer));
      return;
    }
    setPressPhase('anticipate');
    const origin = getOriginRect(rowRef.current, pointer);
    window.setTimeout(() => {
      setPressPhase('idle');
      handlers.onOpenDetail(task, origin);
    }, 55);
  };

  return (
    <div
      ref={rowRef}
      data-task-card-id={task.id}
      data-task-completion={entry?.result ? "confirmed" : entry ? "sending" : undefined}
      data-task-result={entry?.result?.task.status}
      tabIndex={0}
      onFocus={resetKeyboardOrigin}
      onKeyDown={handleKeyDown}
      className={`task-row relative overflow-hidden outline-none ${
        variant === 'overdue'
          ? 'rounded-[16px]'
          : 'border-b border-[var(--hairline)] last:border-b-0'
      }`}
    >
      {/* Drag-Left Priority Track */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-end pr-4 transition-colors"
        style={{
          width: 112,
          opacity: dragX < -6 ? 1 : 0,
          color: leftThresholdMet ? 'var(--status-approval)' : 'var(--text-secondary)',
        }}
      >
        <div className="flex items-center gap-1.5 text-[12px] font-medium">
          <PriorityFlag active={leftThresholdMet} progress={leftDragProgress} size={15} />
          <span>{task.isPriority ? 'Unpin' : 'Priority'}</span>
        </div>
      </div>

      {/* Drag-Right Quick Actions */}
      <div
        aria-hidden={!rightTrayOpen && dragX <= 12}
        className="absolute inset-y-0 left-0 flex items-center gap-1.5 pl-2 pr-2"
        style={{
          opacity: dragX > 12 || rightTrayOpen ? 1 : 0,
          pointerEvents: rightTrayOpen ? 'auto' : 'none',
        }}
      >
        {isOwner && !isDone && !isPendingSignoff && (
          <button
            type="button"
            onClick={() => {
              setRightTrayOpen(false);
              setDragX(0);
              if (isActive) handlers.onPause(task);
              else handlers.onStartOrContinue(task);
            }}
            className="flex h-8 items-center gap-1 rounded-[10px] bg-[var(--status-progress-soft)] px-2.5 text-[12px] font-medium text-[var(--status-progress)]"
          >
            {isActive ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                <span>Pause</span>
              </>
            ) : task.needsContinueProgress ? (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Continue</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                <span>Start</span>
              </>
            )}
          </button>
        )}

        {!isDone && (
          <button
            type="button"
            onClick={() => {
              setRightTrayOpen(false);
              setDragX(0);
              handlers.onOpenReschedule(task, getOriginRect(deadlineBtnRef.current));
            }}
            className="glass-interactive flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <Clock className="h-3.5 w-3.5" />
            <span>+Time</span>
          </button>
        )}

        {isOwner && !isDone && !isPendingSignoff && task.requireProof && (
          <button
            type="button"
            onClick={() => {
              setRightTrayOpen(false);
              setDragX(0);
              handlers.onCompleteRequest(task, getOriginRect());
            }}
            className="flex h-8 items-center gap-1 rounded-[10px] bg-[var(--status-completed-soft)] px-2.5 text-[12px] font-medium text-[var(--status-completed)]"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>Proof</span>
          </button>
        )}
      </div>

      {/* Main Row Foreground */}
      <motion.div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={(e) => {
          if (Math.abs(dragX) > 4 || (e.target as HTMLElement).closest('button')) return;
          if (rightTrayOpen) {
            setRightTrayOpen(false);
            setDragX(0);
            return;
          }
          openTaskWithAnticipation({ clientX: e.clientX, clientY: e.clientY });
        }}
        animate={
          reducedMotion
            ? undefined
            : {
                x: dragX,
                rotate: dragging
                  ? Math.max(-1.5, Math.min(1.5, dragVelocity * 1.1 + dragX * 0.008))
                  : 0,
                scaleX: dragging
                  ? scaleSquashValue(1 + Math.min(0.025, Math.abs(dragX) / 2800), intensity)
                  : pressPhase === 'anticipate'
                    ? scaleSquashValue(0.975, intensity)
                    : pressPhase === 'compress'
                      ? scaleSquashValue(1.008, intensity)
                      : pressPhase === 'release'
                        ? scaleSquashValue(0.995, intensity)
                        : 1,
                scaleY: dragging
                  ? scaleSquashValue(1 - Math.min(0.014, Math.abs(dragX) / 5000), intensity)
                  : pressPhase === 'anticipate'
                    ? scaleSquashValue(0.975, intensity)
                    : pressPhase === 'compress'
                      ? scaleSquashValue(0.975, intensity)
                      : pressPhase === 'release'
                        ? scaleSquashValue(1.015, intensity)
                        : 1,
              }
        }
        transition={
          dragging
            ? { duration: 0 }
            : pressPhase === 'anticipate'
              ? { duration: 0.055, ease: MOTION_EASING.standard }
              : SPRINGS.elastic
        }
        className={`group relative flex cursor-pointer items-start gap-3 transition-colors duration-150 ${
          variant === 'overdue'
            ? 'rounded-[16px] px-3.5 py-3'
            : 'rounded-[14px] px-2 py-3.5 hover:bg-[var(--glass-interactive-bg)]'
        }`}
        style={{
          touchAction: 'pan-y',
          transformOrigin: ptrOrigin,
          boxShadow: dragging ? '0 12px 28px rgba(25, 35, 60, 0.11)' : undefined,
          backgroundColor: variant === 'overdue' ? 'var(--status-overdue-soft)' : undefined,
        }}
      >
        {/* Left Control: Warning icon for overdue row, AnimatedCheckbox otherwise */}
        <div className="pt-0.5">
          {variant === 'overdue' ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isOwner) void handleCompleteTrigger(e.currentTarget);
                else handlers.onOpenDetail(task, getOriginRect());
              }}
              aria-label={`Overdue task ${task.title}`}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--status-overdue)]"
            >
              <AlertCircle className="h-4 w-4" strokeWidth={2} />
            </button>
          ) : (
            <AnimatedCheckbox
              checked={isDone}
              pendingSignoff={isPendingSignoff}
              disabled={!isOwner || isPendingSignoff || Boolean(entry)}
              label={
                isPendingSignoff
                  ? 'Awaiting verification'
                  : task.requireProof
                    ? `Submit proof for ${task.title}`
                    : `Complete ${task.title}`
              }
              onTrigger={() => handleCompleteTrigger()}
            />
          )}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="relative min-w-0 flex-1">
              <span
                className={`line-clamp-2 text-[14.5px] font-medium leading-snug ${
                  isDone || completingLine
                    ? 'text-[var(--text-tertiary)]'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {task.title}
              </span>
              {(isDone || completingLine) && (
                <motion.span
                  initial={{ scaleX: isDone ? 1 : 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.28, delay: completingLine ? 0.3 : 0, ease: MOTION_EASING.entrance }}
                  className="pointer-events-none absolute top-1/2 left-0 right-0 h-[1px] origin-left bg-[var(--text-tertiary)]"
                />
              )}
            </div>

            {task.isPriority && (
              <span title="Priority" className="mt-0.5 shrink-0 text-[var(--status-approval)]">
                <PriorityFlag active size={13} />
              </span>
            )}
          </div>

          {/* Restrained Metadata Line */}
          {variant === 'overdue' ? (
            <p className="mt-0.5 tabular-nums text-[12.5px] text-[var(--status-overdue)]">
              {nowMs !== null
                ? formatOverdueReadable(task.dueAt, nowMs + serverClockOffsetMs)
                : 'Overdue'}
              {task.slipCount > 0 && (
                <span className="text-[var(--text-secondary)]">
                  {' '}
                  · {task.slipCount === 1 ? 'Delayed once' : `Delayed ${task.slipCount}×`}
                </span>
              )}
            </p>
          ) : (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12.5px] text-[var(--text-secondary)]">
              <button
                ref={deadlineBtnRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isDone) handlers.onOpenReschedule(task, getOriginRect(e.currentTarget));
                }}
                className="rounded px-1 -ml-1 py-0.5 transition-colors hover:bg-[var(--glass-interactive-bg)]"
              >
                <span suppressHydrationWarning>
                  {nowMs !== null ? formatRowTime(task.dueAt) : task.dueAt.slice(11, 16)}
                </span>
              </button>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{durationLabel}</span>
              {task.slipCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--status-approval)]">
                    {task.slipCount === 1 ? 'Delayed once' : `Delayed ${task.slipCount}×`}
                  </span>
                </>
              )}
              {task.activeBlockers && task.activeBlockers.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--status-overdue)]">Blocked</span>
                </>
              )}
            </div>
          )}

          {!isDone && variant !== 'overdue' && (
            <div className="mt-1.5">
              <ApproachingDeadlineBar dueAtIso={task.dueAt} createdAtIso={task.createdAt} />
            </div>
          )}
        </div>

        {/* Contextual Controls: Compact Nudge on Overdue, Hover-Revealed Start/Nudge on Default */}
        {variant === 'overdue' ? (
          <div className="shrink-0">
            {isOwner ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlers.onStartOrContinue(task);
                }}
                className="glass-interactive h-7 rounded-full px-3 text-[12px] font-medium text-[var(--text-primary)]"
              >
                {task.needsContinueProgress ? 'Resume' : 'Start'}
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlers.onNudge(task);
                }}
                className="glass-interactive h-7 rounded-full px-3 text-[12px] font-medium text-[var(--text-primary)]"
              >
                Nudge
              </button>
            )}
          </div>
        ) : (
          <div className="hover-reveal-actions flex shrink-0 items-center gap-1">
            {isOwner && !isDone && !isPendingSignoff && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isActive) handlers.onPause(task);
                  else handlers.onStartOrContinue(task);
                }}
                aria-label={isActive ? 'Pause task' : task.needsContinueProgress ? 'Resume task' : 'Start task'}
                className="glass-interactive flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-primary)]"
              >
                {isActive ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : task.needsContinueProgress ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            {!isOwner && !isDone && (
              <div className="relative flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlers.onNudge(task);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setNudgeMenuOpen((v) => !v);
                  }}
                  aria-label={`Nudge ${task.title}`}
                  className="glass-interactive flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Bell className="h-3 w-3" />
                  <span>Nudge</span>
                </button>
                {nudgeMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="glass-floating absolute right-0 top-9 z-30 w-44 rounded-[14px] p-1"
                  >
                    {[
                      'Any update?',
                      'Need help?',
                      'Deadline approaching.',
                      'Are you blocked?',
                    ].map((msg) => (
                      <button
                        key={msg}
                        type="button"
                        onClick={() => {
                          setNudgeMenuOpen(false);
                          handlers.onNudge(task, msg);
                        }}
                        className="block w-full rounded-[10px] px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--glass-interactive-bg)]"
                      >
                        {msg}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}
