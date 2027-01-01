'use client';

import React, { useState } from 'react';
import {
  Bell,
  Clock,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  AttachmentCollection,
  type AttachmentEntry,
} from '@/components/attachments/AttachmentCollection';
import type { MemberProfile, RescheduleDTO, SessionFocusMetricsDTO, TaskItem } from '@/lib/types';
import { formatCompactDuration, formatDueReadable } from '@/lib/time';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { PriorityFlag } from '@/components/motion/PriorityFlag';
import { VerificationStamp } from '@/components/motion/SignatureMicrointeractions';
import { DelayedSkeleton, ContentReveal } from '@/components/skeletons/LoadingBoundary';
import { TaskDrawerSkeleton } from '@/components/skeletons/PageSkeletons';

interface TaskDetailDrawerProps {
  open: boolean;
  originRect: OriginRect | null;
  task: TaskItem | null;
  members: MemberProfile[];
  currentUserId: string;
  focusMetrics?: SessionFocusMetricsDTO | null;
  reschedules?: RescheduleDTO[];
  reschedulesLoading?: boolean;
  reschedulesError?: string | null;
  onRetryReschedules?: () => void;
  serverClockOffsetMs?: number;
  initialProofMode?: boolean;
  onClose: () => void;
  onStartOrContinue: (task: TaskItem) => void;
  onPause: (task: TaskItem) => void;
  onTogglePriority: (task: TaskItem) => void;
  onOpenReschedule: (task: TaskItem, origin: OriginRect) => void;
  onDeclareBlocker?: (task: TaskItem, origin: OriginRect) => void;
  onCompleteSubmit: (
    task: TaskItem,
    proof: { proofNote?: string; proofUrl?: string; file?: File | null; proofFileIds?: string[] },
    origin?: HTMLElement | null,
  ) => Promise<void>;
  onSignOff: (task: TaskItem, decision: 'approve' | 'reject') => Promise<void>;
  onNudge: (task: TaskItem) => void;
}

