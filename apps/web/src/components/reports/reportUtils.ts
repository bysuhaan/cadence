export const MAX_REPORT_UPLOAD_BYTES = 25 * 1024 * 1024;
export const REPORT_RETENTION_DAYS = 7;

export type FileKind =
  | 'pdf'
  | 'image'
  | 'spreadsheet'
  | 'archive'
  | 'code'
  | 'document';

export type ExpiryUrgency = 'neutral' | 'amber' | 'coral' | 'expired';

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'doc',
  'docx',
  'txt',
  'md',
  'rtf',
  'odt',
  'csv',
  'xlsx',
  'xls',
  'ods',
  'tsv',
  'ppt',
  'pptx',
  'key',
  'zip',
  'tar',
  'gz',
  '7z',
  'json',
  'js',
  'ts',
  'tsx',
  'jsx',
  'py',
  'sql',
  'yml',
  'yaml',
  'xml',
  'log',
  'html',
  'css',
  'svg',
]);

const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'msi',
  'sh',
  'ps1',
  'dll',
  'dmg',
  'pkg',
  'app',
  'vbs',
  'jar',
  'com',
  'scr',
]);

export const FILE_ACCEPT_ATTRIBUTE = Array.from(ALLOWED_EXTENSIONS)
  .map((ext) => `.${ext}`)
  .join(',');

export function getFileExtension(name?: string | null): string {
  if (!name) return '';
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 1)} MB`;
}

export function validateReportFile(
  file: File
): { valid: true } | { valid: false; reason: string } {
  if (file.size === 0) {
    return { valid: false, reason: 'This file is empty.' };
  }
  if (file.size > MAX_REPORT_UPLOAD_BYTES) {
    return {
      valid: false,
      reason: `File exceeds the 25 MB limit (${formatBytes(file.size)}).`,
    };
  }
  const ext = getFileExtension(file.name);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      reason: `Executable or script files (.${ext}) cannot be shared.`,
    };
  }
  const mime = (file.type || '').toLowerCase();
  const hasAllowedExt = ext !== '' && ALLOWED_EXTENSIONS.has(ext);
  const hasAllowedMime =
    mime.startsWith('image/') ||
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime.includes('wordprocessingml') ||
    mime.includes('presentation') ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/gzip';

  if (!hasAllowedExt && !hasAllowedMime) {
    return {
      valid: false,
      reason: ext
        ? `.${ext.toUpperCase()} files are not supported. Share PDFs, images, docs, sheets, archives, or code.`
        : 'Unsupported file format. Share PDFs, images, docs, sheets, archives, or code.',
    };
  }

  return { valid: true };
}

export function classifyFileKind(
  name?: string | null,
  mimeType?: string | null
): FileKind {
  const ext = getFileExtension(name);
  const mime = (mimeType || '').toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (
    ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) ||
    (mime.startsWith('image/') && !mime.includes('svg'))
  ) {
    return 'image';
  }
  if (
    ['csv', 'xlsx', 'xls', 'ods', 'tsv'].includes(ext) ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    return 'spreadsheet';
  }
  if (
    ['zip', 'tar', 'gz', '7z'].includes(ext) ||
    mime.includes('zip') ||
    mime.includes('archive') ||
    mime.includes('gzip')
  ) {
    return 'archive';
  }
  if (
    [
      'json',
      'js',
      'ts',
      'tsx',
      'jsx',
      'py',
      'sql',
      'yml',
      'yaml',
      'xml',
      'log',
      'html',
      'css',
      'svg',
    ].includes(ext) ||
    mime.includes('json') ||
    mime.includes('javascript')
  ) {
    return 'code';
  }
  return 'document';
}

export function getFormatLabel(
  name?: string | null,
  mimeType?: string | null
): string {
  const ext = getFileExtension(name);
  if (ext) return ext.toUpperCase().slice(0, 5);
  const mime = (mimeType || '').toLowerCase();
  if (mime === 'application/pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.includes('json')) return 'JSON';
  if (mime.includes('zip')) return 'ZIP';
  return 'FILE';
}

export function deriveTitleFromFilename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const cleaned = base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Shared report';
}

export function isRasterPreviewableImage(
  name?: string | null,
  mimeType?: string | null
): boolean {
  const ext = getFileExtension(name);
  const mime = (mimeType || '').toLowerCase();
  if (ext === 'svg' || mime.includes('svg')) return false;
  return (
    ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) ||
    mime.startsWith('image/')
  );
}

export interface ExpiryState {
  label: string;
  exactTimestamp: string;
  ratioRemaining: number;
  urgency: ExpiryUrgency;
  isExpired: boolean;
  isExpiringSoon: boolean;
}

export function formatExactDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatExpiryState(
  expiresAt: string,
  expiredAt: string | null | undefined,
  deletedAt: string | null | undefined,
  nowMs: number | null
): ExpiryState {
  const exactTimestamp = formatExactDateTime(expiresAt);

  if (expiredAt || deletedAt) {
    return {
      label: 'Expired',
      exactTimestamp,
      ratioRemaining: 0,
      urgency: 'expired',
      isExpired: true,
      isExpiringSoon: false,
    };
  }

  if (nowMs === null) {
    return {
      label: '7d 0h',
      exactTimestamp: '',
      ratioRemaining: 1,
      urgency: 'neutral',
      isExpired: false,
      isExpiringSoon: false,
    };
  }

  const targetMs = new Date(expiresAt).getTime();
  const diffMs = targetMs - nowMs;

  if (diffMs <= 0) {
    return {
      label: 'Expired',
      exactTimestamp,
      ratioRemaining: 0,
      urgency: 'expired',
      isExpired: true,
      isExpiringSoon: false,
    };
  }

  const totalHours = diffMs / 3_600_000;
  const days = Math.floor(totalHours / 24);
  const hours = Math.floor(totalHours % 24);
  const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));

  let label: string;
  if (days >= 1) {
    label = `${days}d ${hours}h`;
  } else if (hours >= 1) {
    label = `${hours}h ${Math.floor((diffMs % 3_600_000) / 60_000)}m`;
  } else {
    label = `${mins}m left`;
  }

  const ratioRemaining = Math.max(
    0.03,
    Math.min(1, totalHours / (REPORT_RETENTION_DAYS * 24))
  );

  let urgency: ExpiryUrgency = 'neutral';
  if (totalHours < 12) {
    urgency = 'coral';
  } else if (totalHours <= 48) {
    urgency = 'amber';
  }

  return {
    label,
    exactTimestamp,
    ratioRemaining,
    urgency,
    isExpired: false,
    isExpiringSoon: totalHours <= 48,
  };
}
