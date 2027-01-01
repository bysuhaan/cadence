'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Eye,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  FILE_ACCEPT_ATTRIBUTE,
  formatBytes,
  validateReportFile,
} from '@/components/reports/reportUtils';
import { AttachmentLightbox, type LightboxItem } from './AttachmentLightbox';
import { PageDropOverlay, usePageFileDrop } from '@/components/ui/PageDropOverlay';

export const MAX_ATTACHMENTS = 10;
export const MAX_FILE_MB = 25;
export const MAX_TOTAL_MB = 100;

export type AttachmentStatus = 'queued' | 'uploading' | 'uploaded' | 'error' | 'cancelled';

export interface AttachmentEntry {
  uid: string;
  file?: File;
  fileId: string | null;
  name: string;
  mimeType: string;
  sizeBytes: number;
  status: AttachmentStatus;
  progress: number;
  errorMessage?: string;
  localPreviewUrl?: string;
  remotePreviewUrl?: string;
  downloadUrl?: string;
  isExistingTaskFile?: boolean;
  signature: string;
  xhr?: XMLHttpRequest | null;
}

export interface ExistingAttachmentOption {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
  downloadUrl?: string;
}

function makeUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function fileSignature(f: File): string {
  return `${f.name.toLowerCase()}::${f.size}::${f.lastModified}`;
}

function normalizeClipboardFile(file: File, index: number): File {
  const generic = !file.name || /^image\.(png|jpe?g|webp|gif)$/i.test(file.name);
  if (!generic) return file;
  const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
    String(now.getMilliseconds()).padStart(3, '0'),
  ].join('-');
  const suffix = index > 0 ? `-${index + 1}` : '';
  return new File([file], `Screenshot-${stamp}-${time}${suffix}.${ext}`, {
    type: file.type || 'image/png',
    lastModified: Date.now() + index,
  });
}

function resolveUrl(pathOrUrl?: string | null): string | null {
  if (!pathOrUrl) return null;
  if (/^(https?:|blob:|data:|\/)/i.test(pathOrUrl)) return pathOrUrl;
  return `/${pathOrUrl}`;
}

function FileTypeIcon({ mimeType, name }: { mimeType: string; name: string }) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (mimeType.startsWith('image/')) return <ImageIcon className="h-4 w-4 text-[var(--status-progress)]" />;
  if (['csv', 'xlsx', 'xls'].includes(ext) || mimeType.includes('sheet') || mimeType.includes('csv')) {
    return <FileSpreadsheet className="h-4 w-4 text-[var(--status-completed)]" />;
  }
  if (['zip', 'tar', 'gz', 'rar', '7z'].includes(ext) || mimeType.includes('zip')) {
    return <FileArchive className="h-4 w-4 text-[var(--status-approval)]" />;
  }
  if (['json', 'ts', 'tsx', 'js', 'py', 'md', 'txt', 'log'].includes(ext)) {
    return <FileCode className="h-4 w-4 text-[var(--text-secondary)]" />;
  }
  return <FileText className="h-4 w-4 text-[var(--text-secondary)]" />;
}

function CheckMorph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-label="Uploaded">
      <circle cx="9" cy="9" r="8" fill="var(--status-completed-soft)" stroke="var(--status-completed)" strokeWidth="1.4" />
      <motion.path
        d="M5.5 9.2L7.9 11.6L12.6 6.8"
        stroke="var(--status-completed)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      />
    </svg>
  );
}

interface AttachmentCollectionProps {
  items: AttachmentEntry[];
  onChange: React.Dispatch<React.SetStateAction<AttachmentEntry[]>>;
  purpose?: 'report' | 'proof' | 'blocker' | 'update';
  autoUpload?: boolean;
  disabled?: boolean;
  compact?: boolean;
  enableGlobalPaste?: boolean;
  existingOptions?: ExistingAttachmentOption[];
  maxFiles?: number;
  label?: string;
  onWarning?: (msg: string | null) => void;
  onFilesAdded?: (added: AttachmentEntry[]) => void;
  enablePageDrop?: boolean;
  pageDropPriority?: number;
  pageDropTitle?: string;
}

