import { z } from 'zod';
import {
  DEFAULT_COMPANION_DISCONNECT_MINUTES,
  DEFAULT_DAILY_COMMIT_CAP,
  DEFAULT_IDLE_AUTO_PAUSE_MINUTES,
  MAX_WORKSPACE_MEMBERS,
  STORAGE_DEFAULTS,
  TEMP_RETENTION_HOURS,
} from '@tracker/shared';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.string().default('http://localhost:3000'),
  PUBLIC_API_URL: z.string().optional().default(''),
  JWT_SECRET: z.string().min(32),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  MAX_WORKSPACE_MEMBERS: z.coerce.number().int().min(1).max(MAX_WORKSPACE_MEMBERS).default(20),
  DAILY_COMMIT_CAP: z.coerce.number().int().min(1).max(20).default(DEFAULT_DAILY_COMMIT_CAP),
  IDLE_AUTO_PAUSE_MINUTES: z.coerce.number().int().min(1).max(120).default(DEFAULT_IDLE_AUTO_PAUSE_MINUTES),
  COMPANION_DISCONNECT_MINUTES: z.coerce.number().int().min(1).max(60).default(DEFAULT_COMPANION_DISCONNECT_MINUTES),
  // Approved storage limits & retention
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(1000).default(STORAGE_DEFAULTS.tempFileMaxMb),
  MAX_TEMP_TRANSFER_MB: z.coerce.number().int().min(1).max(2048).default(STORAGE_DEFAULTS.tempTransferMaxMb),
  TEMP_STORAGE_QUOTA_MB: z.coerce.number().int().min(1).max(102400).default(STORAGE_DEFAULTS.tempTotalQuotaMb),
  MAX_MARKETPLACE_FILE_MB: z.coerce.number().int().min(1).max(2048).default(STORAGE_DEFAULTS.marketplaceFileMaxMb),
  MARKETPLACE_STORAGE_QUOTA_MB: z.coerce.number().int().min(1).max(204800).default(STORAGE_DEFAULTS.marketplaceTotalQuotaMb),
  MIN_FREE_DISK_RESERVE_BYTES: z.coerce.number().int().min(0).default(STORAGE_DEFAULTS.minFreeDiskReserveBytes),
  TEMP_RETENTION_HOURS: z.coerce.number().int().min(1).max(2160).default(TEMP_RETENTION_HOURS),
  REPORT_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // Optional ClamAV daemon integration (default disabled -> truthful UNSCANNED status)
  CLAMAV_HOST: z.string().optional().default(''),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  // Push & Email
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().optional().default('mailto:alerts@example.com'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: z.enum(['true','false']).default('false').transform(value => value === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default('Tracker Alerts <alerts@example.com>'),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return EnvSchema.parse(env);
}
