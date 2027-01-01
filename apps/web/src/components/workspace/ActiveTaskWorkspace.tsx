'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Clock,
  Copy,
  Download,
  FileText,
  GripVertical,
  History,
  Image as ImageIcon,
  Info,
  Link2,
  LoaderCircle,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Pause,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { formatCompactDuration } from '@/lib/time';
import { OdometerTimer } from '@/components/motion/OdometerTimer';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { PageDropOverlay, usePageFileDrop } from '@/components/ui/PageDropOverlay';
import {
  AttachmentCollection,
  type AttachmentEntry,
} from '@/components/attachments/AttachmentCollection';
import type { MemberProfile, TaskItem } from '@/lib/types';

type ActivePanel =
  | null
  | 'files'
  | 'send'
  | 'proof'
  | 'update'
  | 'subtasks'
  | 'blocked'
  | 'history';

interface TaskFileRow {
  reportId: string;
  fileId: string | null;
  title: string;
  summaryNote: string | null;
  externalUrl: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  senderId: string;
  senderName: string;
  recipientId: string | null;
  recipientName: string;
  audience: 'team' | 'private';
  expiresAt: string;
  expired: boolean;
  isProof: boolean;
  createdAt: string;
  attachmentCount?: number;
}

interface SubtaskRow {
  id: string;
  title: string;
  done: boolean;
}

interface HistoryEvent {
  id: string;
  kind: string;
  timestamp: string;
  title: string;
  detail?: string;
}

interface BlockerRow {
  id: string;
  reason: string;
  requiredAction: string;
  status: string;
  responsibleUserId: string | null;
  createdAt: string;
  attachmentCount?: number;
}

interface WorkspaceSummary {
  fileCount: number;
  updateCount: number;
  subtasksDone: number;
  subtasksTotal: number;
  openBlocker: BlockerRow | null;
  openBlockerCount: number;
}

