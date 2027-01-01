'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Archive,
  CheckSquare,
  Download,
  ExternalLink,
  Forward,
  Grid,
  List,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  Upload,
} from 'lucide-react';
import { formatBytesCompact } from '@tracker/shared';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';
import { AnimatedSegmentedControl } from '@/components/motion/AnimatedSegmentedControl';
import { ExpiryDepletionRing } from './ExpiryDepletionRing';
import { StorageOverviewPanel } from './StorageOverviewPanel';
import { SendFilesModal } from './SendFilesModal';
import { PromoteToMarketplaceModal } from './PromoteToMarketplaceModal';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { ReportsInbox, type DownloadOutcome } from '@/components/reports/ReportsInbox';
import type { ReportAttachmentDTO, ReportItem } from '@/lib/types';

export type FileHubTab = 'all' | 'received' | 'sent' | 'reports' | 'expiring' | 'storage';

interface FileHubItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  scanStatus: 'UNSCANNED' | 'SCANNING' | 'CLEAN' | 'BLOCKED' | 'SCAN_FAILED';
  isExecutable: boolean;
  sourceType: string;
  audienceScope: 'private' | 'workspace';
  senderId: string;
  senderName: string;
  senderInitials: string;
  taskId: string | null;
  taskTitle: string | null;
  reportId: string | null;
  transferId: string | null;
  createdAt: string;
  expiresAt: string | null;
  isExpired: boolean;
  downloadedByMe: boolean;
  downloadCount: number;
  reuploadRequestedAt: string | null;
  downloadUrl: string;
  previewUrl: string | null;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const HUB_TABS = [
  { id: 'all', label: 'All files' },
  { id: 'received', label: 'Received' },
  { id: 'sent', label: 'Sent' },
  { id: 'reports', label: 'Reports' },
  { id: 'expiring', label: 'Expiring soon' },
  { id: 'storage', label: 'Storage' },
] as const;

interface FileHubWorkspaceProps {
  initialTab?: FileHubTab;
}