export function TaskDetailDrawer({
  open,
  originRect,
  task,
  members,
  currentUserId,
  focusMetrics = null,
  reschedules = [],
  reschedulesLoading = false,
  reschedulesError = null,
  onRetryReschedules,
  serverClockOffsetMs = 0,
  initialProofMode = false,
  onClose,
  onStartOrContinue,
  onPause,
  onTogglePriority,
  onOpenReschedule,
  onDeclareBlocker,
  onCompleteSubmit,
  onSignOff,
  onNudge,
}: TaskDetailDrawerProps) {
  const [proofNote, setProofNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [proofAttachments, setProofAttachments] = useState<AttachmentEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!task) return null;

  const isOwner = task.assigneeId === currentUserId;
  const assignee = members.find((m) => m.id === task.assigneeId);
  const creator = members.find((m) => m.id === task.creatorId);
  const isDone = task.status === 'done';
  const isPendingSignoff = task.status === 'pending_signoff';
  const isActive = task.status === 'in_progress';

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const origin = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    if (proofAttachments.some((a) => a.status === 'uploading')) {
      setError('Wait for proof uploads to finish before submitting.');
      return;
    }
    const proofFileIds = proofAttachments.map((a) => a.fileId).filter((id): id is string => Boolean(id));
    if (task.requireProof && !proofNote.trim() && !proofUrl.trim() && proofFileIds.length === 0) {
      setError('Attach a completion note, link, or screenshot.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCompleteSubmit(task, {
        proofNote: proofNote.trim() || undefined,
        proofUrl: proofUrl.trim() || undefined,
        proofFileIds: proofFileIds.length > 0 ? proofFileIds : undefined,
      }, origin);
      setProofNote('');
      setProofUrl('');
      setProofAttachments([]);
      onClose();
    } catch (err: unknown) {
      setError((err as Error)?.message || 'Failed to complete task');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <OriginAwareDrawer
      open={open}
      onClose={onClose}
      originRect={originRect}
      targetSelector={`[data-task-card-id="${task.id}"]`}
      title={task.title}
      subtitle={`Assigned to ${assignee?.name ?? 'Teammate'} · Created by ${creator?.name ?? 'Teammate'}`}
    >
      <div className="space-y-6">
        {task.description && (
          <div className="flex items-start justify-between gap-3">
            <p className="text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
              {task.description}
            </p>
            <VerificationStamp visible={Boolean(task.signedOffAt)} />
          </div>
        )}
        {!task.description && task.signedOffAt && (
          <div>
            <VerificationStamp visible />
          </div>
        )}

        {/* Key Metrics Grid */}
        <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4 sm:grid-cols-4">
          <div>
            <span className="text-[11.5px] text-[var(--text-tertiary)]">Due</span>
            <p className="mt-0.5 text-[13px] font-medium text-[var(--text-primary)]">
              {formatDueReadable(new Date(task.dueAt))}
            </p>
          </div>
          <div>
            <span className="text-[11.5px] text-[var(--text-tertiary)]">Actual / Est.</span>
            <p className="mt-0.5 tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {isActive ? (
                <OdometerTimer
                  baseSeconds={task.actualSeconds}
                  activeStartedAt={task.activeSession?.startedAt}
                  serverClockOffsetMs={serverClockOffsetMs}
                />
              ) : (
                formatCompactDuration(task.actualSeconds)
              )}{' '}
              / {task.expectedMinutes}m
            </p>
          </div>
          <div>
            <span className="text-[11.5px] text-[var(--text-tertiary)]">Slips</span>
            <p className="mt-0.5 tabular-nums text-[13px] font-medium text-[var(--text-primary)]">
              {task.slipCount}×
            </p>
          </div>
          <div>
            <span className="text-[11.5px] text-[var(--text-tertiary)]">Requirements</span>
            <p className="mt-0.5 text-[12.5px] font-medium text-[var(--text-primary)]">
              {task.requireProof ? 'Proof' : 'Standard'}
              {task.requirePeerSignoff ? ' · Sign-off' : ''}
            </p>
          </div>
        </div>

        {/* Tracking Coverage & Focus Breakdown */}
        {focusMetrics && focusMetrics.totalSessionDurationSec > 0 && (
          <div className="space-y-2 rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4 text-[12.5px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">
                Focus &amp; tracking coverage
              </span>
              <span className="tabular-nums font-medium text-[var(--text-secondary)]">
                {focusMetrics.focusScore !== null
                  ? `${focusMetrics.focusScore}% focus`
                  : focusMetrics.focusStatus === 'insufficient_data'
                    ? 'Insufficient data'
                    : 'Unverified'}{' '}
                · {focusMetrics.trackingCoveragePct}% coverage
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums text-[var(--text-secondary)] sm:grid-cols-3">
              <span>Total session: {formatCompactDuration(focusMetrics.totalSessionDurationSec)}</span>
              <span>Productive: {formatCompactDuration(focusMetrics.verifiedProductiveSec)}</span>
              <span>Distracted: {formatCompactDuration(focusMetrics.verifiedDistractedSec)}</span>
              <span>Idle: {formatCompactDuration(focusMetrics.verifiedIdleSec)}</span>
              <span>Neutral: {formatCompactDuration(focusMetrics.neutralSec)}</span>
              <span>Unverified: {formatCompactDuration(focusMetrics.unverifiedSec)}</span>
            </div>
          </div>
        )}

        {/* Primary Action Strip */}
        {!isDone && (
          <div className="flex flex-wrap items-center gap-2.5">
            {isOwner && !isPendingSignoff && (
              <button
                type="button"
                onClick={() => (isActive ? onPause(task) : onStartOrContinue(task))}
                className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)]"
              >
                {isActive ? (
                  <>
                    <Pause className="h-4 w-4" />
                    <span>Pause session</span>
                  </>
                ) : task.needsContinueProgress ? (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    <span>Continue progress</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    <span>Start task</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onOpenReschedule(task, { left: r.left, top: r.top, width: r.width, height: r.height });
              }}
              className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-button)] border bg-[var(--surface-primary)] px-4 text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              <Clock className="h-4 w-4" />
              <span>Request more time</span>
            </button>

            <button
              type="button"
              onClick={() => onTogglePriority(task)}
              className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-button)] border bg-[var(--surface-primary)] px-3.5 text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              <PriorityFlag active={task.isPriority} size={14} />
              <span>{task.isPriority ? 'Prioritized' : 'Prioritize'}</span>
            </button>

            {onDeclareBlocker && (
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  onDeclareBlocker(task, {
                    left: r.left,
                    top: r.top,
                    width: r.width,
                    height: r.height,
                  });
                }}
                className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-button)] border bg-[var(--surface-primary)] px-3.5 text-[13.5px] font-medium text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]"
              >
                <ShieldAlert className="h-4 w-4" />
                <span>Declare blocker</span>
              </button>
            )}

            {!isOwner && (
              <button
                type="button"
                onClick={() => onNudge(task)}
                className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-button)] border bg-[var(--surface-primary)] px-3.5 text-[13.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Bell className="h-4 w-4" />
                <span>Nudge</span>
              </button>
            )}
          </div>
        )}

        {isOwner && !isDone && !isPendingSignoff && !initialProofMode && !task.requireProof && (
          <form onSubmit={handleComplete} className="space-y-2">
            {error && <p role="alert" className="text-sm text-[var(--status-overdue)]">{error}</p>}
            <button type="submit" disabled={submitting}
              className="h-10 rounded-[var(--radius-button)] bg-[var(--status-completed)] px-4 text-sm font-medium text-white disabled:opacity-50">
              {submitting ? 'Submitting…' : task.requirePeerSignoff ? 'Submit for peer sign-off' : 'Complete task'}
            </button>
          </form>
        )}
        {/* Proof Submission / Completion Interface */}
        {isOwner && !isDone && !isPendingSignoff && (initialProofMode || task.requireProof) && (
          <form onSubmit={handleComplete} className="space-y-3 rounded-[var(--radius-task)] border p-4">
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              {task.requireProof ? 'Submit proof to complete' : 'Completion proof (optional)'}
            </h3>
            <textarea
              rows={2}
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Summary of what was completed…"
              className="w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 py-2 text-[13.5px]"
            />
            <input
              type="url"
              value={proofUrl}
              onChange={(e) => setProofUrl(e.target.value)}
              placeholder="https://github.com/... or deliverable link"
              className="h-10 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[13.5px]"
            />
            <AttachmentCollection
              items={proofAttachments}
              onChange={setProofAttachments}
              purpose="proof"
              label="Proof attachments"
              compact
              pageDropPriority={110}
              pageDropTitle="Drop to attach proof"
            />
            {error && <p className="text-[12.5px] font-medium text-[var(--status-overdue)]">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="h-10 rounded-[var(--radius-button)] bg-[var(--status-completed)] px-4 text-[13.5px] font-medium text-white disabled:opacity-50"
            >
              {submitting
                ? 'Submitting…'
                : task.requirePeerSignoff
                  ? 'Submit for peer sign-off'
                  : 'Complete task'}
            </button>
          </form>
        )}

        {/* Submitted Proof & Peer Sign-Off View */}
        {(task.proofNote || task.proofUrl || isPendingSignoff) && (
          <div className="space-y-2.5 rounded-[var(--radius-task)] border bg-[var(--surface-secondary)] p-4">
            <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">Submitted proof</h3>
            {task.proofNote && (
              <p className="text-[13.5px] text-[var(--text-secondary)]">{task.proofNote}</p>
            )}
            {task.proofUrl && (
              <a
                href={task.proofUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--status-progress)] hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{task.proofUrl}</span>
              </a>
            )}
            {isPendingSignoff && !isOwner && (
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onSignOff(task, 'approve')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--status-completed)] px-3.5 text-[13px] font-medium text-white"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Approve &amp; complete</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSignOff(task, 'reject')}
                  className="h-9 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3.5 text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Request changes
                </button>
              </div>
            )}
          </div>
        )}

        {/* Deadline History (loads asynchronously while keeping local task details instant) */}
        {reschedulesLoading && reschedules.length === 0 ? (
          <DelayedSkeleton active>
            {({ paused }) => <TaskDrawerSkeleton paused={paused} />}
          </DelayedSkeleton>
        ) : reschedulesError && reschedules.length === 0 ? (
          <div className="flex items-center justify-between gap-2 border-t pt-4 text-[12.5px]">
            <span className="text-[var(--text-secondary)]">{reschedulesError}</span>
            {onRetryReschedules && (
              <button
                type="button"
                onClick={onRetryReschedules}
                className="font-medium text-[var(--text-primary)] hover:underline"
              >
                Retry
              </button>
            )}
          </div>
        ) : (
          reschedules.length > 0 && (
            <ContentReveal>
              <div className="space-y-2 border-t pt-4">
                <h3 className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
                  Reschedule timeline
                </h3>
                <ol className="space-y-2.5 border-l pl-4 text-[12.5px]">
                  {reschedules.map((r) => (
                    <li key={r.id}>
                      <p className="font-medium text-[var(--text-primary)]">
                        Slip #{r.slipNumber} ({r.approvalStatus}) ·{' '}
                        {formatDueReadable(new Date(r.oldDueAt))} →{' '}
                        {formatDueReadable(new Date(r.newDueAt))}
                      </p>
                      <p className="text-[var(--text-secondary)]">“{r.reason}”</p>
                    </li>
                  ))}
                </ol>
              </div>
            </ContentReveal>
          )
        )}
      </div>
    </OriginAwareDrawer>
  );
}