function fmtSize(bytes: number): string {
  if (!bytes) return 'Link';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtExpiry(iso: string, expired: boolean): string {
  if (expired) return 'Expired';
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const hrs = Math.floor(diffMs / 3600000);
  if (hrs >= 24) return `${Math.ceil(hrs / 24)}d left`;
  return `${Math.max(1, hrs)}h left`;
}

function trackingLabel(
  focusScore: number | null,
  coveragePct: number | null,
  focusStatus?: string | null
): { text: string; tone: 'good' | 'warn' | 'muted' } {
  if (focusScore !== null && (coveragePct ?? 0) >= 50) {
    return { text: `Verified · ${focusScore}% focus`, tone: 'good' };
  }
  if (coveragePct !== null && coveragePct > 0) {
    return { text: `Limited tracking (${coveragePct}% observed)`, tone: 'warn' };
  }
  if (focusStatus === 'insufficient_data') {
    return { text: 'Not yet tracked', tone: 'muted' };
  }
  return { text: 'Unverified tracking', tone: 'muted' };
}

export function ActiveTaskWorkspace({
  task,
  frozenTask,
  activeCompletion,
  currentUserId,
  members,
  onPause,
  onComplete,
  onOpenDetail,
  onRequestTime,
  onRefreshBoard,
  onToast,
}: {
  task: TaskItem;
  frozenTask?: TaskItem;
  activeCompletion?: boolean;
  currentUserId: string;
  members: MemberProfile[];
  onPause: (task: TaskItem) => Promise<void>;
  onComplete: (task: TaskItem, origin: HTMLButtonElement) => Promise<void>;
  onOpenDetail: (task: TaskItem, e?: React.MouseEvent<HTMLElement>) => void;
  onRequestTime: (task: TaskItem) => void;
  onRefreshBoard: () => Promise<void>;
  onToast: (t: { type: string; title: string; subtitle?: string }) => void;
}) {
  const [panel, setPanel] = useState<ActivePanel>(null);
  const [immersive, setImmersive] = useState(false);
  const [trackingPopover, setTrackingPopover] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);

  const [summary, setSummary] = useState<WorkspaceSummary>({
    fileCount: 0,
    updateCount: 0,
    subtasksDone: (task.subtasks ?? []).filter((s) => s.done).length,
    subtasksTotal: (task.subtasks ?? []).length,
    openBlocker: null,
    openBlockerCount: 0,
  });
  const [files, setFiles] = useState<TaskFileRow[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [historyEvents, setHistoryEvents] = useState<HistoryEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [subtasks, setSubtasks] = useState<SubtaskRow[]>(task.subtasks ?? []);
  const [newSubtask, setNewSubtask] = useState('');
  const [hideDoneSubtasks, setHideDoneSubtasks] = useState(false);
  const [dragSubId, setDragSubId] = useState<string | null>(null);

  // Upload & Send state
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [sendRecipient, setSendRecipient] = useState<string>('team');
  const [sendNote, setSendNote] = useState('');
  const [sendLink, setSendLink] = useState('');
  const [sendReview, setSendReview] = useState(false);
  const [sendAttachments, setSendAttachments] = useState<AttachmentEntry[]>([]);
  const [sendBusy, setSendBusy] = useState(false);
  const [reshareId, setReshareId] = useState<string | null>(null);

  // Task update state
  const [updType, setUpdType] = useState<'progress' | 'blocked' | 'need_help' | 'completed' | 'general'>('progress');
  const [updBody, setUpdBody] = useState('');
  const [updAttachments, setUpdAttachments] = useState<AttachmentEntry[]>([]);
  const [updBusy, setUpdBusy] = useState(false);

  // Blocker state
  const [blkReason, setBlkReason] = useState('');
  const [blkHelper, setBlkHelper] = useState('');
  const [blkPause, setBlkPause] = useState(false);
  const [blkAttachments, setBlkAttachments] = useState<AttachmentEntry[]>([]);
  const [blkBusy, setBlkBusy] = useState(false);

  // Live elapsed counter for over-estimate indicator
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollPosRef = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSubtasks(task.subtasks ?? []);
  }, [task.id, task.subtasks]);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiFetch<WorkspaceSummary>(`/api/tasks/${task.id}/workspace-summary`);
      setSummary(res);
    } catch {
      // non-fatal
    }
  }, [task.id]);

  const loadFiles = useCallback(async () => {
    setFilesLoading(true);
    try {
      const res = await apiFetch<{ files: TaskFileRow[] }>(`/api/tasks/${task.id}/files`);
      setFiles(res.files);
      setSummary((prev) => ({ ...prev, fileCount: res.files.length }));
    } catch (err) {
      setUploadError(apiErrorMessage(err));
    } finally {
      setFilesLoading(false);
    }
  }, [task.id]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{ events: HistoryEvent[] }>(`/api/tasks/${task.id}/history`);
      setHistoryEvents(res.events);
    } catch (err) {
      onToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setHistoryLoading(false);
    }
  }, [task.id, onToast]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (panel === 'files' || panel === 'send' || panel === 'proof') void loadFiles();
    if (panel === 'history') void loadHistory();
  }, [panel, loadFiles, loadHistory]);

  // Escape closes immersive focus mode or panels
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (immersive) {
          setImmersive(false);
          window.requestAnimationFrame(() => window.scrollTo(0, scrollPosRef.current));
        } else if (trackingPopover) {
          setTrackingPopover(false);
        } else if (overflowOpen) {
          setOverflowOpen(false);
        } else if (panel) {
          setPanel(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [immersive, trackingPopover, overflowOpen, panel]);

  const startedMs = task.activeSession?.startedAt ? new Date(task.activeSession.startedAt).getTime() : null;
  const elapsedSec =
    (frozenTask?.actualSeconds ?? task.actualSeconds) +
    (!frozenTask && startedMs ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0);
  const expectedSec = Math.max(60, (task.expectedMinutes || 30) * 60);
  const overEstimateSec = Math.max(0, elapsedSec - expectedSec);
  const progressPct = Math.min(100, Math.round((elapsedSec / expectedSec) * 100));
  const isDeadlineOverdue = new Date(task.dueAt).getTime() < nowMs;

  const focusScore = task.activeSession?.focusScore ?? null;
  const coveragePct = task.activeSession?.trackingMetrics?.trackingCoveragePct ?? null;
  const trackStatus = trackingLabel(focusScore, coveragePct, task.activeSession?.focusStatus);
  const metrics = task.activeSession?.trackingMetrics;
  const assigner = useMemo(
    () => (task.creatorId !== task.assigneeId ? members.find((m) => m.id === task.creatorId) : null),
    [members, task.creatorId, task.assigneeId]
  );
  const peers = useMemo(() => members.filter((m) => m.id !== currentUserId), [members, currentUserId]);

  const proofState = task.signedOffAt
    ? { label: 'Approved', color: 'var(--status-completed)' }
    : task.status === 'pending_signoff'
      ? { label: 'Awaiting peer review', color: 'var(--status-approval)' }
      : task.proofFileId || task.proofUrl || task.proofNote
        ? { label: 'Proof attached', color: 'var(--status-completed)' }
        : task.requireProof
          ? { label: 'Proof required', color: 'var(--status-approval)' }
          : null;

  const uploadTaskFileWithProgress = (
    file: File,
    opts?: { recipientId?: string; summaryNote?: string; externalUrl?: string; requestReview?: boolean }
  ) =>
    new Promise<void>((resolve, reject) => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name);
      if (opts?.recipientId && opts.recipientId !== 'team') fd.append('recipientId', opts.recipientId);
      if (opts?.summaryNote) fd.append('summaryNote', opts.summaryNote);
      if (opts?.externalUrl) fd.append('externalUrl', opts.externalUrl);
      if (opts?.requestReview) fd.append('requestReview', 'true');

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/tasks/${task.id}/files`);
      xhr.withCredentials = true;
      const token = typeof window !== 'undefined' ? window.localStorage.getItem('tracker_token') : null;
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = () => {
        setUploadProgress(null);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          try {
            const parsed = JSON.parse(xhr.responseText);
            reject(new Error(parsed.message || parsed.error || `Upload failed (${xhr.status})`));
          } catch {
            reject(new Error(`Upload failed (${xhr.status})`));
          }
        }
      };
      xhr.onerror = () => {
        setUploadProgress(null);
        reject(new Error('Network error while uploading file.'));
      };
      xhr.send(fd);
    });

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setUploadError(null);
    for (const file of arr) {
      try {
        await uploadTaskFileWithProgress(file, { recipientId: 'team' });
        onToast({ type: 'file', title: 'File uploaded', subtitle: file.name });
      } catch (err) {
        setUploadError(apiErrorMessage(err));
        return;
      }
    }
    await loadFiles();
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (pastedFiles.length > 0) {
      e.preventDefault();
      setPanel('files');
      void handleUploadFiles(pastedFiles);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendAttachments.some((a) => a.status === 'uploading')) {
      setUploadError('Wait for uploads to finish before sending.');
      return;
    }
    const fileIds = sendAttachments.map((a) => a.fileId).filter((id): id is string => Boolean(id));
    if (fileIds.length === 0 && !sendLink.trim()) {
      setUploadError('Attach at least one file or enter an external link.');
      return;
    }
    setSendBusy(true);
    setUploadError(null);
    try {
      await apiFetch(`/api/tasks/${task.id}/files`, {
        method: 'POST',
        body: JSON.stringify({
          title: sendNote.trim() || sendAttachments[0]?.name || sendLink.trim(),
          summaryNote: sendNote.trim() || undefined,
          externalUrl: sendLink.trim() || undefined,
          recipientId: sendRecipient,
          requestReview: sendReview,
          fileIds,
        }),
      });
      setSendAttachments([]);
      setSendLink('');
      setSendNote('');
      setSendReview(false);
      await loadFiles();
      onToast({
        type: 'report',
        title:
          sendRecipient === 'team'
            ? fileIds.length > 1
              ? `Sent ${fileIds.length} files to everyone`
              : 'Sent to everyone'
            : fileIds.length > 1
              ? `Sent ${fileIds.length} files privately`
              : 'Sent privately',
      });
      setPanel('files');
    } catch (err) {
      setUploadError(apiErrorMessage(err));
    } finally {
      setSendBusy(false);
    }
  };

  const persistSubtasks = async (next: SubtaskRow[]) => {
    setSubtasks(next);
    setSummary((prev) => ({
      ...prev,
      subtasksDone: next.filter((s) => s.done).length,
      subtasksTotal: next.length,
    }));
    try {
      await apiFetch(`/api/tasks/${task.id}/subtasks`, {
        method: 'PATCH',
        body: JSON.stringify({ subtasks: next }),
      });
    } catch (err) {
      onToast({ type: 'error', title: apiErrorMessage(err) });
      setSubtasks(task.subtasks ?? []);
    }
  };

  const handlePostUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updBody.trim()) return;
    setUpdBusy(true);
    try {
      const attachmentFileIds = updAttachments
        .map((a) => a.fileId)
        .filter((id): id is string => Boolean(id));
      await apiFetch('/api/updates', {
        method: 'POST',
        body: JSON.stringify({
          updateType: updType,
          body: updBody.trim(),
          taskId: task.id,
          attachmentFileIds: attachmentFileIds.length > 0 ? attachmentFileIds : undefined,
        }),
      });
      setUpdBody('');
      setUpdAttachments([]);
      setSummary((prev) => ({ ...prev, updateCount: prev.updateCount + 1 }));
      onToast({ type: 'update', title: 'Task update posted' });
      setPanel(null);
    } catch (err) {
      onToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setUpdBusy(false);
    }
  };

  const handleDeclareBlocker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blkReason.trim().length < 3) return;
    setBlkBusy(true);
    try {
      const attachmentFileIds = blkAttachments
        .map((a) => a.fileId)
        .filter((id): id is string => Boolean(id));
      await apiFetch('/api/blockers', {
        method: 'POST',
        body: JSON.stringify({
          taskId: task.id,
          category: blkHelper ? 'waiting_teammate' : 'technical_issue',
          reason: blkReason.trim(),
          responsibleUserId: blkHelper || null,
          requiredAction: blkReason.trim().slice(0, 120),
          canPartiallyContinue: !blkPause,
          attachmentFileIds: attachmentFileIds.length > 0 ? attachmentFileIds : undefined,
        }),
      });
      if (blkPause) await onPause(task);
      setBlkReason('');
      setBlkHelper('');
      setBlkPause(false);
      setBlkAttachments([]);
      await loadSummary();
      onToast({ type: 'blocker', title: 'Blocker recorded' });
      setPanel(null);
    } catch (err) {
      onToast({ type: 'error', title: apiErrorMessage(err) });
    } finally {
      setBlkBusy(false);
    }
  };

  const handleResolveBlocker = async (blockerId: string) => {
    try {
      await apiFetch(`/api/blockers/${blockerId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action: 'resolve', note: 'Resolved from active task workspace.' }),
      });
      await loadSummary();
      onToast({ type: 'blocker', title: 'Blocker resolved' });
    } catch (err) {
      onToast({ type: 'error', title: apiErrorMessage(err) });
    }
  };

  const visibleSubtasks = hideDoneSubtasks ? subtasks.filter((s) => !s.done) : subtasks;

  const toolbarItems: Array<{
    id: ActivePanel | 'request_time';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    accent?: boolean;
  }> = [
    { id: 'files', label: 'Files', icon: Paperclip, badge: summary.fileCount || undefined },
    { id: 'send', label: 'Send file', icon: Send },
    {
      id: 'proof',
      label: task.requireProof ? 'Add proof' : 'Proof',
      icon: ShieldCheck,
      accent: Boolean(task.requireProof && !task.proofFileId && !task.proofUrl && !task.proofNote),
    },
    { id: 'update', label: 'Update', icon: MessageSquarePlus, badge: summary.updateCount || undefined },
    {
      id: 'subtasks',
      label: 'Subtasks',
      icon: CheckSquare,
      badge: summary.subtasksTotal > 0 ? `${summary.subtasksDone}/${summary.subtasksTotal}` : undefined,
    },
    {
      id: 'blocked',
      label: summary.openBlocker ? 'Blocked' : "I'm blocked",
      icon: AlertTriangle,
      accent: Boolean(summary.openBlocker),
    },
    { id: 'request_time', label: 'Request time', icon: Clock },
    { id: 'history', label: 'History', icon: History },
  ];

  const handleDropTaskFiles = useCallback(
    (droppedFiles: File[]) => {
      if (droppedFiles.length === 0) return;
      setPanel('files');
      void handleUploadFiles(droppedFiles);
    },
    [handleUploadFiles]
  );

  const pageDrop = usePageFileDrop({
    enabled: !frozenTask,
    priority: 30,
    onDrop: handleDropTaskFiles,
  });

  const cardInner = (
    <div
      className={`completion-card relative space-y-5 ${immersive ? 'mx-auto w-full max-w-3xl p-7 sm:p-10' : 'p-6 sm:p-7'}`}
      data-task-card-id={task.id}
      data-task-completion={
        frozenTask ? 'confirmed' : activeCompletion ? 'sending' : undefined
      }
      data-task-result={frozenTask?.status}
      onPaste={handlePaste}
    >
      <PageDropOverlay
        visible={pageDrop.isDragging}
        dragOffset={pageDrop.dragOffset}
        title="Drop file to attach to this task"
        subtitle="Release anywhere on the page · Expires after 7 days"
      />

      {/* REGION A — TASK IDENTITY */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-progress)]">
              <span className="h-2 w-2 rounded-full bg-[var(--status-progress)]" />
              <span>Active focus</span>
            </span>
            {task.category && task.category !== 'general' && (
              <span className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[11px] font-medium capitalize text-[var(--text-secondary)]">
                {task.category}
              </span>
            )}
            {task.priorityLevel && task.priorityLevel !== 'normal' && (
              <span className="rounded-full bg-[var(--status-approval-soft)] px-2 py-0.5 text-[11px] font-semibold capitalize text-[var(--status-approval)]">
                {task.priorityLevel}
              </span>
            )}
            {task.slipCount > 0 && (
              <span className="rounded-full bg-[var(--status-overdue-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-overdue)]">
                Delayed {task.slipCount}×
              </span>
            )}
            {proofState && (
              <span
                className="text-[11px] font-medium"
                style={{ color: proofState.color }}
              >
                · {proofState.label}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => onOpenDetail(task, e)}
            className="block text-left text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[var(--text-primary)] hover:underline sm:text-[28px]"
          >
            <span data-completion-title>{task.title}</span>
          </button>

          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
            <span className={isDeadlineOverdue ? 'font-medium text-[var(--status-overdue)]' : ''}>
              Due{' '}
              {new Date(task.dueAt).toLocaleString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
            {assigner && <span>· Assigned by {assigner.name}</span>}
            {summary.openBlocker && (
              <span className="inline-flex items-center gap-1 font-medium text-[var(--status-overdue)]">
                · <AlertTriangle className="h-3 w-3" /> Blocked
              </span>
            )}
          </p>
        </div>

        <div className="relative flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (!immersive) {
                scrollPosRef.current = window.scrollY;
                setImmersive(true);
              } else {
                setImmersive(false);
                window.requestAnimationFrame(() => window.scrollTo(0, scrollPosRef.current));
              }
            }}
            title={immersive ? 'Exit focus mode (Esc)' : 'Expand focus mode'}
            aria-label={immersive ? 'Exit focus mode' : 'Expand focus mode'}
            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
          >
            {immersive ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setOverflowOpen((v) => !v)}
            aria-label="More task actions"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {overflowOpen && (
            <div className="glass-floating absolute right-0 top-9 z-40 w-44 p-1.5 text-[12.5px]">
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  onOpenDetail(task);
                }}
                className="flex w-full items-center gap-2 rounded-[9px] px-2.5 py-2 text-left hover:bg-[var(--surface-secondary)]"
              >
                Open full details
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  onRequestTime(task);
                }}
                className="flex w-full items-center gap-2 rounded-[9px] px-2.5 py-2 text-left hover:bg-[var(--surface-secondary)]"
              >
                Request more time
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  setPanel('history');
                }}
                className="flex w-full items-center gap-2 rounded-[9px] px-2.5 py-2 text-left hover:bg-[var(--surface-secondary)]"
              >
                View history
              </button>
            </div>
          )}
        </div>
      </div>

      {/* REGION B — LIVE FOCUS INSTRUMENT */}
      <div className="space-y-3 rounded-[18px] bg-[var(--surface-secondary)]/60 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className={`tabular-nums font-medium tracking-[-0.04em] text-[var(--text-primary)] ${immersive ? 'text-[56px] sm:text-[68px]' : 'text-[42px] sm:text-[50px]'} leading-none`}>
            <OdometerTimer
              baseSeconds={frozenTask?.actualSeconds ?? task.actualSeconds}
              activeStartedAt={frozenTask ? null : task.activeSession?.startedAt ?? null}
            />
          </div>

          <div className="relative text-right">
            <p className="tabular-nums text-[13.5px] font-medium text-[var(--text-primary)]">
              {formatCompactDuration(elapsedSec)} worked{' '}
              <span className="font-normal text-[var(--text-secondary)]">
                / {task.expectedMinutes >= 60 ? `${(task.expectedMinutes / 60).toFixed(task.expectedMinutes % 60 === 0 ? 0 : 1)}h` : `${task.expectedMinutes}m`} estimated
              </span>
            </p>
            {overEstimateSec > 0 && (
              <p className="tabular-nums text-[12px] font-medium text-[var(--status-distracted)]">
                {formatCompactDuration(overEstimateSec)} over estimate
              </p>
            )}
            <button
              type="button"
              onClick={() => setTrackingPopover((v) => !v)}
              className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium hover:underline"
              style={{
                color:
                  trackStatus.tone === 'good'
                    ? 'var(--status-completed)'
                    : trackStatus.tone === 'warn'
                      ? 'var(--status-approval)'
                      : 'var(--text-tertiary)',
              }}
            >
              <span>{trackStatus.text}</span>
              <Info className="h-3 w-3" />
            </button>

            {trackingPopover && (
              <div className="popover-solid absolute right-0 top-full z-40 mt-2 w-[272px] space-y-1.5 p-3.5 text-left text-[12px]">
                <p className="font-semibold text-[var(--text-primary)]">Current session tracking</p>
                <p className="text-[var(--text-secondary)]">
                  Current app: {task.activeSession?.liveAppName || 'Waiting for companion'}
                  {task.activeSession?.liveDomain ? ` (${task.activeSession.liveDomain})` : ''}
                </p>
                <div className="grid grid-cols-2 gap-1 pt-1 tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                  <span>Productive: {formatCompactDuration(metrics?.verifiedProductiveSec ?? 0)}</span>
                  <span>Distracted: {formatCompactDuration(metrics?.verifiedDistractedSec ?? 0)}</span>
                  <span>Idle: {formatCompactDuration(metrics?.verifiedIdleSec ?? 0)}</span>
                  <span>Unverified: {formatCompactDuration(metrics?.unverifiedSec ?? elapsedSec)}</span>
                </div>
                <p className="pt-1 text-[11px] text-[var(--text-tertiary)]">
                  Unverified time is never counted as verified productive focus. Breakdown covers the active session only.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Thin Progress Track */}
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${progressPct}%`,
              backgroundColor:
                overEstimateSec > 0 ? 'var(--status-distracted)' : 'var(--status-completed)',
            }}
          />
        </div>
      </div>

      {/* Active Blocker Callout (only when unresolved) */}
      {summary.openBlocker && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-[var(--status-overdue-soft)] px-3.5 py-2.5 text-[12.5px]">
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-[var(--status-overdue)]">Blocker: </span>
            <span className="text-[var(--text-primary)]">{summary.openBlocker.reason}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleResolveBlocker(summary.openBlocker!.id)}
            className="h-7 shrink-0 rounded-[8px] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium"
          >
            Mark resolved
          </button>
        </div>
      )}

      {/* REGION C — CONTEXTUAL TOOLBAR */}
      <div className="flex flex-wrap items-center gap-1 border-t border-[var(--hairline)] pt-3">
        {toolbarItems.map((item) => {
          const Icon = item.icon;
          const active = panel === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'request_time') {
                  onRequestTime(task);
                } else {
                  const nextPanel = item.id;
                  setPanel((cur) => (cur === nextPanel ? null : nextPanel));
                }
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium transition-colors ${
                active
                  ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                  : item.accent
                    ? 'text-[var(--status-approval)] hover:bg-[var(--status-approval-soft)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="tabular-nums rounded-full bg-black/8 px-1.5 py-0.2 text-[10.5px] opacity-80">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Expandable Inline Workspace Panels */}
      <AnimatePresence mode="wait">
        {panel && (
          <motion.div
            key={panel}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
            className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/55 p-4 text-[13px]"
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[13px] font-semibold capitalize">
                {panel === 'send' ? 'Send file to teammates' : panel === 'blocked' ? "I'm blocked" : panel}
              </p>
              <button
                type="button"
                onClick={() => setPanel(null)}
                aria-label="Close panel"
                className="rounded-md p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {panel === 'files' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Drop a file, paste a screenshot, or upload (auto-deletes after 7 days).
                  </p>
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) void handleUploadFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload</span>
                    </button>
                  </div>
                </div>

                {uploadProgress !== null && (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                      <div
                        className="h-full rounded-full bg-[var(--status-progress)] transition-all"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">Uploading… {uploadProgress}%</p>
                  </div>
                )}

                {uploadError && (
                  <p role="alert" className="text-[12px] text-[var(--status-overdue)]">{uploadError}</p>
                )}

                {filesLoading ? (
                  <p className="py-3 text-center text-[12px] text-[var(--text-tertiary)]">Loading files…</p>
                ) : files.length === 0 ? (
                  <p className="py-3 text-center text-[12px] text-[var(--text-tertiary)]">
                    No files attached to this task yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--hairline)]">
                    {files.map((f) => (
                      <div key={f.reportId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          {f.mimeType.startsWith('image/') ? (
                            <ImageIcon className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                          ) : f.externalUrl && !f.fileId ? (
                            <Link2 className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[var(--text-primary)]">
                              {f.originalName}
                              {(f.attachmentCount ?? 1) > 1 && (
                                <span className="ml-1.5 rounded bg-[var(--status-progress-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-progress)]">
                                  {f.attachmentCount} files
                                </span>
                              )}
                              {f.isProof && (
                                <span className="ml-1.5 rounded bg-[var(--status-completed-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-completed)]">
                                  Proof
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-[var(--text-tertiary)]">
                              {fmtSize(f.sizeBytes)} · {f.senderName} ·{' '}
                              {f.audience === 'private' ? `Private (${f.recipientName})` : 'Team'} ·{' '}
                              <span className={f.expired ? 'text-[var(--status-overdue)]' : ''}>
                                {fmtExpiry(f.expiresAt, f.expired)}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {f.fileId && !f.expired && (
                            <a
                              href={
                                (f.attachmentCount ?? 1) > 1
                                  ? `/api/reports/${f.reportId}/download-all`
                                  : `/api/reports/${f.reportId}/download`
                              }
                              download
                              title={(f.attachmentCount ?? 1) > 1 ? 'Download all (.zip)' : 'Download'}
                              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {f.externalUrl && (
                            <button
                              type="button"
                              title="Copy link"
                              onClick={() => {
                                void navigator.clipboard?.writeText(f.externalUrl!);
                                onToast({ type: 'copied', title: 'Link copied' });
                              }}
                              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {f.fileId && !f.expired && !f.isProof && task.assigneeId === currentUserId && (
                            <button
                              type="button"
                              title="Use as proof"
                              onClick={async () => {
                                try {
                                  await apiFetch(`/api/tasks/${task.id}/files/${f.reportId}/attach-proof`, {
                                    method: 'POST',
                                    body: '{}',
                                  });
                                  await Promise.all([loadFiles(), onRefreshBoard()]);
                                  onToast({ type: 'proof', title: 'Attached as proof' });
                                } catch (err) {
                                  onToast({ type: 'error', title: apiErrorMessage(err) });
                                }
                              }}
                              className="rounded-md p-1.5 text-[var(--status-completed)] hover:bg-[var(--status-completed-soft)]"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {f.senderId === currentUserId && (
                            <>
                              <button
                                type="button"
                                title="Reshare"
                                onClick={() => setReshareId(reshareId === f.reportId ? null : f.reportId)}
                                className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]"
                              >
                                <Share2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Delete"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/tasks/${task.id}/files/${f.reportId}`, {
                                      method: 'DELETE',
                                    });
                                    await loadFiles();
                                    onToast({ type: 'file', title: 'Attachment deleted' });
                                  } catch (err) {
                                    onToast({ type: 'error', title: apiErrorMessage(err) });
                                  }
                                }}
                                className="rounded-md p-1.5 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>

                        {reshareId === f.reportId && (
                          <div className="flex w-full items-center gap-2 pt-1.5">
                            <span className="text-[11px] text-[var(--text-secondary)]">Reshare with:</span>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/tasks/${task.id}/files/${f.reportId}/reshare`, {
                                  method: 'POST',
                                  body: JSON.stringify({ recipientId: 'team' }),
                                });
                                setReshareId(null);
                                await loadFiles();
                                onToast({ type: 'report', title: 'Reshared with everyone' });
                              }}
                              className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-1 text-[11px]"
                            >
                              Everyone
                            </button>
                            {peers.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/tasks/${task.id}/files/${f.reportId}/reshare`, {
                                    method: 'POST',
                                    body: JSON.stringify({ recipientId: p.id }),
                                  });
                                  setReshareId(null);
                                  await loadFiles();
                                  onToast({ type: 'report', title: `Reshared with ${p.name}` });
                                }}
                                className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-1 text-[11px]"
                              >
                                {p.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {panel === 'send' && (
              <form onSubmit={handleSendSubmit} className="space-y-3">
                <ThemedSelect
                  ariaLabel="Send to"
                  value={sendRecipient}
                  onChange={setSendRecipient}
                  size="sm"
                  options={[
                    { value: 'team', label: 'Everyone (team)' },
                    ...peers.map((p) => ({
                      value: p.id,
                      label: p.id === task.creatorId ? `${p.name} (assigner · private)` : `${p.name} (private)`,
                    })),
                  ]}
                />
                <AttachmentCollection
                  items={sendAttachments}
                  onChange={setSendAttachments}
                  purpose="report"
                  compact
                  pageDropPriority={60}
                  pageDropTitle="Drop file to send"
                />
                <input
                  type="url"
                  value={sendLink}
                  onChange={(e) => setSendLink(e.target.value)}
                  placeholder="Optional external link (https://...)"
                  className="h-9 w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12.5px]"
                />
                <input
                  type="text"
                  value={sendNote}
                  onChange={(e) => setSendNote(e.target.value)}
                  placeholder="Add a short note…"
                  className="h-9 w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12.5px]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={sendReview}
                      onChange={(e) => setSendReview(e.target.checked)}
                    />
                    <span>Request review</span>
                  </label>
                  <button
                    type="submit"
                    disabled={sendBusy || sendAttachments.some((a) => a.status === 'uploading')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3.5 text-[12px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
                  >
                    {sendBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                    <span>
                      {sendBusy
                        ? 'Sending…'
                        : sendAttachments.length > 1
                          ? `Send ${sendAttachments.length} files`
                          : sendAttachments.length === 1
                            ? 'Send file'
                            : 'Send'}
                    </span>
                  </button>
                </div>
                {uploadError && <p className="text-[12px] text-[var(--status-overdue)]">{uploadError}</p>}
              </form>
            )}

            {panel === 'proof' && (
              <div className="space-y-3">
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Attach evidence right from this task or open full proof submission. Private files stay private unless you explicitly share them.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenDetail(task)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Open proof submission</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanel('files')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span>Pick from task files</span>
                  </button>
                </div>
              </div>
            )}

            {panel === 'update' && (
              <form onSubmit={handlePostUpdate} className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(['progress', 'blocked', 'need_help', 'completed', 'general'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setUpdType(t)}
                      className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium capitalize ${
                        updType === t
                          ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                          : 'bg-[var(--surface-primary)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {t.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={updBody}
                  onChange={(e) => setUpdBody(e.target.value)}
                  placeholder={`Share an update linked to "${task.title}"…`}
                  className="w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 py-2 text-[12.5px] outline-none"
                />
                <AttachmentCollection
                  items={updAttachments}
                  onChange={setUpdAttachments}
                  purpose="update"
                  compact
                  pageDropPriority={60}
                  pageDropTitle="Drop file to attach to update"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={updBusy || !updBody.trim() || updAttachments.some((a) => a.status === 'uploading')}
                    className="h-8 rounded-[9px] bg-[var(--action-primary)] px-3.5 text-[12px] font-medium text-[var(--action-primary-fg)] disabled:opacity-45"
                  >
                    {updBusy ? 'Posting…' : 'Post update'}
                  </button>
                </div>
              </form>
            )}

            {panel === 'subtasks' && (
              <div className="space-y-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newSubtask.trim()) return;
                    const next = [
                      ...subtasks,
                      { id: crypto.randomUUID(), title: newSubtask.trim(), done: false },
                    ];
                    setNewSubtask('');
                    void persistSubtasks(next);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={newSubtask}
                    onChange={(e) => setNewSubtask(e.target.value)}
                    placeholder="Add a step…"
                    className="h-8 flex-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12.5px]"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-8 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                </form>

                {subtasks.length > 0 && (
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--text-tertiary)]">
                    <span>
                      {subtasks.filter((s) => s.done).length} of {subtasks.length} steps complete
                    </span>
                    {subtasks.some((s) => s.done) && (
                      <button
                        type="button"
                        onClick={() => setHideDoneSubtasks((v) => !v)}
                        className="hover:text-[var(--text-primary)]"
                      >
                        {hideDoneSubtasks ? 'Show completed' : 'Hide completed'}
                      </button>
                    )}
                  </div>
                )}

                <div className="divide-y divide-[var(--hairline)]">
                  {visibleSubtasks.map((s) => (
                    <div
                      key={s.id}
                      draggable
                      onDragStart={() => setDragSubId(s.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (!dragSubId || dragSubId === s.id) return;
                        const next = [...subtasks];
                        const from = next.findIndex((x) => x.id === dragSubId);
                        const to = next.findIndex((x) => x.id === s.id);
                        if (from >= 0 && to >= 0) {
                          const [m] = next.splice(from, 1);
                          next.splice(to, 0, m);
                          void persistSubtasks(next);
                        }
                        setDragSubId(null);
                      }}
                      className="flex items-center gap-2 py-2"
                    >
                      <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[var(--text-tertiary)]/50" />
                      <input
                        type="checkbox"
                        checked={s.done}
                        onChange={() => {
                          const next = subtasks.map((x) =>
                            x.id === s.id ? { ...x, done: !x.done } : x
                          );
                          void persistSubtasks(next);
                        }}
                      />
                      <span
                        className={`flex-1 text-[12.5px] ${s.done ? 'text-[var(--text-tertiary)] line-through' : 'text-[var(--text-primary)]'}`}
                      >
                        {s.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => void persistSubtasks(subtasks.filter((x) => x.id !== s.id))}
                        className="rounded p-1 text-[var(--text-tertiary)] hover:text-[var(--status-overdue)]"
                        aria-label={`Delete step ${s.title}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {panel === 'blocked' && (
              <form onSubmit={handleDeclareBlocker} className="space-y-2.5">
                <textarea
                  rows={2}
                  value={blkReason}
                  onChange={(e) => setBlkReason(e.target.value)}
                  placeholder="Describe what's blocking you…"
                  className="w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 py-2 text-[12.5px]"
                />
                <AttachmentCollection
                  items={blkAttachments}
                  onChange={setBlkAttachments}
                  purpose="blocker"
                  label="Evidence"
                  compact
                  pageDropPriority={60}
                  pageDropTitle="Drop evidence file"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ThemedSelect
                    ariaLabel="Request help from"
                    value={blkHelper}
                    onChange={setBlkHelper}
                    size="sm"
                    options={[
                      { value: '', label: 'No specific teammate' },
                      ...peers.map((p) => ({ value: p.id, label: `Ask ${p.name}` })),
                    ]}
                  />
                  <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={blkPause}
                      onChange={(e) => setBlkPause(e.target.checked)}
                    />
                    <span>Pause timer</span>
                  </label>
                  <button
                    type="submit"
                    disabled={blkBusy || blkReason.trim().length < 3}
                    className="h-8 rounded-[9px] bg-[var(--status-overdue)] px-3.5 text-[12px] font-medium text-white disabled:opacity-45"
                  >
                    {blkBusy ? 'Reporting…' : 'Report blocker'}
                  </button>
                </div>
              </form>
            )}

            {panel === 'history' && (
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {historyLoading ? (
                  <p className="py-3 text-center text-[12px] text-[var(--text-tertiary)]">Loading history…</p>
                ) : historyEvents.length === 0 ? (
                  <p className="py-3 text-center text-[12px] text-[var(--text-tertiary)]">No activity yet.</p>
                ) : (
                  historyEvents.map((ev) => (
                    <div key={ev.id} className="border-l-2 border-[var(--border-subtle)] pl-3 py-0.5">
                      <p className="text-[12.5px] font-medium text-[var(--text-primary)]">{ev.title}</p>
                      {ev.detail && (
                        <p className="text-[11.5px] text-[var(--text-secondary)]">{ev.detail}</p>
                      )}
                      <p className="text-[10.5px] text-[var(--text-tertiary)]">
                        {new Date(ev.timestamp).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* REGION D — SESSION CONTROLS */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={Boolean(activeCompletion)}
          onClick={() => void onPause(task)}
          className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-4 text-[13.5px] font-medium hover:bg-[var(--surface-secondary)]"
        >
          <Pause className="h-3.5 w-3.5" />
          <span>Pause</span>
        </button>

        <button
          type="button"
          disabled={Boolean(activeCompletion)}
          onClick={(e) => void onComplete(task, e.currentTarget)}
          className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--status-completed)] px-5 text-[13.5px] font-medium text-white shadow-sm hover:opacity-95"
        >
          <Check className="h-4 w-4" />
          <span>{activeCompletion && !frozenTask ? 'Completing…' : task.requireProof ? 'Submit proof & complete' : 'Complete'}</span>
        </button>

        <button
          type="button"
          onClick={(e) => onOpenDetail(task, e)}
          className="ml-auto text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Full details →
        </button>
      </div>
    </div>
  );

  if (immersive) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Immersive focus mode"
        className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 sm:p-8"
        style={{
          background: 'rgba(14, 18, 24, 0.42)',
          backdropFilter: 'blur(26px) saturate(120%)',
          WebkitBackdropFilter: 'blur(26px) saturate(120%)',
        }}
      >
        <div className="surface-hero w-full max-w-3xl">{cardInner}</div>
      </div>
    );
  }

  return cardInner;
}
