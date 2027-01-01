'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronRight, Clock, Plus } from 'lucide-react';
import type { TeammateColumnData } from '@/lib/types';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { ElasticAvatar, ElasticButton } from '@/components/motion/PhysicsPrimitives';
import { LiveFocusInstrument } from './LiveFocusInstrument';
import { SwipeableTaskRow, type TaskRowHandlers } from './SwipeableTaskRow';
import { TrackingAvatar } from '@/components/tracking/TrackingAvatar';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import { MOTION_EASING } from '@/styles/motion';

interface TeammateColumnProps {
  data: TeammateColumnData;
  currentUserId: string;
  dailyCommitCap: number;
  serverClockOffsetMs?: number;
  nudgedPulse?: boolean;
  receivedPulse?: boolean;
  handlers: TaskRowHandlers;
  onAddTaskForMember?: (memberId: string, origin: OriginRect) => void;
}

const AVAILABILITY_DOT: Record<string, string> = {
  focusing: 'var(--status-productive)',
  available: 'var(--status-completed)',
  away: 'var(--status-idle)',
  dnd: 'var(--status-approval)',
};

export function TeammateColumn({
  data,
  currentUserId,
  serverClockOffsetMs = 0,
  nudgedPulse = false,
  receivedPulse = false,
  handlers,
  onAddTaskForMember,
}: TeammateColumnProps) {
  const { member, overdue, inProgress, committedToday, pendingSignoff, doneToday } = data;
  const { members, setSetupModalOpen, pushToast } = useWorkspace();
  const liveMember = members.find((m) => m.id === member.id) ?? member;
  const isMe = member.id === currentUserId;
  const [overdueExpanded, setOverdueExpanded] = useState(false);
  const [verificationExpanded, setVerificationExpanded] = useState(false);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  const activeTask = inProgress[0] ?? null;
  const nextTask = committedToday[0] ?? overdue[0] ?? null;

  // Semantic consistency: if teammate has an active running task, they are focusing unless DND; if away & no active task, Away.
  const isAway = member.availabilityStatus === 'away' && !activeTask;
  const statusWord = activeTask
    ? 'Focusing'
    : member.availabilityStatus === 'away'
      ? 'Away'
      : member.availabilityStatus === 'dnd'
        ? 'Do not disturb'
        : 'Available';
  const dotColor = activeTask
    ? AVAILABILITY_DOT.focusing
    : AVAILABILITY_DOT[member.availabilityStatus] ?? AVAILABILITY_DOT.available;

  // Exclude activeTask from overdue rows so the same task is never duplicated
  const visibleOverdue = overdue.filter((t) => t.id !== activeTask?.id);
  const primaryOverdue = visibleOverdue[0] ?? null;
  const extraOverdueCount = Math.max(0, visibleOverdue.length - 1);

  const totalTodayCount =
    visibleOverdue.length +
    inProgress.length +
    committedToday.length +
    pendingSignoff.length +
    doneToday.length;
  const completedPct =
    totalTodayCount > 0 ? Math.round((doneToday.length / totalTodayCount) * 100) : 0;

  const ringRadius = 11;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringDash = (ringCirc * completedPct) / 100;

  return (
    <section
      aria-label={`${member.name}'s daily surface`}
      className="glass-primary flex min-w-0 flex-col gap-5 p-6 sm:p-7"
    >
      {/* 1. Teammate Header */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <span data-avatar-user={member.id} className="inline-flex shrink-0">
            <TrackingAvatar
              member={liveMember}
              currentUserId={currentUserId}
              size="lg"
              strongGlow
              onOpenSetup={() => setSetupModalOpen(true)}
              onReminderSent={(msg) => pushToast({ type: 'tracking_setup_reminder', title: msg })}
            />
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[19px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                {member.name}
              </h2>
              {isMe && (
                <span className="text-[12px] font-normal text-[var(--text-tertiary)]">You</span>
              )}
            </div>
            <p className="tabular-nums text-[13px] text-[var(--text-secondary)]">
              {statusWord} · {doneToday.length} of {totalTodayCount} done
              {activeTask && member.companionStatus && member.companionStatus.overallState !== 'both_connected' && (
                <span
                  className="ml-1.5 text-[11.5px] font-medium"
                  style={{
                    color:
                      member.companionStatus.overallState === 'tracking_unavailable'
                        ? 'var(--status-overdue)'
                        : 'var(--status-approval)',
                  }}
                >
                  · {member.companionStatus.label}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Minimal Animated Circular Completion Indicator + Add Action */}
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-1.5">
            <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
              <circle
                cx="14"
                cy="14"
                r={ringRadius}
                fill="none"
                stroke="var(--hairline)"
                strokeWidth="2.4"
              />
              <motion.circle
                cx="14"
                cy="14"
                r={ringRadius}
                fill="none"
                stroke="var(--status-completed)"
                strokeWidth="2.4"
                strokeDasharray={`${ringDash} ${ringCirc}`}
                strokeLinecap="round"
                transform="rotate(-90 14 14)"
                initial={false}
                animate={{ strokeDasharray: `${ringDash} ${ringCirc}` }}
                transition={{ duration: 0.45, ease: MOTION_EASING.entrance }}
              />
            </svg>
            <OdometerNumber
              value={`${completedPct}%`}
              numericValue={completedPct}
              className="text-[13px] font-medium text-[var(--text-secondary)]"
            />
          </div>

          {onAddTaskForMember && (
            <ElasticButton
              type="button"
              preset="icon"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onAddTaskForMember(member.id, {
                  left: r.left,
                  top: r.top,
                  width: r.width,
                  height: r.height,
                  borderRadius: 999,
                  pointerX: e.clientX,
                  pointerY: e.clientY,
                });
              }}
              aria-label={`Assign task to ${member.name}`}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors hover:bg-[var(--glass-interactive-bg)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-4 w-4" />
            </ElasticButton>
          )}
        </div>
      </header>

      {/* 2. Compact Overdue Alert Row (when applicable) */}
      {primaryOverdue && (
        <div className="space-y-1.5">
          <SwipeableTaskRow
            task={primaryOverdue}
            currentUserId={currentUserId}
            serverClockOffsetMs={serverClockOffsetMs}
            handlers={handlers}
            variant="overdue"
          />
          {extraOverdueCount > 0 && (
            <button
              type="button"
              onClick={() => setOverdueExpanded((v) => !v)}
              className="flex w-full items-center justify-between px-2 py-1 text-[12px] font-medium text-[var(--status-overdue)] hover:underline"
            >
              <span>
                {overdueExpanded
                  ? 'Hide extra overdue tasks'
                  : `+${extraOverdueCount} more overdue`}
              </span>
              <ChevronRight
                className={`h-3.5 w-3.5 transition-transform ${overdueExpanded ? 'rotate-90' : ''}`}
              />
            </button>
          )}
          <AnimatePresence>
            {overdueExpanded && extraOverdueCount > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="space-y-1.5 overflow-hidden"
              >
                {visibleOverdue.slice(1).map((t) => (
                  <SwipeableTaskRow
                    key={t.id}
                    task={t}
                    currentUserId={currentUserId}
                    serverClockOffsetMs={serverClockOffsetMs}
                    handlers={handlers}
                    variant="overdue"
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 3. Active Task — The Visual Hero */}
      <LiveFocusInstrument
        task={activeTask}
        nextTask={nextTask}
        isOwner={isMe}
        isAway={isAway}
        serverClockOffsetMs={serverClockOffsetMs}
        onStartTask={handlers.onStartOrContinue}
        onPause={handlers.onPause}
        onComplete={(t) =>
          handlers.onCompleteRequest(t, { left: 200, top: 200, width: 300, height: 120 })
        }
        onOpenDetail={(t, el) => {
          const r = el.getBoundingClientRect();
          handlers.onOpenDetail(t, { left: r.left, top: r.top, width: r.width, height: r.height });
        }}
      />

      {/* 4. Today's Remaining Commitments (Borderless Rows) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between px-2 pb-1">
          <h3 className="text-[13.5px] font-medium text-[var(--text-secondary)]">
            Today&apos;s commitments
          </h3>
          {committedToday.length > 0 && (
            <span className="tabular-nums text-[12.5px] text-[var(--text-tertiary)]">
              {committedToday.length}
            </span>
          )}
        </div>

        {committedToday.length === 0 ? (
          <p className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
            {activeTask ? 'All other tasks cleared.' : 'No remaining commitments today.'}
          </p>
        ) : (
          <div>
            {committedToday.map((task) => (
              <SwipeableTaskRow
                key={task.id}
                task={task}
                currentUserId={currentUserId}
                serverClockOffsetMs={serverClockOffsetMs}
                handlers={handlers}
              />
            ))}
          </div>
        )}
      </div>

      {/* 5 & 6. Secondary Collapsed Disclosures (Awaiting Verification & Completed Today) */}
      {(pendingSignoff.length > 0 || doneToday.length > 0) && (
        <div className="space-y-1 border-t border-[var(--hairline)] pt-3">
          {pendingSignoff.length > 0 && (
            <div>
              <div className="flex items-center justify-between rounded-[12px] px-2 py-2 transition-colors hover:bg-[var(--glass-interactive-bg)]">
                <button
                  type="button"
                  onClick={() => setVerificationExpanded((v) => !v)}
                  className="flex flex-1 items-center gap-2 text-left text-[13px] font-medium text-[var(--status-approval)]"
                >
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span>Awaiting verification</span>
                  <span className="tabular-nums text-[12px] opacity-80">
                    {pendingSignoff.length}
                  </span>
                  <ChevronRight
                    className={`h-3.5 w-3.5 transition-transform ${
                      verificationExpanded ? 'rotate-90' : ''
                    }`}
                  />
                </button>

                {!isMe && (
                  <button
                    type="button"
                    onClick={() =>
                      handlers.onOpenDetail(pendingSignoff[0], {
                        left: 260,
                        top: 260,
                        width: 280,
                        height: 60,
                      })
                    }
                    className="glass-interactive h-7 rounded-full px-2.5 text-[11.5px] font-medium text-[var(--text-primary)]"
                  >
                    Review
                  </button>
                )}
              </div>

              <AnimatePresence>
                {verificationExpanded && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: MOTION_EASING.entrance }}
                    className="overflow-hidden pl-2"
                  >
                    {pendingSignoff.map((task) => (
                      <SwipeableTaskRow
                        key={task.id}
                        task={task}
                        currentUserId={currentUserId}
                        serverClockOffsetMs={serverClockOffsetMs}
                        handlers={handlers}
                      />
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {doneToday.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setCompletedExpanded((v) => !v)}
                className="flex w-full items-center justify-between rounded-[12px] px-2 py-2 text-left text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--glass-interactive-bg)]"
              >
                <span className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-[var(--status-completed)]" />
                  <span>Completed today</span>
                </span>
                <span className="flex items-center gap-1.5 tabular-nums text-[12px] text-[var(--text-tertiary)]">
                  <span>{doneToday.length}</span>
                  <ChevronRight
                    className={`h-3.5 w-3.5 transition-transform ${
                      completedExpanded ? 'rotate-90' : ''
                    }`}
                  />
                </span>
              </button>

              <AnimatePresence>
                {completedExpanded && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: MOTION_EASING.entrance }}
                    className="overflow-hidden pl-2 opacity-80"
                  >
                    {doneToday.map((task) => (
                      <SwipeableTaskRow
                        key={task.id}
                        task={task}
                        currentUserId={currentUserId}
                        serverClockOffsetMs={serverClockOffsetMs}
                        handlers={handlers}
                      />
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
