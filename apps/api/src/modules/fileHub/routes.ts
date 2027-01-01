import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DEFAULT_MARKETPLACE_CATEGORIES,
  getExpiryBucket,
  RESOURCE_TYPES,
  TEMP_RETENTION_HOURS,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  fileDownloads,
  fileRecipients,
  fileReuploadRequests,
  fileTransferFiles,
  fileTransferRecipients,
  fileTransfers,
  marketplaceResources,
  marketplaceVersionFiles,
  marketplaceVersions,
  reportAttachments,
  reports,
  storedFiles,
  tasks,
  users,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import {
  copyTempFileToMarketplacePermanent,
  deleteStoredFile,
  getAvailableDiskBytes,
  openStoredFileStream,
  sanitizeOriginalFilename,
} from '../../lib/storage.js';
import { createStreamingZip } from '../../lib/zip.js';
import { getQuotaBytesForClass } from './quota.js';

const REUPLOAD_COOLDOWN_MS = 15 * 60_000;

const CreateTransferSchema = z.object({
  title: z.string().trim().min(1).max(160),
  note: z.string().max(4000).optional().nullable(),
  audienceScope: z.enum(['private', 'workspace']).default('private'),
  recipientIds: z.array(z.string().uuid()).max(10).default([]),
  taskId: z.string().uuid().optional().nullable(),
  fileIds: z.array(z.string().uuid()).min(1).max(20),
});

const ForwardTransferSchema = z.object({
  audienceScope: z.enum(['private', 'workspace']).default('private'),
  recipientIds: z.array(z.string().uuid()).max(10).default([]),
  title: z.string().trim().min(1).max(160).optional(),
  note: z.string().max(2000).optional().nullable(),
});

const BulkDownloadSchema = z.object({
  fileIds: z.array(z.string().uuid()).min(1).max(50),
  archiveName: z.string().trim().min(1).max(120).optional(),
});

const PromoteSchema = z.object({
  title: z.string().trim().min(2).max(160),
  shortDescription: z.string().max(320).default(''),
  categorySlug: z.string().trim().min(2).max(64).default('resources'),
  resourceType: z.enum(RESOURCE_TYPES).default('resource'),
  versionLabel: z.string().trim().min(1).max(32).default('1.0.0'),
  audienceScope: z.enum(['workspace', 'private']).default('workspace'),
  confirmAudience: z.boolean().refine((v) => v === true, 'Explicit audience confirmation is required'),
});

function sanitizeHeaderName(name: string): string {
  return encodeURIComponent(sanitizeOriginalFilename(name));
}

