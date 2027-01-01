'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  GripVertical,
  Lock,
  Pause,
  Play,
  Plus,
  Send,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  parseSmartTaskInput,
  DEFAULT_TASK_CATEGORIES,
} from '@tracker/shared';
import { DailyCompletedCard, useTaskCompletion } from '@/components/motion/TaskCompletion';
import { ActiveTaskWorkspace } from '@/components/workspace/ActiveTaskWorkspace';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { TrackingAvatar } from '@/components/tracking/TrackingAvatar';
import { SetupAssistantCard } from '@/components/onboarding/SetupAssistantCard';
import { useTheme } from '@/components/shell/ThemeProvider';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import type { TaskItem, RescheduleDTO, SessionFocusMetricsDTO } from '@/lib/types';
import { formatCompactDuration } from '@/lib/time';
import { PinnedAnnouncementBanner } from '@/components/collaboration/PinnedAnnouncementBanner';
import { TeamUpdatesFeed } from '@/components/collaboration/TeamUpdatesFeed';
import {
  FocusTogetherModal,
  type SharedFocusSessionDTO,
} from '@/components/focus/FocusTogetherModal';
import { CreateTaskModal } from '@/components/board/CreateTaskModal';
import { DailyLockInModal } from '@/components/board/DailyLockInModal';
import { TaskDetailDrawer } from '@/components/board/TaskDetailDrawer';
import { RequestMoreTimeSheet } from '@/components/reschedule/RequestMoreTimeSheet';
import { type OriginRect } from '@/components/motion/OriginAwareDrawer';
import { LoadingBoundary } from '@/components/skeletons/LoadingBoundary';
import { TodaySkeleton } from '@/components/skeletons/PageSkeletons';

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function getFirstName(full: string): string {
  return (full || 'there').trim().split(/\s+/)[0];
}

