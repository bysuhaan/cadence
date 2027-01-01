import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import {
  fileDownloads,
  reportAttachments,
  reports,
  storedFiles,
  taskBlockers,
  tasks,
  teamUpdates,
  users,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import {
  deleteStoredFile,
  openStoredFileStream,
  readStoredFile,
  saveMultipartFile,
} from '../../lib/storage.js';
import { createStreamingZip } from '../../lib/zip.js';
import { releaseStorageReservation, reserveStorageQuota } from '../fileHub/quota.js';
import { canUserAccessFile } from '../fileHub/routes.js';

export const MAX_ATTACHMENTS_PER_REPORT = 10;
export const MAX_TOTAL_SUBMISSION_MB = 500;

interface HydratedAttachment {
  id: string;
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder: number;
  expiresAt: string | null;
  deletedAt: string | null;
  isExpired: boolean;
  previewUrl: string;
  downloadUrl: string;
}

function canAccessReport(
  report: { senderId: string; recipientId: string | null },
  userId: string
): boolean {
  return (
    report.senderId === userId ||
    report.recipientId === null ||
    report.recipientId === userId
  );
}

function isFileExpired(
  fileRow: { deletedAt: Date | null; expiresAt: Date | null } | null | undefined,
  report?: { expiredAt: Date | null; expiresAt: Date } | null
): boolean {
  const now = Date.now();
  if (!fileRow || fileRow.deletedAt) return true;
  if (report) {
    if (report.expiredAt || report.expiresAt.getTime() <= now) return true;
  }
  if (fileRow.expiresAt && fileRow.expiresAt.getTime() <= now) return true;
  return false;
}

function toSafeAttachment(
  fileRow: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: Date | null;
    deletedAt: Date | null;
  },
  reportId: string,
  sortOrder: number,
  report: { expiredAt: Date | null; expiresAt: Date }
): HydratedAttachment {
  const expired = isFileExpired(fileRow, report);
  return {
    id: fileRow.id,
    fileId: fileRow.id,
    originalName: fileRow.originalName,
    mimeType: fileRow.mimeType,
    sizeBytes: fileRow.sizeBytes,
    sortOrder,
    expiresAt: (fileRow.expiresAt ?? report.expiresAt)?.toISOString() ?? null,
    deletedAt: fileRow.deletedAt?.toISOString() ?? null,
    isExpired: expired,
    previewUrl: `/api/reports/${reportId}/attachments/${fileRow.id}/download?inline=1`,
    downloadUrl: `/api/reports/${reportId}/attachments/${fileRow.id}/download`,
  };
}

function sanitizeDownloadFilename(name: string): string {
  return encodeURIComponent(name.replace(/[\r\n"]/g, '_'));
}

function parseUuidArray(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v ?? '').trim()).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parseUuidArray(parsed);
    } catch {
      // single UUID string fallback
      return /^[0-9a-f-]{36}$/i.test(trimmed) ? [trimmed] : [];
    }
  }
  return [];
}