export function useAttachmentUploader(
  onChange: React.Dispatch<React.SetStateAction<AttachmentEntry[]>>,
  purpose: 'report' | 'proof' | 'blocker' | 'update' = 'report'
) {
  const uploadEntry = useCallback(
    (entry: AttachmentEntry): Promise<string | null> => {
      if (entry.fileId && entry.status === 'uploaded') {
        return Promise.resolve(entry.fileId);
      }
      if (!entry.file) return Promise.resolve(entry.fileId);

      return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        const fd = new FormData();
        fd.append('purpose', purpose);
        fd.append('file', entry.file!);

        onChange((prev) =>
          prev.map((it) =>
            it.uid === entry.uid
              ? { ...it, status: 'uploading', progress: 4, errorMessage: undefined, xhr }
              : it
          )
        );

        xhr.open('POST', '/api/files/upload');
        xhr.withCredentials = true;
        const token = typeof window !== 'undefined' ? window.localStorage.getItem('tracker_token') : null;
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable) return;
          const pct = Math.min(96, Math.max(6, Math.round((ev.loaded / ev.total) * 100)));
          onChange((prev) =>
            prev.map((it) => (it.uid === entry.uid ? { ...it, progress: pct } : it))
          );
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const data = JSON.parse(xhr.responseText);
              const f = data.file;
              onChange((prev) =>
                prev.map((it) =>
                  it.uid === entry.uid
                    ? {
                        ...it,
                        fileId: f.id ?? f.fileId,
                        status: 'uploaded',
                        progress: 100,
                        errorMessage: undefined,
                        remotePreviewUrl: f.previewUrl,
                        downloadUrl: f.downloadUrl,
                        xhr: null,
                      }
                    : it
                )
              );
              resolve(f.id ?? f.fileId ?? null);
              return;
            } catch {
              // fall through to error
            }
          }
          let msg = 'Upload failed.';
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed?.message) msg = parsed.message;
          } catch {}
          onChange((prev) =>
            prev.map((it) =>
              it.uid === entry.uid
                ? { ...it, status: 'error', progress: 0, errorMessage: msg, xhr: null }
                : it
            )
          );
          resolve(null);
        };

        xhr.onerror = () => {
          onChange((prev) =>
            prev.map((it) =>
              it.uid === entry.uid
                ? { ...it, status: 'error', progress: 0, errorMessage: 'Network error during upload.', xhr: null }
                : it
            )
          );
          resolve(null);
        };

        xhr.onabort = () => {
          onChange((prev) =>
            prev.map((it) =>
              it.uid === entry.uid
                ? { ...it, status: 'cancelled', progress: 0, errorMessage: 'Upload cancelled.', xhr: null }
                : it
            )
          );
          resolve(null);
        };

        xhr.send(fd);
      });
    },
    [onChange, purpose]
  );

  return { uploadEntry };
}

