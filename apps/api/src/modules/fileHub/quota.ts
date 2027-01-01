import { and, gt, isNull, lte, sql } from 'drizzle-orm';
import type { StorageClass } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { storedFiles, uploadReservations } from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import { getAvailableDiskBytes } from '../../lib/storage.js';

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: 'QUOTA_EXCEEDED' | 'FREE_DISK_RESERVE_EXCEEDED' | 'FILE_TOO_LARGE';
  message?: string;
  usedBytes: number;
  reservedBytes: number;
  quotaBytes: number;
  availableDiskBytes: number | null;
  reservationId?: string;
}

const ADVISORY_LOCK_KEYS: Record<StorageClass, number> = {
  TEMPORARY_TRANSFER: 9042101,
  MARKETPLACE_PERMANENT: 9042102,
};

export function getQuotaBytesForClass(config: AppConfig, storageClass: StorageClass): number {
  return storageClass === 'MARKETPLACE_PERMANENT'
    ? config.MARKETPLACE_STORAGE_QUOTA_MB * 1024 * 1024
    : config.TEMP_STORAGE_QUOTA_MB * 1024 * 1024;
}

export function getMaxFileBytesForClass(config: AppConfig, storageClass: StorageClass): number {
  return storageClass === 'MARKETPLACE_PERMANENT'
    ? config.MAX_MARKETPLACE_FILE_MB * 1024 * 1024
    : config.MAX_UPLOAD_MB * 1024 * 1024;
}

/**
 * Race-safe upload quota & free-disk reserve reservation using a PostgreSQL advisory transaction lock.
 */
export async function reserveStorageQuota(
  db: Database,
  config: AppConfig,
  userId: string,
  storageClass: StorageClass,
  requestedBytes: number,
  now = new Date()
): Promise<QuotaCheckResult> {
  const maxFileBytes = getMaxFileBytesForClass(config, storageClass);
  const quotaBytes = getQuotaBytesForClass(config, storageClass);
  const availableDiskBytes = await getAvailableDiskBytes(config.UPLOAD_DIR);

  if (requestedBytes > maxFileBytes) {
    return {
      allowed: false,
      reason: 'FILE_TOO_LARGE',
      message: `File exceeds the ${Math.round(maxFileBytes / (1024 * 1024))} MB limit for ${storageClass === 'MARKETPLACE_PERMANENT' ? 'Marketplace' : 'temporary transfers'}.`,
      usedBytes: 0,
      reservedBytes: 0,
      quotaBytes,
      availableDiskBytes,
    };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS[storageClass]})`);

    // Clear stale reservations
    await tx.delete(uploadReservations).where(lte(uploadReservations.expiresAt, now));

    const [usedRow] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${storedFiles.sizeBytes}), 0)` })
      .from(storedFiles)
      .where(and(sql`${storedFiles.storageClass} = ${storageClass}`, isNull(storedFiles.deletedAt)));

    const [resRow] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${uploadReservations.reservedBytes}), 0)` })
      .from(uploadReservations)
      .where(and(sql`${uploadReservations.storageClass} = ${storageClass}`, gt(uploadReservations.expiresAt, now)));

    const usedBytes = Number(usedRow?.total ?? 0);
    const reservedBytes = Number(resRow?.total ?? 0);

    if (availableDiskBytes !== null && availableDiskBytes - requestedBytes < config.MIN_FREE_DISK_RESERVE_BYTES) {
      return {
        allowed: false,
        reason: 'FREE_DISK_RESERVE_EXCEEDED',
        message: 'Insufficient free disk reserve on the server. Free up space or wait for expired files to purge.',
        usedBytes,
        reservedBytes,
        quotaBytes,
        availableDiskBytes,
      };
    }

    if (usedBytes + reservedBytes + requestedBytes > quotaBytes) {
      return {
        allowed: false,
        reason: 'QUOTA_EXCEEDED',
        message: `${storageClass === 'MARKETPLACE_PERMANENT' ? 'Marketplace' : 'Temporary transfer'} storage quota exceeded (${Math.round(quotaBytes / (1024 * 1024))} MB limit).`,
        usedBytes,
        reservedBytes,
        quotaBytes,
        availableDiskBytes,
      };
    }

    const [reservation] = await tx
      .insert(uploadReservations)
      .values({
        userId,
        storageClass,
        reservedBytes: requestedBytes,
        expiresAt: new Date(now.getTime() + 10 * 60_000),
      })
      .returning({ id: uploadReservations.id });

    return {
      allowed: true,
      usedBytes,
      reservedBytes,
      quotaBytes,
      availableDiskBytes,
      reservationId: reservation.id,
    };
  });
}

export async function releaseStorageReservation(db: Database, reservationId?: string): Promise<void> {
  if (!reservationId) return;
  await db.delete(uploadReservations).where(sql`${uploadReservations.id} = ${reservationId}`).catch(() => {});
}
