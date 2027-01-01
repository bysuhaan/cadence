import { z } from 'zod';

export const STORAGE_CLASSES = ['TEMPORARY_TRANSFER', 'MARKETPLACE_PERMANENT'] as const;
export type StorageClass = (typeof STORAGE_CLASSES)[number];

export const SCAN_STATUSES = [
  'UNSCANNED',
  'SCANNING',
  'CLEAN',
  'BLOCKED',
  'SCAN_FAILED',
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const TEMP_RETENTION_HOURS = 168;
export const TEMP_RETENTION_MS = TEMP_RETENTION_HOURS * 3_600_000;

export const STORAGE_DEFAULTS = {
  tempFileMaxMb: 100,
  tempTransferMaxMb: 500,
  tempTotalQuotaMb: 5120, // 5 GB
  marketplaceFileMaxMb: 500,
  marketplaceTotalQuotaMb: 15360, // 15 GB
  warningThresholdPct: 75,
  criticalThresholdPct: 90,
  minFreeDiskReserveBytes: 15 * 1024 * 1024 * 1024, // 15 GB
} as const;

export const DEFAULT_MARKETPLACE_CATEGORIES = [
  { slug: 'ai_skills', label: 'AI Skills', icon: 'Sparkles', defaultType: 'skill' },
  { slug: 'agent_prompts', label: 'Agent Prompts', icon: 'MessageSquareCode', defaultType: 'prompt' },
  { slug: 'websites', label: 'Websites', icon: 'Globe', defaultType: 'website' },
  { slug: 'applications', label: 'Applications', icon: 'AppWindow', defaultType: 'application' },
  { slug: 'browser_extensions', label: 'Browser Extensions', icon: 'Puzzle', defaultType: 'application' },
  { slug: 'automations', label: 'Automations', icon: 'Workflow', defaultType: 'workflow' },
  { slug: 'scripts', label: 'Scripts', icon: 'Terminal', defaultType: 'script' },
  { slug: 'tutorials', label: 'Tutorials', icon: 'BookOpen', defaultType: 'tutorial' },
  { slug: 'workflows', label: 'Workflows', icon: 'GitBranch', defaultType: 'workflow' },
  { slug: 'templates', label: 'Templates', icon: 'LayoutTemplate', defaultType: 'template' },
  { slug: 'resources', label: 'Resources', icon: 'FolderArchive', defaultType: 'resource' },
  { slug: 'experiments', label: 'Experiments', icon: 'FlaskConical', defaultType: 'resource' },
] as const;

export const RESOURCE_TYPES = [
  'skill',
  'prompt',
  'website',
  'application',
  'repository',
  'tutorial',
  'script',
  'workflow',
  'template',
  'resource',
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export function getPrimaryActionForResourceType(type: string): {
  label: string;
  action: 'open_website' | 'copy_prompt' | 'download' | 'view_install' | 'start_learning' | 'open_repo' | 'view_resource';
} {
  switch (type) {
    case 'website':
      return { label: 'Open website', action: 'open_website' };
    case 'prompt':
      return { label: 'Copy prompt', action: 'copy_prompt' };
    case 'application':
    case 'script':
      return { label: 'Download', action: 'download' };
    case 'skill':
      return { label: 'View installation', action: 'view_install' };
    case 'tutorial':
      return { label: 'Start learning', action: 'start_learning' };
    case 'repository':
      return { label: 'Open repository', action: 'open_repo' };
    default:
      return { label: 'Open resource', action: 'view_resource' };
  }
}

export const REQUEST_STATUSES = [
  'requested',
  'claimed',
  'in_development',
  'in_review',
  'published',
  'closed',
] as const;
export type MarketplaceRequestStatus = (typeof REQUEST_STATUSES)[number];

export const EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.msi',
  '.msix',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.scr',
  '.pif',
  '.com',
  '.dll',
  '.sys',
  '.sh',
  '.bash',
  '.zsh',
  '.py',
  '.appimage',
  '.dmg',
  '.pkg',
  '.deb',
  '.rpm',
  '.jar',
]);