export function AttachmentCollection({
  items,
  onChange,
  purpose = 'report',
  autoUpload = true,
  disabled = false,
  compact = false,
  enableGlobalPaste = false,
  existingOptions = [],
  maxFiles = MAX_ATTACHMENTS,
  label = 'Attachments',
  onWarning,
  onFilesAdded,
  enablePageDrop = true,
  pageDropPriority = 40,
  pageDropTitle,
}: AttachmentCollectionProps) {
  const reducedMotion = useReducedMotion();
  const { uploadEntry } = useAttachmentUploader(onChange, purpose);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceUidRef = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [dragActive, setDragActive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [removedUndo, setRemovedUndo] = useState<{ entry: AttachmentEntry; index: number } | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [existingOpen, setExistingOpen] = useState(false);

  const emitNotice = useCallback(
    (msg: string | null) => {
      setNotice(msg);
      onWarning?.(msg);
    },
    [onWarning]
  );

  // Clean up object URLs on unmount only
  const urlsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const created = urlsRef.current;
    return () => {
      for (const u of created) URL.revokeObjectURL(u);
      created.clear();
    };
  }, []);

  const appendFiles = useCallback(
    (rawFiles: FileList | File[], fromClipboard = false) => {
      if (disabled) return;
      const incoming = Array.from(rawFiles);
      if (incoming.length === 0) return;

      const current = itemsRef.current;
      const existingSigs = new Set(current.map((it) => it.signature));
      let runningCount = current.length;
      let runningBytes = current.reduce((sum, it) => sum + it.sizeBytes, 0);

      const accepted: AttachmentEntry[] = [];
      const errors: string[] = [];

      incoming.forEach((rawFile, idx) => {
        const file = fromClipboard ? normalizeClipboardFile(rawFile, idx) : rawFile;
        const validation = validateReportFile(file);
        if (!validation.valid) {
          errors.push(`${file.name}: ${validation.reason}`);
          return;
        }
        const sig = fileSignature(file);
        if (existingSigs.has(sig)) {
          errors.push(`Skipped duplicate: ${file.name}`);
          return;
        }
        if (runningCount >= maxFiles) {
          errors.push(`Maximum ${maxFiles} files allowed.`);
          return;
        }
        if (runningBytes + file.size > MAX_TOTAL_MB * 1024 * 1024) {
          errors.push(`Total limit is ${MAX_TOTAL_MB} MB (${file.name} skipped).`);
          return;
        }

        existingSigs.add(sig);
        runningCount += 1;
        runningBytes += file.size;

        let localPreviewUrl: string | undefined;
        if (file.type.startsWith('image/')) {
          localPreviewUrl = URL.createObjectURL(file);
          urlsRef.current.add(localPreviewUrl);
        }

        accepted.push({
          uid: makeUid(),
          file,
          fileId: null,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          status: autoUpload ? 'uploading' : 'queued',
          progress: 0,
          localPreviewUrl,
          signature: sig,
          xhr: null,
        });
      });

      if (errors.length > 0) {
        emitNotice(errors.slice(0, 2).join(' '));
      } else {
        emitNotice(null);
      }

      if (accepted.length > 0) {
        onChange((prev) => [...prev, ...accepted]);
        onFilesAdded?.(accepted);
        if (autoUpload) {
          for (const entry of accepted) {
            void uploadEntry(entry);
          }
        }
      }
    },
    [autoUpload, disabled, emitNotice, maxFiles, onChange, onFilesAdded, uploadEntry]
  );

  const appendExistingOption = useCallback(
    (opt: ExistingAttachmentOption) => {
      if (disabled) return;
      const current = itemsRef.current;
      if (current.some((it) => it.fileId === opt.fileId)) {
        emitNotice(`Already attached: ${opt.name}`);
        return;
      }
      if (current.length >= maxFiles) {
        emitNotice(`Maximum ${maxFiles} files allowed.`);
        return;
      }
      const entry: AttachmentEntry = {
        uid: makeUid(),
        fileId: opt.fileId,
        name: opt.name,
        mimeType: opt.mimeType,
        sizeBytes: opt.sizeBytes,
        status: 'uploaded',
        progress: 100,
        remotePreviewUrl: opt.previewUrl,
        downloadUrl: opt.downloadUrl,
        isExistingTaskFile: true,
        signature: `existing::${opt.fileId}`,
      };
      emitNotice(null);
      onChange((prev) => [...prev, entry]);
      onFilesAdded?.([entry]);
    },
    [disabled, emitNotice, maxFiles, onChange, onFilesAdded]
  );

  // Global clipboard paste support (for Share report modal)
  useEffect(() => {
    if (!enableGlobalPaste || disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length === 0) return;
      e.preventDefault();
      appendFiles(files, true);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [appendFiles, disabled, enableGlobalPaste]);

  const handleRemove = (uid: string) => {
    const idx = items.findIndex((it) => it.uid === uid);
    if (idx === -1) return;
    const entry = items[idx];
    if (entry.xhr && entry.status === 'uploading') {
      entry.xhr.abort();
    }
    onChange((prev) => prev.filter((it) => it.uid !== uid));
    setRemovedUndo({ entry, index: idx });
    window.setTimeout(() => {
      setRemovedUndo((cur) => (cur?.entry.uid === entry.uid ? null : cur));
    }, 5000);
  };

  const pageDrop = usePageFileDrop({
    enabled: enablePageDrop && !disabled,
    priority: pageDropPriority,
    onDrop: (files) => appendFiles(files, false),
  });

  const handleUndoRemove = () => {
    if (!removedUndo) return;
    onChange((prev) => {
      if (prev.some((it) => it.uid === removedUndo.entry.uid)) return prev;
      const next = [...prev];
      next.splice(Math.min(removedUndo.index, next.length), 0, removedUndo.entry);
      return next;
    });
    setRemovedUndo(null);
  };

  const handleReplace = (uid: string, fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    const check = validateReportFile(file);
    if (!check.valid) {
      emitNotice(check.reason);
      return;
    }
    const existing = items.find((it) => it.uid === uid);
    if (existing?.xhr && existing.status === 'uploading') existing.xhr.abort();
    let localPreviewUrl: string | undefined;
    if (file.type.startsWith('image/')) {
      localPreviewUrl = URL.createObjectURL(file);
      urlsRef.current.add(localPreviewUrl);
    }
    const updated: AttachmentEntry = {
      uid,
      file,
      fileId: null,
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      status: autoUpload ? 'uploading' : 'queued',
      progress: 0,
      localPreviewUrl,
      signature: fileSignature(file),
      xhr: null,
    };
    onChange((prev) => prev.map((it) => (it.uid === uid ? updated : it)));
    emitNotice(null);
    if (autoUpload) void uploadEntry(updated);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    onChange((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const totalBytes = useMemo(() => items.reduce((sum, it) => sum + it.sizeBytes, 0), [items]);
  const lightboxItems: LightboxItem[] = useMemo(
    () =>
      items.map((it) => ({
        id: it.uid,
        name: it.name,
        mimeType: it.mimeType,
        sizeBytes: it.sizeBytes,
        previewSrc: it.localPreviewUrl ?? resolveUrl(it.remotePreviewUrl),
        downloadUrl: resolveUrl(it.downloadUrl),
      })),
    [items]
  );

  const availableExisting = existingOptions.filter(
    (opt) => !items.some((it) => it.fileId === opt.fileId)
  );

  return (
    <div
      className={`space-y-2 rounded-[14px] transition-colors ${
        dragActive ? 'bg-[var(--status-progress-soft)] p-2 ring-2 ring-[var(--status-progress)]/50' : ''
      }`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files?.length) {
          appendFiles(e.dataTransfer.files, false);
        }
      }}
    >
      {/* Hidden pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={FILE_ACCEPT_ATTRIBUTE}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) appendFiles(e.target.files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={FILE_ACCEPT_ATTRIBUTE}
        className="hidden"
        onChange={(e) => {
          if (replaceUidRef.current) handleReplace(replaceUidRef.current, e.target.files);
          replaceUidRef.current = null;
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            {label}{' '}
            <span className="tabular-nums text-[var(--text-secondary)]">({items.length})</span>
          </span>
          {items.length > 0 && (
            <span className="tabular-nums text-[11px] font-medium text-[var(--text-secondary)]">
              {formatBytes(totalBytes)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {availableExisting.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setExistingOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <span>From task</span>
            </button>
          )}
          <button
            type="button"
            disabled={disabled || items.length >= maxFiles}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-7 items-center gap-1 rounded-[9px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition hover:border-[var(--border-hover)] disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{items.length > 0 ? 'Add more files' : 'Add files'}</span>
          </button>
        </div>
      </div>

      {/* Existing task attachments picker */}
      {existingOpen && availableExisting.length > 0 && (
        <div className="space-y-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2">
          <p className="px-1 text-[11px] font-medium text-[var(--text-secondary)]">
            Select existing task files
          </p>
          <div className="max-h-28 space-y-1 overflow-y-auto">
            {availableExisting.map((opt) => (
              <button
                key={opt.fileId}
                type="button"
                onClick={() => appendExistingOption(opt)}
                className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] hover:bg-[var(--surface-primary)]"
              >
                <span className="truncate font-medium text-[var(--text-primary)]">{opt.name}</span>
                <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-secondary)]">
                  {formatBytes(opt.sizeBytes)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* List (~3 visible rows before internal scroll) */}
      {items.length > 0 ? (
        <div className="max-h-[218px] space-y-1.5 overflow-y-auto pr-0.5">
          <AnimatePresence initial={false}>
            {items.map((it, idx) => {
              const previewSrc = it.localPreviewUrl ?? resolveUrl(it.remotePreviewUrl);
              const isImage = it.mimeType.startsWith('image/');
              return (
                <motion.div
                  key={it.uid}
                  layout="position"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: -8 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="flex items-center gap-2.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-2"
                >
                  {/* Thumbnail / icon (clickable for lightbox) */}
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    title={`Preview ${it.name}`}
                    className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] transition hover:scale-[1.04]"
                  >
                    {isImage && previewSrc ? (
                      <img src={previewSrc} alt={it.name} className="h-full w-full object-cover" />
                    ) : (
                      <FileTypeIcon mimeType={it.mimeType} name={it.name} />
                    )}
                  </button>

                  {/* File info + status bar */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                        {it.name}
                      </p>
                      <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-secondary)]">
                        {formatBytes(it.sizeBytes)}
                      </span>
                    </div>

                    {it.status === 'uploading' ? (
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--hairline)]">
                          <div
                            className="h-full rounded-full bg-[var(--status-progress)] transition-[width] duration-150"
                            style={{ width: `${it.progress}%` }}
                          />
                        </div>
                        <span className="tabular-nums text-[10.5px] font-medium text-[var(--status-progress)]">
                          {it.progress}%
                        </span>
                      </div>
                    ) : it.status === 'error' || it.status === 'cancelled' ? (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--status-overdue)]">
                        <AlertCircle className="h-3 w-3 shrink-0" />
                        <span className="truncate">{it.errorMessage || 'Upload failed'}</span>
                      </p>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {it.isExistingTaskFile
                          ? 'Linked from task'
                          : it.status === 'uploaded'
                            ? 'Ready'
                            : 'Queued'}
                      </p>
                    )}
                  </div>

                  {/* Status icon & actions */}
                  <div className="flex shrink-0 items-center gap-0.5">
                    {it.status === 'uploaded' && <CheckMorph />}
                    {it.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => it.xhr?.abort()}
                        title="Cancel upload"
                        aria-label={`Cancel ${it.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--status-overdue-soft)] hover:text-[var(--status-overdue)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {(it.status === 'error' || it.status === 'cancelled') && it.file && (
                      <button
                        type="button"
                        onClick={() => void uploadEntry(it)}
                        title="Retry upload"
                        aria-label={`Retry ${it.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--status-overdue)] hover:bg-[var(--status-overdue-soft)]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!compact && items.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0 || disabled}
                          onClick={() => moveItem(idx, -1)}
                          aria-label={`Move ${it.name} up`}
                          className="hidden h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] disabled:opacity-25 sm:flex"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === items.length - 1 || disabled}
                          onClick={() => moveItem(idx, 1)}
                          aria-label={`Move ${it.name} down`}
                          className="hidden h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] disabled:opacity-25 sm:flex"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      title="Preview"
                      aria-label={`Preview ${it.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    {!it.isExistingTaskFile && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          replaceUidRef.current = it.uid;
                          replaceInputRef.current?.click();
                        }}
                        title="Replace file"
                        aria-label={`Replace ${it.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => handleRemove(it.uid)}
                      title="Remove file"
                      aria-label={`Remove ${it.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--status-overdue-soft)] hover:text-[var(--status-overdue)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      ) : (
        <p className="text-[11.5px] text-[var(--text-secondary)]">
          Drop multiple files here, click <span className="font-medium text-[var(--text-primary)]">Add files</span>, or paste screenshots with <kbd className="rounded border border-[var(--control-border)] px-1 py-0.5 text-[10px]">Ctrl+V</kbd>.
        </p>
      )}

      {/* Limits & Undo bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
        <span>
          Up to {maxFiles} files · {MAX_FILE_MB} MB each · {MAX_TOTAL_MB} MB total
        </span>
        {removedUndo && (
          <button
            type="button"
            onClick={handleUndoRemove}
            className="font-medium text-[var(--status-progress)] hover:underline"
          >
            Undo remove ({removedUndo.entry.name})
          </button>
        )}
      </div>

      {notice && (
        <p role="alert" className="text-[11.5px] font-medium text-[var(--status-overdue)]">
          {notice}
        </p>
      )}

      <AttachmentLightbox
        items={lightboxItems}
        activeIndex={lightboxIndex}
        onChangeIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />

      <PageDropOverlay
        visible={pageDrop.isDragging}
        dragOffset={pageDrop.dragOffset}
        title={pageDropTitle ?? `Drop to attach ${label.toLowerCase()}`}
        subtitle={`Up to ${maxFiles} files · ${MAX_FILE_MB} MB each`}
      />
    </div>
  );
}
