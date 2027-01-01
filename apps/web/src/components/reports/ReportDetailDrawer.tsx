'use client';

import React, { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Check,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Link2,
  Lock,
  Users,
} from 'lucide-react';
import type { MemberProfile, ReportAttachmentDTO, ReportItem, TaskItem } from '@/lib/types';
import {
  OriginAwareDrawer,
  type OriginRect,
} from '@/components/motion/OriginAwareDrawer';
import { MOTION_SPRING } from '@/styles/motion';
import { AttachmentLightbox, type LightboxItem } from '@/components/attachments/AttachmentLightbox';
import {
  formatBytes,
  formatExactDateTime,
  formatExpiryState,
} from './reportUtils';

export interface DownloadStatusState {
  status: 'downloading' | 'confirmed' | 'error' | 'unavailable';
  progressPct?: number;
  message?: string;
}

interface ReportDetailDrawerProps {
  report: ReportItem | null;
  originRect: OriginRect | null;
  members: MemberProfile[];
  tasks: TaskItem[];
  localFile?: File | null;
  nowMs: number | null;
  downloadState?: DownloadStatusState;
  onClose: () => void;
  onDownload: (report: ReportItem, attachment?: ReportAttachmentDTO | null) => void;
  onDownloadAll?: (report: ReportItem) => void;
}