function makeUniqueSlug(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'resource';
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Strict per-file authorization check.
 * Task visibility NEVER grants access to private attachments linked to that task.
 */
export async function canUserAccessFile(
  db: Database,
  file: {
    id: string;
    uploaderId: string;
    storageClass: string;
    audienceScope: string;
  },
  userId: string
): Promise<boolean> {
  if (file.uploaderId === userId) return true;

  if (file.storageClass === 'MARKETPLACE_PERMANENT') {
    if (file.audienceScope === 'workspace') return true;
    const [explicit] = await db
      .select({ userId: fileRecipients.userId })
      .from(fileRecipients)
      .where(and(eq(fileRecipients.fileId, file.id), eq(fileRecipients.userId, userId)))
      .limit(1);
    return Boolean(explicit);
  }

  // TEMPORARY_TRANSFER: explicit audience check only
  if (file.audienceScope === 'workspace') return true;

  const [directRecip] = await db
    .select({ userId: fileRecipients.userId })
    .from(fileRecipients)
    .where(and(eq(fileRecipients.fileId, file.id), eq(fileRecipients.userId, userId)))
    .limit(1);
  if (directRecip) return true;

  // Check linked reports explicitly granting recipient access (or workspace report)
  const linkedReports = await db
    .select({
      senderId: reports.senderId,
      recipientId: reports.recipientId,
    })
    .from(reportAttachments)
    .innerJoin(reports, eq(reports.id, reportAttachments.reportId))
    .where(eq(reportAttachments.fileId, file.id));
  if (
    linkedReports.some(
      (r) => r.senderId === userId || r.recipientId === null || r.recipientId === userId
    )
  ) {
    return true;
  }

  // Check linked file_transfers
  const linkedTransfers = await db
    .select({
      id: fileTransfers.id,
      senderId: fileTransfers.senderId,
      audienceScope: fileTransfers.audienceScope,
    })
    .from(fileTransferFiles)
    .innerJoin(fileTransfers, eq(fileTransfers.id, fileTransferFiles.transferId))
    .where(eq(fileTransferFiles.fileId, file.id));

  for (const t of linkedTransfers) {
    if (t.senderId === userId || t.audienceScope === 'workspace') return true;
    const [tr] = await db
      .select({ userId: fileTransferRecipients.userId })
      .from(fileTransferRecipients)
      .where(and(eq(fileTransferRecipients.transferId, t.id), eq(fileTransferRecipients.userId, userId)))
      .limit(1);
    if (tr) return true;
  }

  return false;
}

export function registerFileHubRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (request: any, reply: any) => Promise<any>
) {
  // ── Unified File Hub listing ─────────────────────────────────────────────
  app.get('/api/files', { preHandler: authenticateRequest }, async (request) => {
    const user = request.authUser!;
    const q = request.query as {
      view?: string;
      search?: string;
      teammateId?: string;
      type?: string;
      taskId?: string;
      expiry?: string;
      sort?: string;
      limit?: string;
      offset?: string;
    };

    const view = q.view || 'all';
    const search = (q.search || '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number(q.limit || 60), 1), 200);
    const offset = Math.max(Number(q.offset || 0), 0);
    const now = new Date();
    const nowMs = now.getTime();

    const rows = await db
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.storageClass, 'TEMPORARY_TRANSFER'))
      .orderBy(desc(storedFiles.createdAt))
      .limit(500);

    const allUsers = await db.select({ id: users.id, name: users.name, displayName: users.displayName, avatarInitials: users.avatarInitials }).from(users);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));

    const accessible: Array<Record<string, unknown>> = [];
    for (const file of rows) {
      const allowed = await canUserAccessFile(db, file, user.userId);
      if (!allowed) continue;

      const isExpired = Boolean(file.deletedAt) || (file.expiresAt ? file.expiresAt.getTime() <= nowMs : false);
      const expiryInfo = getExpiryBucket(file.expiresAt, nowMs);

      // View filtering
      if (view === 'sent' && file.uploaderId !== user.userId) continue;
      if (view === 'received' && file.uploaderId === user.userId) continue;
      if (view === 'expiring' && (isExpired || expiryInfo.remainingMs > 48 * 3_600_000)) continue;
      if (view === 'expired' && !isExpired) continue;

      if (q.teammateId && file.uploaderId !== q.teammateId) continue;
      if (search && !file.originalName.toLowerCase().includes(search)) continue;
      if (q.type) {
        const mime = file.mimeType.toLowerCase();
        if (q.type === 'image' && !mime.startsWith('image/')) continue;
        if (q.type === 'pdf' && mime !== 'application/pdf') continue;
        if (q.type === 'archive' && !mime.includes('zip') && !mime.includes('tar') && !mime.includes('rar')) continue;
        if (q.type === 'doc' && !mime.includes('text') && !mime.includes('word') && !mime.includes('document')) continue;
      }
      if (q.expiry && expiryInfo.bucket !== q.expiry) continue;

      // Linked reports & transfers for taskId / recipient summary
      const linkedReports = await db
        .select({
          id: reports.id,
          title: reports.title,
          taskId: reports.taskId,
          recipientId: reports.recipientId,
        })
        .from(reportAttachments)
        .innerJoin(reports, eq(reports.id, reportAttachments.reportId))
        .where(eq(reportAttachments.fileId, file.id));

      const linkedTransfers = await db
        .select({
          id: fileTransfers.id,
          title: fileTransfers.title,
          taskId: fileTransfers.taskId,
          audienceScope: fileTransfers.audienceScope,
        })
        .from(fileTransferFiles)
        .innerJoin(fileTransfers, eq(fileTransfers.id, fileTransferFiles.transferId))
        .where(eq(fileTransferFiles.fileId, file.id));

      const taskId =
        linkedReports.find((r) => r.taskId)?.taskId ??
        linkedTransfers.find((t) => t.taskId)?.taskId ??
        (file.sourceType === 'task_attachment' ? file.sourceId : null);

      if (q.taskId && taskId !== q.taskId) continue;

      let taskTitle: string | null = null;
      if (taskId) {
        const [t] = await db.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, taskId)).limit(1);
        taskTitle = t?.title ?? null;
      }

      const dls = await db
        .select({ userId: fileDownloads.userId, downloadedAt: fileDownloads.downloadedAt })
        .from(fileDownloads)
        .where(eq(fileDownloads.fileId, file.id));

      const sender = userMap.get(file.uploaderId);
      accessible.push({
        id: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        scanStatus: file.scanStatus,
        isExecutable: file.isExecutable,
        purpose: file.purpose,
        sourceType: file.sourceType ?? (linkedReports.length > 0 ? 'report' : linkedTransfers.length > 0 ? 'direct_transfer' : file.purpose),
        audienceScope: file.audienceScope,
        senderId: file.uploaderId,
        senderName: sender?.displayName ?? sender?.name ?? 'Teammate',
        senderInitials: sender?.avatarInitials ?? (sender?.name ?? 'T').slice(0, 2).toUpperCase(),
        taskId,
        taskTitle,
        reportId: linkedReports[0]?.id ?? null,
        transferId: linkedTransfers[0]?.id ?? null,
        createdAt: file.createdAt.toISOString(),
        expiresAt: file.expiresAt?.toISOString() ?? null,
        deletedAt: file.deletedAt?.toISOString() ?? null,
        isExpired,
        expiry: expiryInfo,
        downloadedByMe: dls.some((d) => d.userId === user.userId),
        downloadCount: new Set(dls.map((d) => d.userId)).size,
        reuploadRequestedAt: file.reuploadRequestedAt?.toISOString() ?? null,
        downloadUrl: `/api/files/${file.id}/content`,
        previewUrl: file.isExecutable ? null : `/api/files/${file.id}/content?inline=1`,
      });
    }

    // Sort
    const sort = q.sort || 'newest';
    accessible.sort((a, b) => {
      if (sort === 'oldest') return String(a.createdAt).localeCompare(String(b.createdAt));
      if (sort === 'largest') return Number(b.sizeBytes) - Number(a.sizeBytes);
      if (sort === 'smallest') return Number(a.sizeBytes) - Number(b.sizeBytes);
      if (sort === 'expiring_soon') {
        const ae = (a.expiry as { remainingMs: number }).remainingMs;
        const be = (b.expiry as { remainingMs: number }).remainingMs;
        return ae - be;
      }
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });

    return {
      total: accessible.length,
      items: accessible.slice(offset, offset + limit),
      serverTime: now.toISOString(),
    };
  });

  // ── Direct / Group Multi-File Transfer ───────────────────────────────────
  app.post('/api/files/transfers', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = CreateTransferSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const { title, note, audienceScope, recipientIds, taskId, fileIds } = parsed.data;
    if (audienceScope === 'private' && recipientIds.length === 0) {
      return reply.code(400).send({ error: 'RECIPIENTS_REQUIRED', message: 'Select at least one recipient for a private transfer.' });
    }

    const fileRows = await db.select().from(storedFiles).where(inArray(storedFiles.id, fileIds));
    if (fileRows.length !== fileIds.length) {
      return reply.code(404).send({ error: 'FILE_NOT_FOUND' });
    }

    const now = Date.now();
    let totalBytes = 0;
    let earliestExpiry = Infinity;
    for (const f of fileRows) {
      if (f.uploaderId !== user.userId && !(await canUserAccessFile(db, f, user.userId))) {
        return reply.code(403).send({ error: 'FORBIDDEN' });
      }
      if (f.storageClass !== 'TEMPORARY_TRANSFER') {
        return reply.code(400).send({ error: 'INVALID_STORAGE_CLASS', message: 'Marketplace permanent files cannot be sent as temporary transfers.' });
      }
      if (f.deletedAt || (f.expiresAt && f.expiresAt.getTime() <= now)) {
        return reply.code(410).send({ error: 'FILE_EXPIRED', message: `"${f.originalName}" has expired.` });
      }
      if (f.scanStatus === 'BLOCKED') {
        return reply.code(403).send({ error: 'FILE_QUARANTINED', message: `"${f.originalName}" is quarantined.` });
      }
      totalBytes += f.sizeBytes;
      if (f.expiresAt) earliestExpiry = Math.min(earliestExpiry, f.expiresAt.getTime());
    }

    const maxTransferBytes = config.MAX_TEMP_TRANSFER_MB * 1024 * 1024;
    if (totalBytes > maxTransferBytes) {
      return reply.code(413).send({
        error: 'TRANSFER_TOO_LARGE',
        message: `Combined transfer exceeds ${config.MAX_TEMP_TRANSFER_MB} MB.`,
      });
    }

    const expiresAt = Number.isFinite(earliestExpiry)
      ? new Date(earliestExpiry)
      : new Date(now + TEMP_RETENTION_HOURS * 3_600_000);

    const transfer = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(fileTransfers)
        .values({
          senderId: user.userId,
          audienceScope,
          title,
          note: note ?? null,
          taskId: taskId ?? null,
          expiresAt,
        })
        .returning();

      for (let i = 0; i < fileRows.length; i++) {
        const f = fileRows[i];
        await tx.insert(fileTransferFiles).values({ transferId: created.id, fileId: f.id, sortOrder: i });
        await tx
          .update(storedFiles)
          .set({
            audienceScope: audienceScope === 'workspace' ? 'workspace' : f.audienceScope,
            sourceType: f.sourceType ?? 'direct_transfer',
            sourceId: f.sourceId ?? created.id,
          })
          .where(eq(storedFiles.id, f.id));

        if (audienceScope === 'private') {
          for (const rid of recipientIds) {
            await tx.insert(fileRecipients).values({ fileId: f.id, userId: rid }).onConflictDoNothing();
          }
        }
      }

      if (audienceScope === 'private') {
        for (const rid of recipientIds) {
          await tx.insert(fileTransferRecipients).values({ transferId: created.id, userId: rid }).onConflictDoNothing();
        }
      }

      return created;
    });

    const notifyTargets =
      audienceScope === 'workspace'
        ? (await db.select({ id: users.id }).from(users)).map((u) => u.id).filter((id) => id !== user.userId)
        : recipientIds.filter((id) => id !== user.userId);

    await notificationService.dispatchToMany(notifyTargets, {
      type: 'file_transfer_received',
      title: `${user.name} shared ${fileRows.length === 1 ? 'a file' : `${fileRows.length} files`}: ${title}`,
      body: `Expires in 7 days — download anytime in File Hub.`,
      actorId: user.userId,
      taskId: taskId ?? null,
      dedupePrefix: `transfer:${transfer.id}`,
      sendEmail: false,
    });

    hub.emitWorkspace('file_transfer:created', { transferId: transfer.id, senderId: user.userId });
    return reply.code(201).send({ transfer });
  });

  // ── Forward existing temporary file WITHOUT resetting expires_at ─────────
  app.post('/api/files/:fileId/forward', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { fileId } = request.params as { fileId: string };
    const parsed = ForwardTransferSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!file) return reply.code(404).send({ error: 'FILE_NOT_FOUND' });
    if (!(await canUserAccessFile(db, file, user.userId))) return reply.code(403).send({ error: 'FORBIDDEN' });
    if (file.storageClass !== 'TEMPORARY_TRANSFER') {
      return reply.code(400).send({ error: 'INVALID_STORAGE_CLASS' });
    }
    if (file.deletedAt || (file.expiresAt && file.expiresAt.getTime() <= Date.now())) {
      return reply.code(410).send({ error: 'FILE_EXPIRED', message: 'Expired files cannot be forwarded.' });
    }

    const { audienceScope, recipientIds, title, note } = parsed.data;
    if (audienceScope === 'private' && recipientIds.length === 0) {
      return reply.code(400).send({ error: 'RECIPIENTS_REQUIRED' });
    }

    const originalExpiresAt = file.expiresAt!;
    const [transfer] = await db
      .insert(fileTransfers)
      .values({
        senderId: user.userId,
        audienceScope,
        title: title || `Forwarded: ${file.originalName}`,
        note: note ?? null,
        expiresAt: originalExpiresAt, // STRICTLY preserves original expires_at
      })
      .returning();

    await db.insert(fileTransferFiles).values({ transferId: transfer.id, fileId: file.id, sortOrder: 0 });
    if (audienceScope === 'workspace') {
      await db.update(storedFiles).set({ audienceScope: 'workspace' }).where(eq(storedFiles.id, file.id));
    } else {
      for (const rid of recipientIds) {
        await db.insert(fileTransferRecipients).values({ transferId: transfer.id, userId: rid }).onConflictDoNothing();
        await db.insert(fileRecipients).values({ fileId: file.id, userId: rid }).onConflictDoNothing();
      }
    }

    const notifyTargets =
      audienceScope === 'workspace'
        ? (await db.select({ id: users.id }).from(users)).map((u) => u.id).filter((id) => id !== user.userId)
        : recipientIds.filter((id) => id !== user.userId);

    await notificationService.dispatchToMany(notifyTargets, {
      type: 'file_transfer_received',
      title: `${user.name} forwarded "${file.originalName}"`,
      body: `Original expiry unchanged (${originalExpiresAt.toISOString()}).`,
      actorId: user.userId,
      dedupePrefix: `forward:${transfer.id}`,
      sendEmail: false,
    });

    return reply.code(201).send({
      transfer,
      expiresAt: originalExpiresAt.toISOString(),
    });
  });

  // ── Bounded streaming ZIP bulk download ──────────────────────────────────
  app.post('/api/files/bulk-download', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const parsed = BulkDownloadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }

    const fileRows = await db.select().from(storedFiles).where(inArray(storedFiles.id, parsed.data.fileIds));
    if (fileRows.length === 0) return reply.code(404).send({ error: 'NO_FILES_FOUND' });

    const nowMs = Date.now();
    const validFiles = [];
    for (const f of fileRows) {
      const allowed = await canUserAccessFile(db, f, user.userId);
      if (!allowed) return reply.code(403).send({ error: 'FORBIDDEN', message: 'You are not authorized to download one or more selected files.' });
      if (f.deletedAt || (f.expiresAt && f.expiresAt.getTime() <= nowMs)) {
        continue; // skip expired inside multi-selection, fail only if none remain
      }
      if (f.scanStatus === 'BLOCKED') continue;
      validFiles.push(f);
    }

    if (validFiles.length === 0) {
      return reply.code(410).send({ error: 'ALL_FILES_EXPIRED', message: 'No available (non-expired) files remain.' });
    }

    // Single available file -> direct stream download
    if (validFiles.length === 1) {
      const single = validFiles[0];
      await db.insert(fileDownloads).values({ fileId: single.id, userId: user.userId, via: 'direct' });
      const stream = await openStoredFileStream(config.UPLOAD_DIR, single.storageKey);
      return reply
        .header('Content-Type', single.mimeType || 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename*=UTF-8''${sanitizeHeaderName(single.originalName)}`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('X-Scan-Status', single.scanStatus)
        .send(stream);
    }

    // Multiple available files -> streaming PKZIP
    for (const f of validFiles) {
      await db.insert(fileDownloads).values({ fileId: f.id, userId: user.userId, via: 'zip' });
    }
    const zipStream = createStreamingZip(
      validFiles.map((f) => ({
        name: f.originalName,
        modifiedAt: f.createdAt,
        stream: () => openStoredFileStream(config.UPLOAD_DIR, f.storageKey),
      }))
    );

    const archiveFilename = sanitizeHeaderName(parsed.data.archiveName || `cadence-files-${validFiles.length}.zip`);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${archiveFilename}`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(zipStream);
  });

  // ── Transfer Details & Download Audit ────────────────────────────────────
  app.get('/api/files/:fileId/details', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { fileId } = request.params as { fileId: string };
    const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!file) return reply.code(404).send({ error: 'FILE_NOT_FOUND' });
    if (!(await canUserAccessFile(db, file, user.userId))) return reply.code(403).send({ error: 'FORBIDDEN' });

    const downloads = await db
      .select({
        userId: fileDownloads.userId,
        via: fileDownloads.via,
        downloadedAt: fileDownloads.downloadedAt,
        name: users.displayName,
        fallbackName: users.name,
      })
      .from(fileDownloads)
      .innerJoin(users, eq(users.id, fileDownloads.userId))
      .where(eq(fileDownloads.fileId, file.id))
      .orderBy(desc(fileDownloads.downloadedAt));

    return {
      file: {
        id: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        scanStatus: file.scanStatus,
        isExecutable: file.isExecutable,
        storageClass: file.storageClass,
        audienceScope: file.audienceScope,
        createdAt: file.createdAt.toISOString(),
        expiresAt: file.expiresAt?.toISOString() ?? null,
        deletedAt: file.deletedAt?.toISOString() ?? null,
        isExpired: Boolean(file.deletedAt) || (file.expiresAt ? file.expiresAt.getTime() <= Date.now() : false),
        expiry: getExpiryBucket(file.expiresAt),
      },
      downloads: downloads.map((d) => ({
        userId: d.userId,
        name: d.name ?? d.fallbackName,
        via: d.via,
        downloadedAt: d.downloadedAt.toISOString(),
      })),
    };
  });

  // ── Request re-upload on expired file (with cooldown) ────────────────────
  app.post('/api/files/:fileId/request-reupload', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { fileId } = request.params as { fileId: string };
    const body = (request.body ?? {}) as { message?: string };
    const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!file) return reply.code(404).send({ error: 'FILE_NOT_FOUND' });
    if (!(await canUserAccessFile(db, file, user.userId))) return reply.code(403).send({ error: 'FORBIDDEN' });
    if (file.uploaderId === user.userId) {
      return reply.code(400).send({ error: 'CANNOT_REQUEST_SELF', message: 'You uploaded this file originally.' });
    }

    const recent = await db
      .select()
      .from(fileReuploadRequests)
      .where(
        and(
          eq(fileReuploadRequests.fileId, file.id),
          eq(fileReuploadRequests.requesterId, user.userId)
        )
      )
      .orderBy(desc(fileReuploadRequests.sentAt))
      .limit(1);

    if (recent.length > 0 && Date.now() - recent[0].sentAt.getTime() < REUPLOAD_COOLDOWN_MS) {
      return reply.code(429).send({ error: 'COOLDOWN_ACTIVE', message: 'Please wait before sending another re-upload request.' });
    }

    const now = new Date();
    await db.insert(fileReuploadRequests).values({
      fileId: file.id,
      requesterId: user.userId,
      senderId: file.uploaderId,
      message: body.message?.slice(0, 280) ?? null,
      sentAt: now,
    });
    await db.update(storedFiles).set({ reuploadRequestedAt: now }).where(eq(storedFiles.id, file.id));

    await notificationService.dispatch({
      userId: file.uploaderId,
      type: 'reupload_requested',
      title: `${user.name} requested a re-upload of "${file.originalName}"`,
      body: body.message?.trim() || 'The previous file expired after 7 days. Open File Hub to share it again.',
      actorId: user.userId,
      sendEmail: false,
    });

    return reply.code(201).send({ ok: true, sentAt: now.toISOString() });
  });

  // ── Explicit Promote to Marketplace (creates NEW permanent copy) ─────────
  app.post('/api/files/:fileId/promote-to-marketplace', { preHandler: authenticateRequest }, async (request, reply) => {
    const user = request.authUser!;
    const { fileId } = request.params as { fileId: string };
    const parsed = PromoteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }

    const [sourceFile] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!sourceFile) return reply.code(404).send({ error: 'FILE_NOT_FOUND' });
    if (!(await canUserAccessFile(db, sourceFile, user.userId))) return reply.code(403).send({ error: 'FORBIDDEN' });
    if (sourceFile.uploaderId !== user.userId) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the file owner can promote it to Marketplace.' });
    }
    if (sourceFile.storageClass !== 'TEMPORARY_TRANSFER') {
      return reply.code(400).send({ error: 'ALREADY_PERMANENT' });
    }
    if (sourceFile.deletedAt || (sourceFile.expiresAt && sourceFile.expiresAt.getTime() <= Date.now())) {
      return reply.code(410).send({ error: 'FILE_EXPIRED', message: 'Expired temporary files cannot be promoted to Marketplace.' });
    }
    if (sourceFile.scanStatus === 'BLOCKED') {
      return reply.code(403).send({ error: 'FILE_QUARANTINED' });
    }

    const { title, shortDescription, categorySlug, resourceType, versionLabel, audienceScope } = parsed.data;
    const now = new Date();

    // Create resource + version + permanent file copy inside isolated marketplace/ dir
    const [resource] = await db
      .insert(marketplaceResources)
      .values({
        slug: makeUniqueSlug(title),
        title,
        shortDescription,
        categorySlug,
        resourceType,
        creatorId: user.userId,
        status: 'published',
        audienceScope,
        publishedAt: now,
        updatedAt: now,
      })
      .returning();

    const [version] = await db
      .insert(marketplaceVersions)
      .values({
        resourceId: resource.id,
        versionLabel,
        releaseNotes: `Promoted from temporary file "${sourceFile.originalName}".`,
        titleSnapshot: title,
        shortDescriptionSnapshot: shortDescription,
        createdBy: user.userId,
        createdAt: now,
      })
      .returning();

    const copied = await copyTempFileToMarketplacePermanent(
      config.UPLOAD_DIR,
      sourceFile.storageKey,
      sourceFile.originalName,
      resource.id,
      version.id
    );

    const [permFile] = await db
      .insert(storedFiles)
      .values({
        uploaderId: user.userId,
        storageKey: copied.storageKey,
        storageClass: 'MARKETPLACE_PERMANENT',
        storageSubdir: copied.storageSubdir,
        originalName: sourceFile.originalName,
        mimeType: sourceFile.mimeType,
        sizeBytes: copied.sizeBytes,
        sha256: copied.sha256,
        scanStatus: sourceFile.scanStatus,
        isExecutable: sourceFile.isExecutable,
        purpose: 'marketplace',
        sourceType: 'marketplace_asset',
        sourceId: resource.id,
        audienceScope,
        promotedFromFileId: sourceFile.id, // provenance preserved
        expiresAt: null, // strictly NULL for MARKETPLACE_PERMANENT
      })
      .returning();

    await db.insert(marketplaceVersionFiles).values({
      versionId: version.id,
      fileId: permFile.id,
      role: 'package',
      sha256: copied.sha256,
      sortOrder: 0,
    });

    await db
      .update(marketplaceResources)
      .set({ currentVersionId: version.id, currentVersionLabel: versionLabel })
      .where(eq(marketplaceResources.id, resource.id));

    return reply.code(201).send({
      resource: { ...resource, currentVersionId: version.id, currentVersionLabel: versionLabel },
      version,
      permanentFile: { id: permFile.id, storageClass: permFile.storageClass, expiresAt: null, sha256: copied.sha256 },
      originalTempFileExpiresAt: sourceFile.expiresAt?.toISOString() ?? null,
    });
  });

  // ── Authorized Storage Overview ──────────────────────────────────────────
  app.get('/api/storage/overview', { preHandler: authenticateRequest }, async (request) => {
    const user = request.authUser!;
    const now = new Date();
    const nowMs = now.getTime();
    const in24hMs = nowMs + 24 * 3_600_000;

    const tempRows = await db
      .select()
      .from(storedFiles)
      .where(and(eq(storedFiles.storageClass, 'TEMPORARY_TRANSFER'), isNull(storedFiles.deletedAt)));

    const mpRows = await db
      .select()
      .from(storedFiles)
      .where(and(eq(storedFiles.storageClass, 'MARKETPLACE_PERMANENT'), isNull(storedFiles.deletedAt)));

    let tempBytes = 0;
    let expiringTodayBytes = 0;
    let expiringTodayCount = 0;
    const largestAuthorized: Array<{
      id: string;
      name: string;
      sizeBytes: number;
      storageClass: string;
      expiresAt: string | null;
    }> = [];

    for (const f of tempRows) {
      if (!(await canUserAccessFile(db, f, user.userId))) continue;
      if (f.expiresAt && f.expiresAt.getTime() <= nowMs) {
        expiringTodayBytes += f.sizeBytes;
        expiringTodayCount += 1;
        continue;
      }
      tempBytes += f.sizeBytes;
      if (f.expiresAt && f.expiresAt.getTime() <= in24hMs) {
        expiringTodayBytes += f.sizeBytes;
        expiringTodayCount += 1;
      }
      largestAuthorized.push({
        id: f.id,
        name: f.originalName,
        sizeBytes: f.sizeBytes,
        storageClass: f.storageClass,
        expiresAt: f.expiresAt?.toISOString() ?? null,
      });
    }

    let mpBytes = 0;
    for (const f of mpRows) {
      if (!(await canUserAccessFile(db, f, user.userId))) continue;
      mpBytes += f.sizeBytes;
      largestAuthorized.push({
        id: f.id,
        name: f.originalName,
        sizeBytes: f.sizeBytes,
        storageClass: f.storageClass,
        expiresAt: null,
      });
    }

    largestAuthorized.sort((a, b) => b.sizeBytes - a.sizeBytes);
    const tempQuotaBytes = getQuotaBytesForClass(config, 'TEMPORARY_TRANSFER');
    const mpQuotaBytes = getQuotaBytesForClass(config, 'MARKETPLACE_PERMANENT');
    const availableDiskBytes = await getAvailableDiskBytes(config.UPLOAD_DIR);

    const tempPct = Math.min(100, Math.round((tempBytes / tempQuotaBytes) * 100));
    const mpPct = Math.min(100, Math.round((mpBytes / mpQuotaBytes) * 100));

    return {
      totalBytes: tempBytes + mpBytes,
      temporary: {
        usedBytes: tempBytes,
        quotaBytes: tempQuotaBytes,
        usedPct: tempPct,
        warningLevel: tempPct >= 90 ? 'critical' : tempPct >= 75 ? 'warning' : 'normal',
      },
      marketplace: {
        usedBytes: mpBytes,
        quotaBytes: mpQuotaBytes,
        usedPct: mpPct,
        warningLevel: mpPct >= 90 ? 'critical' : mpPct >= 75 ? 'warning' : 'normal',
      },
      expiringTodayCount,
      expectedReclaimableBytes: expiringTodayBytes,
      availableDiskBytes,
      minFreeDiskReserveBytes: config.MIN_FREE_DISK_RESERVE_BYTES,
      largestFiles: largestAuthorized.slice(0, 8),
      limits: {
        tempFileMaxMb: config.MAX_UPLOAD_MB,
        tempTransferMaxMb: config.MAX_TEMP_TRANSFER_MB,
        marketplaceFileMaxMb: config.MAX_MARKETPLACE_FILE_MB,
      },
      defaultCategoriesCount: DEFAULT_MARKETPLACE_CATEGORIES.length,
    };
  });
}
