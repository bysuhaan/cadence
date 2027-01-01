'use client';

import { useTaskCompletion } from '@/components/motion/TaskCompletion';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Plus, Users } from 'lucide-react';
import type { BlockerCategory, LandscapeTheme } from '@tracker/shared';
import type {
  RescheduleDTO,
  SessionFocusMetricsDTO,
  TaskItem,
} from '@/lib/types';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { TeammateColumn } from '@/components/board/TeammateColumn';
import { DepthCarousel } from '@/components/motion/DepthCarousel';
import { TaskDetailDrawer } from '@/components/board/TaskDetailDrawer';
import { RequestMoreTimeSheet } from '@/components/reschedule/RequestMoreTimeSheet';
import { DailyLockInModal } from '@/components/board/DailyLockInModal';
import { CreateTaskModal } from '@/components/board/CreateTaskModal';
import { LiveFocusIslandPreview } from '@/components/focus/LiveFocusIslandPreview';
import {
  FocusTogetherModal,
  type SharedFocusSessionDTO,
} from '@/components/focus/FocusTogetherModal';
import { DeclareBlockerSheet } from '@/components/blockers/DeclareBlockerSheet';
import {
  CurvedFlightTransition,
  ElasticButton,
} from '@/components/motion/PhysicsPrimitives';
import { TeamPanoramaBanner } from '@/components/landscape/LivingLandscape';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import type { TaskRowHandlers } from '@/components/board/SwipeableTaskRow';
import { LoadingBoundary } from '@/components/skeletons/LoadingBoundary';
import { TodaySkeleton } from '@/components/skeletons/PageSkeletons';

interface AccountabilityBoardWorkspaceProps {
  mode: 'live' | 'prototype';
  embedded?: boolean;
}

let workspaceDateBooted = false;