export function FileHubWorkspace({ initialTab = 'all' }: FileHubWorkspaceProps) {
  const router = useRouter();
  const {
    reports,
    members,
    board,
    currentUserId,
    refreshReports,
    pushToast,
  } = useWorkspace();

  const [tab, setTab] = useState<FileHubTab>(initialTab);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [search, setSearch] = useState('');
  const [teammateId, setTeammateId] = useState('');
  const [fileType, setFileType] = useState('');
  const [sort, setSort] = useState('newest');
  const [items, setItems] = useState<FileHubItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sendOpen, setSendOpen] = useState(false);
  const [promoteFile, setPromoteFile] = useState<{ id: string; originalName: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const tasks = useMemo(
    () =>
      board.columns.flatMap((c) => [
        ...c.overdue,
        ...c.inProgress,
        ...c.committedToday,
        ...c.pendingSignoff,
      ]),
    [board]
  );

  const loadFiles = useCallback(async () => {
    if (tab === 'reports' || tab === 'storage') return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ view: tab === 'all' ? 'all' : tab, sort });
      if (search.trim()) qs.set('search', search.trim());
      if (teammateId) qs.set('teammateId', teammateId);
      if (fileType) qs.set('type', fileType);
      const res = await apiFetch<{ items: FileHubItem[] }>(`/api/files?${qs.toString()}`);
      setItems(res.items);
      setSelectedIds((prev) => prev.filter((id) => res.items.some((i) => i.id === id)));
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [tab, search, teammateId, fileType, sort]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Mandatory intelligent download behaviour: 1 file direct, 2+ immediate streaming ZIP
  const handleBulkDownload = async (ids: string[], archiveName?: string) => {
    if (ids.length === 0) return;
    try {
      const token = window.localStorage.getItem('tracker_token');
      const res = await fetch('/api/files/bulk-download', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ fileIds: ids, archiveName }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const disp = res.headers.get('Content-Disposition') || '';
      const utf8Match = disp.match(/filename\*=UTF-8''([^;]+)/i);
      const plainMatch = disp.match(/filename="?([^";]+)"?/i);
      const fname = utf8Match
        ? decodeURIComponent(utf8Match[1])
        : plainMatch
          ? plainMatch[1]
          : ids.length === 1
            ? 'download'
            : `cadence-files-${ids.length}.zip`;
      triggerBlobDownload(blob, fname);
      void loadFiles();
    } catch (e) {
      pushToast({
        type: 'download_error',
        title: 'Download failed',
        subtitle: e instanceof Error ? e.message : 'Unable to download files',
      });
    }
  };

  const handleRequestReupload = async (file: FileHubItem) => {
    try {
      await apiFetch(`/api/files/${file.id}/request-reupload`, {
        method: 'POST',
        body: JSON.stringify({ message: `Please re-upload "${file.originalName}" — the 7-day copy expired.` }),
      });
      pushToast({
        type: 'reupload_requested',
        title: 'Re-upload requested',
        subtitle: `Notified ${file.senderName}.`,
      });
      void loadFiles();
    } catch (e) {
      pushToast({
        type: 'reupload_error',
        title: 'Could not request re-upload',
        subtitle: apiErrorMessage(e),
      });
    }
  };

  const handleForwardToEveryone = async (file: FileHubItem) => {
    try {
      await apiFetch(`/api/files/${file.id}/forward`, {
        method: 'POST',
        body: JSON.stringify({ audienceScope: 'workspace' }),
      });
      pushToast({
        type: 'file_forwarded',
        title: 'Forwarded to team',
        subtitle: 'Original 7-day expiry preserved.',
      });
      void loadFiles();
    } catch (e) {
      pushToast({ type: 'error', title: 'Forward failed', subtitle: apiErrorMessage(e) });
    }
  };

  // Report callbacks so the embedded Reports tab preserves full functionality
  const handleUploadReport = useCallback(
    async (
      payload: {
        title: string;
        summaryNote: string | null;
        recipientId: string | null;
        taskId: string | null;
        fileIds: string[];
        files?: File[];
      },
      onProgress?: (pct: number) => void
    ) => {
      const form = new FormData();
      form.append('title', payload.title);
      if (payload.summaryNote) form.append('summaryNote', payload.summaryNote);
      if (payload.recipientId) form.append('recipientId', payload.recipientId);
      if (payload.taskId) form.append('taskId', payload.taskId);
      for (const id of payload.fileIds) form.append('fileIds', id);
      if (payload.files) {
        for (const f of payload.files) form.append('files', f);
      }
      const token = window.localStorage.getItem('tracker_token');
      const res = await fetch('/api/reports', {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || 'Report upload failed');
      }
      onProgress?.(100);
      await refreshReports();
    },
    [refreshReports]
  );

  const handleDownloadReport = useCallback(
    async (
      report: ReportItem,
      _onProgress?: (pct: number) => void,
      _local?: File | null,
      attachment?: ReportAttachmentDTO | null
    ): Promise<DownloadOutcome> => {
      try {
        const token = window.localStorage.getItem('tracker_token');
        const url = attachment
          ? `/api/reports/${report.id}/attachments/${attachment.fileId}/download`
          : `/api/reports/${report.id}/download-all`;
        const res = await fetch(url, {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (res.status === 410) {
          return { ok: false, reason: 'expired', message: 'Expired after 7 days.' };
        }
        if (!res.ok) return { ok: false, reason: 'failed', message: `Download failed (${res.status})` };
        const blob = await res.blob();
        const disp = res.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="?([^";]+)"?/i);
        triggerBlobDownload(blob, match ? decodeURIComponent(match[1]) : attachment?.originalName || `${report.title}.zip`);
        return { ok: true, mode: 'downloaded' };
      } catch (e) {
        return { ok: false, reason: 'failed', message: e instanceof Error ? e.message : 'Download failed' };
      }
    },
    []
  );

  const handleDownloadAllReport = useCallback(
    async (report: ReportItem): Promise<DownloadOutcome> => handleDownloadReport(report),
    [handleDownloadReport]
  );

  return (
    <div className="mx-auto w-full max-w-[1220px] space-y-5 px-4 pt-6 pb-16 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            File Hub
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Shared transfers, reports, and attachments with strict 7-day retention.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSendOpen(true)}
          className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] shadow-sm transition-transform active:scale-[0.97]"
        >
          <Plus className="h-4 w-4" /> Send files
        </button>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <AnimatedSegmentedControl
          options={HUB_TABS.map((t) => ({ value: t.id, label: t.label }))}
          value={tab}
          onChange={(v) => setTab(v as FileHubTab)}
          layoutGroupId="file-hub-tabs"
        />

        {tab !== 'reports' && tab !== 'storage' && (
          <div className="flex items-center gap-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`rounded-[8px] p-1.5 ${viewMode === 'list' ? 'bg-[var(--surface-secondary)] text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
              aria-label="List view"
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`rounded-[8px] p-1.5 ${viewMode === 'grid' ? 'bg-[var(--surface-secondary)] text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
              aria-label="Grid view"
            >
              <Grid className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {tab === 'storage' ? (
        <StorageOverviewPanel />
      ) : tab === 'reports' ? (
        <ReportsInbox
          reports={reports}
          members={members}
          currentUserId={currentUserId}
          tasks={tasks}
          onUploadReport={handleUploadReport}
          onDownloadReport={handleDownloadReport}
          onDownloadAllReport={handleDownloadAllReport}
          onNotify={(n) => pushToast(n)}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search filenames…"
                className="h-9 w-full rounded-[11px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] pl-9 pr-3 text-[13px] outline-none"
              />
            </div>
            <ThemedSelect
              value={teammateId}
              onChange={setTeammateId}
              size="sm"
              searchable={false}
              options={[
                { value: '', label: 'All teammates' },
                ...members.map((m) => ({ value: m.id, label: m.name })),
              ]}
              ariaLabel="Filter by teammate"
              className="w-[155px]"
            />
            <ThemedSelect
              value={fileType}
              onChange={setFileType}
              size="sm"
              searchable={false}
              options={[
                { value: '', label: 'All types' },
                { value: 'image', label: 'Images' },
                { value: 'pdf', label: 'PDFs' },
                { value: 'doc', label: 'Documents' },
                { value: 'archive', label: 'Archives' },
              ]}
              ariaLabel="Filter by file type"
              className="w-[130px]"
            />
            <ThemedSelect
              value={sort}
              onChange={setSort}
              size="sm"
              searchable={false}
              options={[
                { value: 'newest', label: 'Newest' },
                { value: 'oldest', label: 'Oldest' },
                { value: 'largest', label: 'Largest' },
                { value: 'smallest', label: 'Smallest' },
                { value: 'expiring_soon', label: 'Expiring soon' },
              ]}
              ariaLabel="Sort files"
              className="w-[145px]"
            />
          </div>

          {selectedIds.length > 0 && (
            <div className="glass-primary flex items-center justify-between rounded-[14px] px-4 py-2.5 text-[13px]">
              <span className="font-medium">{selectedIds.length} selected</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="rounded-[9px] px-2.5 py-1 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => void handleBulkDownload(selectedIds)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {selectedIds.length === 1 ? 'Download file' : `Download ZIP (${selectedIds.length})`}
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="glass-primary rounded-[22px] p-8 text-center text-[13px] text-[var(--text-secondary)]">
              Loading files…
            </div>
          ) : error ? (
            <div className="glass-primary flex items-center justify-between rounded-[22px] p-6 text-[13px]">
              <span className="text-[var(--status-overdue)]">{error}</span>
              <button
                type="button"
                onClick={loadFiles}
                className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] px-3 py-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="glass-primary rounded-[22px] p-12 text-center">
              <Upload className="mx-auto h-7 w-7 text-[var(--text-tertiary)]" />
              <p className="mt-3 text-[14px] font-medium text-[var(--text-primary)]">No files here yet</p>
              <p className="mt-1 text-[12.5px] text-[var(--text-tertiary)]">
                Temporary transfers, task attachments, and reports appear here for 7 days.
              </p>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((f) => {
                const selected = selectedIds.includes(f.id);
                return (
                  <div
                    key={f.id}
                    className={`glass-primary flex flex-col justify-between rounded-[20px] p-4 transition-all ${
                      selected ? 'ring-2 ring-[var(--text-primary)]' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleSelect(f.id)}
                        className="mt-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                        aria-label="Select file"
                      >
                        {selected ? <CheckSquare className="h-4 w-4 text-[var(--text-primary)]" /> : <Square className="h-4 w-4" />}
                      </button>
                      <ExpiryDepletionRing expiresAt={f.expiresAt} nowMs={nowMs} />
                    </div>
                    <div className="my-3 min-w-0">
                      <p className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                        {f.originalName}
                      </p>
                      <p className="mt-0.5 text-[12px] text-[var(--text-tertiary)] tabular-nums">
                        {formatBytesCompact(f.sizeBytes)} · {f.senderName}
                      </p>
                      {f.isExecutable && (
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-approval)]">
                          <ShieldAlert className="h-3 w-3" /> Unscanned executable
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                      {f.isExpired ? (
                        <button
                          type="button"
                          onClick={() => void handleRequestReupload(f)}
                          disabled={f.senderId === currentUserId}
                          className="text-[12px] font-medium text-[var(--status-progress)] hover:underline disabled:opacity-40"
                        >
                          Request re-upload
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleBulkDownload([f.id])}
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--text-primary)] hover:underline"
                        >
                          <Download className="h-3.5 w-3.5" /> Download
                        </button>
                      )}
                      {f.senderId === currentUserId && !f.isExpired && (
                        <button
                          type="button"
                          onClick={() => setPromoteFile({ id: f.id, originalName: f.originalName })}
                          className="text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          Save to Marketplace
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="glass-primary divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[22px]">
              {items.map((f) => {
                const selected = selectedIds.includes(f.id);
                return (
                  <div
                    key={f.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px] transition-colors hover:bg-[var(--surface-secondary)]/50"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleSelect(f.id)}
                        className="shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                        aria-label="Select file"
                      >
                        {selected ? <CheckSquare className="h-4 w-4 text-[var(--text-primary)]" /> : <Square className="h-4 w-4" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {f.originalName}
                          </span>
                          {f.isExecutable && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--status-approval)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-approval)]">
                              <ShieldAlert className="h-3 w-3" /> Unscanned
                            </span>
                          )}
                          {f.audienceScope === 'private' && (
                            <span className="shrink-0 text-[11px] text-[var(--text-tertiary)]">Private</span>
                          )}
                        </div>
                        <p className="truncate text-[12px] text-[var(--text-tertiary)] tabular-nums">
                          {formatBytesCompact(f.sizeBytes)} · {f.senderName}
                          {f.taskTitle ? ` · ${f.taskTitle}` : ''}
                          {f.downloadCount > 0 ? ` · ${f.downloadCount} downloaded` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <ExpiryDepletionRing expiresAt={f.expiresAt} nowMs={nowMs} />
                      {f.isExpired ? (
                        f.senderId !== currentUserId && (
                          <button
                            type="button"
                            onClick={() => void handleRequestReupload(f)}
                            className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium hover:bg-[var(--surface-secondary)]"
                          >
                            <Send className="h-3 w-3" /> Request
                          </button>
                        )
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleForwardToEveryone(f)}
                            title="Forward to team (preserves original expiry)"
                            className="rounded-[8px] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Forward className="h-3.5 w-3.5" />
                          </button>
                          {f.senderId === currentUserId && (
                            <button
                              type="button"
                              onClick={() => setPromoteFile({ id: f.id, originalName: f.originalName })}
                              title="Promote to permanent Marketplace"
                              className="rounded-[8px] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleBulkDownload([f.id])}
                            className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <SendFilesModal
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        onSent={() => {
          void loadFiles();
          pushToast({ type: 'file_sent', title: 'Files sent', subtitle: 'Available for 7 days.' });
        }}
        members={members}
        currentUserId={currentUserId}
        tasks={tasks}
      />

      <PromoteToMarketplaceModal
        open={Boolean(promoteFile)}
        file={promoteFile}
        onClose={() => setPromoteFile(null)}
        onPromoted={(resourceId) => {
          pushToast({ type: 'marketplace_promoted', title: 'Saved permanently to Marketplace' });
          router.push(`/marketplace/${resourceId}`);
        }}
      />
    </div>
  );
}
