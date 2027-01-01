'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Check, FileText, Link2, Users, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import type { MemberProfile, TaskItem } from '@/lib/types';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from '@/styles/motion';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import {
  AttachmentCollection,
  type AttachmentEntry,
  type ExistingAttachmentOption,
  useAttachmentUploader,
} from '@/components/attachments/AttachmentCollection';
import { deriveTitleFromFilename, validateReportFile } from './reportUtils';

type DeliveryPhase = 'idle' | 'uploading' | 'delivering' | 'error';

interface ReportComposerModalProps {
  open: boolean;
  originRect: OriginRect | null;
  members: MemberProfile[];
  currentUserId: string;
  tasks?: TaskItem[];
  initialFile?: File | null;
  initialFiles?: File[];
  defaultTaskId?: string;
  defaultRecipientId?: string;
  onClose: () => void;
  onSubmitReport: (
    payload: {
      title: string;
      summaryNote: string | null;
      recipientId: string | null;
      taskId: string | null;
      fileIds: string[];
      files?: File[];
    },
    onProgress: (pct: number) => void
  ) => Promise<void>;
  onDelivered: (meta: {
    title: string;
    recipientName: string | null;
    filename: string | null;
    fileCount: number;
  }) => void;
}

const AVATAR_TONES = [
  { bg: 'rgba(130, 169, 146, 0.24)', fg: 'var(--text-primary)' },
  { bg: 'rgba(219, 166, 128, 0.28)', fg: 'var(--text-primary)' },
  { bg: 'rgba(167, 155, 212, 0.26)', fg: 'var(--text-primary)' },
];

