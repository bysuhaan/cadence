import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import {
  CreateTeamUpdateSchema,
  EditTeamUpdateSchema,
  ReplyTeamUpdateSchema,
  ToggleReactionSchema,
  computePinExpiryIso,
  detectMeetingLink,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  pinnedAnnouncements,
  storedFiles,
  tasks,
  teamUpdateAcknowledgements,
  teamUpdateReactions,
  teamUpdateReplies,
  teamUpdates,
  users,
} from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

export function registerUpdateRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function hydrateUpdates(currentUserId: string, limit = 50) {
    const rows = await db
      .select({
        update: teamUpdates,
        authorName: users.name,
      })
      .from(teamUpdates)
      .innerJoin(users, eq(teamUpdates.authorId, users.id))
      .where(isNull(teamUpdates.deletedAt))
      .orderBy(desc(teamUpdates.createdAt))
      .limit(limit);

    if (rows.length === 0) return [];

    const [allReplies, allReactions, allAcks, allUsers, allTasks, allFiles] = await Promise.all([
      db
        .select({ reply: teamUpdateReplies, authorName: users.name })
        .from(teamUpdateReplies)
        .innerJoin(users, eq(teamUpdateReplies.authorId, users.id))
        .orderBy(asc(teamUpdateReplies.createdAt)),
      db.select().from(teamUpdateReactions),
      db.select().from(teamUpdateAcknowledgements),
      db.select({ id: users.id, name: users.name }).from(users),
      db.select({ id: tasks.id, title: tasks.title, status: tasks.status }).from(tasks),
      db
        .select({
          id: storedFiles.id,
          originalName: storedFiles.originalName,
          mimeType: storedFiles.mimeType,
          sizeBytes: storedFiles.sizeBytes,
          expiresAt: storedFiles.expiresAt,
          deletedAt: storedFiles.deletedAt,
        })
        .from(storedFiles),
    ]);

    const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));
    const taskById = new Map(allTasks.map((t) => [t.id, t]));
    const fileById = new Map(allFiles.map((f) => [f.id, f]));

    return rows.map(({ update, authorName }) => {
      const replies = allReplies
        .filter((r) => r.reply.updateId === update.id)
        .map((r) => ({
          id: r.reply.id,
          authorId: r.reply.authorId,
          authorName: r.authorName,
          body: r.reply.body,
          createdAt: r.reply.createdAt.toISOString(),
        }));

      const rawReactions = allReactions.filter((rx) => rx.updateId === update.id);
      const reactionMap = new Map<string, { emoji: string; count: number; reactedByMe: boolean }>();
      for (const rx of rawReactions) {
        const prev = reactionMap.get(rx.emoji) ?? {
          emoji: rx.emoji,
          count: 0,
          reactedByMe: false,
        };
        prev.count += 1;
        if (rx.userId === currentUserId) prev.reactedByMe = true;
        reactionMap.set(rx.emoji, prev);
      }

      const acks = allAcks.filter((a) => a.updateId === update.id);
      const linkedTask = update.taskId ? taskById.get(update.taskId) : null;
      const attachedFile = update.attachmentFileId ? fileById.get(update.attachmentFileId) : null;
      const nowMs = Date.now();
      const fileExpired =
        attachedFile &&
        (Boolean(attachedFile.deletedAt) ||
          (attachedFile.expiresAt !== null && attachedFile.expiresAt.getTime() <= nowMs));

      return {
        id: update.id,
        authorId: update.authorId,
        authorName,
        updateType: update.updateType,
        body: update.body,
        taskId: update.taskId,
        taskTitle: linkedTask?.title ?? null,
        taskStatus: linkedTask?.status ?? null,
        mentionedUserIds: Array.isArray(update.mentionedUserIds) ? update.mentionedUserIds : [],
        links: Array.isArray(update.linksJson) ? update.linksJson : [],
        attachment:
          attachedFile && !fileExpired
            ? {
                id: attachedFile.id,
                originalName: attachedFile.originalName,
                mimeType: attachedFile.mimeType,
                sizeBytes: attachedFile.sizeBytes,
                expiresAt: attachedFile.expiresAt?.toISOString() ?? null,
              }
            : null,
        isPinned: update.isPinned,
        editedAt: update.editedAt?.toISOString() ?? null,
        createdAt: update.createdAt.toISOString(),
        replies,
        reactions: Array.from(reactionMap.values()),
        acknowledgedBy: acks.map((a) => ({
          userId: a.userId,
          name: userNameById.get(a.userId) ?? 'Teammate',
          acknowledgedAt: a.acknowledgedAt.toISOString(),
        })),
        isAcknowledgedByMe: acks.some((a) => a.userId === currentUserId),
      };
    });
  }

  app.get('/api/updates', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { limit?: string; taskId?: string };
    const limit = Math.min(100, Math.max(1, Number(q.limit || 50)));
    const all = await hydrateUpdates(request.authUser!.userId, limit);
    return {
      updates: q.taskId ? all.filter((u) => u.taskId === q.taskId) : all,
    };
  });

  app.post('/api/updates', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateTeamUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const authorId = request.authUser!.userId;
    const detected = detectMeetingLink(parsed.data.links[0] ?? parsed.data.body);
    const links =
      parsed.data.links.length > 0
        ? parsed.data.links
        : detected
          ? [detected.url]
          : [];

    const [created] = await db
      .insert(teamUpdates)
      .values({
        authorId,
        updateType: parsed.data.updateType,
        body: parsed.data.body,
        taskId: parsed.data.taskId ?? null,
        mentionedUserIds: parsed.data.mentionedUserIds,
        linksJson: links,
        attachmentFileId: parsed.data.attachmentFileId ?? parsed.data.attachmentFileIds?.[0] ?? null,
        attachmentFileIds:
          parsed.data.attachmentFileIds && parsed.data.attachmentFileIds.length > 0
            ? parsed.data.attachmentFileIds
            : parsed.data.attachmentFileId
              ? [parsed.data.attachmentFileId]
              : [],
        isPinned: Boolean(parsed.data.pinAsAnnouncement),
      })
      .returning();

    if (parsed.data.pinAsAnnouncement) {
      const expiresAtIso = computePinExpiryIso(
        parsed.data.pinExpiryMode,
        parsed.data.pinExpiresAt
      );
      await db.insert(pinnedAnnouncements).values({
        authorId,
        title:
          parsed.data.pinTitle?.trim() ||
          parsed.data.body.split('\n')[0].slice(0, 80) ||
          'Team announcement',
        body: parsed.data.body,
        linkUrl: detected?.url ?? null,
        meetingType: detected?.meetingType ?? null,
        meetingAt: parsed.data.meetingAt ? new Date(parsed.data.meetingAt) : null,
        taskId: parsed.data.taskId ?? null,
        sourceUpdateId: created.id,
        expiryMode: parsed.data.pinExpiryMode,
        expiresAt: expiresAtIso ? new Date(expiresAtIso) : null,
      });
      hub.emitWorkspace('pins:created', { sourceUpdateId: created.id });
    }

    const peerRows = await db.select({ id: users.id }).from(users);
    const peerIds = peerRows.map((u) => u.id).filter((id) => id !== authorId);
    const typeLabel = parsed.data.updateType.replace('_', ' ');
    if (peerIds.length > 0) {
      await notificationService.dispatchToMany(peerIds, {
        type: 'team_update',
        title: `${request.authUser!.name} posted a ${typeLabel} update`,
        body: parsed.data.body.slice(0, 180),
        actorId: authorId,
        taskId: parsed.data.taskId ?? undefined,
      });
    }

    hub.emitWorkspace('updates:created', { updateId: created.id });
    const all = await hydrateUpdates(authorId, 50);
    return reply.code(201).send({ update: all.find((u) => u.id === created.id) ?? null });
  });

  app.patch('/api/updates/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = EditTeamUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [existing] = await db
      .select()
      .from(teamUpdates)
      .where(and(eq(teamUpdates.id, id), isNull(teamUpdates.deletedAt)))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'UPDATE_NOT_FOUND' });
    if (existing.authorId !== request.authUser!.userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    await db
      .update(teamUpdates)
      .set({
        updateType: parsed.data.updateType ?? existing.updateType,
        body: parsed.data.body ?? existing.body,
        linksJson: parsed.data.links ?? existing.linksJson,
        editedAt: new Date(),
      })
      .where(eq(teamUpdates.id, id));

    hub.emitWorkspace('updates:updated', { updateId: id });
    const all = await hydrateUpdates(request.authUser!.userId, 50);
    return { update: all.find((u) => u.id === id) ?? null };
  });

  app.delete('/api/updates/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select()
      .from(teamUpdates)
      .where(and(eq(teamUpdates.id, id), isNull(teamUpdates.deletedAt)))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'UPDATE_NOT_FOUND' });
    if (existing.authorId !== request.authUser!.userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    await db
      .update(teamUpdates)
      .set({ deletedAt: new Date() })
      .where(eq(teamUpdates.id, id));

    hub.emitWorkspace('updates:deleted', { updateId: id });
    return { deleted: true, updateId: id };
  });

  app.post('/api/updates/:id/replies', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = ReplyTeamUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [existing] = await db
      .select()
      .from(teamUpdates)
      .where(and(eq(teamUpdates.id, id), isNull(teamUpdates.deletedAt)))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'UPDATE_NOT_FOUND' });

    await db.insert(teamUpdateReplies).values({
      updateId: id,
      authorId: request.authUser!.userId,
      body: parsed.data.body,
    });

    hub.emitWorkspace('updates:updated', { updateId: id });
    const all = await hydrateUpdates(request.authUser!.userId, 50);
    return { update: all.find((u) => u.id === id) ?? null };
  });

  app.post('/api/updates/:id/reactions', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = ToggleReactionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR' });
    }
    const userId = request.authUser!.userId;
    const [existing] = await db
      .select()
      .from(teamUpdateReactions)
      .where(
        and(
          eq(teamUpdateReactions.updateId, id),
          eq(teamUpdateReactions.userId, userId),
          eq(teamUpdateReactions.emoji, parsed.data.emoji)
        )
      )
      .limit(1);

    if (existing) {
      await db.delete(teamUpdateReactions).where(eq(teamUpdateReactions.id, existing.id));
    } else {
      await db.insert(teamUpdateReactions).values({
        updateId: id,
        userId,
        emoji: parsed.data.emoji,
      });
    }

    hub.emitWorkspace('updates:updated', { updateId: id });
    const all = await hydrateUpdates(userId, 50);
    return { update: all.find((u) => u.id === id) ?? null };
  });

  app.post('/api/updates/:id/acknowledge', { preHandler: authenticateRequest }, async (request) => {
    const { id } = request.params as { id: string };
    const userId = request.authUser!.userId;
    const [existing] = await db
      .select()
      .from(teamUpdateAcknowledgements)
      .where(
        and(
          eq(teamUpdateAcknowledgements.updateId, id),
          eq(teamUpdateAcknowledgements.userId, userId)
        )
      )
      .limit(1);

    if (!existing) {
      await db.insert(teamUpdateAcknowledgements).values({ updateId: id, userId });
    }
    hub.emitWorkspace('updates:updated', { updateId: id });
    const all = await hydrateUpdates(userId, 50);
    return { update: all.find((u) => u.id === id) ?? null };
  });

  app.post('/api/updates/:id/pin', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select()
      .from(teamUpdates)
      .where(and(eq(teamUpdates.id, id), isNull(teamUpdates.deletedAt)))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'UPDATE_NOT_FOUND' });

    const body = (request.body ?? {}) as {
      title?: string;
      expiryMode?: 'end_of_day' | 'tomorrow' | 'one_week' | 'custom' | 'manual';
      expiresAt?: string | null;
      meetingAt?: string | null;
    };
    const detected = detectMeetingLink(
      (Array.isArray(existing.linksJson) ? existing.linksJson[0] : null) ?? existing.body
    );
    const expiryMode = body.expiryMode ?? 'manual';
    const expiresAtIso = computePinExpiryIso(expiryMode, body.expiresAt);

    await db.insert(pinnedAnnouncements).values({
      authorId: request.authUser!.userId,
      title:
        body.title?.trim() ||
        existing.body.split('\n')[0].slice(0, 80) ||
        'Pinned team update',
      body: existing.body,
      linkUrl: detected?.url ?? null,
      meetingType: detected?.meetingType ?? null,
      meetingAt: body.meetingAt ? new Date(body.meetingAt) : null,
      taskId: existing.taskId,
      sourceUpdateId: existing.id,
      expiryMode,
      expiresAt: expiresAtIso ? new Date(expiresAtIso) : null,
    });
    await db.update(teamUpdates).set({ isPinned: true }).where(eq(teamUpdates.id, id));

    hub.emitWorkspace('pins:created', { sourceUpdateId: id });
    hub.emitWorkspace('updates:updated', { updateId: id });
    const all = await hydrateUpdates(request.authUser!.userId, 50);
    return { update: all.find((u) => u.id === id) ?? null };
  });
}