export function registerReportRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  const maxFileBytes = config.MAX_UPLOAD_MB * 1024 * 1024;
  const maxTotalBytes = MAX_TOTAL_SUBMISSION_MB * 1024 * 1024;

  async function canUserAccessStoredFile(fileId: string, userId: string): Promise<{ allowed: boolean; report?: typeof reports.$inferSelect | null }> {
    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!fileRow) return { allowed: false };
    if (fileRow.uploaderId === userId) return { allowed: true };

    // Check linked reports (via report_attachments or legacy reports.file_id)
    const linkedJoins = await db
      .select({ report: reports })
      .from(reportAttachments)
      .innerJoin(reports, eq(reportAttachments.reportId, reports.id))
      .where(eq(reportAttachments.fileId, fileId));

    const legacyReports = await db
      .select()
      .from(reports)
      .where(eq(reports.fileId, fileId));

    const allReports = [...linkedJoins.map((j) => j.report), ...legacyReports];
    if (allReports.length > 0) {
      const accessible = allReports.find((r) => canAccessReport(r, userId));
      if (accessible) return { allowed: true, report: accessible };
      return { allowed: false };
    }

    // Check workspace-visible tasks (proof / attachments), blockers, or team updates
    const allTasks = await db
      .select({ id: tasks.id, proofFileId: tasks.proofFileId, attachmentFileIds: tasks.attachmentFileIds })
      .from(tasks);
    if (
      allTasks.some(
        (t) =>
          t.proofFileId === fileId ||
          (Array.isArray(t.attachmentFileIds) && t.attachmentFileIds.includes(fileId))
      )
    ) {
      return { allowed: true };
    }

    const allBlockers = await db
      .select({ id: taskBlockers.id, attachmentFileIds: taskBlockers.attachmentFileIds })
      .from(taskBlockers);
    if (allBlockers.some((b) => Array.isArray(b.attachmentFileIds) && b.attachmentFileIds.includes(fileId))) {
      return { allowed: true };
    }

    const allUpdates = await db
      .select({ id: teamUpdates.id, attachmentFileId: teamUpdates.attachmentFileId, attachmentFileIds: teamUpdates.attachmentFileIds })
      .from(teamUpdates);
    if (
      allUpdates.some(
        (u) =>
          u.attachmentFileId === fileId ||
          (Array.isArray(u.attachmentFileIds) && u.attachmentFileIds.includes(fileId))
      )
    ) {
      return { allowed: true };
    }

    return { allowed: false };
  }

  async function hydrateReportAttachmentsMap(
    reportRows: Array<typeof reports.$inferSelect>
  ): Promise<Map<string, HydratedAttachment[]>> {
    const map = new Map<string, HydratedAttachment[]>();
    if (reportRows.length === 0) return map;

    const reportIds = reportRows.map((r) => r.id);
    const reportById = new Map(reportRows.map((r) => [r.id, r]));

    const joined = await db
      .select({
        reportId: reportAttachments.reportId,
        sortOrder: reportAttachments.sortOrder,
        file: storedFiles,
      })
      .from(reportAttachments)
      .innerJoin(storedFiles, eq(reportAttachments.fileId, storedFiles.id))
      .where(inArray(reportAttachments.reportId, reportIds))
      .orderBy(asc(reportAttachments.sortOrder), asc(reportAttachments.createdAt));

    for (const row of joined) {
      const rep = reportById.get(row.reportId);
      if (!rep) continue;
      const list = map.get(row.reportId) ?? [];
      list.push(toSafeAttachment(row.file, row.reportId, row.sortOrder, rep));
      map.set(row.reportId, list);
    }

    // Legacy fallback if a report has file_id without a join row
    const missingLegacyIds = reportRows
      .filter((r) => r.fileId && !map.has(r.id))
      .map((r) => r.fileId!)
      .filter(Boolean);
    if (missingLegacyIds.length > 0) {
      const legacyFiles = await db
        .select()
        .from(storedFiles)
        .where(inArray(storedFiles.id, missingLegacyIds));
      const legacyMap = new Map(legacyFiles.map((f) => [f.id, f]));
      for (const rep of reportRows) {
        if (rep.fileId && !map.has(rep.id)) {
          const f = legacyMap.get(rep.fileId);
          if (f) map.set(rep.id, [toSafeAttachment(f, rep.id, 0, rep)]);
        }
      }
    }

    return map;
  }

  // Independent staged file upload (for per-file progress, cancel, retry & multi-attachment flows)
  app.post('/api/files/upload', { preHandler: authenticateRequest }, async (request, reply) => {
    const userId = request.authUser!.userId;
    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'MULTIPART_REQUIRED' });
    }

    let purpose: 'report' | 'proof' | 'blocker' | 'update' | 'transfer' = 'report';
    let audienceScope: 'private' | 'workspace' = 'private';
    let savedMeta: Awaited<ReturnType<typeof saveMultipartFile>> | null = null;
    const contentLengthHeader = Number(request.headers['content-length'] ?? 0);
    const reserveEstimate = Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
      ? Math.min(contentLengthHeader, maxFileBytes)
      : 1024;
    const quota = await reserveStorageQuota(db, config, userId, 'TEMPORARY_TRANSFER', reserveEstimate);
    if (!quota.allowed) {
      return reply.code(quota.reason === 'FILE_TOO_LARGE' ? 413 : 507).send({
        error: quota.reason,
        message: quota.message,
      });
    }

    try {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          savedMeta = await saveMultipartFile({
            uploadDir: config.UPLOAD_DIR,
            filePart: part,
            maxBytes: maxFileBytes,
            storageClass: 'TEMPORARY_TRANSFER',
            clam: {
              host: config.CLAMAV_HOST,
              port: config.CLAMAV_PORT,
              timeoutMs: config.CLAMAV_TIMEOUT_MS,
            },
          });
        } else if (part.fieldname === 'purpose') {
          const v = String(part.value ?? '').trim();
          if (v === 'proof' || v === 'blocker' || v === 'update' || v === 'report' || v === 'transfer') {
            purpose = v;
          }
        } else if (part.fieldname === 'audienceScope') {
          const v = String(part.value ?? '').trim();
          if (v === 'workspace' || v === 'private') audienceScope = v;
        }
      }
    } catch (err: unknown) {
      await releaseStorageReservation(db, quota.reservationId);
      if ((err as Error & { code?: string }).code === 'FILE_TOO_LARGE') {
        return reply.code(413).send({
          error: 'FILE_TOO_LARGE',
          message: `Maximum file size is ${config.MAX_UPLOAD_MB} MB per file.`,
        });
      }
      throw err;
    } finally {
      await releaseStorageReservation(db, quota.reservationId);
    }

    if (!savedMeta) {
      return reply.code(400).send({ error: 'FILE_REQUIRED', message: 'No file received.' });
    }

    const expiresAt = new Date(Date.now() + config.TEMP_RETENTION_HOURS * 3_600_000);
    const [savedFile] = await db
      .insert(storedFiles)
      .values({
        uploaderId: userId,
        storageKey: savedMeta.storageKey,
        storageClass: 'TEMPORARY_TRANSFER',
        storageSubdir: savedMeta.storageSubdir,
        originalName: savedMeta.originalName,
        mimeType: savedMeta.mimeType,
        sizeBytes: savedMeta.sizeBytes,
        sha256: savedMeta.sha256,
        scanStatus: savedMeta.scanStatus,
        scanDetail: savedMeta.scanDetail,
        isExecutable: savedMeta.isExecutable,
        purpose,
        sourceType: purpose === 'report' ? 'report' : purpose === 'proof' ? 'proof' : purpose === 'transfer' ? 'direct_transfer' : purpose,
        audienceScope,
        expiresAt,
      })
      .returning();

    if (savedMeta.scanStatus === 'BLOCKED') {
      return reply.code(422).send({
        error: 'FILE_QUARANTINED',
        message: `"${savedMeta.originalName}" was blocked by the malware scanner and quarantined.`,
        scanStatus: savedMeta.scanStatus,
      });
    }

    return reply.code(201).send({
      file: {
        id: savedFile.id,
        fileId: savedFile.id,
        originalName: savedFile.originalName,
        mimeType: savedFile.mimeType,
        sizeBytes: savedFile.sizeBytes,
        sha256: savedFile.sha256,
        scanStatus: savedFile.scanStatus,
        isExecutable: savedFile.isExecutable,
        storageClass: savedFile.storageClass,
        purpose: savedFile.purpose,
        expiresAt: savedFile.expiresAt?.toISOString() ?? null,
        deletedAt: null,
        isExpired: false,
        previewUrl: savedFile.isExecutable ? null : `/api/files/${savedFile.id}/content?inline=1`,
        downloadUrl: `/api/files/${savedFile.id}/content`,
      },
    });
  });

  app.delete('/api/files/:fileId', { preHandler: authenticateRequest }, async (request, reply) => {
    const { fileId } = request.params as { fileId: string };
    const userId = request.authUser!.userId;
    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!fileRow) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (fileRow.uploaderId !== userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const [attached] = await db
      .select({ id: reportAttachments.id })
      .from(reportAttachments)
      .where(eq(reportAttachments.fileId, fileId))
      .limit(1);
    if (attached) {
      return reply.code(409).send({ error: 'FILE_IN_USE' });
    }

    await db.update(storedFiles).set({ deletedAt: new Date() }).where(eq(storedFiles.id, fileId));
    await deleteStoredFile(config.UPLOAD_DIR, fileRow.storageKey).catch(() => {});
    return { ok: true };
  });

  // Authorized file preview / download (for staged uploads, task files, proofs, updates, blockers)
  app.get('/api/files/:fileId/content', { preHandler: authenticateRequest }, async (request, reply) => {
    const { fileId } = request.params as { fileId: string };
    const q = request.query as { inline?: string };
    const userId = request.authUser!.userId;

    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (!fileRow) return reply.code(404).send({ error: 'NOT_FOUND' });

    const access = await canUserAccessStoredFile(fileId, userId);
    const hubAllowed = access.allowed || (await canUserAccessFile(db, fileRow, userId));
    if (!hubAllowed) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    if (isFileExpired(fileRow, access.report)) {
      return reply.code(410).send({
        error: 'FILE_EXPIRED',
        message: 'This file expired and was deleted after the 7-day retention window.',
      });
    }

    if (fileRow!.scanStatus === 'BLOCKED') {
      return reply.code(403).send({
        error: 'FILE_QUARANTINED',
        message: 'This file was blocked by the malware scanner and quarantined.',
      });
    }

    try {
      const stream = await openStoredFileStream(config.UPLOAD_DIR, fileRow!.storageKey);
      const safeInlineMime =
        !fileRow!.isExecutable &&
        /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf|text\/plain)$/i.test(fileRow!.mimeType);
      const isInline = q.inline === '1' && safeInlineMime;
      if (!isInline) {
        await db.insert(fileDownloads).values({
          fileId: fileRow!.id,
          userId,
          via: fileRow!.storageClass === 'MARKETPLACE_PERMANENT' ? 'marketplace' : 'direct',
        });
      }
      reply.header('Content-Type', fileRow!.mimeType || 'application/octet-stream');
      reply.header(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${sanitizeDownloadFilename(fileRow!.originalName)}"`
      );
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Scan-Status', fileRow!.scanStatus);
      if (isInline) {
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
      }
      reply.header('Cache-Control', 'private, max-age=300');
      return reply.send(stream);
    } catch {
      return reply.code(410).send({ error: 'FILE_MISSING' });
    }
  });

  app.get('/api/reports', { preHandler: authenticateRequest }, async (request) => {
    const userId = request.authUser!.userId;
    const rows = await db
      .select({
        report: reports,
        file: {
          id: storedFiles.id,
          originalName: storedFiles.originalName,
          mimeType: storedFiles.mimeType,
          sizeBytes: storedFiles.sizeBytes,
          deletedAt: storedFiles.deletedAt,
        },
      })
      .from(reports)
      .leftJoin(storedFiles, eq(reports.fileId, storedFiles.id))
      .where(
        or(
          eq(reports.senderId, userId),
          isNull(reports.recipientId),
          eq(reports.recipientId, userId)
        )
      )
      .orderBy(desc(reports.createdAt));

    const attachmentsMap = await hydrateReportAttachmentsMap(rows.map((r) => r.report));

    return {
      serverTime: new Date().toISOString(),
      limits: {
        maxFileMb: config.MAX_UPLOAD_MB,
        maxFilesPerReport: MAX_ATTACHMENTS_PER_REPORT,
        maxTotalMb: MAX_TOTAL_SUBMISSION_MB,
      },
      reports: rows.map((r) => {
        const attachments = attachmentsMap.get(r.report.id) ?? [];
        const first = attachments[0] ?? null;
        return {
          ...r.report,
          file: r.file?.id
            ? r.file
            : first
              ? {
                  id: first.fileId,
                  originalName: first.originalName,
                  mimeType: first.mimeType,
                  sizeBytes: first.sizeBytes,
                  deletedAt: first.deletedAt,
                }
              : null,
          attachments,
          attachmentCount: attachments.length,
          totalSizeBytes: attachments.reduce((sum, a) => sum + a.sizeBytes, 0),
        };
      }),
    };
  });

  app.post('/api/reports', { preHandler: authenticateRequest }, async (request, reply) => {
    const senderId = request.authUser!.userId;
    let title = '';
    let summaryNote: string | null = null;
    let externalUrl: string | null = null;
    let taskId: string | null = null;
    let recipientId: string | null = null;
    const requestedFileIds: string[] = [];
    const uploadedFiles: Array<Awaited<ReturnType<typeof saveMultipartFile>>> = [];
    let uploadedBytes = 0;

    if (request.isMultipart()) {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          if (uploadedFiles.length + requestedFileIds.length >= MAX_ATTACHMENTS_PER_REPORT) {
            return reply.code(400).send({
              error: 'TOO_MANY_FILES',
              message: `Maximum ${MAX_ATTACHMENTS_PER_REPORT} files per report.`,
            });
          }
          try {
            const saved = await saveMultipartFile(config.UPLOAD_DIR, part, maxFileBytes);
            uploadedBytes += saved.sizeBytes;
            if (uploadedBytes > maxTotalBytes) {
              await deleteStoredFile(config.UPLOAD_DIR, saved.storageKey).catch(() => {});
              return reply.code(413).send({
                error: 'TOTAL_SIZE_EXCEEDED',
                message: `Combined attachment size exceeds ${MAX_TOTAL_SUBMISSION_MB} MB.`,
              });
            }
            uploadedFiles.push(saved);
          } catch (err: unknown) {
            if ((err as Error & { code?: string }).code === 'FILE_TOO_LARGE') {
              return reply.code(413).send({
                error: 'FILE_TOO_LARGE',
                message: `Maximum upload size is ${config.MAX_UPLOAD_MB} MB per file.`,
              });
            }
            throw err;
          }
        } else {
          const val = String(part.value ?? '').trim();
          if (part.fieldname === 'title') title = val;
          else if (part.fieldname === 'summaryNote') summaryNote = val || null;
          else if (part.fieldname === 'externalUrl') externalUrl = val || null;
          else if (part.fieldname === 'taskId') taskId = val || null;
          else if (part.fieldname === 'recipientId') recipientId = val && val !== 'team' ? val : null;
          else if (part.fieldname === 'fileIds' || part.fieldname === 'existingFileIds' || part.fieldname === 'fileId') {
            for (const fid of parseUuidArray(val)) {
              if (!requestedFileIds.includes(fid)) requestedFileIds.push(fid);
            }
          }
        }
      }
    } else {
      const body = (request.body ?? {}) as Record<string, unknown>;
      title = typeof body.title === 'string' ? body.title.trim() : '';
      summaryNote = typeof body.summaryNote === 'string' ? body.summaryNote.trim() || null : null;
      externalUrl = typeof body.externalUrl === 'string' ? body.externalUrl.trim() || null : null;
      taskId = typeof body.taskId === 'string' ? body.taskId.trim() || null : null;
      recipientId =
        typeof body.recipientId === 'string' && body.recipientId.trim() && body.recipientId !== 'team'
          ? body.recipientId.trim()
          : null;
      for (const fid of [...parseUuidArray(body.fileIds), ...parseUuidArray(body.fileId)]) {
        if (!requestedFileIds.includes(fid)) requestedFileIds.push(fid);
      }
    }

    if (!title) {
      return reply.code(400).send({ error: 'TITLE_REQUIRED' });
    }
    if (recipientId) {
      const [rec] = await db.select({ id: users.id }).from(users).where(eq(users.id, recipientId)).limit(1);
      if (!rec) return reply.code(404).send({ error: 'RECIPIENT_NOT_FOUND' });
    }

    if (requestedFileIds.length + uploadedFiles.length > MAX_ATTACHMENTS_PER_REPORT) {
      return reply.code(400).send({
        error: 'TOO_MANY_FILES',
        message: `Maximum ${MAX_ATTACHMENTS_PER_REPORT} files per report.`,
      });
    }

    const expiresAt = new Date(Date.now() + config.REPORT_TTL_DAYS * 24 * 3600 * 1000);
    const attachedRows: Array<typeof storedFiles.$inferSelect> = [];

    // Validate & authorize existing/pre-uploaded fileIds
    if (requestedFileIds.length > 0) {
      const dbFiles = await db
        .select()
        .from(storedFiles)
        .where(inArray(storedFiles.id, requestedFileIds));
      const byId = new Map(dbFiles.map((f) => [f.id, f]));
      let totalExistingBytes = uploadedBytes;
      for (const fid of requestedFileIds) {
        const f = byId.get(fid);
        if (!f || f.deletedAt) {
          return reply.code(404).send({ error: 'ATTACHMENT_NOT_FOUND', fileId: fid });
        }
        const access = await canUserAccessStoredFile(fid, senderId);
        if (!access.allowed) {
          return reply.code(403).send({ error: 'FORBIDDEN', message: 'You do not have access to one of the selected files.' });
        }
        totalExistingBytes += f.sizeBytes;
        if (totalExistingBytes > maxTotalBytes) {
          return reply.code(413).send({
            error: 'TOTAL_SIZE_EXCEEDED',
            message: `Combined attachment size exceeds ${MAX_TOTAL_SUBMISSION_MB} MB.`,
          });
        }
        attachedRows.push(f);
      }
    }

    // Persist any direct multipart uploaded files
    for (const up of uploadedFiles) {
      const [savedFile] = await db
        .insert(storedFiles)
        .values({
          uploaderId: senderId,
          storageKey: up.storageKey,
          originalName: up.originalName,
          mimeType: up.mimeType,
          sizeBytes: up.sizeBytes,
          purpose: 'report',
          expiresAt,
        })
        .returning();
      attachedRows.push(savedFile);
    }

    const firstFile = attachedRows[0] ?? null;
    const [report] = await db
      .insert(reports)
      .values({
        taskId,
        senderId,
        recipientId,
        title,
        summaryNote,
        externalUrl,
        fileId: firstFile?.id ?? null,
        expiresAt,
      })
      .returning();

    if (attachedRows.length > 0) {
      await db.insert(reportAttachments).values(
        attachedRows.map((f, idx) => ({
          reportId: report.id,
          fileId: f.id,
          sortOrder: idx,
        }))
      );
    }

    const attachments = attachedRows.map((f, idx) => toSafeAttachment(f, report.id, idx, report));

    // One grouped notification per report
    const notifyUserIds = recipientId
      ? [recipientId]
      : (await db.select({ id: users.id }).from(users).where(ne(users.id, senderId))).map((u) => u.id);

    const fileSummary =
      attachments.length > 1
        ? `${attachments.length} files attached · `
        : attachments.length === 1
          ? '1 file attached · '
          : '';

    await notificationService.dispatchToMany(notifyUserIds, {
      type: 'report_submitted',
      title: `${request.authUser!.name} shared a report: ${report.title}`,
      body: `${fileSummary}Deletes in ${config.REPORT_TTL_DAYS} days — download soon to keep a local copy.`,
      taskId: report.taskId,
      reportId: report.id,
      actorId: senderId,
    });

    const eventPayload = { report, file: firstFile, attachments };
    if (recipientId) {
      hub.emitUser(recipientId, 'report:created', eventPayload);
      hub.emitUser(senderId, 'report:created', eventPayload);
    } else {
      hub.emitWorkspace('report:created', eventPayload);
    }
    if (taskId) {
      if (recipientId) {
        hub.emitUser(recipientId, 'task:files_updated', { taskId });
        hub.emitUser(senderId, 'task:files_updated', { taskId });
      } else {
        hub.emitWorkspace('task:files_updated', { taskId });
      }
    }

    return reply.code(201).send({
      report: {
        ...report,
        file: firstFile,
        attachments,
        attachmentCount: attachments.length,
        totalSizeBytes: attachments.reduce((sum, a) => sum + a.sizeBytes, 0),
      },
      file: firstFile,
      attachments,
    });
  });

  // Download single attachment inside a report (supports ?inline=1 for previews/thumbnails)
  app.get('/api/reports/:id/attachments/:fileId/download', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id, fileId } = request.params as { id: string; fileId: string };
    const q = request.query as { inline?: string };
    const userId = request.authUser!.userId;

    const [report] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
    if (!report) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (!canAccessReport(report, userId)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const [joinRow] = await db
      .select()
      .from(reportAttachments)
      .where(and(eq(reportAttachments.reportId, id), eq(reportAttachments.fileId, fileId)))
      .limit(1);

    if (!joinRow && report.fileId !== fileId) {
      return reply.code(404).send({ error: 'ATTACHMENT_NOT_FOUND' });
    }

    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
    if (isFileExpired(fileRow, report)) {
      return reply.code(410).send({
        error: 'REPORT_EXPIRED',
        message: 'This report file expired and was deleted after the 7-day retention window.',
      });
    }

    try {
      const buffer = await readStoredFile(config.UPLOAD_DIR, fileRow!.storageKey);
      const isInline = q.inline === '1' && /^image\/|^application\/pdf|^text\//i.test(fileRow!.mimeType);
      reply.header('Content-Type', fileRow!.mimeType);
      reply.header(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${sanitizeDownloadFilename(fileRow!.originalName)}"`
      );
      reply.header('Cache-Control', 'private, max-age=300');
      return reply.send(buffer);
    } catch {
      return reply.code(410).send({ error: 'REPORT_FILE_MISSING' });
    }
  });

  // Download all available non-expired attachments in a grouped report as a ZIP archive
  app.get('/api/reports/:id/download-all', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;

    const [report] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
    if (!report) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (!canAccessReport(report, userId)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const joined = await db
      .select({ sortOrder: reportAttachments.sortOrder, file: storedFiles })
      .from(reportAttachments)
      .innerJoin(storedFiles, eq(reportAttachments.fileId, storedFiles.id))
      .where(eq(reportAttachments.reportId, id))
      .orderBy(asc(reportAttachments.sortOrder), asc(reportAttachments.createdAt));

    const candidateFiles = joined.map((j) => j.file);
    if (candidateFiles.length === 0 && report.fileId) {
      const [legacy] = await db.select().from(storedFiles).where(eq(storedFiles.id, report.fileId)).limit(1);
      if (legacy) candidateFiles.push(legacy);
    }

    if (candidateFiles.length === 0) {
      return reply.code(404).send({ error: 'NO_FILES_ATTACHED' });
    }

    const validFiles = candidateFiles.filter((fileRow) => !isFileExpired(fileRow, report) && fileRow.scanStatus !== 'BLOCKED');
    if (validFiles.length === 0) {
      return reply.code(410).send({
        error: 'REPORT_EXPIRED',
        message: 'All files in this report have expired or been removed.',
      });
    }

    // Single available file -> stream original directly
    if (validFiles.length === 1) {
      const single = validFiles[0];
      await db.insert(fileDownloads).values({ fileId: single.id, userId, via: 'direct' });
      const stream = await openStoredFileStream(config.UPLOAD_DIR, single.storageKey);
      reply.header('Content-Type', single.mimeType);
      reply.header('Content-Disposition', `attachment; filename="${sanitizeDownloadFilename(single.originalName)}"`);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Scan-Status', single.scanStatus);
      return reply.send(stream);
    }

    // Multiple available files -> bounded streaming PKZIP archive
    for (const fileRow of validFiles) {
      await db.insert(fileDownloads).values({ fileId: fileRow.id, userId, via: 'zip' });
    }
    const zipStream = createStreamingZip(
      validFiles.map((fileRow) => ({
        name: fileRow.originalName,
        modifiedAt: fileRow.createdAt,
        stream: () => openStoredFileStream(config.UPLOAD_DIR, fileRow.storageKey),
      }))
    );
    const safeTitle = (report.title || 'report').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60) || 'report';
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="${safeTitle}.zip"`);
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(zipStream);
  });

  // Backwards-compatible legacy single-file download route
  app.get('/api/reports/:id/download', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = request.query as { fileId?: string; inline?: string };
    const userId = request.authUser!.userId;

    const [report] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
    if (!report) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (!canAccessReport(report, userId)) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    let targetFileId = q.fileId || report.fileId;
    if (!targetFileId) {
      const [firstJoin] = await db
        .select({ fileId: reportAttachments.fileId })
        .from(reportAttachments)
        .where(eq(reportAttachments.reportId, id))
        .orderBy(asc(reportAttachments.sortOrder))
        .limit(1);
      targetFileId = firstJoin?.fileId ?? null;
    }

    if (!targetFileId) {
      return reply.code(404).send({ error: 'NO_FILE_ATTACHED' });
    }

    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, targetFileId)).limit(1);
    if (isFileExpired(fileRow, report)) {
      return reply.code(410).send({
        error: 'REPORT_EXPIRED',
        message: 'This report file expired and was deleted after the 7-day retention window.',
      });
    }

    try {
      const buffer = await readStoredFile(config.UPLOAD_DIR, fileRow!.storageKey);
      const isInline = q.inline === '1' && /^image\/|^application\/pdf|^text\//i.test(fileRow!.mimeType);
      reply.header('Content-Type', fileRow!.mimeType);
      reply.header(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${sanitizeDownloadFilename(fileRow!.originalName)}"`
      );
      return reply.send(buffer);
    } catch {
      return reply.code(410).send({ error: 'REPORT_FILE_MISSING' });
    }
  });
}