export function ReportDetailDrawer({
  report,
  originRect,
  members,
  tasks,
  nowMs,
  downloadState,
  onClose,
  onDownload,
  onDownloadAll,
}: ReportDetailDrawerProps) {
  const reducedMotion = useReducedMotion();
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const attachments: ReportAttachmentDTO[] = useMemo(() => {
    if (!report) return [];
    if (report.attachments && report.attachments.length > 0) return report.attachments;
    if (report.file) {
      return [
        {
          id: report.file.id,
          fileId: report.file.id,
          originalName: report.file.originalName,
          mimeType: report.file.mimeType,
          sizeBytes: report.file.sizeBytes,
          expiresAt: report.expiresAt,
          deletedAt: report.file.deletedAt,
          isExpired: Boolean(report.expiredAt || report.file.deletedAt || new Date(report.expiresAt).getTime() <= Date.now()),
          previewUrl: `/api/reports/${report.id}/download?inline=1`,
          downloadUrl: `/api/reports/${report.id}/download`,
        },
      ];
    }
    return [];
  }, [report]);

  if (!report) {
    return (
      <OriginAwareDrawer open={false} onClose={onClose} originRect={originRect} title="">
        <div />
      </OriginAwareDrawer>
    );
  }

  const sender = members.find((m) => m.id === report.senderId);
  const recipient = report.recipientId ? members.find((m) => m.id === report.recipientId) ?? null : null;
  const linkedTask = report.taskId ? tasks.find((t) => t.id === report.taskId) ?? null : null;

  const expiry = formatExpiryState(report.expiresAt, report.expiredAt, report.file?.deletedAt, nowMs);
  const availableAttachments = attachments.filter((a) => !a.isExpired);
  const totalSize = attachments.reduce((sum, a) => sum + a.sizeBytes, 0);

  const safeExternalUrl =
    report.externalUrl && /^https?:\/\//i.test(report.externalUrl) ? report.externalUrl : null;

  const scopeLabel = recipient
    ? `Private · Only ${sender?.name ?? 'Sender'} and ${recipient.name}`
    : 'Shared with everyone';

  const urgencyColor =
    expiry.urgency === 'coral' || expiry.urgency === 'expired'
      ? 'var(--status-overdue)'
      : expiry.urgency === 'amber'
        ? 'var(--status-approval)'
        : 'var(--text-secondary)';

  const lightboxItems: LightboxItem[] = attachments.map((a) => ({
    id: a.fileId,
    name: a.originalName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    previewSrc: a.isExpired ? null : a.previewUrl,
    downloadUrl: a.isExpired ? null : a.downloadUrl,
    isExpired: a.isExpired,
  }));

  return (
    <OriginAwareDrawer
      open={Boolean(report)}
      onClose={onClose}
      originRect={originRect}
      title={report.title}
      subtitle={scopeLabel}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5">
        {/* Attachments list */}
        {attachments.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                Attachments ({attachments.length}){' '}
                <span className="tabular-nums font-normal text-[var(--text-secondary)]">
                  · {formatBytes(totalSize)}
                </span>
              </p>
              {availableAttachments.length > 1 && onDownloadAll && (
                <motion.button
                  type="button"
                  whileTap={reducedMotion ? undefined : { scale: 0.97 }}
                  transition={MOTION_SPRING.snappy}
                  onClick={() => onDownloadAll(report)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  <span>Download all (.zip)</span>
                </motion.button>
              )}
            </div>

            <div className="max-h-[300px] space-y-2 overflow-y-auto pr-0.5">
              {attachments.map((att, idx) => {
                const isImg = att.mimeType.startsWith('image/');
                const attExpiry = formatExpiryState(
                  att.expiresAt ?? report.expiresAt,
                  att.isExpired ? new Date().toISOString() : report.expiredAt,
                  att.deletedAt ?? null,
                  nowMs
                );
                return (
                  <div
                    key={att.fileId}
                    className="flex items-center gap-3 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5"
                  >
                    <button
                      type="button"
                      disabled={att.isExpired}
                      onClick={() => setLightboxIdx(idx)}
                      className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] disabled:opacity-50"
                    >
                      {isImg && !att.isExpired ? (
                        <img
                          src={att.previewUrl}
                          alt={att.originalName}
                          className="h-full w-full object-cover"
                        />
                      ) : isImg ? (
                        <ImageIcon className="h-4 w-4 text-[var(--text-secondary)]" />
                      ) : (
                        <FileText className="h-4 w-4 text-[var(--text-secondary)]" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {att.originalName}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                        <span>{formatBytes(att.sizeBytes)}</span>
                        <span>·</span>
                        <span style={{ color: att.isExpired ? 'var(--status-overdue)' : undefined }}>
                          {att.isExpired ? 'Expired / unavailable' : `${attExpiry.label} left`}
                        </span>
                      </p>
                    </div>

                    {!att.isExpired && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setLightboxIdx(idx)}
                          title="Preview"
                          aria-label={`Preview ${att.originalName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownload(report, att)}
                          title="Download"
                          aria-label={`Download ${att.originalName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Complete summary note */}
        {report.summaryNote && (
          <div className="space-y-1">
            <p className="text-[12px] font-medium text-[var(--text-secondary)]">Note</p>
            <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--text-primary)]">
              {report.summaryNote}
            </p>
          </div>
        )}

        {/* Linked task + external URL */}
        {(linkedTask || safeExternalUrl) && (
          <div className="flex flex-wrap items-center gap-2">
            {linkedTask && (
              <span className="glass-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium text-[var(--text-secondary)]">
                <Link2 className="h-3.5 w-3.5" />
                <span>{linkedTask.title}</span>
              </span>
            )}
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="glass-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium text-[var(--text-primary)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open reference link</span>
              </a>
            )}
          </div>
        )}

        {/* Metadata */}
        <dl className="divide-y divide-[var(--hairline)] border-t border-b border-[var(--hairline)] text-[13px]">
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[var(--text-secondary)]">Sender</dt>
            <dd className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[10.5px] font-semibold">
                {(sender?.name ?? 'TM').slice(0, 2).toUpperCase()}
              </span>
              <span>{sender?.name ?? 'Teammate'}</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[var(--text-secondary)]">Sharing</dt>
            <dd className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              {recipient ? (
                <>
                  <Lock className="h-3.5 w-3.5 text-[var(--status-approval)]" />
                  <span>Private to {recipient.name}</span>
                </>
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>Everyone (all 3 teammates)</span>
                </>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[var(--text-secondary)]">Shared</dt>
            <dd className="tabular-nums text-[var(--text-primary)]">
              {formatExactDateTime(report.createdAt)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-[var(--text-secondary)]">Auto-deletes</dt>
            <dd className="text-right">
              <div className="inline-flex items-center gap-1.5 tabular-nums font-medium" style={{ color: urgencyColor }}>
                <Clock className="h-3.5 w-3.5" />
                <span>{expiry.isExpired ? 'Expired' : `${expiry.label} remaining`}</span>
              </div>
              <div className="mt-0.5 tabular-nums text-[11.5px] text-[var(--text-secondary)]">
                {expiry.exactTimestamp}
              </div>
            </dd>
          </div>
        </dl>

        {downloadState?.message && (
          <p className="text-[12.5px] text-[var(--text-secondary)]">{downloadState.message}</p>
        )}

        {/* Primary bottom action */}
        {availableAttachments.length > 0 && (
          <div className="flex items-center justify-end gap-2.5 pt-1">
            {availableAttachments.length === 1 ? (
              <motion.button
                type="button"
                disabled={downloadState?.status === 'downloading'}
                whileTap={reducedMotion ? undefined : { scale: 0.97 }}
                transition={MOTION_SPRING.snappy}
                onClick={() => onDownload(report, availableAttachments[0])}
                className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
              >
                {downloadState?.status === 'confirmed' ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Downloaded</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>Download {formatBytes(availableAttachments[0].sizeBytes)}</span>
                  </>
                )}
              </motion.button>
            ) : (
              onDownloadAll && (
                <motion.button
                  type="button"
                  whileTap={reducedMotion ? undefined : { scale: 0.97 }}
                  transition={MOTION_SPRING.snappy}
                  onClick={() => onDownloadAll(report)}
                  className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
                >
                  <FileArchive className="h-4 w-4" />
                  <span>Download all {availableAttachments.length} files (.zip)</span>
                </motion.button>
              )
            )}
          </div>
        )}
      </div>

      <AttachmentLightbox
        items={lightboxItems}
        activeIndex={lightboxIdx}
        onChangeIndex={setLightboxIdx}
        onClose={() => setLightboxIdx(null)}
        onDownloadItem={(item) => {
          const att = attachments.find((a) => a.fileId === item.id);
          if (att) onDownload(report, att);
        }}
      />
    </OriginAwareDrawer>
  );
}
