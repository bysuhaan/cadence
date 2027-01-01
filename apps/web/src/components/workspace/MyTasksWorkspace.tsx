'use client';

import { useTaskCompletion } from '@/components/motion/TaskCompletion';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  GripVertical,
  Play,
  Plus,
  Search,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import type { RescheduleDTO, SessionFocusMetricsDTO, TaskItem } from '@/lib/types';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { CreateTaskModal } from '@/components/board/CreateTaskModal';
import { TaskDetailDrawer } from '@/components/board/TaskDetailDrawer';
import { RequestMoreTimeSheet } from '@/components/reschedule/RequestMoreTimeSheet';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';

export type MyTasksTab =
  | 'all'
  | 'today'
  | 'upcoming'
  | 'overdue'
  | 'assigned_by_me'
  | 'awaiting_review'
  | 'completed'
  | 'backlog';

export function MyTasksWorkspace({ initialTab = 'all' }: { initialTab?: MyTasksTab }) {
  const { run: completeTask } = useTaskCompletion();
  const {
    connectionMode,
    currentUserId,
    members,
    reports,
    board,
    categories,
    refreshLiveBoard,
    refreshUpcoming,
    pushToast,
  } = useWorkspace();

  const [tab, setTab] = useState<MyTasksTab>(initialTab);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'order' | 'due' | 'estimate' | 'priority'>('order');
  const [dragId, setDragId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<OriginRect | null>(null);
  const [detailReschedules, setDetailReschedules] = useState<RescheduleDTO[]>([]);
  const [detailFocusMetrics, setDetailFocusMetrics] =
    useState<SessionFocusMetricsDTO | null>(null);
  const [rescheduleTask, setRescheduleTask] = useState<TaskItem | null>(null);
  const [progressTask, setProgressTask] = useState<TaskItem | null>(null);
  const [progressNote, setProgressNote] = useState('');
  const [shareProgress, setShareProgress] = useState(true);

  const loadTasks = useCallback(async () => {
    if (connectionMode !== 'live') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ tasks: TaskItem[] }>('/api/tasks?scope=all');
      setTasks(res.tasks ?? []);
    } finally {
      setLoading(false);
    }
  }, [connectionMode]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const nowMs = Date.now();
  const todayKey = new Date().toISOString().slice(0, 10);

  const filtered = useMemo(() => {
    let list = tasks.filter((t) => {
      if (tab === 'assigned_by_me') {
        return t.creatorId === currentUserId && t.assigneeId !== currentUserId;
      }
      if (tab === 'awaiting_review') {
        return t.status === 'pending_signoff';
      }
      // Personal scoped tabs
      if (t.assigneeId !== currentUserId) return false;
      if (tab === 'today') {
        return (
          t.status === 'in_progress' ||
          t.status === 'committed_today' ||
          t.committedDate === todayKey
        );
      }
      if (tab === 'upcoming') {
        return (
          t.status !== 'done' &&
          t.status !== 'pending_signoff' &&
          new Date(t.dueAt).getTime() >= nowMs
        );
      }
      if (tab === 'overdue') {
        return (
          t.status !== 'done' &&
          t.status !== 'pending_signoff' &&
          new Date(t.dueAt).getTime() < nowMs
        );
      }
      if (tab === 'completed') return t.status === 'done';
      if (tab === 'backlog') return t.status === 'backlog';
      return true;
    });

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.description && t.description.toLowerCase().includes(q))
      );
    }
    if (categoryFilter !== 'all') {
      list = list.filter(
        (t) => (t.categoryId || t.category || 'general') === categoryFilter
      );
    }
    if (priorityFilter !== 'all') {
      list = list.filter((t) =>
        priorityFilter === 'high'
          ? t.isPriority || t.priorityLevel === 'high' || t.priorityLevel === 'urgent'
          : (t.priorityLevel || 'normal') === priorityFilter
      );
    }

    const sorted = [...list];
    if (sortBy === 'due') {
      sorted.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
    } else if (sortBy === 'estimate') {
      sorted.sort((a, b) => b.expectedMinutes - a.expectedMinutes);
    } else if (sortBy === 'priority') {
      sorted.sort((a, b) => Number(b.isPriority) - Number(a.isPriority));
    }
    return sorted;
  }, [tasks, tab, currentUserId, todayKey, nowMs, search, categoryFilter, priorityFilter, sortBy]);

  const handleDropReorder = async (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = filtered.map((t) => t.id);
    const fromIdx = ids.indexOf(dragId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(toIdx, 0, ids.splice(fromIdx, 1)[0]);

    const orderMap = new Map(ids.map((id, i) => [id, i]));
    setTasks((prev) =>
      [...prev].sort((a, b) => (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999))
    );
    setDragId(null);

    await apiFetch('/api/tasks/reorder', {
      method: 'POST',
      body: JSON.stringify({ taskIds: ids }),
    });
  };

  const handleDuplicate = async (taskId: string) => {
    await apiFetch(`/api/tasks/${taskId}/duplicate`, { method: 'POST', body: '{}' });
    await Promise.all([loadTasks(), refreshLiveBoard(), refreshUpcoming()]);
    pushToast({ type: 'task_created', title: 'Task duplicated to backlog' });
  };

  const handleCommitSelected = async () => {
    if (selectedIds.length === 0) return;
    try {
      await apiFetch('/api/tasks/lock-in', {
        method: 'POST',
        body: JSON.stringify({ taskIds: selectedIds }),
      });
      setSelectedIds([]);
      await Promise.all([loadTasks(), refreshLiveBoard(), refreshUpcoming()]);
      pushToast({ type: 'lock_in', title: 'Committed to Today' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Commit blocked',
        subtitle: err instanceof Error ? err.message : 'Daily cap reached.',
      });
    }
  };

  const handleLogProgress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progressTask || !progressNote.trim()) return;
    await apiFetch(`/api/tasks/${progressTask.id}/progress-log`, {
      method: 'POST',
      body: JSON.stringify({ note: progressNote.trim(), shareToTeam: shareProgress }),
    });
    setProgressNote('');
    setProgressTask(null);
    pushToast({ type: 'update', title: 'Progress recorded' });
  };

  const badgeLabel = (t: TaskItem) => {
    if (t.status === 'done') return { text: 'Completed', color: 'var(--status-completed)' };
    if (t.status === 'pending_signoff') return { text: 'Awaiting review', color: 'var(--status-approval)' };
    if (t.status === 'in_progress') return { text: 'Active', color: 'var(--status-progress)' };
    if (t.status === 'committed_today') return { text: 'Committed', color: 'var(--text-primary)' };
    if (t.creatorId !== t.assigneeId) return { text: 'Assigned', color: 'var(--status-approval)' };
    return { text: 'Personal draft', color: 'var(--text-tertiary)' };
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-semibold tracking-[-0.03em]">My Tasks</h1>
          <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
            Personal planning, commitments, upcoming deadlines, and delegated work in one place.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)]"
        >
          <Plus className="h-4 w-4" />
          <span>New task</span>
        </button>
      </header>

      <div className="overflow-x-auto pb-1">
        <AnimatedSegmentedControl
          layoutGroupId="my-tasks-tabs"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setSelectedIds([]);
          }}
          options={[
            { value: 'all', label: 'All' },
            { value: 'today', label: 'Today' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'assigned_by_me', label: 'Assigned by me' },
            { value: 'awaiting_review', label: 'Review' },
            { value: 'backlog', label: 'Backlog' },
            { value: 'completed', label: 'Done' },
          ]}
        />
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-tertiary)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks…"
            className="glass-interactive h-9 w-full rounded-[12px] pl-9 pr-3 text-[13px] outline-none"
          />
        </div>

        <ThemedSelect
          ariaLabel="Category filter"
          size="sm"
          value={categoryFilter}
          onChange={setCategoryFilter}
          className="min-w-[136px]"
          options={[
            { value: 'all', label: 'All categories' },
            ...categories
              .filter((c) => !c.parentId)
              .map((c) => ({ value: c.id, label: c.name })),
          ]}
        />

        <ThemedSelect
          ariaLabel="Priority filter"
          size="sm"
          value={priorityFilter}
          onChange={setPriorityFilter}
          className="min-w-[126px]"
          options={[
            { value: 'all', label: 'All priorities' },
            { value: 'high', label: 'High / Urgent' },
            { value: 'normal', label: 'Normal' },
            { value: 'low', label: 'Low' },
          ]}
        />

        <ThemedSelect
          ariaLabel="Sort tasks"
          size="sm"
          value={sortBy}
          onChange={(v) => setSortBy(v as 'order' | 'due' | 'estimate' | 'priority')}
          className="min-w-[132px]"
          options={[
            { value: 'order', label: 'Custom order' },
            { value: 'due', label: 'Due date' },
            { value: 'priority', label: 'Priority' },
            { value: 'estimate', label: 'Estimate' },
          ]}
        />

        {selectedIds.length > 0 && (
          <button
            type="button"
            onClick={() => void handleCommitSelected()}
            className="h-9 rounded-[12px] bg-[var(--action-primary)] px-3 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
          >
            Commit {selectedIds.length} to Today
          </button>
        )}
      </div>

      {/* Task List Surface */}
      <section className="glass-primary overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-[13.5px] text-[var(--text-tertiary)]">
            Loading your tasks…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-[13.5px] text-[var(--text-tertiary)]">
            No tasks match this view.
          </div>
        ) : (
          <div className="divide-y divide-[var(--hairline)]">
            {filtered.map((t) => {
              const b = badgeLabel(t);
              const isOverdue =
                t.status !== 'done' &&
                t.status !== 'pending_signoff' &&
                new Date(t.dueAt).getTime() < nowMs;
              const checked = selectedIds.includes(t.id);
              const assignee = members.find((m) => m.id === t.assigneeId)?.name;

              return (
                <div
                  key={t.id}
                  draggable
                  onDragStart={() => setDragId(t.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => void handleDropReorder(t.id)}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--glass-interactive-bg)] sm:px-5"
                >
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-[var(--text-tertiary)]" />

                  {t.status === 'backlog' && (
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      aria-label={`Select ${t.title}`}
                      className="h-4 w-4 accent-[var(--action-primary)]"
                    />
                  )}

                  <button
                    type="button"
                    onClick={async (e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setDetailOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                      setDetailTask(t);
                      try {
                        const res = await apiFetch<{
                          reschedules: RescheduleDTO[];
                          focusMetrics?: SessionFocusMetricsDTO;
                        }>(`/api/tasks/${t.id}`);
                        setDetailReschedules(res.reschedules);
                        setDetailFocusMetrics(res.focusMetrics ?? null);
                      } catch {
                        // non-fatal
                      }
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p
                      className={`truncate text-[14.5px] font-medium ${
                        t.status === 'done'
                          ? 'text-[var(--text-tertiary)] line-through'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {t.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                      <span style={{ color: b.color }}>{b.text}</span>
                      <span style={{ color: isOverdue ? 'var(--status-overdue)' : undefined }}>
                        {new Date(t.dueAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="tabular-nums">{t.expectedMinutes}m</span>
                      {tab === 'assigned_by_me' && assignee && <span>→ {assignee}</span>}
                      {t.slipCount > 0 && (
                        <span className="text-[var(--status-overdue)]">
                          Delayed {t.slipCount}×
                        </span>
                      )}
                    </p>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {t.status !== 'done' && (
                      <button
                        type="button"
                        onClick={() => setProgressTask(t)}
                        className="h-8 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Log note
                      </button>
                    )}
                    <button
                      type="button"
                      title="Duplicate task"
                      onClick={() => void handleDuplicate(t.id)}
                      className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    {t.status !== 'done' && t.assigneeId === currentUserId && (
                      <button
                        type="button"
                        title="Start task"
                        onClick={async () => {
                          await apiFetch(`/api/tasks/${t.id}/${t.needsContinueProgress ? 'continue' : 'start'}`, {
                            method: 'POST',
                            body: '{}',
                          });
                          await Promise.all([loadTasks(), refreshLiveBoard()]);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[var(--action-primary)] text-[var(--action-primary-fg)]"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {t.status === 'done' && (
                      <Check className="h-4 w-4 text-[var(--status-completed)]" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <CreateTaskModal
        open={createOpen}
        originRect={null}
        members={members}
        defaultAssigneeId={currentUserId}
        board={board}
        reports={reports}
        onClose={() => setCreateOpen(false)}
        onCreate={async (payload) => {
          await apiFetch('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
          await Promise.all([loadTasks(), refreshLiveBoard(), refreshUpcoming()]);
          setCreateOpen(false);
          pushToast({ type: 'task_created', title: 'Task added', subtitle: payload.title });
        }}
      />

      <OriginAwareDrawer
        open={Boolean(progressTask)}
        onClose={() => setProgressTask(null)}
        originRect={null}
        title="Record progress"
        subtitle={progressTask?.title}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleLogProgress} className="space-y-3.5">
          <textarea
            rows={3}
            value={progressNote}
            onChange={(e) => setProgressNote(e.target.value)}
            placeholder="What did you complete or uncover without closing the task?"
            className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13.5px] outline-none"
          />
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={shareProgress}
              onChange={(e) => setShareProgress(e.target.checked)}
              className="h-4 w-4 accent-[var(--action-primary)]"
            />
            <span>Also share in Team Updates</span>
          </label>
          <button
            type="submit"
            disabled={!progressNote.trim()}
            className="h-10 w-full rounded-[12px] bg-[var(--action-primary)] text-[13.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
          >
            Save progress note
          </button>
        </form>
      </OriginAwareDrawer>

      <TaskDetailDrawer
        open={Boolean(detailTask)}
        task={detailTask}
        originRect={detailOrigin}
        currentUserId={currentUserId}
        members={members}
        reschedules={detailReschedules}
        focusMetrics={detailFocusMetrics}
        onClose={() => setDetailTask(null)}
        onStartOrContinue={async (task) => {
          await apiFetch(`/api/tasks/${task.id}/${task.needsContinueProgress ? 'continue' : 'start'}`, {
            method: 'POST',
            body: '{}',
          });
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
        onPause={async (task) => {
          await apiFetch(`/api/tasks/${task.id}/pause`, { method: 'POST', body: '{}' });
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
        onTogglePriority={async (task) => {
          await apiFetch(`/api/tasks/${task.id}/priority`, {
            method: 'PATCH',
            body: JSON.stringify({ isPriority: !task.isPriority }),
          });
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
        onOpenReschedule={(task) => {
          setDetailTask(null);
          setRescheduleTask(task);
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
            const up = await apiFetch<{ file: { id: string } }>(`/api/tasks/${task.id}/proof-upload`, {
              method: 'POST',
              body: fd,
            });
            proofFileId = up.file.id;
          }
          await completeTask(task, origin, { proofNote: proof.proofNote, proofUrl: proof.proofUrl, proofFileId: proofFileId ?? proof.proofFileIds?.[0], proofFileIds: proof.proofFileIds });
          setDetailTask(null);
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
        onSignOff={async (task, decision) => {
          await apiFetch(`/api/tasks/${task.id}/sign-off`, {
            method: 'POST',
            body: JSON.stringify({ decision }),
          });
          setDetailTask(null);
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
      />

      <RequestMoreTimeSheet
        open={Boolean(rescheduleTask)}
        task={rescheduleTask}
        originRect={null}
        onClose={() => setRescheduleTask(null)}
        onSubmit={async (taskId, newDueAt, reason) => {
          await apiFetch(`/api/tasks/${taskId}/reschedule`, {
            method: 'POST',
            body: JSON.stringify({ newDueAt, reason }),
          });
          setRescheduleTask(null);
          await Promise.all([loadTasks(), refreshLiveBoard()]);
        }}
      />
    </div>
  );
}