function formatOverdueDelta(dueAtIso: string): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - new Date(dueAtIso).getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m overdue`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem > 0 ? `${hrs}h ${rem}m overdue` : `${hrs}h overdue`;
}

export function MyDayWorkspace({ mode = 'live' }: { mode?: 'live' | 'prototype' }) {
  const { entries: completionEntries, run: completeTask } = useTaskCompletion();
  const { setWorkLandscapeSignal, triggerCompletionWave } = useTheme();
  const {
    connectionMode,
    currentUserId,
    currentUserName,
    members,
    board: liveBoard,
    prototypeBoard,
    backlogTasks,
    inbox,
    reports,
    leaderboard,
    sharedFocusSessions,
    setSharedFocusSessions,
    refreshLiveBoard,
    refreshUpcoming,
    refreshSharedFocus,
    approveReschedule,
    pushToast,
    setSetupModalOpen,
    domainStates,
    registerBoardHandlers,
  } = useWorkspace();

  const board = mode === 'prototype' ? prototypeBoard : liveBoard;
  const myColumn = useMemo(
    () => board.columns.find((c) => c.member.id === currentUserId) ?? board.columns[0],
    [board, currentUserId]
  );
  const peers = useMemo(
    () => board.columns.filter((c) => c.member.id !== currentUserId),
    [board, currentUserId]
  );

  const [completedOpen, setCompletedOpen] = useState(false);
  const [mobileTeamOpen, setMobileTeamOpen] = useState(false);
  const [availableMinutes, setAvailableMinutes] = useState<number | null>(null);
  const [nudgingId, setNudgingId] = useState<string | null>(null);

  // Quick-capture state
  const [quickInput, setQuickInput] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [createOrigin, setCreateOrigin] = useState<OriginRect | null>(null);
  const [lockInOpen, setLockInOpen] = useState(false);
  const [lockInOrigin, setLockInOrigin] = useState<OriginRect | null>(null);
  const [focusTogetherOpen, setFocusTogetherOpen] = useState(false);
  const [focusTogetherOrigin, setFocusTogetherOrigin] = useState<OriginRect | null>(null);
  const [selectedSharedSession, setSelectedSharedSession] = useState<SharedFocusSessionDTO | null>(null);
  const [linkedSharedRoomId, setLinkedSharedRoomId] = useState<string | null>(null);

  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<OriginRect | null>(null);
  const [detailProofMode, setDetailProofMode] = useState(false);
  const [detailReschedules, setDetailReschedules] = useState<RescheduleDTO[]>([]);
  const [detailFocusMetrics, setDetailFocusMetrics] =
    useState<SessionFocusMetricsDTO | null>(null);
  const [rescheduleTask, setRescheduleTask] = useState<TaskItem | null>(null);
  const [rescheduleOrigin, setRescheduleOrigin] = useState<OriginRect | null>(null);

  const activeCompletion = Object.values(completionEntries).find(
    (entry) => entry.task.status === 'in_progress' && entry.task.assigneeId === currentUserId
  );
  const activeTask = activeCompletion?.task ?? myColumn?.inProgress[0] ?? null;
  const frozenTask = activeCompletion?.result?.task;
  const currentCompletion = Object.values(completionEntries).find(
    (entry) => entry.task.assigneeId === currentUserId
  );

  const overdueTasks = myColumn?.overdue ?? [];
  const remainingToday = myColumn?.committedToday ?? [];
  const retainedCommitments = [
    ...remainingToday,
    ...Object.values(completionEntries)
      .filter(
        (entry) =>
          entry.task.assigneeId === currentUserId &&
          entry.task.status === 'committed_today' &&
          !remainingToday.some((task) => task.id === entry.task.id)
      )
      .map((entry) => entry.task),
  ];
  const awaitingReview = myColumn?.pendingSignoff ?? [];
  const completedToday = myColumn?.doneToday ?? [];

  const totalCommitmentsToday =
    overdueTasks.length +
    (myColumn?.inProgress.length ?? 0) +
    remainingToday.length +
    awaitingReview.length +
    completedToday.length;
  const completedCount = completedToday.length;
  const remainingCount = Math.max(0, totalCommitmentsToday - completedCount);
  const savedCompleted = currentCompletion?.acknowledged
    ? currentCompletion.result?.daily?.completed
    : undefined;
  const displayedCompleted =
    savedCompleted ??
    Math.max(
      0,
      completedCount -
        Object.values(completionEntries).filter(
          (entry) => !entry.acknowledged && completedToday.some((task) => task.id === entry.task.id)
        ).length
    );
  const assignedFinal = totalCommitmentsToday > 0 && completedCount === totalCommitmentsToday;
  const daily =
    currentCompletion?.acknowledged && currentCompletion.result?.allDailyCompleted
      ? currentCompletion.result.daily
      : undefined;
  const showDaily = Boolean(daily || (!currentCompletion && assignedFinal));
  const progressPct =
    totalCommitmentsToday > 0
      ? Math.round((displayedCompleted / totalCommitmentsToday) * 100)
      : 0;

  // Compute genuine daily overview stats — NEVER label unverified session time as "Focused today"
  const totalWorkedSecondsToday = useMemo(() => {
    const all = [
      ...(myColumn?.inProgress ?? []),
      ...overdueTasks,
      ...remainingToday,
      ...awaitingReview,
      ...completedToday,
    ];
    return all.reduce((sum, t) => sum + (t.actualSeconds || 0), 0);
  }, [myColumn, overdueTasks, remainingToday, awaitingReview, completedToday]);

  const totalVerifiedFocusedSecondsToday = useMemo(() => {
    const all = [
      ...(myColumn?.inProgress ?? []),
      ...overdueTasks,
      ...remainingToday,
      ...awaitingReview,
      ...completedToday,
    ];
    return all.reduce((sum, t) => sum + (t.focusedSeconds || 0), 0);
  }, [myColumn, overdueTasks, remainingToday, awaitingReview, completedToday]);

  const myLeaderboardEntry = useMemo(
    () => leaderboard.find((l) => l.userId === currentUserId) ?? null,
    [leaderboard, currentUserId]
  );

  const activeFocusScore = activeTask?.activeSession?.focusScore ?? null;
  const activeCoveragePct =
    activeTask?.activeSession?.trackingMetrics?.trackingCoveragePct ?? null;

  const verifiedFocusDisplay =
    activeFocusScore !== null
      ? `${activeFocusScore}%`
      : myLeaderboardEntry?.averageFocusScorePct !== null &&
          myLeaderboardEntry?.averageFocusScorePct !== undefined
        ? `${myLeaderboardEntry.averageFocusScorePct}%`
        : '—';
  const streakDisplay =
    myLeaderboardEntry && myLeaderboardEntry.activeStreakDays > 0
      ? `${myLeaderboardEntry.activeStreakDays}d`
      : '—';

  // Hero state resolution (never duplicate hero task in queue below!)
  const heroKind: 'daily_done' | 'active' | 'overdue' | 'ready' | 'empty' = showDaily
    ? 'daily_done'
    : activeTask
      ? 'active'
      : overdueTasks.length > 0
        ? 'overdue'
        : retainedCommitments.length > 0
          ? 'ready'
          : 'empty';

  const heroOverdueTask = heroKind === 'overdue' ? overdueTasks[0] : null;
  const heroReadyTask = heroKind === 'ready' ? retainedCommitments[0] : null;
  const heroTaskId =
    heroKind === 'active'
      ? activeTask?.id
      : heroKind === 'overdue'
        ? heroOverdueTask?.id
        : heroKind === 'ready'
          ? heroReadyTask?.id
          : null;

  const queueOverdue = overdueTasks.filter((t) => t.id !== heroTaskId);
  const queueCommitted = retainedCommitments.filter((t) => t.id !== heroTaskId);

  const remainingEstimateMinutes = useMemo(
    () =>
      [...overdueTasks, ...remainingToday, ...(activeTask ? [activeTask] : [])].reduce(
        (sum, t) => sum + (t.expectedMinutes || 0),
        0
      ),
    [overdueTasks, remainingToday, activeTask]
  );

  // Sync real capacity report for subtle queue capacity bar
  useEffect(() => {
    if (mode !== 'live' || connectionMode !== 'live') return;
    let active = true;
    apiFetch<{ report?: { availableMinutes?: number } }>('/api/capacity')
      .then((res) => {
        if (active && typeof res.report?.availableMinutes === 'number') {
          setAvailableMinutes(res.report.availableMinutes);
        }
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      active = false;
    };
  }, [mode, connectionMode, totalCommitmentsToday]);

  const myActionableInbox = useMemo(
    () => inbox.filter((n) => n.actionRequired && !n.resolvedAt),
    [inbox]
  );

  const liveSharedSession = useMemo(
    () =>
      sharedFocusSessions.find(
        (s) =>
          ['waiting', 'ready', 'countdown', 'active'].includes(s.status) &&
          s.participants.some(
            (p) => p.userId === currentUserId && ['invited', 'accepted'].includes(p.inviteStatus)
          )
      ) ?? null,
    [sharedFocusSessions, currentUserId]
  );

  const incomingInvite = useMemo(
    () =>
      liveSharedSession &&
      liveSharedSession.participants.some(
        (p) => p.userId === currentUserId && p.inviteStatus === 'invited'
      )
        ? liveSharedSession
        : null,
    [liveSharedSession, currentUserId]
  );

  // Drive Living Landscape productivity reactivity seamlessly
  useEffect(() => {
    if (showDaily) setWorkLandscapeSignal('all_done');
    else if (liveSharedSession?.status === 'active') setWorkLandscapeSignal('focus_together');
    else if (activeTask) setWorkLandscapeSignal('focusing');
    else setWorkLandscapeSignal('idle');
    return () => setWorkLandscapeSignal('idle');
  }, [showDaily, liveSharedSession?.status, activeTask, setWorkLandscapeSignal]);

  const allMyActiveTasks = useMemo(
    () => [
      ...overdueTasks,
      ...(myColumn?.inProgress ?? []),
      ...remainingToday,
      ...awaitingReview,
    ],
    [overdueTasks, myColumn, remainingToday, awaitingReview]
  );

  const parsedQuick = useMemo(() => {
    if (!quickInput.trim()) return null;
    return parseSmartTaskInput(quickInput, members, DEFAULT_TASK_CATEGORIES);
  }, [quickInput, members]);

  const openTaskDetail = useCallback(
    async (task: TaskItem, e?: React.MouseEvent<HTMLElement>) => {
      const rect = e?.currentTarget.getBoundingClientRect();
      setDetailOrigin(
        rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
      );
      setDetailTask(task);
      setDetailProofMode(false);
      setDetailFocusMetrics(task.activeSession?.trackingMetrics ?? null);
      setDetailReschedules([]);
      if (mode === 'live' && connectionMode === 'live') {
        try {
          const res = await apiFetch<{
            reschedules: RescheduleDTO[];
            focusMetrics?: SessionFocusMetricsDTO;
          }>(`/api/tasks/${task.id}`);
          setDetailReschedules(res.reschedules);
          if (res.focusMetrics) setDetailFocusMetrics(res.focusMetrics);
        } catch (error) {
          pushToast({ type: 'error', title: apiErrorMessage(error) });
        }
      }
    },
    [connectionMode, mode, pushToast]
  );

  useEffect(
    () =>
      registerBoardHandlers({
        onNewTask: () => {
          setCreateOrigin(null);
          setCreateOpen(true);
        },
        onOpenLockIn: () => {
          setLockInOrigin(null);
          setLockInOpen(true);
        },
        onOpenFocusTogether: () => {
          setSelectedSharedSession(null);
          setLinkedSharedRoomId(null);
          setFocusTogetherOrigin(null);
          setFocusTogetherOpen(true);
        },
        onOpenTask: (task) => void openTaskDetail(task),
      }),
    [openTaskDetail, registerBoardHandlers]
  );

  useEffect(() => {
    if (mode !== 'live' || connectionMode !== 'live') return;
    const current = new URL(window.location.href);
    const action = current.searchParams.get('open');
    const taskId = current.searchParams.get('task');
    if (!action && !taskId) return;
    current.searchParams.delete('open');
    current.searchParams.delete('task');
    const focusRoom = current.searchParams.get('room');
    current.searchParams.delete('room');
    window.history.replaceState(null, '', current);
    if (action === 'new-task') setCreateOpen(true);
    if (action === 'lock-in') setLockInOpen(true);
    if (action === 'focus-together') {
      setLinkedSharedRoomId(focusRoom);
      setFocusTogetherOpen(true);
    }
    if (taskId && /^[0-9a-f-]{36}$/i.test(taskId)) {
      void apiFetch<{ task: TaskItem }>('/api/tasks/' + taskId)
        .then(({ task }) => openTaskDetail(task))
        .catch((error) => pushToast({ type: 'error', title: apiErrorMessage(error) }));
    }
  }, [connectionMode, mode, openTaskDetail, pushToast]);

  useEffect(() => {
    function openRoom(event: Event) {
      const room = (event as CustomEvent<string | undefined>).detail;
      setLinkedSharedRoomId(room ?? null);
      setSelectedSharedSession(null);
      setFocusTogetherOpen(true);
    }
    window.addEventListener('cadence:focus-room', openRoom);
    return () => window.removeEventListener('cadence:focus-room', openRoom);
  }, []);

  const handleStart = async (task: TaskItem) => {
    if (mode !== 'live') return;
    try {
      const action = task.needsContinueProgress ? 'continue' : 'start';
      await apiFetch(`/api/tasks/${task.id}/${action}`, { method: 'POST', body: '{}' });
      await refreshLiveBoard();
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    }
  };

  const handlePause = async (task: TaskItem) => {
    if (mode !== 'live') return;
    try {
      await apiFetch(`/api/tasks/${task.id}/pause`, { method: 'POST', body: '{}' });
      await refreshLiveBoard();
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    }
  };

  const handleCompleteQuick = async (task: TaskItem, origin: HTMLButtonElement) => {
    if (task.requireProof) {
      const rect = origin.getBoundingClientRect();
      setDetailOrigin({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
      setDetailTask(task);
      setDetailProofMode(true);
      return;
    }
    if (mode !== 'live') return;
    try {
      const rect = origin.getBoundingClientRect();
      triggerCompletionWave(
        (rect.left + rect.width / 2) / Math.max(1, window.innerWidth),
        (rect.top + rect.height / 2) / Math.max(1, window.innerHeight)
      );
      await completeTask(task, origin);
      await refreshLiveBoard({ force: true });
    } catch {
      // Handled visibly on completion surface
    }
  };

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedQuick || !parsedQuick.cleanTitle.trim() || quickBusy) return;
    if (mode !== 'live') return;
    setQuickBusy(true);
    setQuickError(null);
    try {
      const fallbackDue = new Date();
      fallbackDue.setHours(18, 0, 0, 0);
      if (fallbackDue.getTime() <= Date.now()) {
        fallbackDue.setDate(fallbackDue.getDate() + 1);
      }
      await apiFetch('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: parsedQuick.cleanTitle.trim(),
          assigneeId: parsedQuick.assignee?.id ?? currentUserId,
          category: parsedQuick.category?.categoryId ?? 'general',
          categoryId: parsedQuick.category?.categoryId ?? null,
          expectedMinutes: parsedQuick.duration?.minutes ?? 30,
          dueAt: parsedQuick.deadline?.dueAtIso ?? fallbackDue.toISOString(),
          priorityLevel: parsedQuick.priority?.level ?? 'normal',
          commitToday: true,
        }),
      });
      setQuickInput('');
      await Promise.all([refreshLiveBoard(), refreshUpcoming()]);
      pushToast({ type: 'task_created', title: 'Added to today', subtitle: parsedQuick.cleanTitle.trim() });
    } catch (err) {
      setQuickError(apiErrorMessage(err));
    } finally {
      setQuickBusy(false);
    }
  };

  const handleReorder = async (targetTaskId: string) => {
    if (!dragTaskId || dragTaskId === targetTaskId || mode !== 'live') {
      setDragTaskId(null);
      return;
    }
    const order = queueCommitted.map((t) => t.id);
    const fromIdx = order.indexOf(dragTaskId);
    const toIdx = order.indexOf(targetTaskId);
    if (fromIdx < 0 || toIdx < 0) {
      setDragTaskId(null);
      return;
    }
    const [moved] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, moved);
    setDragTaskId(null);
    try {
      await apiFetch('/api/tasks/reorder', {
        method: 'POST',
        body: JSON.stringify({ orderedTaskIds: heroTaskId ? [heroTaskId, ...order] : order }),
      });
      await refreshLiveBoard();
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    }
  };

  const handleQuickNudge = async (targetTask: TaskItem | undefined, peerName: string) => {
    if (!targetTask) {
      pushToast({ type: 'nudge', title: `${peerName} has no open task to nudge` });
      return;
    }
    setNudgingId(targetTask.id);
    try {
      await apiFetch('/api/nudges', {
        method: 'POST',
        body: JSON.stringify({ taskId: targetTask.id }),
      });
      pushToast({ type: 'nudge', title: `Nudged ${peerName}`, subtitle: targetTask.title });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setNudgingId(null);
    }
  };

  const dateLabel = new Date().toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const ringRadius = 18;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progressPct / 100);
  const capacityPct =
    availableMinutes && availableMinutes > 0
      ? Math.min(100, Math.round((remainingEstimateMinutes / availableMinutes) * 100))
      : null;

  const teamSidebarContent = (
    <div className="space-y-5">
      {/* 1. Actionable Requests (ONLY when present, directly actionable!) */}
      {myActionableInbox.length > 0 && (
        <section className="surface-l2 space-y-2.5 p-4">
          <h2 className="text-[13.5px] font-semibold text-[var(--status-approval)]">
            Needs attention ({myActionableInbox.length})
          </h2>
          <div className="divide-y divide-[var(--hairline)]">
            {myActionableInbox.slice(0, 4).map((item) => {
              const isFocusInvite =
                item.type === 'shared_focus_invite' ||
                item.type === 'focus_together_invite' ||
                item.title.toLowerCase().includes('focus together');
              const targetSessionId = item.focusSessionId ?? liveSharedSession?.id ?? null;
              return (
                <div key={item.id} className="space-y-2 py-2.5 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-[12.5px] font-medium text-[var(--text-primary)]">{item.title}</p>
                    <p className="text-[12px] text-[var(--text-secondary)]">{item.body}</p>
                  </div>
                  {item.rescheduleId ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void approveReschedule(item.rescheduleId!, 'approve')}
                        className="h-7 rounded-[8px] bg-[var(--status-completed)] px-2.5 text-[11.5px] font-medium text-white"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void approveReschedule(item.rescheduleId!, 'reject')}
                        className="h-7 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium"
                      >
                        Reject
                      </button>
                    </div>
                  ) : isFocusInvite && targetSessionId ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/focus-together/${targetSessionId}/respond`, {
                              method: 'POST',
                              body: JSON.stringify({ decision: 'accept' }),
                            });
                            await Promise.all([refreshSharedFocus(), refreshLiveBoard()]);
                            pushToast({ type: 'focus', title: 'Joined Focus Together waiting room' });
                          } catch (err) {
                            pushToast({ type: 'error', title: apiErrorMessage(err) });
                          }
                        }}
                        className="h-7 rounded-[8px] bg-[var(--action-primary)] px-2.5 text-[11.5px] font-medium text-[var(--action-primary-fg)]"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/focus-together/${targetSessionId}/respond`, {
                              method: 'POST',
                              body: JSON.stringify({ decision: 'decline' }),
                            });
                            await Promise.all([refreshSharedFocus(), refreshLiveBoard()]);
                          } catch (err) {
                            pushToast({ type: 'error', title: apiErrorMessage(err) });
                          }
                        }}
                        className="h-7 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSharedSession(liveSharedSession);
                          setFocusTogetherOpen(true);
                        }}
                        className="text-[11.5px] font-medium text-[var(--status-progress)] hover:underline"
                      >
                        Review
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (isFocusInvite) {
                          setSelectedSharedSession(liveSharedSession);
                          setFocusTogetherOpen(true);
                        } else if (item.taskId) {
                          void apiFetch<{ task: TaskItem }>(`/api/tasks/${item.taskId}`)
                            .then(({ task }) => openTaskDetail(task))
                            .catch(() => {});
                        }
                      }}
                      className="text-[11.5px] font-medium text-[var(--status-progress)] hover:underline"
                    >
                      Review →
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Pinned Team Announcements (completely hidden when empty!) */}
      <PinnedAnnouncementBanner hideWhenEmpty />

      {/* 3. Focus Together (Single representation: live waiting room / session OR compact trigger) */}
      {liveSharedSession ? (
        <section
          className="glass-primary space-y-2.5 p-4"
          style={{ borderColor: incomingInvite ? 'var(--status-progress)' : undefined }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--status-progress)]">
                <Users className="h-3.5 w-3.5" />
                <span>
                  {incomingInvite
                    ? 'Focus Together invite'
                    : liveSharedSession.status === 'active'
                      ? 'Active Focus Together'
                      : `Waiting room · ${liveSharedSession.participants.filter((p) => p.inviteStatus === 'accepted').length}/${liveSharedSession.participants.length} ready`}
                </span>
              </p>
              <p className="mt-1 truncate text-[14px] font-semibold text-[var(--text-primary)]">
                {liveSharedSession.objective || liveSharedSession.title}
              </p>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {liveSharedSession.durationMinutes
                  ? `${liveSharedSession.durationMinutes} min`
                  : 'Open-ended'}{' '}
                ·{' '}
                {liveSharedSession.participants
                  .map((p) => `${getFirstName(p.name)} (${p.inviteStatus})`)
                  .join(', ')}
              </p>
            </div>
            {liveSharedSession.meetingUrl && (
              <a
                href={liveSharedSession.meetingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--action-primary)] px-2.5 text-[11.5px] font-medium text-[var(--action-primary-fg)]"
              >
                <Video className="h-3 w-3" />
                <span>Join</span>
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setFocusTogetherOrigin({
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              });
              setSelectedSharedSession(liveSharedSession);
              setFocusTogetherOpen(true);
            }}
            className="h-8 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
          >
            {incomingInvite ? 'Respond' : 'Open room'}
          </button>
        </section>
      ) : null}

      {/* 4. Unified Team Presence (LEVEL 3 — quiet informational) */}
      <section className="surface-l3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.01em]">Team presence</h2>
          <div className="flex items-center gap-2">
            {!liveSharedSession && (
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setFocusTogetherOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                  setSelectedSharedSession(null);
                  setFocusTogetherOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Users className="h-3 w-3" />
                <span>Focus</span>
              </button>
            )}
            <Link
              href="/team"
              className="text-[12px] font-medium text-[var(--status-progress)] hover:underline"
            >
              Board →
            </Link>
          </div>
        </div>

        <div className="mt-3 divide-y divide-[var(--hairline)]">
          {peers.length === 0 ? (
            <p className="py-2 text-[12.5px] text-[var(--text-tertiary)]">
              Invite teammates from Settings to see live presence here.
            </p>
          ) : (
            peers.map((col) => {
              const peerActive = col.inProgress[0];
              const peerTarget = peerActive ?? col.overdue[0] ?? col.committedToday[0];
              const peerDone = col.doneToday.length;
              const peerTotal =
                col.overdue.length +
                col.inProgress.length +
                col.committedToday.length +
                col.pendingSignoff.length +
                peerDone;
              return (
                <div
                  key={col.member.id}
                  className="flex items-center gap-3 py-2.5 first:pt-0.5 last:pb-0.5"
                >
                  <TrackingAvatar
                    member={members.find((m) => m.id === col.member.id) ?? col.member}
                    currentUserId={currentUserId}
                    size="md"
                    strongGlow
                    backendReachable={connectionMode !== 'demo'}
                    onOpenSetup={() => setSetupModalOpen(true)}
                    onReminderSent={(msg) => pushToast({ type: 'tracking_setup_reminder', title: msg })}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13.5px] font-semibold">{col.member.name}</p>
                      <span className="tabular-nums text-[11.5px] text-[var(--text-tertiary)]">
                        {peerDone}/{peerTotal}
                      </span>
                    </div>
                    <p className="truncate text-[12px] text-[var(--text-secondary)]">
                      {peerActive ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="truncate">{peerActive.title}</span>
                          {peerActive.activeSession?.startedAt && (
                            <span className="shrink-0 tabular-nums text-[11px] text-[var(--status-progress)]">
                              ·{' '}
                              <OdometerTimer
                                baseSeconds={peerActive.actualSeconds}
                                activeStartedAt={peerActive.activeSession.startedAt}
                              />
                            </span>
                          )}
                        </span>
                      ) : col.overdue.length > 0 ? (
                        <span className="text-[var(--status-overdue)]">
                          {col.overdue.length} overdue
                        </span>
                      ) : (
                        'Available'
                      )}
                    </p>
                  </div>
                  {peerTarget && (
                    <button
                      type="button"
                      disabled={nudgingId === peerTarget.id}
                      onClick={() => void handleQuickNudge(peerTarget, col.member.name)}
                      title={`Nudge ${col.member.name}`}
                      aria-label={`Nudge ${col.member.name}`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] disabled:opacity-45"
                    >
                      <BellRing className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 5. Team Activity Feed (LEVEL 4 — subdued supporting info, collapsed composer) */}
      <section className="surface-l4 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--text-secondary)]">Activity feed</h2>
          <Link
            href="/team?tab=updates"
            className="text-[11.5px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            History →
          </Link>
        </div>
        <TeamUpdatesFeed compact maxItems={3} hideComposer={false} />
      </section>
    </div>
  );

  return (
    <LoadingBoundary
      isLoading={mode === 'live' && domainStates.board.status === 'loading'}
      hasData={mode === 'prototype' || domainStates.board.hasLoadedOnce}
      error={mode === 'live' ? domainStates.board.error : null}
      onRetry={() => void refreshLiveBoard({ force: true })}
      skeleton={({ paused }) => <TodaySkeleton paused={paused} />}
    >
      <div className="mx-auto max-w-[1440px]">
        {/* Personal Header */}
        <section className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className="glass-interactive flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold text-[var(--text-primary)]">
              {currentUserName.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                {dateLabel} · <span className="capitalize">{myColumn?.member.availabilityStatus ?? 'available'}</span>
                {remainingCount > 0 ? ` · ${remainingCount} remaining` : ''}
              </p>
              <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-[30px]">
                {getGreeting()}, {getFirstName(currentUserName)}.
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {totalCommitmentsToday < (board.dailyCommitCap || 5) && (
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setLockInOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                  setLockInOpen(true);
                }}
                className="glass-interactive inline-flex h-10 items-center gap-1.5 rounded-[12px] px-3.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Lock in</span>
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setCreateOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                setCreateOpen(true);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] transition-transform active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              <span>New task</span>
            </button>
          </div>
        </section>

        {/* Responsive 65 / 35 Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(340px,1fr)] lg:gap-6">
          {/* PRIMARY 65% PERSONAL WORKSPACE */}
          <div className="space-y-5">
            <SetupAssistantCard />
            {/* LEVEL 3 — Compact Quiet Daily Overview Bar */}
            <section
              aria-label="Daily overview"
              className="surface-l3 flex flex-wrap items-center justify-between gap-4 px-4 py-2.5"
            >
              <div className="flex items-center gap-2.5">
                <svg width="36" height="36" viewBox="0 0 44 44" className="shrink-0 -rotate-90">
                  <circle
                    cx="22"
                    cy="22"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--border-subtle)"
                    strokeWidth="3.5"
                  />
                  <circle
                    cx="22"
                    cy="22"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--status-completed)"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    style={{ transition: 'stroke-dashoffset 450ms ease' }}
                  />
                </svg>
                <div>
                  <p className="text-[10.5px] font-medium text-[var(--text-tertiary)]">Completed</p>
                  <p className="tabular-nums text-[15px] font-semibold leading-tight text-[var(--text-primary)]">
                    <OdometerNumber
                      value={`${displayedCompleted}/${totalCommitmentsToday}`}
                      numericValue={displayedCompleted}
                    />
                  </p>
                </div>
              </div>

              <div className="hidden h-6 w-px bg-[var(--hairline)] sm:block" />

              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                <div>
                  <p className="text-[10.5px] font-medium text-[var(--text-tertiary)]">Total worked</p>
                  <p className="tabular-nums text-[14.5px] font-semibold leading-tight text-[var(--text-primary)]">
                    {totalWorkedSecondsToday > 0 ? formatCompactDuration(totalWorkedSecondsToday) : '—'}
                  </p>
                </div>
              </div>

              <div className="hidden h-6 w-px bg-[var(--hairline)] sm:block" />

              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                <div>
                  <p className="text-[10.5px] font-medium text-[var(--text-tertiary)]">Verified focus</p>
                  <p className="tabular-nums text-[14.5px] font-semibold leading-tight text-[var(--text-primary)]">
                    {totalVerifiedFocusedSecondsToday > 0
                      ? `${formatCompactDuration(totalVerifiedFocusedSecondsToday)}${activeFocusScore !== null ? ` · ${activeFocusScore}%` : ''}`
                      : verifiedFocusDisplay}
                  </p>
                </div>
              </div>

              <div className="hidden h-6 w-px bg-[var(--hairline)] sm:block" />

              <div className="flex items-center gap-2">
                <Flame className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                <div>
                  <p className="text-[10.5px] font-medium text-[var(--text-tertiary)]">Streak</p>
                  <p className="tabular-nums text-[14.5px] font-semibold leading-tight text-[var(--text-primary)]">
                    {streakDisplay}
                  </p>
                </div>
              </div>
            </section>

            {/* LEVEL 1 — Active Task Workspace (Unmistakable Centerpiece) */}
            <motion.section
              layout="position"
              className="surface-hero relative"
              data-completion-card
            >
              {heroKind === 'daily_done' ? (
                <div className="p-6">
                  <DailyCompletedCard
                    name={currentUserName}
                    total={daily?.total ?? totalCommitmentsToday}
                    focusedSeconds={
                      daily?.focusedSeconds ??
                      completedToday.reduce((seconds, task) => seconds + task.focusedSeconds, 0)
                    }
                    focusPercent={daily?.focusPercent}
                  />
                </div>
              ) : heroKind === 'active' && activeTask ? (
                <ActiveTaskWorkspace
                  task={activeTask}
                  frozenTask={frozenTask}
                  activeCompletion={Boolean(activeCompletion)}
                  currentUserId={currentUserId}
                  members={members}
                  onPause={handlePause}
                  onComplete={handleCompleteQuick}
                  onOpenDetail={(t, e) => void openTaskDetail(t, e)}
                  onRequestTime={(t) => {
                    setRescheduleTask(t);
                    setRescheduleOrigin(null);
                  }}
                  onRefreshBoard={() => refreshLiveBoard({ force: true })}
                  onToast={(t) => pushToast(t)}
                />
              ) : heroKind === 'overdue' && heroOverdueTask ? (
                /* STATE D — Overdue recovery */
                <div className="flex flex-wrap items-center justify-between gap-4 p-6">
                  <div className="min-w-0 flex-1">
                    <p className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--status-overdue)]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{formatOverdueDelta(heroOverdueTask.dueAt)}</span>
                      {heroOverdueTask.slipCount > 0 && (
                        <span>· Delayed {heroOverdueTask.slipCount}×</span>
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => void openTaskDetail(heroOverdueTask, e)}
                      className="mt-1 block text-left text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)] hover:underline"
                    >
                      {heroOverdueTask.title}
                    </button>
                    <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
                      {heroOverdueTask.expectedMinutes}m estimate · Pick it back up or request more time with a reason.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRescheduleTask(heroOverdueTask);
                        setRescheduleOrigin(null);
                      }}
                      className="h-9 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12.5px] font-medium"
                    >
                      Request time
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStart(heroOverdueTask)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Start now</span>
                    </button>
                  </div>
                </div>
              ) : heroKind === 'ready' && heroReadyTask ? (
                /* STATE B — Ready to work */
                <div className="flex flex-wrap items-center justify-between gap-4 p-6">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium text-[var(--text-tertiary)]">
                      Up next
                      {heroReadyTask.category && heroReadyTask.category !== 'general'
                        ? ` · ${heroReadyTask.category}`
                        : ''}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => void openTaskDetail(heroReadyTask, e)}
                      className="mt-1 block text-left text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)] hover:underline"
                    >
                      {heroReadyTask.title}
                    </button>
                    <p className="mt-1 tabular-nums text-[12.5px] text-[var(--text-secondary)]">
                      Due{' '}
                      {new Date(heroReadyTask.dueAt).toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}{' '}
                      · {heroReadyTask.expectedMinutes}m estimate
                      {heroReadyTask.slipCount > 0 ? ` · Delayed ${heroReadyTask.slipCount}×` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleStart(heroReadyTask)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>{heroReadyTask.needsContinueProgress ? 'Continue' : 'Start'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* STATE A — Nothing committed */
                <div className="flex flex-wrap items-center justify-between gap-4 p-6">
                  <div>
                    <p className="text-[12px] font-medium text-[var(--text-tertiary)]">Plan your day</p>
                    <p className="mt-0.5 text-[19px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                      Lock in 3–5 concrete commitments for today.
                    </p>
                    <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
                      Keep today focused and visible to your teammates.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLockInOpen(true)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[11px] bg-[var(--action-primary)] px-3.5 text-[13px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Daily lock-in</span>
                    </button>
                  </div>
                </div>
              )}
            </motion.section>

            {/* LEVEL 2 — Today's Task Queue (compact, never duplicates hero task) */}
            <section className="surface-l2 overflow-hidden p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-semibold tracking-[-0.015em]">Today&apos;s queue</h2>
                  {capacityPct !== null && availableMinutes !== null && (
                    <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[var(--text-tertiary)]">
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${capacityPct}%`,
                            backgroundColor:
                              remainingEstimateMinutes > availableMinutes
                                ? 'var(--status-overdue)'
                                : remainingEstimateMinutes > availableMinutes * 0.85
                                  ? 'var(--status-approval)'
                                  : 'var(--status-completed)',
                          }}
                        />
                      </div>
                      <span className="tabular-nums">
                        {Math.round(remainingEstimateMinutes / 60 * 10) / 10}h /{' '}
                        {Math.round(availableMinutes / 60 * 10) / 10}h capacity
                      </span>
                    </div>
                  )}
                </div>
                <Link
                  href="/tasks"
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--status-progress)] hover:underline"
                >
                  <span>All tasks</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {/* Inline Natural-Language Quick Capture */}
              <form onSubmit={handleQuickCreate} className="mb-4 space-y-1.5">
                <div className="flex items-center gap-2 rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] focus-within:border-[var(--status-progress)]">
                  <Plus className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                  <input
                    type="text"
                    value={quickInput}
                    onChange={(e) => {
                      setQuickInput(e.target.value);
                      setQuickError(null);
                    }}
                    placeholder="Quick add… e.g. Fix auth bug 45m tomorrow 5pm #Backend"
                    className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
                  />
                  {quickInput.trim() && (
                    <button
                      type="submit"
                      disabled={quickBusy}
                      aria-label="Add task"
                      className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-[var(--action-primary)] px-2.5 text-[11.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
                    >
                      <Send className="h-3 w-3" />
                      <span>{quickBusy ? 'Adding…' : 'Add'}</span>
                    </button>
                  )}
                </div>
                {parsedQuick && parsedQuick.cleanTitle && (parsedQuick.duration || parsedQuick.deadline || parsedQuick.category) && (
                  <p className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-[var(--text-tertiary)]">
                    <span className="font-medium text-[var(--text-secondary)]">{parsedQuick.cleanTitle}</span>
                    {parsedQuick.duration && <span className="rounded bg-[var(--surface-secondary)] px-1.5 py-0.5">{parsedQuick.duration.minutes}m</span>}
                    {parsedQuick.deadline && <span className="rounded bg-[var(--surface-secondary)] px-1.5 py-0.5">{parsedQuick.deadline.label}</span>}
                    {parsedQuick.category && <span className="rounded bg-[var(--surface-secondary)] px-1.5 py-0.5">#{parsedQuick.category.categoryName}</span>}
                  </p>
                )}
                {quickError && (
                  <p role="alert" className="px-1 text-[12px] text-[var(--status-overdue)]">
                    {quickError}
                  </p>
                )}
              </form>

              {queueOverdue.length > 0 && (
                <div className="mb-3 divide-y divide-[var(--hairline)] rounded-[14px] bg-[var(--status-overdue-soft)]/50 px-3">
                  {queueOverdue.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                      <button
                        type="button"
                        onClick={(e) => void openTaskDetail(t, e)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                          {t.title}
                        </p>
                        <p className="text-[11.5px] text-[var(--status-overdue)]">
                          {formatOverdueDelta(t.dueAt)} · {t.expectedMinutes}m est.
                          {t.slipCount > 0 ? ` · Delayed ${t.slipCount}×` : ''}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStart(t)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-2.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
                      >
                        <Play className="h-3 w-3" />
                        <span>Start</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {queueCommitted.length === 0 && queueOverdue.length === 0 ? (
                <p className="py-0.5 text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Your queue is clear.
                </p>
              ) : (
                <div className="divide-y divide-[var(--hairline)]">
                  {queueCommitted.map((t) => (
                    <motion.div
                      layout="position"
                      key={t.id}
                      draggable
                      onDragStart={() => setDragTaskId(t.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => void handleReorder(t.id)}
                      data-completion-card
                      data-task-card-id={t.id}
                      data-task-completion={
                        completionEntries[t.id]?.result
                          ? 'confirmed'
                          : completionEntries[t.id]
                            ? 'sending'
                            : undefined
                      }
                      data-task-result={completionEntries[t.id]?.result?.task.status}
                      className="completion-card flex items-center justify-between gap-2.5 py-2.5"
                    >
                      <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[var(--text-tertiary)]/60" />
                      <button
                        type="button"
                        onClick={(e) => void openTaskDetail(t, e)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p
                          data-completion-title
                          className="truncate text-[14px] font-medium text-[var(--text-primary)]"
                        >
                          {t.title}
                        </p>
                        <p className="mt-0.5 tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                          Due{' '}
                          {new Date(t.dueAt).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}{' '}
                          · {t.expectedMinutes}m est.
                          {t.category && t.category !== 'general' ? ` · ${t.category}` : ''}
                          {t.slipCount > 0 ? ` · Delayed ${t.slipCount}×` : ''}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleStart(t)}
                          className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12px] font-medium hover:bg-[var(--surface-secondary)]"
                        >
                          <Play className="h-3 w-3" />
                          <span>{t.needsContinueProgress ? 'Continue' : 'Start'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(completionEntries[t.id])}
                          onClick={(event) => void handleCompleteQuick(t, event.currentTarget)}
                          aria-label={`Complete ${t.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--status-completed-soft)] hover:text-[var(--status-completed)]"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}

              {awaitingReview.length > 0 && (
                <div className="mt-3 border-t border-[var(--hairline)] pt-3">
                  <p className="text-[12px] font-medium text-[var(--status-approval)]">
                    Awaiting verification ({awaitingReview.length})
                  </p>
                  <div className="mt-1 divide-y divide-[var(--hairline)]">
                    {awaitingReview.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={(e) => void openTaskDetail(t, e)}
                        className="flex w-full items-center justify-between py-2 text-left text-[13px]"
                      >
                        <span className="truncate">{t.title}</span>
                        <span className="text-[11.5px] text-[var(--status-approval)]">Pending</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {completedToday.length > 0 && (
                <div className="mt-3 border-t border-[var(--hairline)] pt-3">
                  <button
                    type="button"
                    onClick={() => setCompletedOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {completedOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-completed)]" />
                    <span
                      data-completion-destination
                      className={
                        currentCompletion?.acknowledged
                          ? 'completion-receiving inline-block'
                          : 'inline-block'
                      }
                    >
                      Completed today (
                      <OdometerNumber
                        value={String(displayedCompleted)}
                        numericValue={displayedCompleted}
                      />
                      )
                    </span>
                  </button>
                  {completedOpen && (
                    <div className="mt-2 divide-y divide-[var(--hairline)]">
                      {completedToday.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={(e) => void openTaskDetail(t, e)}
                          className="flex w-full items-center justify-between py-2 text-left text-[13px] text-[var(--text-secondary)]"
                        >
                          <span className="truncate line-through">{t.title}</span>
                          <span className="tabular-nums text-[11.5px]">
                            {formatCompactDuration(t.actualSeconds)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* SECONDARY 35% COLLABORATION SIDEBAR */}
          <aside className="hidden lg:block">{teamSidebarContent}</aside>

          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTeamOpen((v) => !v)}
              className="glass-primary flex w-full items-center justify-between px-4 py-3 text-[14px] font-semibold"
            >
              <span>Collaboration ({peers.length} teammates)</span>
              {mobileTeamOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
            {mobileTeamOpen && <div className="mt-3">{teamSidebarContent}</div>}
          </div>
        </div>
      </div>

      {/* Drawers & Modals */}
      <CreateTaskModal
        open={createOpen}
        originRect={createOrigin}
        members={members}
        defaultAssigneeId={currentUserId}
        board={board}
        reports={reports}
        onClose={() => setCreateOpen(false)}
        onCreate={async (payload) => {
          await apiFetch('/api/tasks', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          await Promise.all([refreshLiveBoard(), refreshUpcoming()]);
          setCreateOpen(false);
          pushToast({ type: 'task_created', title: 'Task created', subtitle: payload.title });
        }}
      />

      <DailyLockInModal
        open={lockInOpen}
        originRect={lockInOrigin}
        candidates={backlogTasks}
        currentCommittedTasks={allMyActiveTasks}
        alreadyCommittedCount={totalCommitmentsToday - completedCount}
        dailyCap={board.dailyCommitCap || 5}
        onClose={() => setLockInOpen(false)}
        onLockIn={async (taskIds, acceptedOverload) => {
          await apiFetch('/api/tasks/lock-in', {
            method: 'POST',
            body: JSON.stringify({ taskIds, acceptedOverload }),
          });
          await Promise.all([refreshLiveBoard(), refreshUpcoming()]);
        }}
      />

      <FocusTogetherModal
        open={focusTogetherOpen}
        originRect={focusTogetherOrigin}
        members={members}
        myTasks={allMyActiveTasks}
        currentUserId={currentUserId}
        connectionMode={connectionMode}
        activeSession={
          sharedFocusSessions.find(
            (s) => s.id === (linkedSharedRoomId ?? selectedSharedSession?.id)
          ) ?? liveSharedSession
        }
        onClose={() => setFocusTogetherOpen(false)}
        onCreate={async (payload) => {
          const res = await apiFetch<{ session: SharedFocusSessionDTO }>('/api/focus-together', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          setSelectedSharedSession(res.session);
          setSharedFocusSessions((prev) => [
            res.session,
            ...prev.filter((x) => x.id !== res.session.id),
          ]);
          return res.session;
        }}
        onRespond={async (sid, decision, taskId, customObjective) => {
          const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
            `/api/focus-together/${sid}/respond`,
            { method: 'POST', body: JSON.stringify({ decision, taskId, customObjective }) }
          );
          setSelectedSharedSession(res.session);
          await refreshSharedFocus();
        }}
        onCancel={async (sid) => {
          const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
            `/api/focus-together/${sid}/cancel`,
            { method: 'POST' }
          );
          setSelectedSharedSession(res.session);
          await refreshSharedFocus();
        }}
        onLeave={async (sid) => {
          await apiFetch(`/api/focus-together/${sid}/leave`, { method: 'POST' });
          setSelectedSharedSession(null);
          setLinkedSharedRoomId(null);
          setFocusTogetherOpen(false);
          await refreshSharedFocus();
        }}
        onComplete={async (sid) => {
          const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
            `/api/focus-together/${sid}/complete`,
            { method: 'POST' }
          );
          setSelectedSharedSession(res.session);
          await refreshSharedFocus();
        }}
      />

      <TaskDetailDrawer
        open={Boolean(detailTask)}
        task={detailTask}
        originRect={detailOrigin}
        currentUserId={currentUserId}
        members={members}
        reschedules={detailReschedules}
        focusMetrics={detailFocusMetrics}
        initialProofMode={detailProofMode}
        onClose={() => setDetailTask(null)}
        onStartOrContinue={handleStart}
        onPause={handlePause}
        onTogglePriority={async (task) => {
          await apiFetch(`/api/tasks/${task.id}/priority`, {
            method: 'PATCH',
            body: JSON.stringify({ isPriority: !task.isPriority }),
          });
          await refreshLiveBoard();
        }}
        onOpenReschedule={(task) => {
          setDetailTask(null);
          setRescheduleTask(task);
          setRescheduleOrigin(detailOrigin);
        }}
        onNudge={async (task) => {
          await apiFetch('/api/nudges', {
            method: 'POST',
            body: JSON.stringify({ taskId: task.id }),
          });
          pushToast({ type: 'nudge', title: 'Nudge sent', subtitle: task.title });
        }}
        onCompleteSubmit={async (task, proof, origin) => {
          let proofFileId: string | undefined;
          if (proof.file) {
            const fd = new FormData();
            fd.append('file', proof.file);
            const up = await apiFetch<{ file: { id: string } }>(
              `/api/tasks/${task.id}/proof-upload`,
              {
                method: 'POST',
                body: fd,
              }
            );
            proofFileId = up.file.id;
          }
          await completeTask(task, origin, {
            proofNote: proof.proofNote,
            proofUrl: proof.proofUrl,
            proofFileId: proofFileId ?? proof.proofFileIds?.[0],
            proofFileIds: proof.proofFileIds,
          });
          setDetailTask(null);
          await refreshLiveBoard();
        }}
        onSignOff={async (task, decision) => {
          await apiFetch(`/api/tasks/${task.id}/sign-off`, {
            method: 'POST',
            body: JSON.stringify({ decision }),
          });
          setDetailTask(null);
          await refreshLiveBoard();
        }}
      />

      <RequestMoreTimeSheet
        open={Boolean(rescheduleTask)}
        task={rescheduleTask}
        originRect={rescheduleOrigin}
        onClose={() => setRescheduleTask(null)}
        onSubmit={async (taskId, newDueAt, reason) => {
          await apiFetch(`/api/tasks/${taskId}/reschedule`, {
            method: 'POST',
            body: JSON.stringify({ newDueAt, reason }),
          });
          setRescheduleTask(null);
          await refreshLiveBoard();
        }}
      />
    </LoadingBoundary>
  );
}