function formatBoardDateLabel(): string {
  return new Date().toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function AccountabilityBoardWorkspace({
  mode,
  embedded = false,
}: AccountabilityBoardWorkspaceProps) {
  const { entries: completionEntries, run: completeTask } = useTaskCompletion();
  const {
    syncStatus,
    currentUserId,
    board: liveBoard,
    setBoard: setLiveBoard,
    prototypeBoard,
    setPrototypeBoard,
    backlogTasks,
    setBacklogTasks,
    setUpcomingTasks,
    reports,
    serverClockOffsetMs,
    pushToast,
    refreshLiveBoard,
    refreshUpcoming,
    registerBoardHandlers,
    domainStates,
    connectionMode,
    sharedFocusSessions,
    setSharedFocusSessions,
  } = useWorkspace();

  const board = useMemo(() => {
    if (mode === 'prototype') return prototypeBoard;
    const retained = Object.values(completionEntries);
    if (!retained.length) return liveBoard;
    return { ...liveBoard, columns: liveBoard.columns.map((column) => {
      const snapshots = retained.filter((entry) => entry.task.assigneeId === column.member.id);
      if (!snapshots.length) return column;
      const frozen = new Set(snapshots.map((entry) => entry.task.id));
      const prior = (group: TaskItem[], status: TaskItem['status']) => [
        ...group.map((row) => snapshots.find((entry) => entry.task.id === row.id)?.task ?? row),
        ...snapshots.filter((entry) => entry.task.status === status && !group.some((row) => row.id === entry.task.id)).map((entry) => entry.task),
      ];
      return {
        ...column,
        inProgress: prior(column.inProgress, 'in_progress'),
        committedToday: prior(column.committedToday, 'committed_today'),
        doneToday: column.doneToday.filter((row) => !frozen.has(row.id)),
        pendingSignoff: column.pendingSignoff.filter((row) => !frozen.has(row.id)),
      };
    }) };
  }, [mode, prototypeBoard, liveBoard, completionEntries]);
  const setBoard = mode === 'prototype' ? setPrototypeBoard : setLiveBoard;

  // Mobile depth carousel state + per-teammate scroll preservation
  const [mobileColumnIdx, setMobileColumnIdx] = useState(0);
  const columnScrollRefs = useRef<Record<string, number>>({});
  const [dateLabel, setDateLabel] = useState<string>(() =>
    workspaceDateBooted ? formatBoardDateLabel() : 'Friday, December 18'
  );

  useEffect(() => {
    workspaceDateBooted = true;
    setDateLabel(formatBoardDateLabel());
  }, []);

  // Drawers & origin rects
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<OriginRect | null>(null);
  const [detailProofMode, setDetailProofMode] = useState(false);
  const [detailReschedules, setDetailReschedules] = useState<RescheduleDTO[]>([]);
  const [detailFocusMetrics, setDetailFocusMetrics] = useState<SessionFocusMetricsDTO | null>(null);
  const [detailReschedulesLoading, setDetailReschedulesLoading] = useState(false);
  const [detailReschedulesError, setDetailReschedulesError] = useState<string | null>(null);

  const [rescheduleTask, setRescheduleTask] = useState<TaskItem | null>(null);
  const [rescheduleOrigin, setRescheduleOrigin] = useState<OriginRect | null>(null);

  const [lockInOpen, setLockInOpen] = useState(false);
  const [lockInOrigin, setLockInOrigin] = useState<OriginRect | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createOrigin, setCreateOrigin] = useState<OriginRect | null>(null);
  const [createDefaultAssignee, setCreateDefaultAssignee] = useState<string>('');

  const [islandOpen, setIslandOpen] = useState(false);
  const [focusTogetherOpen, setFocusTogetherOpen] = useState(false);
  const [focusTogetherOrigin, setFocusTogetherOrigin] = useState<OriginRect | null>(null);
  const [activeSharedSession, setActiveSharedSession] = useState<SharedFocusSessionDTO | null>(null);
  const [blockerTask, setBlockerTask] = useState<TaskItem | null>(null);
  const [blockerOrigin, setBlockerOrigin] = useState<OriginRect | null>(null);
  const [nudgedUserId, setNudgedUserId] = useState<string | null>(null);
  const [receivedUserId, setReceivedUserId] = useState<string | null>(null);
  const [assignmentArc, setAssignmentArc] = useState<{
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    title?: string;
    key: number;
  } | null>(null);

  const fetchLiveBoard = refreshLiveBoard;

  // Helper to update tasks cleanly in prototype mode
  const mutatePrototypeTask = useCallback(
    (taskId: string, updater: (t: TaskItem) => TaskItem) => {
      setBoard((prev) => ({
        ...prev,
        columns: prev.columns.map((col) => {
          const all = [
            ...col.overdue,
            ...col.inProgress,
            ...col.committedToday,
            ...col.pendingSignoff,
            ...col.doneToday,
          ].map((t) => (t.id === taskId ? updater(t) : t));

          const nowMs = Date.now();
          return {
            ...col,
            overdue: all.filter(
              (t) =>
                t.status !== 'done' &&
                t.status !== 'in_progress' &&
                t.status !== 'pending_signoff' &&
                new Date(t.dueAt).getTime() < nowMs
            ),
            inProgress: all.filter((t) => t.status === 'in_progress'),
            committedToday: all.filter(
              (t) => t.status === 'committed_today' && new Date(t.dueAt).getTime() >= nowMs
            ),
            pendingSignoff: all.filter((t) => t.status === 'pending_signoff'),
            doneToday: all.filter((t) => t.status === 'done'),
          };
        }),
      }));
    },
    []
  );

  const members = useMemo(() => board.columns.map((c) => c.member), [board]);
  const allBoardTasks = useMemo(
    () =>
      board.columns.flatMap((c) => [
        ...c.overdue,
        ...c.inProgress,
        ...c.committedToday,
        ...c.pendingSignoff,
        ...c.doneToday,
      ]),
    [board]
  );
  const allThreeComplete = useMemo(
    () =>
      board.columns.length === 3 &&
      board.columns.every(
        (c) =>
          c.doneToday.length > 0 &&
          c.overdue.length === 0 &&
          c.inProgress.length === 0 &&
          c.committedToday.length === 0
      ),
    [board]
  );
  const myColumn = useMemo(
    () => board.columns.find((c) => c.member.id === currentUserId) ?? board.columns[0],
    [board, currentUserId]
  );

  const triggerAssignmentArc = (targetUserId: string, origin?: OriginRect | null, title?: string) => {
    const avatarEl = document.querySelector(`[data-avatar-user="${targetUserId}"]`);
    if (!avatarEl) return;
    const toRect = avatarEl.getBoundingClientRect();
    const fromX = origin ? origin.left + origin.width / 2 : window.innerWidth - 140;
    const fromY = origin ? origin.top + origin.height / 2 : 90;
    setAssignmentArc({
      fromX,
      fromY,
      toX: toRect.left + toRect.width / 2,
      toY: toRect.top + toRect.height / 2,
      title,
      key: Date.now(),
    });
    window.setTimeout(() => {
      setReceivedUserId(targetUserId);
      window.setTimeout(() => setReceivedUserId(null), 650);
    }, 340);
    window.setTimeout(() => setAssignmentArc(null), 700);
  };

  const handlers: TaskRowHandlers = {
    onOpenDetail: async (task, origin) => {
      setDetailTask(task);
      setDetailOrigin(origin);
      setDetailProofMode(false);
      setDetailReschedules([]);
      setDetailFocusMetrics(task.activeSession?.trackingMetrics ?? null);
      setDetailReschedulesError(null);
      if (mode === 'live' && syncStatus === 'live') {
        setDetailReschedulesLoading(true);
        try {
          const res = await apiFetch<{
            reschedules: RescheduleDTO[];
            focusMetrics?: SessionFocusMetricsDTO;
          }>(`/api/tasks/${task.id}`);
          setDetailReschedules(res.reschedules);
          if (res.focusMetrics) setDetailFocusMetrics(res.focusMetrics);
        } catch (err) {
          setDetailReschedules([]);
          setDetailReschedulesError(
            err instanceof Error ? err.message : 'Unable to load task history.'
          );
        } finally {
          setDetailReschedulesLoading(false);
        }
      }
    },
    onTogglePriority: async (task) => {
      const next = !task.isPriority;
      if (mode === 'prototype') {
        mutatePrototypeTask(task.id, (t) => ({ ...t, isPriority: next }));
        pushToast({
          type: 'priority',
          title: next ? 'Pinned as priority' : 'Priority removed',
          subtitle: task.title,
          undoLabel: 'Undo',
          onUndo: () => mutatePrototypeTask(task.id, (t) => ({ ...t, isPriority: !next })),
        });
        return;
      }
      await apiFetch(`/api/tasks/${task.id}/priority`, {
        method: 'PATCH',
        body: JSON.stringify({ isPriority: next }),
      });
      await fetchLiveBoard();
      pushToast({
        type: 'priority',
        title: next ? 'Pinned as priority' : 'Priority removed',
        subtitle: task.title,
        undoLabel: 'Undo',
        onUndo: async () => {
          await apiFetch(`/api/tasks/${task.id}/priority`, {
            method: 'PATCH',
            body: JSON.stringify({ isPriority: !next }),
          });
          await fetchLiveBoard();
        },
      });
    },
    onStartOrContinue: async (task) => {
      if (mode === 'prototype') {
        mutatePrototypeTask(task.id, (t) => ({
          ...t,
          status: 'in_progress',
          needsContinueProgress: false,
          activeSession: {
            id: `sess-${Date.now()}`,
            taskId: t.id,
            userId: t.assigneeId,
            startedAt: new Date().toISOString(),
            lastHeartbeatAt: new Date().toISOString(),
            lastActiveInputAt: new Date().toISOString(),
            isActive: true,
            durationSeconds: 0,
            focusedSeconds: 0,
            neutralSeconds: 0,
            distractedSeconds: 0,
            idleSeconds: 0,
            focusScore: 100,
            liveAppName: 'Code.exe',
            liveDomain: null,
            liveVerdict: 'productive',
            liveIsBackgroundAudio: false,
          },
        }));
        return;
      }
      const action = task.needsContinueProgress ? 'continue' : 'start';
      await apiFetch(`/api/tasks/${task.id}/${action}`, { method: 'POST' });
      await fetchLiveBoard();
    },
    onPause: async (task) => {
      if (mode === 'prototype') {
        mutatePrototypeTask(task.id, (t) => {
          const added = t.activeSession
            ? Math.max(0, Math.floor((Date.now() - new Date(t.activeSession.startedAt).getTime()) / 1000))
            : 0;
          return {
            ...t,
            status: 'committed_today',
            needsContinueProgress: true,
            actualSeconds: t.actualSeconds + added,
            activeSession: null,
          };
        });
        return;
      }
      await apiFetch(`/api/tasks/${task.id}/pause`, { method: 'POST' });
      await fetchLiveBoard();
    },
    onCompleteRequest: async (task, origin) => {
      if (task.requireProof) {
        setDetailTask(task);
        setDetailOrigin(origin);
        setDetailProofMode(true);
        return;
      }
      if (mode === 'prototype') {
        const nextStatus = task.requirePeerSignoff ? 'pending_signoff' : 'done';
        setTimeout(() => {
          mutatePrototypeTask(task.id, (t) => ({
            ...t,
            status: nextStatus,
            completedAt: nextStatus === 'done' ? new Date().toISOString() : null,
            activeSession: null,
          }));
        }, 420);
        return;
      }
      try {
        await completeTask(task, origin);
        await fetchLiveBoard();
      } catch { /* The completion surface reports the failure. */ }
    },
    onOpenReschedule: (task, origin) => {
      setRescheduleTask(task);
      setRescheduleOrigin(origin);
    },
    onNudge: async (task, customMsg) => {
      setNudgedUserId(task.assigneeId);
      setTimeout(() => setNudgedUserId(null), 850);
      if (mode === 'prototype') {
        pushToast({
          type: 'nudge_sent',
          title: 'Nudge sent',
          subtitle: customMsg ? `${task.title} — ${customMsg}` : task.title,
        });
        return;
      }
      await apiFetch('/api/nudges', {
        method: 'POST',
        body: JSON.stringify({ taskId: task.id, message: customMsg }),
      });
      pushToast({
        type: 'nudge_sent',
        title: 'Nudge delivered',
        subtitle: customMsg ? `${task.title} — ${customMsg}` : task.title,
      });
    },
    onSignOff: async (task, decision) => {
      if (mode === 'prototype') {
        mutatePrototypeTask(task.id, (t) => ({
          ...t,
          status: decision === 'approve' ? 'done' : 'committed_today',
          completedAt: decision === 'approve' ? new Date().toISOString() : null,
        }));
        return;
      }
      await apiFetch(`/api/tasks/${task.id}/sign-off`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      await fetchLiveBoard();
    },
  };

  const onlineCount = useMemo(
    () => board.columns.filter((c) => c.member.availabilityStatus !== 'away').length,
    [board]
  );
  const myCommittedActiveCount = myColumn
    ? myColumn.overdue.length + myColumn.inProgress.length + myColumn.committedToday.length
    : 0;
  const allSlotsCommitted = Boolean(myColumn) && myCommittedActiveCount >= board.dailyCommitCap;

  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditingText || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'n' || e.key === 'c') && !createOpen) {
        e.preventDefault();
        setCreateOrigin(null);
        setCreateDefaultAssignee(currentUserId);
        setCreateOpen(true);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [createOpen, currentUserId]);

  useEffect(() => {
    return registerBoardHandlers({
      onNewTask: () => {
        setCreateOrigin(null);
        setCreateOpen(true);
      },
      onQuickCreateParsed: async (parsed) => {
        const assigneeId = parsed.assigneeId ?? currentUserId;
        if (mode === 'prototype') {
          const newTask: TaskItem = {
            id: `t-${Date.now()}`,
            title: parsed.title,
            description: null,
            category: 'general',
            creatorId: currentUserId,
            assigneeId,
            status: 'committed_today',
            isPriority: false,
            prioritySetAt: null,
            committedDate: new Date().toISOString().slice(0, 10),
            dueAt: parsed.dueAtIso,
            expectedMinutes: parsed.expectedMinutes,
            actualSeconds: 0,
            focusedSeconds: 0,
            distractedSeconds: 0,
            idleSeconds: 0,
            slipCount: 0,
            requireProof: false,
            requirePeerSignoff: false,
            needsContinueProgress: false,
            proofNote: null,
            proofUrl: null,
            proofFileId: null,
            signedOffBy: null,
            signedOffAt: null,
            completedAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          setBoard((prev) => ({
            ...prev,
            columns: prev.columns.map((c) =>
              c.member.id === assigneeId
                ? { ...c, committedToday: [newTask, ...c.committedToday] }
                : c
            ),
          }));
          if (assigneeId !== currentUserId) triggerAssignmentArc(assigneeId);
          return;
        }
        await apiFetch('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: parsed.title,
            dueAt: parsed.dueAtIso,
            expectedMinutes: parsed.expectedMinutes,
            assigneeId,
            commitToday: true,
          }),
        });
        if (assigneeId !== currentUserId) triggerAssignmentArc(assigneeId);
        await fetchLiveBoard();
      },
      onOpenLockIn: () => {
        setLockInOrigin(null);
        setLockInOpen(true);
      },
      onOpenTask: (t) =>
        void handlersRef.current.onOpenDetail(t, { left: 260, top: 180, width: 320, height: 60 }),
      onToggleFocusIsland: () => setIslandOpen((v) => !v),
      onOpenFocusTogether: () => {
        setFocusTogetherOrigin(null);
        setFocusTogetherOpen(true);
      },
      onDeclareBlockerOnTask: (t) => {
        setBlockerTask(t);
        setBlockerOrigin(null);
      },
    });
  }, [mode, currentUserId, registerBoardHandlers, fetchLiveBoard, setBoard]);

  return (
    <>
      <LoadingBoundary
        isLoading={mode === 'live' && domainStates.board.status === 'loading'}
        hasData={mode === 'prototype' || domainStates.board.hasLoadedOnce}
        error={mode === 'live' ? domainStates.board.error : null}
        onRetry={() => void fetchLiveBoard({ force: true })}
        skeleton={({ paused }) => (
          <TodaySkeleton
            paused={paused}
            serverClockOffsetMs={serverClockOffsetMs}
          />
        )}
      >
      {/* Editorial Page Heading */}
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        {embedded ? (
          <p className="text-[13.5px] font-medium text-[var(--text-secondary)]">
            {dateLabel} · {onlineCount} online
          </p>
        ) : (
          <div>
            <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.03em] text-[var(--text-primary)] sm:text-[38px]">
              Today
            </h1>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              {dateLabel} · {onlineCount} online
            </p>
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <ElasticButton
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setFocusTogetherOrigin({
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
                borderRadius: 12,
              });
              setFocusTogetherOpen(true);
            }}
            aria-label="Focus Together"
            className="glass-interactive glass-interactive-hover inline-flex h-10 items-center gap-2 rounded-[12px] px-3.5 text-[13.5px] font-medium text-[var(--text-primary)]"
          >
            <Users className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Focus Together</span>
          </ElasticButton>

          {allSlotsCommitted ? (
            <ElasticButton
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setLockInOrigin({
                  left: r.left,
                  top: r.top,
                  width: r.width,
                  height: r.height,
                  borderRadius: 12,
                });
                setLockInOpen(true);
              }}
              className="glass-interactive inline-flex h-10 items-center gap-2 rounded-[12px] px-3.5 text-[13px] font-medium text-[var(--status-completed)]"
            >
              <Lock className="h-3.5 w-3.5" />
              <span className="tabular-nums">
                {myCommittedActiveCount}/{board.dailyCommitCap} committed
              </span>
            </ElasticButton>
          ) : (
            <ElasticButton
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setLockInOrigin({
                  left: r.left,
                  top: r.top,
                  width: r.width,
                  height: r.height,
                  borderRadius: 12,
                });
                setLockInOpen(true);
              }}
              className="glass-interactive glass-interactive-hover inline-flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-medium text-[var(--text-primary)]"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Daily Lock-In</span>
            </ElasticButton>
          )}

          <ElasticButton
            type="button"
            rippleColor="rgba(255,255,255,0.45)"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setCreateOrigin({
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
                borderRadius: 12,
                pointerX: e.clientX,
                pointerY: e.clientY,
              });
              setCreateDefaultAssignee(currentUserId);
              setCreateOpen(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)]"
          >
            <Plus className="h-4 w-4" />
            <span>New task</span>
          </ElasticButton>
        </div>
      </div>

      {allThreeComplete && (
        <div className="mb-6">
          <TeamPanoramaBanner
            themes={[
              (board.columns[0]?.member.landscapeTheme ?? 'sage_hills') as LandscapeTheme,
              (board.columns[1]?.member.landscapeTheme ?? 'apricot_mountains') as LandscapeTheme,
              (board.columns[2]?.member.landscapeTheme ?? 'lavender_valleys') as LandscapeTheme,
            ]}
          />
        </div>
      )}

      {/* Desktop: Stable 3 Equal Columns */}
      <div className="hidden grid-cols-3 gap-6 lg:grid">
        {board.columns.map((col) => (
          <TeammateColumn
            key={col.member.id}
            data={col}
            currentUserId={currentUserId}
            dailyCommitCap={board.dailyCommitCap}
            serverClockOffsetMs={serverClockOffsetMs}
            nudgedPulse={nudgedUserId === col.member.id}
            receivedPulse={receivedUserId === col.member.id}
            handlers={handlers}
            onAddTaskForMember={(memberId, origin) => {
              setCreateDefaultAssignee(memberId);
              setCreateOrigin(origin);
              setCreateOpen(true);
            }}
          />
        ))}
      </div>

      {/* Mobile: Overview Strip + Depth-Aware Teammate Carousel */}
      <div className="space-y-4 lg:hidden">
        <div className="grid grid-cols-3 gap-2">
          {board.columns.map((col, idx) => {
            const active = idx === mobileColumnIdx;
            return (
              <button
                key={col.member.id}
                type="button"
                onClick={() => {
                  columnScrollRefs.current[board.columns[mobileColumnIdx]?.member.id] =
                    window.scrollY;
                  setMobileColumnIdx(idx);
                  requestAnimationFrame(() => {
                    window.scrollTo({ top: columnScrollRefs.current[col.member.id] ?? 0 });
                  });
                }}
                className="rounded-[var(--radius-control)] border px-3 py-2 text-left transition-colors"
                style={{
                  backgroundColor: active
                    ? 'var(--surface-primary)'
                    : 'var(--surface-secondary)',
                  borderColor: active ? 'var(--border-hover)' : 'var(--border-subtle)',
                }}
              >
                <p className="truncate text-[13px] font-semibold">{col.member.name}</p>
                <p className="tabular-nums text-[11px] text-[var(--text-secondary)]">
                  {col.overdue.length > 0
                    ? `${col.overdue.length} late`
                    : col.inProgress.length > 0
                      ? 'Focusing'
                      : `${col.committedToday.length} due`}
                </p>
              </button>
            );
          })}
        </div>

        <DepthCarousel
          items={board.columns}
          activeIndex={mobileColumnIdx}
          onChangeIndex={setMobileColumnIdx}
          getKey={(c) => c.member.id}
          ariaLabel="Teammate accountability columns"
          renderItem={(col) => (
            <TeammateColumn
              data={col}
              currentUserId={currentUserId}
              dailyCommitCap={board.dailyCommitCap}
              serverClockOffsetMs={serverClockOffsetMs}
              nudgedPulse={nudgedUserId === col.member.id}
              receivedPulse={receivedUserId === col.member.id}
              handlers={handlers}
            />
          )}
        />
      </div>
      </LoadingBoundary>

      {/* Origin-Aware Task Detail / Proof Drawer */}
      <TaskDetailDrawer
        open={Boolean(detailTask)}
        originRect={detailOrigin}
        task={detailTask}
        members={members}
        currentUserId={currentUserId}
        focusMetrics={detailFocusMetrics}
        reschedules={detailReschedules}
        reschedulesLoading={detailReschedulesLoading}
        reschedulesError={detailReschedulesError}
        onRetryReschedules={
          detailTask && syncStatus === 'live'
            ? async () => {
                setDetailReschedulesLoading(true);
                setDetailReschedulesError(null);
                try {
                  const res = await apiFetch<{ reschedules: RescheduleDTO[] }>(
                    `/api/tasks/${detailTask.id}`
                  );
                  setDetailReschedules(res.reschedules);
                } catch (err) {
                  setDetailReschedulesError(
                    err instanceof Error ? err.message : 'Unable to load task history.'
                  );
                } finally {
                  setDetailReschedulesLoading(false);
                }
              }
            : undefined
        }
        serverClockOffsetMs={serverClockOffsetMs}
        initialProofMode={detailProofMode}
        onClose={() => setDetailTask(null)}
        onStartOrContinue={handlers.onStartOrContinue}
        onPause={handlers.onPause}
        onTogglePriority={handlers.onTogglePriority}
        onOpenReschedule={handlers.onOpenReschedule}
        onDeclareBlocker={(task, origin) => {
          setBlockerTask(task);
          setBlockerOrigin(origin);
        }}
        onSignOff={async (task, decision) => {
          await handlers.onSignOff?.(task, decision);
          setDetailTask(null);
        }}
        onNudge={handlers.onNudge}
        onCompleteSubmit={async (task, proof, origin) => {
          if (mode === 'prototype') {
            const nextStatus = task.requirePeerSignoff ? 'pending_signoff' : 'done';
            mutatePrototypeTask(task.id, (t) => ({
              ...t,
              status: nextStatus,
              proofNote: proof.proofNote ?? null,
              proofUrl: proof.proofUrl ?? null,
              completedAt: nextStatus === 'done' ? new Date().toISOString() : null,
              activeSession: null,
            }));
            return;
          }
          let proofFileId: string | undefined;
          if (proof.file) {
            const fd = new FormData();
            fd.append('file', proof.file);
            const up = await apiFetch<{ file: { id: string } }>(`/api/tasks/${task.id}/proof-upload`, {
              method: 'POST',
              body: fd,
            });
            proofFileId = up.file.id;
          }
          await completeTask(task, origin, { proofNote: proof.proofNote, proofUrl: proof.proofUrl, proofFileId });
          await fetchLiveBoard();
        }}
      />

      {/* Origin-Aware Request More Time Sheet */}
      <RequestMoreTimeSheet
        open={Boolean(rescheduleTask)}
        originRect={rescheduleOrigin}
        task={rescheduleTask}
        onClose={() => setRescheduleTask(null)}
        onSubmit={async (taskId, newDueIso, reason) => {
          if (mode === 'prototype') {
            mutatePrototypeTask(taskId, (t) =>
              t.slipCount === 0
                ? { ...t, dueAt: newDueIso, slipCount: 1 }
                : {
                    ...t,
                    pendingReschedule: {
                      id: `r-${Date.now()}`,
                      taskId,
                      requestedBy: currentUserId,
                      oldDueAt: t.dueAt,
                      newDueAt: newDueIso,
                      reason,
                      slipNumber: t.slipCount + 1,
                      approvalStatus: 'pending_peer',
                      reviewedBy: null,
                      reviewComment: null,
                      reviewedAt: null,
                      createdAt: new Date().toISOString(),
                    },
                  }
            );
            pushToast({
              type: 'reschedule',
              title: 'Reschedule submitted',
              subtitle: reason,
            });
            return;
          }
          await apiFetch(`/api/tasks/${taskId}/reschedule`, {
            method: 'POST',
            body: JSON.stringify({ newDueAt: newDueIso, reason }),
          });
          await fetchLiveBoard();
        }}
      />

      {/* Daily Lock-In Modal */}
      <DailyLockInModal
        open={lockInOpen}
        originRect={lockInOrigin}
        candidates={
          mode === 'prototype'
            ? (myColumn?.committedToday ?? []).map((t, i) => ({
                ...t,
                id: `cand-${i}`,
                title: `Backlog candidate: ${t.title}`,
              }))
            : backlogTasks
        }
        currentCommittedTasks={
          myColumn
            ? [
                ...myColumn.overdue,
                ...myColumn.inProgress,
                ...myColumn.committedToday,
              ]
            : []
        }
        alreadyCommittedCount={
          myColumn
            ? myColumn.overdue.length + myColumn.inProgress.length + myColumn.committedToday.length
            : 0
        }
        dailyCap={board.dailyCommitCap}
        onClose={() => setLockInOpen(false)}
        onLockIn={async (taskIds, acceptedOverload) => {
          if (mode === 'prototype') {
            pushToast({
              type: 'lock_in',
              title: `Locked in ${taskIds.length} commitments for today`,
              subtitle: acceptedOverload ? 'Overload risk acknowledged' : undefined,
            });
            return;
          }
          await apiFetch('/api/tasks/lock-in', {
            method: 'POST',
            body: JSON.stringify({ taskIds }),
          });
          await fetchLiveBoard();
        }}
      />

      {/* Declare Blocker Sheet */}
      <DeclareBlockerSheet
        open={Boolean(blockerTask)}
        originRect={blockerOrigin}
        task={blockerTask}
        members={members}
        currentUserId={currentUserId}
        onClose={() => setBlockerTask(null)}
        onSubmit={async (payload) => {
          if (mode === 'prototype') {
            mutatePrototypeTask(payload.taskId, (t) => ({
              ...t,
              activeBlockers: [
                ...(t.activeBlockers ?? []),
                {
                  id: `blk-${Date.now()}`,
                  category: payload.category,
                  reason: payload.reason,
                  status: 'open',
                  requiredAction: payload.requiredAction,
                  responsibleUserId: payload.responsibleUserId,
                },
              ],
            }));
            pushToast({
              type: 'blocker',
              title: 'Blocker declared',
              subtitle: payload.reason,
            });
            return;
          }
          await apiFetch('/api/blockers', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          await fetchLiveBoard();
        }}
      />

      {/* Focus Together Shared Session Modal */}
      <FocusTogetherModal
        open={focusTogetherOpen}
        originRect={focusTogetherOrigin}
        members={members}
        myTasks={
          myColumn
            ? [...myColumn.overdue, ...myColumn.committedToday, ...myColumn.inProgress]
            : []
        }
        currentUserId={currentUserId}
        connectionMode={connectionMode}
        activeSession={
          (activeSharedSession && sharedFocusSessions.find((s) => s.id === activeSharedSession.id)) ??
          sharedFocusSessions.find((s) => ['waiting','ready','countdown','active'].includes(s.status) && s.participants.some((p) => p.userId === currentUserId && ['invited','accepted'].includes(p.inviteStatus))) ??
          null
        }
        onClose={() => setFocusTogetherOpen(false)}
        onCreate={async (payload) => {
          if (mode === 'prototype') {
            const demoSession: SharedFocusSessionDTO = {
              id: `ft-${Date.now()}`,
              hostUserId: currentUserId,
              title: payload.objective || 'Focus Together',
              isCustomObjective: payload.isCustomObjective,
              objective: payload.objective,
              message: payload.message,
              meetingUrl: payload.meetingUrl,
              durationMinutes: payload.durationMinutes,
              status: 'waiting',
              responseSummary: 'awaiting_responses',
              startedAt: null,
              endedAt: null,
              participants: [
                {
                  id: 'p1',
                  userId: currentUserId,
                  name: myColumn.member.name,
                  taskId: payload.hostTaskId,
                  customObjective: payload.isCustomObjective ? payload.objective : null,
                  inviteStatus: 'accepted',
                  activeSeconds: 0,
                },
                ...payload.invitedUserIds.map((uid) => ({
                  id: `p-${uid}`,
                  userId: uid,
                  name: members.find((m) => m.id === uid)?.name || 'Teammate',
                  taskId: null,
                  inviteStatus: 'invited' as const,
                  activeSeconds: 0,
                })),
              ],
            };
            setActiveSharedSession(demoSession);
            setSharedFocusSessions((prev) => [demoSession, ...prev]);
            return demoSession;
          }
          const res = await apiFetch<{ session: SharedFocusSessionDTO }>('/api/focus-together', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          setActiveSharedSession(res.session);
          setSharedFocusSessions((prev) => [res.session, ...prev.filter((x) => x.id !== res.session.id)]);
          return res.session;
        }}
        onRespond={async (sid, decision, taskId, customObjective) => {
          if (mode === 'live') {
            const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
              `/api/focus-together/${sid}/respond`,
              { method: 'POST', body: JSON.stringify({ decision, taskId, customObjective }) }
            );
            setActiveSharedSession(res.session);
            setSharedFocusSessions((prev) => prev.map((x) => (x.id === res.session.id ? res.session : x)));
          }
        }}
        onCancel={async (sid) => {
          if (mode === 'live') {
            const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
              `/api/focus-together/${sid}/cancel`,
              { method: 'POST' }
            );
            setActiveSharedSession(res.session);
            setSharedFocusSessions((prev) => prev.map((x) => (x.id === res.session.id ? res.session : x)));
          } else {
            setActiveSharedSession(null);
          }
        }}
        onLeave={async (sid) => {
          if (mode === 'live') {
            const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
              `/api/focus-together/${sid}/leave`,
              { method: 'POST' }
            );
            setSharedFocusSessions((prev) => prev.map((x) => (x.id === res.session.id ? res.session : x)));
          }
          setActiveSharedSession(null);
          setFocusTogetherOpen(false);
        }}
        onComplete={async (sid) => {
          if (mode === 'live') {
            const res = await apiFetch<{ session: SharedFocusSessionDTO }>(
              `/api/focus-together/${sid}/complete`,
              { method: 'POST' }
            );
            setActiveSharedSession(res.session);
            setSharedFocusSessions((prev) => prev.map((x) => (x.id === res.session.id ? res.session : x)));
          } else if (activeSharedSession) {
            setActiveSharedSession({
              ...activeSharedSession,
              status: 'completed',
              summaryJson: { totalDurationSeconds: 1500, participantCount: 2 },
            });
          }
        }}
      />

      {/* In-App Floating Live Focus Island */}
      <LiveFocusIslandPreview
        open={islandOpen}
        board={board}
        currentUserId={currentUserId}
        serverClockOffsetMs={serverClockOffsetMs}
        onStartTask={handlers.onStartOrContinue}
        onPauseTask={handlers.onPause}
        onCompleteTask={(t) =>
          void handlers.onCompleteRequest(t, { left: 200, top: 200, width: 280, height: 80 })
        }
        onOpenReschedule={(t) =>
          handlers.onOpenReschedule(t, { left: 200, top: 200, width: 280, height: 80 })
        }
        onDeclareBlocker={(t) => {
          setBlockerTask(t);
          setBlockerOrigin(null);
        }}
        onNudgeTeammate={(t) => void handlers.onNudge(t)}
        onClose={() => setIslandOpen(false)}
      />

      {/* Curved Assignment Transfer Trajectory */}
      <CurvedFlightTransition flight={assignmentArc} />

      {/* Create Task Composer */}
      <CreateTaskModal
        open={createOpen}
        originRect={createOrigin}
        members={members}
        defaultAssigneeId={createDefaultAssignee}
        board={board}
        reports={reports}
        onClose={() => setCreateOpen(false)}
        onCreate={async (payload) => {
          const assigneeMember = members.find((m) => m.id === payload.assigneeId);
          const composerOrigin: OriginRect = {
            left: window.innerWidth / 2 - 40,
            top: window.innerHeight / 2 - 40,
            width: 80,
            height: 80,
          };

          if (mode === 'prototype') {
            const newTask: TaskItem = {
              id: `t-${Date.now()}`,
              title: payload.title,
              description: payload.description ?? null,
              category: payload.category,
              categoryId: payload.categoryId ?? payload.category,
              subcategoryId: payload.subcategoryId ?? null,
              subcategoryName: payload.subcategoryName ?? null,
              creatorId: currentUserId,
              assigneeId: payload.assigneeId,
              status: payload.commitToday ? 'committed_today' : 'backlog',
              isPriority: Boolean(payload.isPriority),
              priorityLevel: payload.priorityLevel,
              prioritySetAt: payload.isPriority ? new Date().toISOString() : null,
              committedDate: payload.commitToday ? new Date().toISOString().slice(0, 10) : null,
              dueAt: payload.dueAt,
              expectedMinutes: payload.expectedMinutes,
              actualSeconds: 0,
              focusedSeconds: 0,
              distractedSeconds: 0,
              idleSeconds: 0,
              slipCount: 0,
              requireProof: payload.requireProof,
              proofType: payload.proofType,
              requirePeerSignoff: payload.requirePeerSignoff,
              reviewerId: payload.reviewerId ?? null,
              subtasks: payload.subtasks,
              tags: payload.tags,
              acceptanceCriteria: payload.acceptanceCriteria ?? null,
              referenceLinks: payload.referenceLinks,
              scheduledStartAt: payload.scheduledStartAt ?? null,
              reminderMinutesBefore: payload.reminderMinutesBefore ?? null,
              recurrenceRule: payload.recurrenceRule,
              relatedReportId: payload.relatedReportId ?? null,
              templateId: payload.templateId ?? null,
              needsContinueProgress: false,
              proofNote: null,
              proofUrl: null,
              proofFileId: null,
              signedOffBy: null,
              signedOffAt: null,
              completedAt: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };

            if (payload.commitToday) {
              setBoard((prev) => ({
                ...prev,
                columns: prev.columns.map((c) => {
                  if (c.member.id !== payload.assigneeId) return c;
                  const nextCommitted = [newTask, ...c.committedToday].sort(
                    (a, b) => Number(b.isPriority) - Number(a.isPriority)
                  );
                  return { ...c, committedToday: nextCommitted };
                }),
              }));
              triggerAssignmentArc(payload.assigneeId, composerOrigin, payload.title);
            } else {
              setBacklogTasks((prev) => [newTask, ...prev]);
              setUpcomingTasks((prev) => [newTask, ...prev]);
            }

            pushToast({
              type: 'task_created',
              title: payload.commitToday
                ? `Added to ${assigneeMember?.name ?? 'Today'}`
                : 'Saved to Upcoming',
              subtitle: payload.title,
              actorName: assigneeMember?.name,
              taskId: newTask.id,
            });
            return;
          }

          await apiFetch('/api/tasks', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          if (payload.commitToday) {
            triggerAssignmentArc(payload.assigneeId, composerOrigin, payload.title);
          }
          await Promise.all([fetchLiveBoard(), refreshUpcoming()]);
          pushToast({
            type: 'task_created',
            title: payload.commitToday
              ? `Added to ${assigneeMember?.name ?? 'Today'}`
              : 'Saved to Upcoming',
            subtitle: payload.title,
            actorName: assigneeMember?.name,
          });
        }}
      />
    </>
  );
}
