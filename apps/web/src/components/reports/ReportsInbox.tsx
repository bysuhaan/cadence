'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Download,
  ExternalLink,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { MemberProfile, ReportAttachmentDTO, ReportItem, TaskItem } from '@/lib/types';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import type { OriginRect } from '@/components/motion/OriginAwareDrawer';
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from '@/styles/motion';
import { usePageFileDrop } from '@/components/ui/PageDropOverlay';
import { FileThumbnail } from './FilePreviewCard';
import { ReportComposerModal } from './ReportComposerModal';
import {
  ReportDetailDrawer,
  type DownloadStatusState,
} from './ReportDetailDrawer';
import {
  formatBytes,
  formatExpiryState,
  validateReportFile,
} from './reportUtils';

type ReportFilter = 'all' | 'received' | 'sent' | 'expiring';

export type DownloadOutcome =
  | { ok: true; mode: 'downloaded' }
  | { ok: false; reason: 'expired' | 'offline_sample' | 'failed'; message: string };

interface ReportsInboxProps {
  reports: ReportItem[];
  members: MemberProfile[];
  currentUserId: string;
  tasks?: TaskItem[];
  onUploadReport: (
    payload: {
      title: string;
      summaryNote: string | null;
      recipientId: string | null;
      taskId: string | null;
      fileIds: string[];
      files?: File[];
    },
    onProgress?: (pct: number) => void
  ) => Promise<void>;
  onDownloadReport: (
    report: ReportItem,
    onProgress?: (pct: number) => void,
    localCachedFile?: File | null,
    attachment?: ReportAttachmentDTO | null
  ) => Promise<DownloadOutcome>;
  onDownloadAllReport?: (report: ReportItem) => Promise<DownloadOutcome>;
  onNotify?: (notice: {
    type: string;
    title: string;
    subtitle?: string;
    actorName?: string;
  }) => void;
}