export function ReportComposerModal({
  open,
  originRect,
  members,
  currentUserId,
  tasks = [],
  initialFile = null,
  initialFiles = [],
  defaultTaskId = '',
  defaultRecipientId = '',
  onClose,
  onSubmitReport,
  onDelivered,
}: ReportComposerModalProps) {
  const reducedMotion = useReducedMotion();
  const peers = members.filter((m) => m.id !== currentUserId);

  const [title, setTitle] = useState('');
  const [summaryNote, setSummaryNote] = useState('');
  const [recipientId, setRecipientId] = useState<string>(defaultRecipientId);
  const [taskId, setTaskId] = useState<string>(defaultTaskId);
  const [showTaskPicker, setShowTaskPicker] = useState(Boolean(defaultTaskId));
  const [attachments, setAttachments] = useState<AttachmentEntry[]>([]);
  const [existingOptions, setExistingOptions] = useState<ExistingAttachmentOption[]>([]);
  const [phase, setPhase] = useState<DeliveryPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  const { uploadEntry } = useAttachmentUploader(setAttachments, 'report');

  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const recipientRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const submittingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seededInitialRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Lock background page scroll while modal is open
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Load eligible existing attachments when linked task changes
  useEffect(() => {
    if (!open || !taskId) {
      setExistingOptions([]);
      return;
    }
    let cancelled = false;
    apiFetch<{
      files: Array<{
        fileId: string | null;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        expired: boolean;
        attachments?: Array<{
          fileId: string;
          originalName: string;
          mimeType: string;
          sizeBytes: number;
          isExpired: boolean;
          previewUrl: string;
          downloadUrl: string;
        }>;
      }>;
    }>(`/api/tasks/${taskId}/files`)
      .then((res) => {
        if (cancelled) return;
        const opts: ExistingAttachmentOption[] = [];
        const seen = new Set<string>();
        for (const f of res.files ?? []) {
          if (f.attachments && f.attachments.length > 0) {
            for (const a of f.attachments) {
              if (!a.isExpired && !seen.has(a.fileId)) {
                seen.add(a.fileId);
                opts.push({
                  fileId: a.fileId,
                  name: a.originalName,
                  mimeType: a.mimeType,
                  sizeBytes: a.sizeBytes,
                  previewUrl: a.previewUrl,
                  downloadUrl: a.downloadUrl,
                });
              }
            }
          } else if (f.fileId && !f.expired && !seen.has(f.fileId)) {
            seen.add(f.fileId);
            opts.push({
              fileId: f.fileId,
              name: f.originalName,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              previewUrl: `/api/files/${f.fileId}/content?inline=1`,
              downloadUrl: `/api/files/${f.fileId}/content`,
            });
          }
        }
        setExistingOptions(opts);
      })
      .catch(() => {
        if (!cancelled) setExistingOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, taskId]);

  // Seed dropped initialFile(s) when modal opens
  useEffect(() => {
    if (!open) {
      seededInitialRef.current = false;
      return;
    }
    setPhase('idle');
    setError(null);
    submittingRef.current = false;
    if (defaultTaskId) {
      setTaskId(defaultTaskId);
      setShowTaskPicker(true);
    }
    if (defaultRecipientId) {
      setRecipientId(defaultRecipientId);
    }

    if (seededInitialRef.current) return;
    const incoming = initialFiles.length > 0 ? initialFiles : initialFile ? [initialFile] : [];
    if (incoming.length > 0) {
      seededInitialRef.current = true;
      const entries: AttachmentEntry[] = [];
      const errs: string[] = [];
      for (const f of incoming) {
        const check = validateReportFile(f);
        if (!check.valid) {
          errs.push(`${f.name}: ${check.reason}`);
          continue;
        }
        entries.push({
          uid:
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `init-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file: f,
          fileId: null,
          name: f.name,
          mimeType: f.type || 'application/octet-stream',
          sizeBytes: f.size,
          status: 'uploading',
          progress: 0,
          localPreviewUrl: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
          signature: `${f.name.toLowerCase()}::${f.size}::${f.lastModified}`,
        });
      }
      if (errs.length > 0) setError(errs.join(' '));
      if (entries.length > 0) {
        setAttachments(entries);
        setTitle((prev) => prev.trim() || deriveTitleFromFilename(entries[0].name));
        for (const e of entries) {
          void uploadEntry(e);
        }
      }
    }
  }, [open, initialFile, initialFiles, defaultTaskId, defaultRecipientId, uploadEntry]);

  const resetAndClose = useCallback(() => {
    if (submittingRef.current) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    for (const it of attachments) {
      if (it.xhr && it.status === 'uploading') it.xhr.abort();
      if (it.localPreviewUrl) URL.revokeObjectURL(it.localPreviewUrl);
    }
    setTitle('');
    setSummaryNote('');
    setRecipientId(defaultRecipientId);
    setTaskId(defaultTaskId);
    setShowTaskPicker(Boolean(defaultTaskId));
    setAttachments([]);
    setPhase('idle');
    setError(null);
    onClose();
  }, [attachments, defaultRecipientId, defaultTaskId, onClose]);

  const resetAndCloseRef = useRef(resetAndClose);
  useEffect(() => {
    resetAndCloseRef.current = resetAndClose;
  }, [resetAndClose]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = setTimeout(() => titleInputRef.current?.focus(), 60);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingRef.current) resetAndCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedPeer = recipientId ? peers.find((p) => p.id === recipientId) ?? null : null;
  const recipientOptions = useMemo(
    () => [
      { key: '', label: 'Everyone', isGroup: true, peerIndex: -1 },
      ...peers.map((p, idx) => ({ key: p.id, label: p.name, isGroup: false, peerIndex: idx })),
    ],
    [peers]
  );

  const handleRecipientKeyDown = (e: React.KeyboardEvent, currentIndex: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight'
        ? (currentIndex + 1) % recipientOptions.length
        : (currentIndex - 1 + recipientOptions.length) % recipientOptions.length;
    const nextOpt = recipientOptions[nextIdx];
    setRecipientId(nextOpt.key);
    recipientRefs.current[nextOpt.key || 'group']?.focus();
  };

  const uploadingCount = attachments.filter((a) => a.status === 'uploading').length;
  const failedCount = attachments.filter((a) => a.status === 'error' || a.status === 'cancelled').length;
  const readyCount = attachments.filter((a) => a.status === 'uploaded' && a.fileId).length;
  const busy = phase === 'uploading' || phase === 'delivering';

  const primaryCtaLabel = useMemo(() => {
    if (phase === 'delivering') return 'Sent';
    if (phase === 'uploading' || uploadingCount > 0) return 'Uploading…';
    if (attachments.length === 0) return 'Send';
    if (attachments.length === 1) return 'Send file';
    return `Send ${attachments.length} files`;
  }, [attachments.length, phase, uploadingCount]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submittingRef.current) return;

    if (uploadingCount > 0) {
      setError('Wait for uploads to finish or cancel the active upload before sending.');
      return;
    }
    if (failedCount > 0) {
      setError('Retry or remove failed attachments before sending.');
      return;
    }

    const effectiveTitle =
      title.trim() || (attachments[0] ? deriveTitleFromFilename(attachments[0].name) : '');
    if (!effectiveTitle) {
      setError('Add a title or attach at least one file.');
      titleInputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setError(null);
    setPhase('uploading');

    try {
      const fileIds = attachments.map((a) => a.fileId).filter((id): id is string => Boolean(id));
      await onSubmitReport(
        {
          title: effectiveTitle,
          summaryNote: summaryNote.trim() || null,
          recipientId: recipientId || null,
          taskId: taskId || null,
          fileIds,
          files: attachments.map((a) => a.file).filter((f): f is File => Boolean(f)),
        },
        () => {}
      );
      setPhase('delivering');
      closeTimerRef.current = setTimeout(() => {
        submittingRef.current = false;
        onDelivered({
          title: effectiveTitle,
          recipientName: selectedPeer?.name ?? null,
          filename: attachments[0]?.name ?? null,
          fileCount: attachments.length,
        });
        resetAndClose();
      }, reducedMotion ? 120 : 420);
    } catch (err: unknown) {
      submittingRef.current = false;
      setPhase('error');
      setError((err as Error)?.message || 'Failed to send report. Your uploaded files are preserved.');
    }
  };

  let initialOffsetX = 0;
  let initialOffsetY = 18;
  if (originRect && typeof window !== 'undefined') {
    initialOffsetX = Math.max(-200, Math.min(200, (originRect.left + originRect.width / 2 - window.innerWidth / 2) * 0.3));
    initialOffsetY = Math.max(-160, Math.min(160, (originRect.top + originRect.height / 2 - window.innerHeight / 2) * 0.3));
  }

  const modalContent = (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: MOTION_DURATION.hover, ease: MOTION_EASING.standard }}
            onClick={resetAndClose}
            className="modal-backdrop"
            aria-hidden="true"
          />

          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Share report"
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: `translate3d(${initialOffsetX}px, ${initialOffsetY}px, 0) scale(0.95)` }
            }
            animate={{ opacity: 1, transform: 'translate3d(0px, 0px, 0) scale(1)' }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: `translate3d(${initialOffsetX * 0.7}px, ${initialOffsetY * 0.7}px, 0) scale(0.96)` }
            }
            transition={reducedMotion ? { duration: 0.05 } : MOTION_SPRING.smooth}
            className="glass-floating relative z-10 flex max-h-[85vh] w-full max-w-[540px] flex-col overflow-hidden rounded-t-[28px] text-[var(--text-primary)] outline-none sm:rounded-[28px]"
          >
            {/* Sticky Header */}
            <header className="flex shrink-0 items-center justify-between border-b border-[var(--hairline)] px-6 py-4">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[var(--text-secondary)]" />
                <h2 className="text-[16.5px] font-semibold tracking-[-0.015em]">Share report</h2>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                disabled={busy}
                aria-label="Close composer"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            {/* Scrollable Form Body */}
            <form id="share-report-form" onSubmit={handleSend} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
              <AttachmentCollection
                items={attachments}
                onChange={setAttachments}
                purpose="report"
                autoUpload
                disabled={busy}
                enableGlobalPaste
                pageDropPriority={110}
                pageDropTitle="Drop to attach report files"
                existingOptions={existingOptions}
                onFilesAdded={(added) => {
                  if (!title.trim() && added[0]) {
                    setTitle(deriveTitleFromFilename(added[0].name));
                  }
                }}
              />

              {/* Editable Title + Link Task */}
              <div className="space-y-2 border-t border-[var(--hairline)] pt-3.5">
                <input
                  ref={titleInputRef}
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Report title…"
                  className="w-full bg-transparent text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] outline-none placeholder:font-normal placeholder:text-[var(--text-tertiary)]"
                />
                {!showTaskPicker ? (
                  <button
                    type="button"
                    onClick={() => setShowTaskPicker(true)}
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Link task</span>
                  </button>
                ) : (
                  <div className="max-w-xs">
                    <ThemedSelect
                      ariaLabel="Link task"
                      value={taskId}
                      onChange={setTaskId}
                      placeholder="Select a task…"
                      options={[
                        { value: '', label: 'No linked task' },
                        ...tasks.slice(0, 40).map((t) => ({ value: t.id, label: t.title })),
                      ]}
                    />
                  </div>
                )}
              </div>

              {/* Recipient Selector */}
              <div className="space-y-2 border-t border-[var(--hairline)] pt-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Share with</span>
                  <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                    {selectedPeer ? `Private · Only you & ${selectedPeer.name}` : 'Shared with everyone'}
                  </span>
                </div>
                <div role="radiogroup" aria-label="Recipients" className="flex items-center gap-3.5 pt-1">
                  {recipientOptions.map((opt, idx) => {
                    const active = recipientId === opt.key;
                    const tone = opt.peerIndex >= 0 ? AVATAR_TONES[opt.peerIndex % AVATAR_TONES.length] : null;
                    return (
                      <button
                        key={opt.key || 'group'}
                        ref={(el) => {
                          recipientRefs.current[opt.key || 'group'] = el;
                        }}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setRecipientId(opt.key)}
                        onKeyDown={(e) => handleRecipientKeyDown(e, idx)}
                        className="group flex flex-col items-center gap-1.5 outline-none"
                      >
                        <span
                          className={`relative flex h-12 w-12 items-center justify-center rounded-full border-2 text-[13px] font-semibold transition-all ${
                            active
                              ? 'scale-[1.03] border-[var(--action-primary)] shadow-sm'
                              : 'border-[var(--border-subtle)] hover:border-[var(--border-hover)]'
                          }`}
                          style={
                            opt.isGroup
                              ? { backgroundColor: 'var(--surface-secondary)', color: 'var(--text-primary)' }
                              : { backgroundColor: tone?.bg, color: tone?.fg }
                          }
                        >
                          {opt.isGroup ? <Users className="h-5 w-5" /> : opt.label.slice(0, 2).toUpperCase()}
                          {active && (
                            <span className="absolute -bottom-0.5 -right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[var(--action-primary)] text-[var(--action-primary-fg)] ring-2 ring-white">
                              <Check className="h-2.5 w-2.5" strokeWidth={3} />
                            </span>
                          )}
                        </span>
                        <span className={`text-[11.5px] ${active ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Note */}
              <div className="border-t border-[var(--hairline)] pt-3">
                <textarea
                  rows={2}
                  value={summaryNote}
                  onChange={(e) => setSummaryNote(e.target.value)}
                  placeholder="Add a note…"
                  className="w-full resize-none rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--status-progress)]"
                />
              </div>

              {error && (
                <p role="alert" className="text-[12px] font-medium text-[var(--status-overdue)]">
                  {error}
                </p>
              )}
            </form>

            {/* Sticky Footer */}
            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--hairline)] px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
              <p className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                Files expire after 7 days.
                {readyCount > 0 && ` · ${readyCount} uploaded`}
              </p>
              <button
                type="submit"
                form="share-report-form"
                disabled={busy || uploadingCount > 0}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-5 text-[13px] font-semibold text-[var(--action-primary-fg)] shadow-sm transition hover:opacity-95 disabled:opacity-50"
              >
                {phase === 'delivering' ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>{primaryCtaLabel}</span>
                  </>
                ) : (
                  <>
                    <span>{primaryCtaLabel}</span>
                    <ArrowUpRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </footer>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