export function isExecutableFilename(filename: string): boolean {
  const lower = filename.trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return false;
  return EXECUTABLE_EXTENSIONS.has(lower.slice(dot));
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export type ExpiryBucket = 'healthy' | 'warning' | 'urgent' | 'critical' | 'expired';

export function getExpiryBucket(
  expiresAtIso: string | Date | null | undefined,
  nowMs: number = Date.now()
): { bucket: ExpiryBucket; remainingMs: number; label: string; fractionRemaining: number } {
  if (!expiresAtIso) {
    return { bucket: 'healthy', remainingMs: TEMP_RETENTION_MS, label: 'Permanent', fractionRemaining: 1 };
  }
  const expiresMs = expiresAtIso instanceof Date ? expiresAtIso.getTime() : Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) {
    return { bucket: 'expired', remainingMs: 0, label: 'Expired', fractionRemaining: 0 };
  }
  const remainingMs = Math.max(0, expiresMs - nowMs);
  const fractionRemaining = Math.max(0, Math.min(1, remainingMs / TEMP_RETENTION_MS));

  if (remainingMs <= 0) {
    return { bucket: 'expired', remainingMs: 0, label: 'Expired', fractionRemaining: 0 };
  }

  const totalMinutes = Math.floor(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let label: string;
  if (days >= 1) {
    label = `${days}d ${hours}h left`;
  } else if (hours >= 1) {
    label = `${hours}h ${minutes}m left`;
  } else {
    label = `${Math.max(1, minutes)}m left`;
  }

  const remainingHours = remainingMs / 3_600_000;
  let bucket: ExpiryBucket = 'healthy';
  if (remainingHours < 1) bucket = 'critical';
  else if (remainingHours < 24) bucket = 'urgent';
  else if (remainingHours <= 48) bucket = 'warning';

  return { bucket, remainingMs, label, fractionRemaining };
}

export const PromptVariableDefSchema = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/).max(64),
  label: z.string().min(1).max(80).optional(),
  type: z.enum(['text', 'multiline', 'select', 'number']).default('text'),
  required: z.boolean().default(false),
  defaultValue: z.string().max(4000).optional(),
  exampleValue: z.string().max(4000).optional(),
  options: z.array(z.string().max(120)).max(50).optional(),
  sensitive: z.boolean().default(false),
  description: z.string().max(280).optional(),
});
export type PromptVariableDef = z.infer<typeof PromptVariableDefSchema>;

export const PromptStepSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(120),
  template: z.string().min(1).max(32000),
  notes: z.string().max(2000).optional(),
});
export type PromptStep = z.infer<typeof PromptStepSchema>;

const PROMPT_VAR_REGEX = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export function extractPromptVariables(template: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (!template) return out;
  for (const match of template.matchAll(PROMPT_VAR_REGEX)) {
    const key = match[1];
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function renderPromptTemplate(
  template: string,
  values: Record<string, string | number | undefined | null>,
  defs: PromptVariableDef[] = []
): string {
  const defaultMap = new Map<string, string>();
  for (const def of defs) {
    if (def.defaultValue !== undefined) defaultMap.set(def.key, def.defaultValue);
  }
  return template.replace(PROMPT_VAR_REGEX, (raw, key: string) => {
    const provided = values[key];
    if (provided !== undefined && provided !== null && String(provided).length > 0) {
      return String(provided);
    }
    const defVal = defaultMap.get(key);
    if (defVal !== undefined && defVal.length > 0) {
      return defVal;
    }
    return raw;
  });
}

export const CreateMarketplaceCategorySchema = z.object({
  label: z.string().trim().min(2).max(48),
  icon: z.string().trim().min(1).max(40).default('Folder'),
  defaultType: z.enum(RESOURCE_TYPES).default('resource'),
});

export function slugifyMarketplaceCategory(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function normalizeSemverLike(version: string): string {
  return version.trim().replace(/^v/i, '').slice(0, 32);
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeSemverLike(a).split(/[.-]/).map((s) => (Number.isFinite(Number(s)) ? Number(s) : s));
  const pb = normalizeSemverLike(b).split(/[.-]/).map((s) => (Number.isFinite(Number(s)) ? Number(s) : s));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      if (va !== vb) return va - vb;
    } else {
      const cmp = String(va).localeCompare(String(vb));
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}
