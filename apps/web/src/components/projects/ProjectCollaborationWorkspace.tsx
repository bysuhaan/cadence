'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  FolderKanban,
  Link2,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiErrorMessage, apiFetch } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { OriginAwareDrawer, type OriginRect } from '@/components/motion/OriginAwareDrawer';
import type { ProjectDTO, ProjectMemberDTO } from './types';

type ProjectFilter = 'all' | 'active' | 'needs_people' | 'completed';

const STATUS_BADGE: Record<
  ProjectMemberDTO['status'],
  { label: string; bg: string; color: string }
> = {
  completed: {
    label: 'Done',
    bg: 'var(--status-completed-soft)',
    color: 'var(--status-completed)',
  },
  joined: {
    label: 'Joined',
    bg: 'var(--status-progress-soft)',
    color: 'var(--status-progress)',
  },
  invited: {
    label: 'Invited',
    bg: 'var(--status-approval-soft)',
    color: 'var(--status-approval)',
  },
  declined: {
    label: 'Declined',
    bg: 'var(--status-overdue-soft)',
    color: 'var(--status-overdue)',
  },
};

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ProjectCollaborationWorkspace() {
  const { currentUserId, members, board, pushToast, connectionMode } = useWorkspace();

  const [projects, setProjects] = useState<ProjectDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Create modal / drawer state
  const [createOpen, setCreateOpen] = useState(false);
  const [createOrigin, setCreateOrigin] = useState<OriginRect | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newCategory, setNewCategory] = useState('general');
  const [newRequiredPeople, setNewRequiredPeople] = useState<1 | 2 | 3>(3);
  const [newDueDate, setNewDueDate] = useState('');
  const [newInvites, setNewInvites] = useState<string[]>([]);

  // Detail drawer state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<OriginRect | null>(null);
  const [checkInNote, setCheckInNote] = useState('');
  const [linkTaskId, setLinkTaskId] = useState('');

  const availableBoardTasks = useMemo(() => {
    const all = board.columns.flatMap((c) => [
      ...c.overdue,
      ...c.inProgress,
      ...c.committedToday,
      ...c.pendingSignoff,
      ...c.doneToday,
    ]);
    const unique = new Map(all.map((t) => [t.id, t]));
    return Array.from(unique.values());
  }, [board]);

  const loadProjects = useCallback(async () => {
    if (connectionMode === 'demo' || connectionMode === 'unauthenticated') {
      setLoading(false);
      return;
    }
    try {
      const res = await apiFetch<{ projects: ProjectDTO[] }>('/api/projects?status=all');
      setProjects(res.projects);
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [connectionMode]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedId) ?? null,
    [projects, selectedId]
  );

  const otherMembers = useMemo(
    () => members.filter((m) => m.id !== currentUserId),
    [members, currentUserId]
  );

  useEffect(() => {
    if (createOpen) {
      // Pre-select teammates based on requiredPeople (e.g. 3/3 selects all teammates)
      const needed = Math.max(0, newRequiredPeople - 1);
      setNewInvites(otherMembers.slice(0, needed).map((m) => m.id));
    }
  }, [createOpen, newRequiredPeople, otherMembers]);

  const stats = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active').length;
    const pendingInvite = projects.filter(
      (p) =>
        p.status === 'active' &&
        p.members.some((m) => m.userId === currentUserId && m.status === 'invited')
    ).length;
    const fullThree = projects.filter(
      (p) =>
        p.status === 'active' &&
        p.requiredPeople === 3 &&
        p.collaboration.isFullyStaffed
    ).length;
    const completed = projects.filter((p) => p.status === 'completed').length;
    return { active, pendingInvite, fullThree, completed };
  }, [projects, currentUserId]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (filter === 'active') return p.status === 'active';
      if (filter === 'needs_people') {
        return p.status === 'active' && !p.collaboration.isFullyStaffed;
      }
      if (filter === 'completed') return p.status === 'completed';
      return p.status !== 'archived';
    });
  }, [projects, filter]);

  function upsertProject(updated: ProjectDTO) {
    setProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setBusyKey('create');
    try {
      const dueAt = newDueDate ? new Date(`${newDueDate}T23:59:59`).toISOString() : null;
      const res = await apiFetch<{ project: ProjectDTO }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDescription.trim() || null,
          category: newCategory.trim() || 'general',
          requiredPeople: newRequiredPeople,
          dueAt,
          invitedUserIds: newInvites,
        }),
      });
      upsertProject(res.project);
      setCreateOpen(false);
      setNewTitle('');
      setNewDescription('');
      setNewDueDate('');
      setNewRequiredPeople(3);
      pushToast({
        type: 'project_created',
        title: 'Project created',
        subtitle: `${res.project.title} · Requires ${res.project.requiredPeople} people`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRespond(projectId: string, decision: 'join' | 'decline') {
    setBusyKey(`${projectId}:${decision}`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(`/api/projects/${projectId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      upsertProject(res.project);
      pushToast({
        type: 'project_updated',
        title: decision === 'join' ? 'Joined project' : 'Declined invite',
        subtitle: `${res.project.title} · ${res.project.collaboration.staffingRatioLabel} joined`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleMemberDone(projectId: string, completed: boolean) {
    setBusyKey(`${projectId}:complete`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(
        `/api/projects/${projectId}/complete-member`,
        {
          method: 'POST',
          body: JSON.stringify({ completed }),
        }
      );
      upsertProject(res.project);
      pushToast({
        type: 'project_updated',
        title:
          res.project.status === 'completed'
            ? 'Project completed!'
            : completed
              ? 'Marked your part done'
              : 'Reopened your part',
        subtitle: `${res.project.collaboration.completionRatioLabel} collaborators completed`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleInvite(projectId: string, userId: string) {
    setBusyKey(`${projectId}:invite:${userId}`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(`/api/projects/${projectId}/invite`, {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      upsertProject(res.project);
      pushToast({ type: 'project_updated', title: 'Teammate invited' });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateRequiredPeople(projectId: string, requiredPeople: 1 | 2 | 3) {
    setBusyKey(`${projectId}:req`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(`/api/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ requiredPeople }),
      });
      upsertProject(res.project);
      pushToast({
        type: 'project_updated',
        title: `Updated requirement to ${requiredPeople}/3 people`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleLinkTask(projectId: string) {
    if (!linkTaskId) return;
    setBusyKey(`${projectId}:link`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({ taskId: linkTaskId }),
      });
      upsertProject(res.project);
      setLinkTaskId('');
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUnlinkTask(projectId: string, taskId: string) {
    setBusyKey(`${projectId}:unlink:${taskId}`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(
        `/api/projects/${projectId}/tasks/${taskId}`,
        { method: 'DELETE' }
      );
      upsertProject(res.project);
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePostCheckIn(e: React.FormEvent, projectId: string) {
    e.preventDefault();
    if (!checkInNote.trim()) return;
    setBusyKey(`${projectId}:checkin`);
    try {
      const res = await apiFetch<{ project: ProjectDTO }>(
        `/api/projects/${projectId}/check-ins`,
        {
          method: 'POST',
          body: JSON.stringify({ note: checkInNote.trim() }),
        }
      );
      upsertProject(res.project);
      setCheckInNote('');
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteProject(projectId: string) {
    setBusyKey(`${projectId}:delete`);
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setSelectedId(null);
      pushToast({ type: 'project_updated', title: 'Project deleted' });
    } catch (err) {
      pushToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  }

  function toggleInviteSelection(userId: string) {
    setNewInvites((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  return (
    <div className="space-y-5">
      {/* Top KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="glass-primary p-4">
          <p className="text-[11.5px] font-medium text-[var(--text-tertiary)]">Active projects</p>
          <p className="tabular-nums mt-1 text-[24px] font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            {stats.active}
          </p>
        </div>
        <div className="glass-primary p-4">
          <p className="text-[11.5px] font-medium text-[var(--text-tertiary)]">
            Invites waiting
          </p>
          <p
            className="tabular-nums mt-1 text-[24px] font-semibold tracking-[-0.03em]"
            style={{
              color: stats.pendingInvite > 0 ? 'var(--status-approval)' : 'var(--text-primary)',
            }}
          >
            {stats.pendingInvite}
          </p>
        </div>
        <div className="glass-primary p-4">
          <p className="text-[11.5px] font-medium text-[var(--text-tertiary)]">3/3 fully staffed</p>
          <p className="tabular-nums mt-1 text-[24px] font-semibold tracking-[-0.03em] text-[var(--status-progress)]">
            {stats.fullThree}
          </p>
        </div>
        <div className="glass-primary p-4">
          <p className="text-[11.5px] font-medium text-[var(--text-tertiary)]">Completed</p>
          <p className="tabular-nums mt-1 text-[24px] font-semibold tracking-[-0.03em] text-[var(--status-completed)]">
            {stats.completed}
          </p>
        </div>
      </div>

      {/* Filter Bar + Create Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'needs_people', label: 'Needs people' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className="h-8 rounded-full px-3.5 text-[12.5px] font-medium transition-colors"
                style={{
                  backgroundColor: active
                    ? 'var(--action-primary)'
                    : 'var(--glass-interactive-bg)',
                  color: active ? 'var(--action-primary-fg)' : 'var(--text-secondary)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setCreateOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
            setCreateOpen(true);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] transition-transform active:scale-[0.98]"
        >
          <Plus className="h-4 w-4" />
          <span>New project</span>
        </button>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="glass-primary p-10 text-center text-[13.5px] text-[var(--text-tertiary)]">
          Loading project collaborations…
        </div>
      ) : error ? (
        <div className="glass-primary flex flex-wrap items-center justify-between gap-3 p-6">
          <p className="text-[13.5px] text-[var(--status-overdue)]">{error}</p>
          <button
            type="button"
            onClick={() => void loadProjects()}
            className="glass-interactive h-8 rounded-[10px] px-3 text-[12.5px] font-medium"
          >
            Retry
          </button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="glass-primary flex flex-col items-center justify-center gap-3 p-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
            <FolderKanban className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">
              No projects here yet
            </h3>
            <p className="mt-1 max-w-md text-[13px] text-[var(--text-secondary)]">
              Create a collaborative project and specify how many teammates it requires — for
              example, 3 out of 3 people — so everyone can join, track tasks, and finish together.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredProjects.map((project) => {
            const myMember = project.members.find((m) => m.userId === currentUserId);
            const isOwner = project.creatorId === currentUserId;
            const summary = project.collaboration;
            const dueLabel = formatShortDate(project.dueAt);

            return (
              <div
                key={project.id}
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setDetailOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                  setSelectedId(project.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(project.id);
                  }
                }}
                className="glass-primary group flex cursor-pointer flex-col justify-between gap-4 p-5 text-left transition-all hover:border-[var(--border-strong)]"
              >
                <div className="space-y-3">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                          {project.title}
                        </h3>
                        <span
                          className="inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              project.status === 'completed'
                                ? 'var(--status-completed-soft)'
                                : summary.isFullyStaffed
                                  ? 'var(--status-progress-soft)'
                                  : 'var(--status-approval-soft)',
                            color:
                              project.status === 'completed'
                                ? 'var(--status-completed)'
                                : summary.isFullyStaffed
                                  ? 'var(--status-progress)'
                                  : 'var(--status-approval)',
                          }}
                        >
                          {project.status === 'completed'
                            ? `Completed ${summary.completionRatioLabel}`
                            : summary.isFullyStaffed
                              ? `${summary.staffingRatioLabel} joined`
                              : `Needs ${summary.requiredPeople - summary.joinedCount} more (${summary.staffingRatioLabel})`}
                        </span>
                      </div>
                      {project.description && (
                        <p className="mt-1 line-clamp-2 text-[13px] text-[var(--text-secondary)]">
                          {project.description}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="tabular-nums inline-flex items-center gap-1 rounded-[10px] bg-[var(--surface-secondary)] px-2.5 py-1 text-[12px] font-semibold text-[var(--text-primary)]">
                        <Users className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
                        {summary.completedCount}/{summary.requiredPeople} done
                      </span>
                    </div>
                  </div>

                  {/* Collaboration Quorum Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11.5px] text-[var(--text-tertiary)]">
                      <span>
                        Requires <strong className="text-[var(--text-secondary)]">{summary.requiredPeople} of 3</strong>{' '}
                        people
                      </span>
                      <span className="tabular-nums">
                        {summary.joinedCount} joined · {summary.completedCount} completed
                      </span>
                    </div>
                    <div className="relative h-2 overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                      {/* Staffing bar */}
                      <div
                        className="absolute inset-y-0 left-0 rounded-full opacity-40 transition-all duration-300"
                        style={{
                          width: `${summary.staffingPct}%`,
                          backgroundColor: 'var(--status-progress)',
                        }}
                      />
                      {/* Completion bar */}
                      <div
                        className="absolute inset-y-0 left-0 rounded-full transition-all duration-300"
                        style={{
                          width: `${summary.completionPct}%`,
                          backgroundColor: 'var(--status-completed)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Member Chips */}
                  <div className="flex flex-wrap items-center gap-2">
                    {project.members.map((m) => {
                      const badge = STATUS_BADGE[m.status];
                      return (
                        <div
                          key={m.userId}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] py-0.5 pr-2.5 pl-1 text-[12px]"
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[10px] font-semibold text-[var(--text-primary)]">
                            {m.avatarInitials}
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">{m.name}</span>
                          <span
                            className="rounded-full px-1.5 py-0 text-[10px] font-medium"
                            style={{ backgroundColor: badge.bg, color: badge.color }}
                          >
                            {badge.label}
                          </span>
                        </div>
                      );
                    })}
                    {isOwner && (
                      <span className="text-[11px] text-[var(--text-tertiary)]">Owner</span>
                    )}
                  </div>
                </div>

                {/* Footer Meta + Quick Inline Actions */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-3 text-[11.5px] text-[var(--text-tertiary)]">
                    <span className="inline-flex items-center gap-1">
                      <Link2 className="h-3.5 w-3.5" />
                      {project.linkedTasks.length} tasks
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5" />
                      {project.checkIns.length} check-ins
                    </span>
                    {dueLabel && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        Due {dueLabel}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {(!myMember || myMember.status === 'invited' || myMember.status === 'declined') &&
                      project.status === 'active' && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleRespond(project.id, 'join')}
                            className="inline-flex h-7 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-2.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Join
                          </button>
                          {myMember?.status === 'invited' && (
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleRespond(project.id, 'decline')}
                              className="glass-interactive inline-flex h-7 items-center gap-1 rounded-[9px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)]"
                            >
                              Decline
                            </button>
                          )}
                        </>
                      )}

                    {myMember?.status === 'joined' && (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleToggleMemberDone(project.id, true)}
                        className="inline-flex h-7 items-center gap-1 rounded-[9px] bg-[var(--status-completed)] px-2.5 text-[12px] font-medium text-white"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark my part done
                      </button>
                    )}

                    {myMember?.status === 'completed' && (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleToggleMemberDone(project.id, false)}
                        className="glass-interactive inline-flex h-7 items-center gap-1 rounded-[9px] px-2.5 text-[12px] font-medium text-[var(--status-completed)]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Done · Undo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Project Drawer */}
      <OriginAwareDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        originRect={createOrigin}
        title="New collaborative project"
        subtitle="Set how many people are required and invite your teammates."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
              Project title
            </label>
            <input
              type="text"
              required
              maxLength={160}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Q1 Launch Campaign"
              className="h-10 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13.5px] outline-none focus:border-[var(--status-progress)]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
              Description (optional)
            </label>
            <textarea
              rows={3}
              maxLength={2000}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="What are you building together and what counts as done?"
              className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13.5px] outline-none focus:border-[var(--status-progress)]"
            />
          </div>

          <div className="space-y-2">
            <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
              Required collaborators
            </label>
            <div className="grid grid-cols-3 gap-2">
              {([1, 2, 3] as const).map((count) => {
                const active = newRequiredPeople === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setNewRequiredPeople(count)}
                    className="flex flex-col items-center justify-center rounded-[12px] border px-3 py-2.5 text-center transition-colors"
                    style={{
                      borderColor: active ? 'var(--action-primary)' : 'var(--border-subtle)',
                      backgroundColor: active
                        ? 'var(--status-progress-soft)'
                        : 'var(--surface-primary)',
                    }}
                  >
                    <span className="tabular-nums text-[15px] font-semibold text-[var(--text-primary)]">
                      {count} / 3
                    </span>
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                      {count === 1 ? 'Solo' : count === 2 ? 'Pair' : 'Full team'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
                Category
              </label>
              <input
                type="text"
                maxLength={64}
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="general"
                className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
                Target date (optional)
              </label>
              <input
                type="date"
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[12.5px] font-medium text-[var(--text-primary)]">
              Invite teammates
            </label>
            <p className="text-[11.5px] text-[var(--text-tertiary)]">
              You are automatically added as owner (1/{newRequiredPeople}).
            </p>
            <div className="space-y-1.5">
              {otherMembers.length === 0 ? (
                <p className="text-[12.5px] text-[var(--text-tertiary)]">
                  No other teammates found yet.
                </p>
              ) : (
                otherMembers.map((m) => {
                  const selected = newInvites.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleInviteSelection(m.id)}
                      className="glass-interactive flex w-full items-center justify-between px-3 py-2 text-left text-[13px]"
                      style={{
                        borderColor: selected ? 'var(--status-progress)' : undefined,
                      }}
                    >
                      <span className="font-medium text-[var(--text-primary)]">{m.name}</span>
                      <span
                        className="inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium"
                        style={{
                          backgroundColor: selected
                            ? 'var(--status-progress-soft)'
                            : 'var(--surface-secondary)',
                          color: selected ? 'var(--status-progress)' : 'var(--text-tertiary)',
                        }}
                      >
                        {selected ? 'Invited' : 'Add'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="glass-interactive h-9 rounded-[10px] px-4 text-[13px] font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyKey === 'create'}
              className="h-9 rounded-[10px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
            >
              {busyKey === 'create' ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </form>
      </OriginAwareDrawer>

      {/* Project Detail Drawer */}
      <OriginAwareDrawer
        open={Boolean(selectedProject)}
        onClose={() => setSelectedId(null)}
        originRect={detailOrigin}
        title={selectedProject?.title ?? 'Project'}
        subtitle={
          selectedProject
            ? `Created by ${selectedProject.creatorName} · Requires ${selectedProject.collaboration.requiredPeople} of 3 people`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {selectedProject && (() => {
          const summary = selectedProject.collaboration;
          const isOwner = selectedProject.creatorId === currentUserId;
          const uninvited = members.filter(
            (m) => !selectedProject.members.some((pm) => pm.userId === m.id)
          );
          const unlinkedTasks = availableBoardTasks.filter(
            (t) => !selectedProject.linkedTasks.some((lt) => lt.id === t.id)
          );
          const myMember = selectedProject.members.find((m) => m.userId === currentUserId);

          return (
            <div className="space-y-6">
              {selectedProject.description && (
                <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
                  {selectedProject.description}
                </p>
              )}

              {/* Quorum Controls */}
              <div className="glass-interactive space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Collaboration quorum: {summary.completedCount}/{summary.requiredPeople} done
                    </p>
                    <p className="text-[12px] text-[var(--text-tertiary)]">
                      {summary.joinedCount}/{summary.requiredPeople} teammates joined. Project
                      completes automatically when {summary.requiredPeople} collaborator
                      {summary.requiredPeople === 1 ? '' : 's'} mark done.
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {([1, 2, 3] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleUpdateRequiredPeople(selectedProject.id, n)}
                        className="tabular-nums h-7 w-8 rounded-[8px] text-[12px] font-semibold transition-colors"
                        style={{
                          backgroundColor:
                            selectedProject.requiredPeople === n
                              ? 'var(--action-primary)'
                              : 'var(--surface-secondary)',
                          color:
                            selectedProject.requiredPeople === n
                              ? 'var(--action-primary-fg)'
                              : 'var(--text-secondary)',
                        }}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Members List */}
                <div className="space-y-1.5 pt-1">
                  {selectedProject.members.map((m) => {
                    const badge = STATUS_BADGE[m.status];
                    return (
                      <div
                        key={m.userId}
                        className="flex items-center justify-between rounded-[10px] bg-[var(--surface-primary)] px-3 py-2"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[11px] font-semibold">
                            {m.avatarInitials}
                          </span>
                          <div>
                            <p className="text-[13px] font-medium text-[var(--text-primary)]">
                              {m.name}
                              {m.role === 'owner' && (
                                <span className="ml-1.5 text-[10.5px] font-normal text-[var(--text-tertiary)]">
                                  Owner
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{ backgroundColor: badge.bg, color: badge.color }}
                        >
                          {badge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Invite Remaining Teammates */}
                {uninvited.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {uninvited.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleInvite(selectedProject.id, u.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <UserPlus className="h-3 w-3" />
                        Invite {u.name}
                      </button>
                    ))}
                  </div>
                )}

                {/* My Action Button */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                  {(!myMember || myMember.status === 'invited' || myMember.status === 'declined') && (
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleRespond(selectedProject.id, 'join')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Join project
                    </button>
                  )}
                  {myMember?.status === 'joined' && (
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleToggleMemberDone(selectedProject.id, true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--status-completed)] px-3 text-[12.5px] font-medium text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark my part done
                    </button>
                  )}
                  {myMember?.status === 'completed' && (
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleToggleMemberDone(selectedProject.id, false)}
                      className="glass-interactive inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-medium text-[var(--status-completed)]"
                    >
                      Completed · Undo
                    </button>
                  )}
                </div>
              </div>

              {/* Linked Tasks */}
              <div className="space-y-2.5">
                <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Linked tasks ({selectedProject.linkedTasks.length})
                </h4>
                {selectedProject.linkedTasks.length > 0 && (
                  <div className="space-y-1.5">
                    {selectedProject.linkedTasks.map((t) => (
                      <div
                        key={t.id}
                        className="glass-interactive flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[var(--text-primary)]">{t.title}</p>
                          <p className="text-[11px] text-[var(--text-tertiary)]">
                            {t.assigneeName} · {t.status.replace(/_/g, ' ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleUnlinkTask(selectedProject.id, t.id)}
                          className="rounded-md p-1 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                          aria-label="Unlink task"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {unlinkedTasks.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={linkTaskId}
                      onChange={(e) => setLinkTaskId(e.target.value)}
                      className="h-9 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12.5px] outline-none"
                    >
                      <option value="">Link a board task…</option>
                      {unlinkedTasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!linkTaskId || Boolean(busyKey)}
                      onClick={() => void handleLinkTask(selectedProject.id)}
                      className="glass-interactive h-9 rounded-[10px] px-3 text-[12.5px] font-medium disabled:opacity-50"
                    >
                      Link
                    </button>
                  </div>
                )}
              </div>

              {/* Check-ins */}
              <div className="space-y-2.5">
                <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Collaboration check-ins ({selectedProject.checkIns.length})
                </h4>
                <form
                  onSubmit={(e) => void handlePostCheckIn(e, selectedProject.id)}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    maxLength={1000}
                    value={checkInNote}
                    onChange={(e) => setCheckInNote(e.target.value)}
                    placeholder="Share a quick progress note with collaborators…"
                    className="h-9 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12.5px] outline-none focus:border-[var(--status-progress)]"
                  />
                  <button
                    type="submit"
                    disabled={!checkInNote.trim() || Boolean(busyKey)}
                    className="inline-flex h-9 items-center gap-1 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12.5px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Post
                  </button>
                </form>

                <div className="space-y-2">
                  {selectedProject.checkIns.length === 0 ? (
                    <p className="text-[12px] text-[var(--text-tertiary)]">
                      No check-ins yet. Post the first update above.
                    </p>
                  ) : (
                    selectedProject.checkIns.map((c) => (
                      <div key={c.id} className="glass-interactive px-3 py-2 text-[12.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[var(--text-primary)]">
                            {c.authorName}
                          </span>
                          <span className="text-[11px] text-[var(--text-tertiary)]">
                            {formatShortDate(c.createdAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[var(--text-secondary)]">{c.note}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {isOwner && (
                <div className="border-t border-[var(--border-subtle)] pt-4">
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleDeleteProject(selectedProject.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-medium text-[var(--status-overdue)] hover:bg-[var(--status-overdue-soft)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete project
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </OriginAwareDrawer>
    </div>
  );
}
