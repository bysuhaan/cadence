import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import {
  reportAttachments,
  reports,
  storedFiles,
  taskBlockers,
  taskReschedules,
  tasks,
  taskSessions,
  teamUpdates,
  users,
} from '../../db/schema.js';
import type { AppConfig } from '../../config.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';
import { saveMultipartFile } from '../../lib/storage.js';

export function registerTaskWorkspaceRoutes(
  app: FastifyInstance,
  db: Database,
  config: AppConfig,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  function canSeeReport(r: { senderId: string; recipientId: string | null }, userId: string): boolean {
    return r.senderId === userId || r.recipientId === null || r.recipientId === userId;
  }

  app.get('/api/tasks/:id/workspace-summary', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    const [taskReports, taskUpdates, blockers] = await Promise.all([
      db
        .select({
          id: reports.id,
          senderId: reports.senderId,
          recipientId: reports.recipientId,
          expiredAt: reports.expiredAt,
          expiresAt: reports.expiresAt,
        })
        .from(reports)
        .where(eq(reports.taskId, id)),
      db.select({ id: teamUpdates.id }).from(teamUpdates).where(eq(teamUpdates.taskId, id)),
      db
        .select()
        .from(taskBlockers)
        .where(and(eq(taskBlockers.taskId, id), ne(taskBlockers.status, 'resolved')))
        .orderBy(desc(taskBlockers.createdAt)),
    ]);

    const visibleFiles = taskReports.filter((r) => canSeeReport(r, userId));
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const subtasksDone = subtasks.filter((s) => s.done).length;

    return {
      fileCount: visibleFiles.length,
      updateCount: taskUpdates.length,
      subtasksDone,
      subtasksTotal: subtasks.length,
      openBlocker: blockers[0] ?? null,
      openBlockerCount: blockers.length,
    };
  });

  app.get('/api/tasks/:id/files', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    const rows = await db
      .select({
        report: reports,
        file: {
          id: storedFiles.id,
          originalName: storedFiles.originalName,
          mimeType: storedFiles.mimeType,
          sizeBytes: storedFiles.sizeBytes,
          deletedAt: storedFiles.deletedAt,
          createdAt: storedFiles.createdAt,
        },
        senderName: users.name,
      })
      .from(reports)
      .leftJoin(storedFiles, eq(reports.fileId, storedFiles.id))
      .innerJoin(users, eq(reports.senderId, users.id))
      .where(
        and(
          eq(reports.taskId, id),
          or(
            eq(reports.senderId, userId),
            isNull(reports.recipientId),
            eq(reports.recipientId, userId)
          )
        )
      )
      .orderBy(desc(reports.createdAt));

    const allUsers = await db.select({ id: users.id, name: users.name }).from(users);
    const nameById = new Map(allUsers.map((u) => [u.id, u.name]));

    const reportIds = rows.map((r) => r.report.id);
    const joinedAttachments =
      reportIds.length > 0
        ? await db
            .select({
              reportId: reportAttachments.reportId,
              sortOrder: reportAttachments.sortOrder,
              file: storedFiles,
            })
            .from(reportAttachments)
            .innerJoin(storedFiles, eq(reportAttachments.fileId, storedFiles.id))
            .where(inArray(reportAttachments.reportId, reportIds))
            .orderBy(asc(reportAttachments.sortOrder), asc(reportAttachments.createdAt))
        : [];

    const attByReport = new Map<string, Array<{
      id: string;
      fileId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
      isExpired: boolean;
      previewUrl: string;
      downloadUrl: string;
      expiresAt: string;
    }>>();
    for (const j of joinedAttachments) {
      const repRow = rows.find((r) => r.report.id === j.reportId)?.report;
      if (!repRow) continue;
      const isExp =
        Boolean(repRow.expiredAt) ||
        Boolean(j.file.deletedAt) ||
        repRow.expiresAt.getTime() <= Date.now();
      const list = attByReport.get(j.reportId) ?? [];
      list.push({
        id: j.file.id,
        fileId: j.file.id,
        originalName: j.file.originalName,
        mimeType: j.file.mimeType,
        sizeBytes: j.file.sizeBytes,
        isExpired: isExp,
        previewUrl: `/api/reports/${j.reportId}/attachments/${j.file.id}/download?inline=1`,
        downloadUrl: `/api/reports/${j.reportId}/attachments/${j.file.id}/download`,
        expiresAt: (j.file.expiresAt ?? repRow.expiresAt).toISOString(),
      });
      attByReport.set(j.reportId, list);
    }

    return {
      files: rows.map((row) => {
        const atts = attByReport.get(row.report.id) ?? [];
        const firstAtt = atts[0] ?? null;
        const expired =
          Boolean(row.report.expiredAt) ||
          (atts.length > 0 ? atts.every((a) => a.isExpired) : Boolean(row.file?.deletedAt)) ||
          row.report.expiresAt.getTime() <= Date.now();
        return {
          reportId: row.report.id,
          fileId: firstAtt?.fileId ?? row.file?.id ?? null,
          title: row.report.title,
          summaryNote: row.report.summaryNote,
          externalUrl: row.report.externalUrl,
          originalName: firstAtt?.originalName ?? row.file?.originalName ?? row.report.title,
          mimeType: firstAtt?.mimeType ?? row.file?.mimeType ?? 'link/external',
          sizeBytes: atts.length > 0 ? atts.reduce((s, a) => s + a.sizeBytes, 0) : (row.file?.sizeBytes ?? 0),
          attachmentCount: atts.length || (row.file?.id ? 1 : 0),
          attachments: atts,
          senderId: row.report.senderId,
          senderName: row.senderName,
          recipientId: row.report.recipientId,
          recipientName: row.report.recipientId ? nameById.get(row.report.recipientId) ?? 'Teammate' : 'Everyone',
          audience: row.report.recipientId ? 'private' : 'team',
          expiresAt: row.report.expiresAt.toISOString(),
          expired,
          isProof: Boolean(
            (row.file?.id && task.proofFileId === row.file.id) ||
              atts.some((a) => a.fileId === task.proofFileId)
          ),
          createdAt: row.report.createdAt.toISOString(),
        };
      }),
    };
  });

  app.post('/api/tasks/:id/files', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const senderId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    let title = '';
    let summaryNote: string | null = null;
    let externalUrl: string | null = null;
    let recipientId: string | null = null;
    let requestReview = false;
    const requestedFileIds: string[] = [];
    const uploadedFiles: Array<Awaited<ReturnType<typeof saveMultipartFile>>> = [];

    const pushIds = (raw: unknown) => {
      if (!raw) return;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          const s = String(item ?? '').trim();
          if (/^[0-9a-f-]{36}$/i.test(s) && !requestedFileIds.includes(s)) requestedFileIds.push(s);
        }
        return;
      }
      const str = String(raw).trim();
      if (!str) return;
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) {
          pushIds(parsed);
          return;
        }
      } catch {}
      if (/^[0-9a-f-]{36}$/i.test(str) && !requestedFileIds.includes(str)) requestedFileIds.push(str);
    };

    if (request.isMultipart()) {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          try {
            const saved = await saveMultipartFile(
              config.UPLOAD_DIR,
              part,
              config.MAX_UPLOAD_MB * 1024 * 1024
            );
            uploadedFiles.push(saved);
          } catch (err: unknown) {
            if ((err as Error & { code?: string }).code === 'FILE_TOO_LARGE') {
              return reply.code(413).send({
                error: 'FILE_TOO_LARGE',
                message: `Maximum upload size is ${config.MAX_UPLOAD_MB} MB.`,
              });
            }
            throw err;
          }
        } else {
          const val = String(part.value ?? '').trim();
          if (part.fieldname === 'title') title = val;
          else if (part.fieldname === 'summaryNote') summaryNote = val || null;
          else if (part.fieldname === 'externalUrl') externalUrl = val || null;
          else if (part.fieldname === 'recipientId') recipientId = val && val !== 'team' ? val : null;
          else if (part.fieldname === 'requestReview') requestReview = val === 'true';
          else if (part.fieldname === 'fileIds' || part.fieldname === 'fileId') pushIds(val);
        }
      }
    } else {
      const body = (request.body ?? {}) as Record<string, unknown>;
      title = typeof body.title === 'string' ? body.title.trim() : '';
      summaryNote = typeof body.summaryNote === 'string' ? body.summaryNote.trim() || null : null;
      externalUrl = typeof body.externalUrl === 'string' ? body.externalUrl.trim() || null : null;
      recipientId =
        typeof body.recipientId === 'string' && body.recipientId.trim() && body.recipientId !== 'team'
          ? body.recipientId.trim()
          : null;
      requestReview = Boolean(body.requestReview);
      pushIds(body.fileIds);
      pushIds(body.fileId);
    }

    if (uploadedFiles.length === 0 && requestedFileIds.length === 0 && !externalUrl) {
      return reply.code(400).send({ error: 'FILE_OR_LINK_REQUIRED', message: 'Attach a file or provide a URL.' });
    }
    if (recipientId) {
      const [rec] = await db.select({ id: users.id }).from(users).where(eq(users.id, recipientId)).limit(1);
      if (!rec) return reply.code(404).send({ error: 'RECIPIENT_NOT_FOUND' });
    }

    const expiresAt = new Date(Date.now() + config.REPORT_TTL_DAYS * 24 * 3600 * 1000);
    const attachedRows: Array<typeof storedFiles.$inferSelect> = [];

    if (requestedFileIds.length > 0) {
      const existing = await db
        .select()
        .from(storedFiles)
        .where(inArray(storedFiles.id, requestedFileIds));
      const byId = new Map(existing.map((f) => [f.id, f]));
      for (const fid of requestedFileIds) {
        const f = byId.get(fid);
        if (f && !f.deletedAt) attachedRows.push(f);
      }
    }

    for (const up of uploadedFiles) {
      const [saved] = await db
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
      attachedRows.push(saved);
    }

    const firstFile = attachedRows[0] ?? null;
    const finalTitle =
      title ||
      (attachedRows.length > 1
        ? `${attachedRows[0].originalName} + ${attachedRows.length - 1} more`
        : firstFile?.originalName) ||
      externalUrl ||
      'Task attachment';

    const [report] = await db
      .insert(reports)
      .values({
        taskId: id,
        senderId,
        recipientId,
        title: finalTitle.slice(0, 200),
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

    const fileId = firstFile?.id ?? null;
    const fileMeta = firstFile;

    const notifyIds = recipientId
      ? [recipientId]
      : (await db.select({ id: users.id }).from(users).where(ne(users.id, senderId))).map((u) => u.id);

    await notificationService.dispatchToMany(notifyIds, {
      type: 'report_submitted',
      title: `${request.authUser!.name} ${requestReview ? 'requested review on' : 'shared'} "${finalTitle}"`,
      body: `${attachedRows.length > 1 ? `${attachedRows.length} files · ` : ''}Attached to "${task.title}". Expires in ${config.REPORT_TTL_DAYS} days.`,
      taskId: id,
      reportId: report.id,
      actorId: senderId,
      actionRequired: requestReview,
    });

    const attachments = attachedRows.map((f, idx) => ({
      id: f.id,
      fileId: f.id,
      originalName: f.originalName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      sortOrder: idx,
      isExpired: false,
      previewUrl: `/api/reports/${report.id}/attachments/${f.id}/download?inline=1`,
      downloadUrl: `/api/reports/${report.id}/attachments/${f.id}/download`,
      expiresAt: (f.expiresAt ?? expiresAt).toISOString(),
    }));

    if (recipientId) {
      hub.emitUser(recipientId, 'report:created', { report, file: fileMeta, attachments });
      hub.emitUser(senderId, 'report:created', { report, file: fileMeta, attachments });
      hub.emitUser(recipientId, 'task:files_updated', { taskId: id });
      hub.emitUser(senderId, 'task:files_updated', { taskId: id });
    } else {
      hub.emitWorkspace('report:created', { report, file: fileMeta, attachments });
      hub.emitWorkspace('task:files_updated', { taskId: id });
    }

    return reply.code(201).send({ report, file: fileMeta, attachments });
  });

  app.post('/api/tasks/:id/files/:reportId/reshare', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id, reportId } = request.params as { id: string; reportId: string };
    const senderId = request.authUser!.userId;
    const body = (request.body ?? {}) as { recipientId?: string | null; summaryNote?: string };

    const [orig] = await db
      .select()
      .from(reports)
      .where(and(eq(reports.id, reportId), eq(reports.taskId, id)))
      .limit(1);
    if (!orig) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (orig.senderId !== senderId) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the uploader can reshare a private file.' });
    }

    const nextRecipient = body.recipientId && body.recipientId !== 'team' ? body.recipientId : null;
    if (nextRecipient) {
      const [rec] = await db.select({ id: users.id }).from(users).where(eq(users.id, nextRecipient)).limit(1);
      if (!rec) return reply.code(404).send({ error: 'RECIPIENT_NOT_FOUND' });
    }

    const [reshared] = await db
      .insert(reports)
      .values({
        taskId: id,
        senderId,
        recipientId: nextRecipient,
        title: orig.title,
        summaryNote: body.summaryNote?.trim() || orig.summaryNote,
        externalUrl: orig.externalUrl,
        fileId: orig.fileId,
        expiresAt: orig.expiresAt,
      })
      .returning();

    const origJoins = await db
      .select({ fileId: reportAttachments.fileId, sortOrder: reportAttachments.sortOrder })
      .from(reportAttachments)
      .where(eq(reportAttachments.reportId, orig.id))
      .orderBy(asc(reportAttachments.sortOrder));
    if (origJoins.length > 0) {
      await db.insert(reportAttachments).values(
        origJoins.map((j) => ({ reportId: reshared.id, fileId: j.fileId, sortOrder: j.sortOrder }))
      );
    } else if (orig.fileId) {
      await db.insert(reportAttachments).values({ reportId: reshared.id, fileId: orig.fileId, sortOrder: 0 });
    }

    if (nextRecipient) {
      hub.emitUser(nextRecipient, 'task:files_updated', { taskId: id });
      hub.emitUser(senderId, 'task:files_updated', { taskId: id });
    } else {
      hub.emitWorkspace('task:files_updated', { taskId: id });
    }
    return reply.code(201).send({ report: reshared });
  });

  app.post('/api/tasks/:id/files/:reportId/attach-proof', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id, reportId } = request.params as { id: string; reportId: string };
    const userId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });
    if (task.assigneeId !== userId) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the assignee can attach proof.' });
    }

    const [rep] = await db
      .select()
      .from(reports)
      .where(and(eq(reports.id, reportId), eq(reports.taskId, id)))
      .limit(1);
    if (!rep || !canSeeReport(rep, userId)) {
      return reply.code(404).send({ error: 'NOT_FOUND' });
    }
    if (!rep.fileId) {
      return reply.code(400).send({ error: 'NO_FILE_ATTACHED', message: 'This item is an external link, not a stored file.' });
    }

    const [fileRow] = await db.select().from(storedFiles).where(eq(storedFiles.id, rep.fileId)).limit(1);
    if (!fileRow || fileRow.deletedAt || rep.expiresAt.getTime() <= Date.now()) {
      return reply.code(410).send({ error: 'FILE_EXPIRED', message: 'Cannot attach an expired file as proof.' });
    }

    const [updated] = await db
      .update(tasks)
      .set({ proofFileId: rep.fileId, updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();

    hub.emitWorkspace('task:updated', { task: updated });
    return { task: updated };
  });

  app.delete('/api/tasks/:id/files/:reportId', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id, reportId } = request.params as { id: string; reportId: string };
    const userId = request.authUser!.userId;
    const [rep] = await db
      .select()
      .from(reports)
      .where(and(eq(reports.id, reportId), eq(reports.taskId, id)))
      .limit(1);
    if (!rep) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (rep.senderId !== userId) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Only the uploader can delete this attachment.' });
    }

    await db.delete(reports).where(eq(reports.id, reportId));
    if (rep.fileId) {
      const stillReferenced = await db.select({ id: reports.id }).from(reports).where(eq(reports.fileId, rep.fileId)).limit(1);
      if (stillReferenced.length === 0) {
        await db.update(storedFiles).set({ deletedAt: new Date() }).where(eq(storedFiles.id, rep.fileId));
      }
    }
    hub.emitWorkspace('task:files_updated', { taskId: id });
    return { ok: true };
  });

  app.patch('/api/tasks/:id/subtasks', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      subtasks?: Array<{ id: string; title: string; done: boolean }>;
    };
    if (!Array.isArray(body.subtasks)) {
      return reply.code(400).send({ error: 'INVALID_SUBTASKS' });
    }
    const clean = body.subtasks
      .slice(0, 40)
      .map((s) => ({
        id: String(s.id || crypto.randomUUID()),
        title: String(s.title || '').trim().slice(0, 200),
        done: Boolean(s.done),
      }))
      .filter((s) => s.title.length > 0);

    const [updated] = await db
      .update(tasks)
      .set({ subtasks: clean, updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    hub.emitWorkspace('task:updated', { task: updated });
    return { task: updated, subtasks: clean };
  });

  app.get('/api/tasks/:id/history', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    const [sessions, reschedules, blockers, updates, taskReports, allUsers] = await Promise.all([
      db.select().from(taskSessions).where(eq(taskSessions.taskId, id)).orderBy(asc(taskSessions.startedAt)),
      db.select().from(taskReschedules).where(eq(taskReschedules.taskId, id)).orderBy(asc(taskReschedules.createdAt)),
      db.select().from(taskBlockers).where(eq(taskBlockers.taskId, id)).orderBy(asc(taskBlockers.createdAt)),
      db.select().from(teamUpdates).where(eq(teamUpdates.taskId, id)).orderBy(asc(teamUpdates.createdAt)),
      db
        .select()
        .from(reports)
        .where(
          and(
            eq(reports.taskId, id),
            or(eq(reports.senderId, userId), isNull(reports.recipientId), eq(reports.recipientId, userId))
          )
        )
        .orderBy(asc(reports.createdAt)),
      db.select({ id: users.id, name: users.name }).from(users),
    ]);

    const nameOf = (uid?: string | null) =>
      uid ? allUsers.find((u) => u.id === uid)?.name ?? 'Teammate' : 'System';

    const events: Array<{
      id: string;
      kind: string;
      timestamp: string;
      title: string;
      detail?: string;
    }> = [];

    events.push({
      id: `created-${task.id}`,
      kind: 'created',
      timestamp: task.createdAt.toISOString(),
      title: `Task created by ${nameOf(task.creatorId)}`,
      detail: `Assigned to ${nameOf(task.assigneeId)} · ${task.expectedMinutes}m estimate`,
    });

    for (const s of sessions) {
      events.push({
        id: `sess-start-${s.id}`,
        kind: 'session_start',
        timestamp: s.startedAt.toISOString(),
        title: `Session started by ${nameOf(s.userId)}`,
      });
      if (s.endedAt) {
        events.push({
          id: `sess-end-${s.id}`,
          kind: 'session_pause',
          timestamp: s.endedAt.toISOString(),
          title: `Session ended (${s.endReason ?? 'paused'})`,
          detail: `${Math.round(s.durationSeconds / 60)}m worked · ${Math.round(s.focusedSeconds / 60)}m verified productive · ${Math.round(s.unverifiedSeconds / 60)}m unverified`,
        });
      }
    }

    for (const r of reschedules) {
      events.push({
        id: `resched-${r.id}`,
        kind: 'reschedule',
        timestamp: r.createdAt.toISOString(),
        title: `Deadline slipped (#${r.slipNumber})`,
        detail: `${r.reason} · ${r.approvalStatus}`,
      });
    }

    for (const b of blockers) {
      events.push({
        id: `blk-${b.id}`,
        kind: 'blocker',
        timestamp: b.createdAt.toISOString(),
        title: `Blocker declared by ${nameOf(b.declaredBy)} (${b.status})`,
        detail: b.reason,
      });
    }

    for (const u of updates) {
      events.push({
        id: `upd-${u.id}`,
        kind: 'update',
        timestamp: u.createdAt.toISOString(),
        title: `${nameOf(u.authorId)} posted ${u.updateType}`,
        detail: u.body,
      });
    }

    for (const rep of taskReports) {
      events.push({
        id: `file-${rep.id}`,
        kind: 'file',
        timestamp: rep.createdAt.toISOString(),
        title: `${nameOf(rep.senderId)} shared "${rep.title}"`,
        detail: rep.recipientId ? `Private → ${nameOf(rep.recipientId)}` : 'Shared with team',
      });
    }

    if (task.signedOffAt) {
      events.push({
        id: `signoff-${task.id}`,
        kind: 'signoff',
        timestamp: task.signedOffAt.toISOString(),
        title: `Approved by ${nameOf(task.signedOffBy)}`,
      });
    }

    if (task.completedAt) {
      events.push({
        id: `done-${task.id}`,
        kind: 'completed',
        timestamp: task.completedAt.toISOString(),
        title: 'Task completed',
        detail: task.proofNote || undefined,
      });
    }

    events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return { events };
  });
}