function measureRect(el: HTMLElement | null): OriginRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function EmptyDocumentsIllustration() {
  return (
    <svg
      width="68"
      height="60"
      viewBox="0 0 68 60"
      fill="none"
      aria-hidden="true"
      className="mx-auto text-[var(--text-tertiary)]"
    >
      <rect
        x="10"
        y="12"
        width="30"
        height="38"
        rx="7"
        transform="rotate(-8 10 12)"
        fill="var(--surface-secondary)"
        stroke="var(--border-subtle)"
      />
      <rect
        x="26"
        y="8"
        width="30"
        height="38"
        rx="7"
        transform="rotate(7 26 8)"
        fill="var(--surface-primary)"
        stroke="var(--border-subtle)"
      />
      <rect
        x="18"
        y="11"
        width="32"
        height="40"
        rx="8"
        fill="var(--surface-floating)"
        stroke="var(--border-hover)"
      />
      <line
        x1="25"
        y1="23"
        x2="43"
        y2="23"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <line
        x1="25"
        y1="30"
        x2="39"
        y2="30"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <line
        x1="25"
        y1="37"
        x2="34"
        y2="37"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ReportsInbox({
  reports,
  members,
  currentUserId,
  tasks = [],
  onUploadReport,
  onDownloadReport,
  onDownloadAllReport,
  onNotify,
}: ReportsInboxProps) {
  const reducedMotion = useReducedMotion();

  const [filter, setFilter] = useState<ReportFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState<number | null>(null);

  // Composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOrigin, setComposerOrigin] = useState<OriginRect | null>(null);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);

  // Page-wide invisible drag-and-drop state
  const [dropWarning, setDropWarning] = useState<string | null>(null);

  // Selected detail drawer state
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<OriginRect | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  // Download tracking & local uploaded file cache (for genuine offline-session previews/downloads)
  const [downloadStates, setDownloadStates] = useState<
    Record<string, DownloadStatusState>
  >({});
  const [localFilesByTitle, setLocalFilesByTitle] = useState<Record<string, File>>(
    {}
  );

  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  // Hydrate wall clock & keep countdown ticks live every 30s
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Dismiss open context menu on outside click
  useEffect(() => {
    if (!menuOpenId) return;
    const onDown = () => setMenuOpenId(null);
    window.addEventListener('click', onDown);
    return () => window.removeEventListener('click', onDown);
  }, [menuOpenId]);

  const openComposerFrom = useCallback(
    (originEl: HTMLElement | null, file: File | null = null) => {
      setDropWarning(null);
      setDroppedFiles(file ? [file] : []);
      setComposerOrigin(measureRect(originEl));
      setComposerOpen(true);
    },
    []
  );

  // Invisible page-wide drag-and-drop via shared priority registry
  const handlePageDrop = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;

      const validFiles: File[] = [];
      let rejectedReason: string | null = null;
      for (const f of files) {
        const check = validateReportFile(f);
        if (check.valid) validFiles.push(f);
        else rejectedReason = check.reason;
      }

      if (validFiles.length === 0) {
        const reason = rejectedReason || 'Unsupported file.';
        setDropWarning(reason);
        onNotify?.({
          type: 'validation_error',
          title: 'File not accepted',
          subtitle: reason,
        });
        return;
      }

      setDropWarning(null);
      setDroppedFiles(validFiles);
      setComposerOrigin({
        left: window.innerWidth / 2 - 120,
        top: window.innerHeight / 2 - 80,
        width: 240,
        height: 160,
      });
      setComposerOpen(true);
    },
    [onNotify]
  );

  const { isDragging: isFileDragging, dragOffset } = usePageFileDrop({
    enabled: !composerOpen,
    priority: 10,
    onDrop: handlePageDrop,
  });

  // Strict privacy guard: never display a private report meant for other teammates
  const authorizedReports = useMemo(() => {
    return reports.filter(
      (r) =>
        r.recipientId === null ||
        r.senderId === currentUserId ||
        r.recipientId === currentUserId
    );
  }, [reports, currentUserId]);

  const expiringCount = useMemo(() => {
    if (nowMs === null) return 0;
    return authorizedReports.filter((r) => {
      const exp = formatExpiryState(
        r.expiresAt,
        r.expiredAt,
        r.file?.deletedAt,
        nowMs
      );
      return !exp.isExpired && exp.isExpiringSoon;
    }).length;
  }, [authorizedReports, nowMs]);

  const visibleReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return authorizedReports.filter((report) => {
      if (filter === 'received' && report.senderId === currentUserId) {
        return false;
      }
      if (filter === 'sent' && report.senderId !== currentUserId) {
        return false;
      }
      if (filter === 'expiring') {
        const exp = formatExpiryState(
          report.expiresAt,
          report.expiredAt,
          report.file?.deletedAt,
          nowMs
        );
        if (exp.isExpired || !exp.isExpiringSoon) return false;
      }

      if (!q) return true;
      const sender = members.find((m) => m.id === report.senderId);
      const recipient = report.recipientId
        ? members.find((m) => m.id === report.recipientId)
        : null;
      const haystack = [
        report.title,
        report.summaryNote ?? '',
        report.file?.originalName ?? '',
        sender?.name ?? '',
        recipient?.name ?? 'everyone',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [authorizedReports, filter, searchQuery, currentUserId, members, nowMs]);

  const selectedReport = useMemo(
    () => authorizedReports.find((r) => r.id === selectedReportId) ?? null,
    [authorizedReports, selectedReportId]
  );

  const handleDownloadClick = useCallback(
    async (report: ReportItem, attachment?: ReportAttachmentDTO | null) => {
      const cachedFile =
        localFilesByTitle[`${report.title}::${attachment?.originalName ?? report.file?.originalName ?? ''}`] ??
        null;

      setDownloadStates((prev) => ({
        ...prev,
        [report.id]: { status: 'downloading', progressPct: 0 },
      }));

      const outcome = await onDownloadReport(
        report,
        (pct) => {
          setDownloadStates((prev) => ({
            ...prev,
            [report.id]: { status: 'downloading', progressPct: pct },
          }));
        },
        cachedFile,
        attachment
      );

      if (outcome.ok) {
        setDownloadStates((prev) => ({
          ...prev,
          [report.id]: { status: 'confirmed', progressPct: 100 },
        }));
        onNotify?.({
          type: 'report_downloaded',
          title: 'Report saved locally',
          subtitle: report.file?.originalName || report.title,
        });
        setTimeout(() => {
          setDownloadStates((prev) => {
            const next = { ...prev };
            if (next[report.id]?.status === 'confirmed') {
              delete next[report.id];
            }
            return next;
          });
        }, 2600);
      } else {
        setDownloadStates((prev) => ({
          ...prev,
          [report.id]: {
            status: outcome.reason === 'expired' ? 'unavailable' : 'error',
            message: outcome.message,
          },
        }));
        onNotify?.({
          type: 'download_notice',
          title:
            outcome.reason === 'expired'
              ? 'File expired'
              : outcome.reason === 'offline_sample'
                ? 'Live server needed'
                : 'Download failed',
          subtitle: outcome.message,
        });
      }
    },
    [localFilesByTitle, onDownloadReport, onNotify]
  );

  const handleComposerSubmit = useCallback(
    async (
      payload: {
        title: string;
        summaryNote: string | null;
        recipientId: string | null;
        taskId: string | null;
        fileIds: string[];
        files?: File[];
      },
      onProgress: (pct: number) => void
    ) => {
      await onUploadReport(payload, onProgress);
      if (payload.files?.[0]) {
        setLocalFilesByTitle((prev) => ({
          ...prev,
          [`${payload.title}::${payload.files![0].name}`]: payload.files![0],
        }));
      }
    },
    [onUploadReport]
  );

  const currentMember = members.find((m) => m.id === currentUserId);

  return (
    <div className="relative mx-auto w-full max-w-[1160px]">
      {/* Main Content Container (subordinates gently during page-wide file drag) */}
      <motion.div
        animate={{
          opacity: isFileDragging ? 0.34 : 1,
          scale: isFileDragging && !reducedMotion ? 0.992 : 1,
        }}
        transition={{ duration: MOTION_DURATION.hover, ease: MOTION_EASING.standard }}
        className="space-y-6"
      >
        {/* Editorial Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[32px] leading-[1.15] font-semibold tracking-[-0.028em] text-[var(--text-primary)]">
            Reports
          </h1>

          <motion.button
            ref={submitBtnRef}
            type="button"
            whileTap={reducedMotion ? undefined : { scale: 0.97 }}
            transition={MOTION_SPRING.snappy}
            onClick={(e) => openComposerFrom(e.currentTarget, null)}
            className="inline-flex h-10 items-center gap-1.5 rounded-[14px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] shadow-[var(--shadow-sm)] transition-opacity hover:opacity-95"
          >
            <Plus className="h-4 w-4" />
            <span>Submit Report</span>
          </motion.button>
        </div>

        {/* Inline Validation Warning for invalid page drop */}
        <AnimatePresence>
          {dropWarning && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={MOTION_SPRING.snappy}
              className="glass-interactive flex items-center justify-between gap-3 rounded-[16px] px-4 py-2.5 text-[13px] text-[var(--status-overdue)]"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{dropWarning}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss warning"
                onClick={() => setDropWarning(null)}
                className="rounded-full p-1 hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Filter Segmented Control + Minimal Search */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="overflow-x-auto pb-0.5 sm:pb-0">
            <AnimatedSegmentedControl<ReportFilter>
              layoutGroupId="reports-filter-tabs"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'received', label: 'Received' },
                { value: 'sent', label: 'Sent' },
                {
                  value: 'expiring',
                  label: 'Expiring soon',
                  badge: expiringCount > 0 ? expiringCount : undefined,
                },
              ]}
            />
          </div>

          <div className="glass-interactive relative flex h-10 w-full items-center rounded-[14px] px-3 transition-colors focus-within:border-[var(--border-hover)] focus-within:ring-2 focus-within:ring-black/10 dark:focus-within:ring-white/15 sm:w-[260px]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  setSearchQuery('');
                }
              }}
              placeholder="Search reports…"
              aria-label="Search reports"
              className="w-full appearance-none bg-transparent px-2 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:outline-none focus-visible:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* One Continuous Frosted Glass Report Library */}
        <section
          aria-label="Shared reports library"
          className="glass-primary overflow-hidden"
        >
          {authorizedReports.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <EmptyDocumentsIllustration />
              <h2 className="mt-4 text-[17px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
                Nothing shared yet
              </h2>
              <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
                Drop a file anywhere or share your first report.
              </p>
              <button
                type="button"
                onClick={(e) => openComposerFrom(e.currentTarget, null)}
                className="glass-interactive mt-5 inline-flex h-9 items-center gap-1.5 rounded-[12px] px-4 text-[13px] font-medium text-[var(--text-primary)] transition-transform active:scale-[0.98]"
              >
                Share a file
              </button>
            </div>
          ) : visibleReports.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-[14.5px] font-medium text-[var(--text-primary)]">
                No reports match this view
              </p>
              <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                Try switching filters or clearing your search query.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setSearchQuery('');
                }}
                className="glass-interactive mt-4 inline-flex h-8 items-center rounded-[11px] px-3.5 text-[12.5px] font-medium text-[var(--text-primary)]"
              >
                Show all reports
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--hairline)]">
              <AnimatePresence initial={false}>
                {visibleReports.map((report) => {
                  const sender = members.find((m) => m.id === report.senderId);
                  const recipient = report.recipientId
                    ? members.find((m) => m.id === report.recipientId) ?? null
                    : null;
                  const expiry = formatExpiryState(
                    report.expiresAt,
                    report.expiredAt,
                    report.file?.deletedAt,
                    nowMs
                  );
                  const dlState = downloadStates[report.id];
                  const localFile =
                    localFilesByTitle[
                      `${report.title}::${report.file?.originalName ?? ''}`
                    ] ?? null;

                  const ringRadius = 10;
                  const circumference = 2 * Math.PI * ringRadius;
                  const dashOffset =
                    circumference * (1 - expiry.ratioRemaining);

                  const urgencyStroke =
                    expiry.urgency === 'coral' || expiry.urgency === 'expired'
                      ? 'var(--status-overdue)'
                      : expiry.urgency === 'amber'
                        ? 'var(--status-approval)'
                        : 'var(--text-tertiary)';

                  const urgencyText =
                    expiry.urgency === 'coral' || expiry.urgency === 'expired'
                      ? 'var(--status-overdue)'
                      : expiry.urgency === 'amber'
                        ? 'var(--status-approval)'
                        : 'var(--text-secondary)';

                  const scopeText = recipient
                    ? report.senderId === currentUserId
                      ? `Private · To ${recipient.name}`
                      : 'Private'
                    : 'Everyone';

                  return (
                    <motion.li
                      key={report.id}
                      initial={
                        reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }
                      }
                      animate={{ opacity: 1, y: 0 }}
                      exit={
                        reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }
                      }
                      transition={{ duration: 0.18, ease: MOTION_EASING.entrance }}
                      className="group relative flex min-h-[82px] items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-white/25 dark:hover:bg-white/[0.04]"
                    >
                      {/* Clickable Primary Row Content */}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          setDetailOrigin(measureRect(e.currentTarget));
                          setSelectedReportId(report.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setDetailOrigin(measureRect(e.currentTarget));
                            setSelectedReportId(report.id);
                          }
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-[12px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-primary)]"
                      >
                        <FileThumbnail
                          filename={report.file?.originalName ?? report.title}
                          mimeType={report.file?.mimeType}
                          size="sm"
                          localFile={localFile}
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-[14.5px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
                              {report.title}
                            </p>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-[var(--text-secondary)]">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[9px] font-semibold text-[var(--text-primary)]">
                                {(sender?.name ?? 'T').slice(0, 2).toUpperCase()}
                              </span>
                              <span>{sender?.name ?? 'Teammate'}</span>
                            </span>

                            <span aria-hidden="true" className="text-[var(--text-tertiary)]">
                              ·
                            </span>

                            <span className="inline-flex items-center gap-1">
                              {recipient && (
                                <Lock className="h-3 w-3 text-[var(--status-approval)]" />
                              )}
                              <span>{scopeText}</span>
                            </span>

                            {(report.attachmentCount || report.file) && (
                              <>
                                <span aria-hidden="true" className="text-[var(--text-tertiary)]">
                                  ·
                                </span>
                                <span className="tabular-nums font-medium text-[var(--text-secondary)]">
                                  {(report.attachmentCount ?? 1) > 1
                                    ? `${report.attachmentCount} files · ${formatBytes(report.totalSizeBytes ?? report.file?.sizeBytes ?? 0)}`
                                    : formatBytes(report.file?.sizeBytes ?? 0)}
                                </span>
                              </>
                            )}
                          </div>

                          {report.summaryNote && (
                            <p className="mt-0.5 truncate text-[12.5px] text-[var(--text-tertiary)]">
                              {report.summaryNote}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Right Controls: Circular Expiry + Download + Contextual Menu */}
                      <div className="flex shrink-0 items-center gap-2.5 sm:gap-3.5">
                        {/* Expiry indicator with hover/focus exact timestamp tooltip */}
                        <div
                          tabIndex={0}
                          aria-label={
                            expiry.exactTimestamp
                              ? `${expiry.label} remaining, deletes ${expiry.exactTimestamp}`
                              : expiry.label
                          }
                          title={
                            expiry.exactTimestamp
                              ? `Deletes ${expiry.exactTimestamp}`
                              : undefined
                          }
                          className="group/exp relative flex items-center gap-2 rounded-[10px] px-1.5 py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-primary)]"
                        >
                          <span
                            className="hidden tabular-nums text-[12.5px] font-medium sm:inline"
                            style={{ color: urgencyText }}
                          >
                            <OdometerNumber
                              value={expiry.label}
                              durationMs={320}
                            />
                          </span>

                          <svg
                            width="24"
                            height="24"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            className="shrink-0"
                          >
                            <circle
                              cx="12"
                              cy="12"
                              r={ringRadius}
                              fill="none"
                              stroke="var(--border-subtle)"
                              strokeWidth="1.8"
                            />
                            <circle
                              cx="12"
                              cy="12"
                              r={ringRadius}
                              fill="none"
                              stroke={urgencyStroke}
                              strokeWidth="1.8"
                              strokeDasharray={circumference}
                              strokeDashoffset={dashOffset}
                              strokeLinecap="round"
                              transform="rotate(-90 12 12)"
                            />
                          </svg>

                          {/* Exact deletion date/time reveal on hover or focus */}
                          {expiry.exactTimestamp && (
                            <div
                              role="tooltip"
                              className="glass-floating pointer-events-none absolute right-0 bottom-full z-20 mb-2 hidden whitespace-nowrap rounded-[10px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] shadow-md group-hover/exp:block group-focus/exp:block"
                            >
                              {expiry.isExpired
                                ? `Deleted ${expiry.exactTimestamp}`
                                : `Deletes ${expiry.exactTimestamp}`}
                            </div>
                          )}
                        </div>

                        {/* Download Button */}
                        {report.file && !expiry.isExpired ? (
                          <motion.button
                            type="button"
                            disabled={dlState?.status === 'downloading'}
                            whileTap={
                              reducedMotion
                                ? undefined
                                : { y: 2, scale: 0.94 }
                            }
                            transition={MOTION_SPRING.snappy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDownloadClick(report);
                            }}
                            aria-label={`Download ${report.file.originalName}`}
                            title={
                              dlState?.status === 'confirmed'
                                ? 'Downloaded'
                                : `Download ${report.file.originalName}`
                            }
                            className="glass-interactive relative flex h-9 min-w-[36px] items-center justify-center gap-1 rounded-[11px] px-2.5 text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-primary)] disabled:opacity-75"
                          >
                            {dlState?.status === 'downloading' ? (
                              <span className="tabular-nums text-[11px] font-semibold">
                                {dlState.progressPct !== undefined
                                  ? `${Math.round(dlState.progressPct)}%`
                                  : '…'}
                              </span>
                            ) : dlState?.status === 'confirmed' ? (
                              <Check className="h-4 w-4 text-[var(--status-completed)]" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                          </motion.button>
                        ) : report.externalUrl &&
                          /^https?:\/\//i.test(report.externalUrl) ? (
                          <a
                            href={report.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Open link for ${report.title}`}
                            className="glass-interactive flex h-9 w-9 items-center justify-center rounded-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        ) : (
                          <span className="px-2 text-[11.5px] font-medium text-[var(--text-tertiary)]">
                            {expiry.isExpired ? 'Removed' : 'Note'}
                          </span>
                        )}

                        {/* Contextual Overflow Menu */}
                        <div className="relative">
                          <button
                            type="button"
                            aria-label={`More actions for ${report.title}`}
                            aria-expanded={menuOpenId === report.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpenId((prev) =>
                                prev === report.id ? null : report.id
                              );
                            }}
                            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>

                          {menuOpenId === report.id && (
                            <div
                              role="menu"
                              onClick={(e) => e.stopPropagation()}
                              className="glass-floating absolute right-0 top-full z-30 mt-1.5 w-44 overflow-hidden rounded-[14px] p-1 text-[12.5px] shadow-lg"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={(e) => {
                                  const row = (e.currentTarget.closest('li') as HTMLElement) || null;
                                  setMenuOpenId(null);
                                  setDetailOrigin(measureRect(row));
                                  setSelectedReportId(report.id);
                                }}
                                className="flex w-full items-center rounded-[10px] px-3 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                              >
                                View details
                              </button>
                              {report.file && !expiry.isExpired && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    void handleDownloadClick(report);
                                  }}
                                  className="flex w-full items-center rounded-[10px] px-3 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                                >
                                  Download file
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </section>
      </motion.div>

      {/* Invisible Page-Wide Drag-and-Drop Translucent Overlay */}
      <AnimatePresence>
        {isFileDragging && !composerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: MOTION_DURATION.hover, ease: MOTION_EASING.standard }}
            className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/15 p-6 backdrop-blur-[4px]"
            aria-hidden="true"
          >
            <motion.div
              animate={
                reducedMotion
                  ? { opacity: 1 }
                  : {
                      opacity: 1,
                      scale: 1,
                      x: dragOffset.x,
                      y: dragOffset.y,
                    }
              }
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.92, y: 12 }
              }
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.94, y: 8 }
              }
              transition={MOTION_SPRING.smooth}
              className="glass-floating flex w-full max-w-[340px] flex-col items-center rounded-[28px] px-8 py-10 text-center"
            >
              {/* Small animated document stack */}
              <motion.div
                animate={
                  reducedMotion
                    ? undefined
                    : { y: [0, -4, 0] }
                }
                transition={{
                  repeat: Infinity,
                  duration: 2.2,
                  ease: 'easeInOut',
                }}
              >
                <EmptyDocumentsIllustration />
              </motion.div>
              <p className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Drop to share
              </p>
              <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
                Up to 25 MB · Auto-expires after 7 days
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* On-Demand Floating AirDrop-Style Multi-File Report Composer */}
      <ReportComposerModal
        open={composerOpen}
        originRect={composerOrigin}
        members={members}
        currentUserId={currentUserId}
        tasks={tasks}
        initialFiles={droppedFiles}
        onClose={() => {
          setComposerOpen(false);
          setDroppedFiles([]);
        }}
        onSubmitReport={handleComposerSubmit}
        onDelivered={({ title, recipientName, fileCount }) => {
          onNotify?.({
            type: 'report_submitted',
            title: recipientName
              ? `Shared privately with ${recipientName}`
              : 'Shared with everyone',
            subtitle: fileCount > 1 ? `${title} · ${fileCount} files` : title,
            actorName: currentMember?.name,
          });
        }}
      />

      {/* Origin-Aware Report Detail & Preview Drawer */}
      <ReportDetailDrawer
        report={selectedReport}
        originRect={detailOrigin}
        members={members}
        tasks={tasks}
        localFile={
          selectedReport
            ? localFilesByTitle[
                `${selectedReport.title}::${selectedReport.file?.originalName ?? ''}`
              ] ?? null
            : null
        }
        nowMs={nowMs}
        downloadState={selectedReport ? downloadStates[selectedReport.id] : undefined}
        onClose={() => setSelectedReportId(null)}
        onDownload={(r, att) => void handleDownloadClick(r, att)}
        onDownloadAll={
          onDownloadAllReport
            ? (r) => {
                void onDownloadAllReport(r).then((outcome) => {
                  if (!outcome.ok) {
                    onNotify?.({
                      type: 'download_notice',
                      title: 'ZIP download unavailable',
                      subtitle: outcome.message,
                    });
                  }
                });
              }
            : undefined
        }
      />
    </div>
  );
}
