'use client';

import React, { useEffect, useState } from 'react';
import {
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  classifyFileKind,
  formatBytes,
  getFormatLabel,
  isRasterPreviewableImage,
  type FileKind,
} from './reportUtils';

interface FileThumbnailProps {
  filename?: string | null;
  mimeType?: string | null;
  size?: 'sm' | 'md' | 'lg';
  localFile?: File | null;
  uploadProgress?: number | null; // 0..100 while uploading
}

const KIND_ACCENT: Record<
  FileKind,
  { bg: string; fg: string; border: string }
> = {
  pdf: {
    bg: 'rgba(201, 74, 62, 0.10)',
    fg: 'var(--status-overdue)',
    border: 'rgba(201, 74, 62, 0.22)',
  },
  image: {
    bg: 'rgba(59, 130, 246, 0.10)',
    fg: 'var(--status-progress)',
    border: 'rgba(59, 130, 246, 0.20)',
  },
  spreadsheet: {
    bg: 'rgba(46, 125, 91, 0.10)',
    fg: 'var(--status-completed)',
    border: 'rgba(46, 125, 91, 0.22)',
  },
  archive: {
    bg: 'rgba(183, 121, 31, 0.10)',
    fg: 'var(--status-approval)',
    border: 'rgba(183, 121, 31, 0.22)',
  },
  code: {
    bg: 'rgba(98, 102, 110, 0.12)',
    fg: 'var(--text-primary)',
    border: 'var(--border-subtle)',
  },
  document: {
    bg: 'var(--surface-secondary)',
    fg: 'var(--text-secondary)',
    border: 'var(--border-subtle)',
  },
};

export function FileThumbnail({
  filename,
  mimeType,
  size = 'sm',
  localFile,
  uploadProgress = null,
}: FileThumbnailProps) {
  const kind = classifyFileKind(filename, mimeType);
  const formatLabel = getFormatLabel(filename, mimeType);
  const accent = KIND_ACCENT[kind];
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!localFile || !isRasterPreviewableImage(localFile.name, localFile.type)) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(localFile);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [localFile]);

  const boxDims =
    size === 'sm'
      ? 'h-11 w-11 rounded-[12px]'
      : size === 'md'
        ? 'h-12 w-12 rounded-[13px]'
        : 'h-16 w-16 rounded-[16px]';

  const progressRing =
    uploadProgress !== null && uploadProgress >= 0 ? (
      <div className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-black/35 backdrop-blur-[2px]">
        <svg className="h-7 w-7" viewBox="0 0 28 28" aria-hidden="true">
          <circle
            cx="14"
            cy="14"
            r="10"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="2.2"
          />
          <circle
            cx="14"
            cy="14"
            r="10"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeDasharray={2 * Math.PI * 10}
            strokeDashoffset={
              2 * Math.PI * 10 * (1 - Math.min(100, Math.max(0, uploadProgress)) / 100)
            }
            strokeLinecap="round"
            transform="rotate(-90 14 14)"
          />
        </svg>
      </div>
    ) : null;

  if (objectUrl) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden border border-[var(--border-subtle)] shadow-[var(--shadow-sm)] ${boxDims}`}
      >
        <img
          src={objectUrl}
          alt={filename ? `Preview of ${filename}` : 'Image preview'}
          className="h-full w-full object-cover"
        />
        {progressRing}
      </div>
    );
  }

  return (
    <div
      className={`relative flex shrink-0 flex-col items-center justify-center overflow-hidden border ${boxDims}`}
      style={{
        backgroundColor: accent.bg,
        borderColor: accent.border,
        color: accent.fg,
      }}
      aria-hidden="true"
    >
      {kind === 'pdf' && (
        <div className="flex flex-col items-center">
          <div className="flex h-6 w-5 flex-col justify-between rounded-[4px] border border-current/25 bg-white/75 p-1 dark:bg-black/25">
            <span className="h-1 w-full rounded-[1px] bg-current opacity-85" />
            <span className="h-0.5 w-3 rounded-[1px] bg-current/45" />
            <span className="h-0.5 w-2.5 rounded-[1px] bg-current/35" />
          </div>
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {kind === 'spreadsheet' && (
        <div className="flex flex-col items-center">
          <FileSpreadsheet className="h-4 w-4 stroke-[1.75]" />
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {kind === 'archive' && (
        <div className="flex flex-col items-center">
          <FileArchive className="h-4 w-4 stroke-[1.75]" />
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {kind === 'code' && (
        <div className="flex flex-col items-center">
          <FileCode2 className="h-4 w-4 stroke-[1.75]" />
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {kind === 'image' && (
        <div className="flex flex-col items-center">
          <ImageIcon className="h-4 w-4 stroke-[1.75]" />
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {kind === 'document' && (
        <div className="flex flex-col items-center">
          <FileText className="h-4 w-4 stroke-[1.75]" />
          <span className="mt-0.5 text-[8px] font-semibold tracking-[0.04em]">
            {formatLabel}
          </span>
        </div>
      )}

      {progressRing}
    </div>
  );
}

interface AttachmentBarProps {
  file: File;
  uploadProgress: number | null;
  disabled?: boolean;
  onReplace: () => void;
  onRemove: () => void;
}

export function AttachmentBar({
  file,
  uploadProgress,
  disabled = false,
  onReplace,
  onRemove,
}: AttachmentBarProps) {
  const format = getFormatLabel(file.name, file.type);

  return (
    <div className="glass-interactive flex items-center gap-3 rounded-[16px] px-3 py-2.5">
      <FileThumbnail
        filename={file.name}
        mimeType={file.type}
        size="md"
        localFile={file}
        uploadProgress={uploadProgress}
      />

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
          {file.name}
        </p>
        <p className="mt-0.5 tabular-nums text-[12px] text-[var(--text-secondary)]">
          {format} · {formatBytes(file.size)}
        </p>
      </div>

      {!disabled && (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onReplace}
            title="Replace file"
            aria-label="Replace attached file"
            className="flex h-8 items-center gap-1 rounded-[10px] px-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Replace</span>
          </button>
          <button
            type="button"
            onClick={onRemove}
            title="Remove file"
            aria-label="Remove attached file"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--status-overdue)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

interface SafeDocumentPreviewProps {
  filename?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  localFile?: File | null;
  isExpired?: boolean;
}

/**
 * Lightweight, sandbox-safe preview rendered inside the Report Detail Drawer.
 * Displays safe local image thumbnails, safe truncated UTF-8 text/JSON snippets
 * (never executed), or a crisp miniature page representation.
 */
export function SafeDocumentPreview({
  filename,
  mimeType,
  sizeBytes,
  localFile,
  isExpired = false,
}: SafeDocumentPreviewProps) {
  const kind = classifyFileKind(filename, mimeType);
  const format = getFormatLabel(filename, mimeType);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);

  useEffect(() => {
    if (!localFile || isExpired) {
      setImageUrl(null);
      setTextSnippet(null);
      return;
    }

    if (isRasterPreviewableImage(localFile.name, localFile.type)) {
      const url = URL.createObjectURL(localFile);
      setImageUrl(url);
      setTextSnippet(null);
      return () => URL.revokeObjectURL(url);
    }

    const isTextReadable =
      kind === 'code' ||
      ['txt', 'md', 'csv', 'tsv', 'log', 'json'].includes(
        (localFile.name.split('.').pop() || '').toLowerCase()
      );

    if (isTextReadable) {
      let cancelled = false;
      localFile
        .slice(0, 1200)
        .text()
        .then((raw) => {
          if (!cancelled) {
            setTextSnippet(raw.trim().slice(0, 900));
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    setImageUrl(null);
    setTextSnippet(null);
  }, [localFile, kind, isExpired]);

  if (imageUrl) {
    return (
      <div className="overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]">
        <img
          src={imageUrl}
          alt={filename ? `Preview of ${filename}` : 'Report image preview'}
          className="max-h-56 w-full object-contain"
        />
      </div>
    );
  }

  if (textSnippet) {
    return (
      <div className="rounded-[18px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5">
        <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--text-tertiary)]">
          <span>{filename}</span>
          <span>{format} preview</span>
        </div>
        <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
          {textSnippet}
        </pre>
      </div>
    );
  }

  return (
    <div className="glass-interactive flex items-center gap-3.5 rounded-[18px] p-4">
      <FileThumbnail
        filename={filename}
        mimeType={mimeType}
        size="lg"
        localFile={localFile}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-medium text-[var(--text-primary)]">
          {filename || 'Attached deliverable'}
        </p>
        <p className="mt-0.5 tabular-nums text-[12.5px] text-[var(--text-secondary)]">
          {format}
          {sizeBytes ? ` · ${formatBytes(sizeBytes)}` : ''}
          {isExpired ? ' · Deleted after 7-day retention' : ''}
        </p>
      </div>
    </div>
  );
}
