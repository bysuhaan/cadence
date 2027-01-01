import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import {
  CreatePinnedAnnouncementSchema,
  EditPinnedAnnouncementSchema,
  computePinExpiryIso,
  detectMeetingLink,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  pinnedAcknowledgements,
  pinnedAnnouncements,
  tasks,
  teamUpdates,
  users,
} from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

export function registerPinnedRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function hydratePins(currentUserId: string) {
    const now = new Date();
    const activeRows = await db
      .select({
        pin: pinnedAnnouncements,
        authorName: users.name,
      })
      .from(pinnedAnnouncements)
      .innerJoin(users, eq(pinnedAnnouncements.authorId, users.id))
      .where(
        and(
          isNull(pinnedAnnouncements.unpinnedAt),
          or(isNull(pinnedAnnouncements.expiresAt), gt(pinnedAnnouncements.expiresAt, now))
        )
      )
      .orderBy(desc(pinnedAnnouncements.createdAt))
      .limit(20);

    if (activeRows.length === 0) return [];

    const allAcks = await db.select().from(pinnedAcknowledgements);
    const allTasks = await db.select({ id: tasks.id, title: tasks.title }).from(tasks);
    const taskTitleById = new Map(allTasks.map((t) => [t.id, t.title]));
    const allUsers = await db.select({ id: users.id, name: users.name }).from(users);
    const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));

    return activeRows.map(({ pin, authorName }) => {
      const acks = allAcks.filter((a) => a.pinId === pin.id);
      const myAck = acks.find((a) => a.userId === currentUserId);
      const detected = detectMeetingLink(pin.linkUrl ?? pin.body);
      return {
        id: pin.id,
        authorId: pin.authorId,
        authorName,
        title: pin.title,
        body: pin.body,
        linkUrl: pin.linkUrl ?? detected?.url ?? null,
        meetingType: (pin.meetingType ?? detected?.meetingType ?? null) as
          | 'google_meet'
          | 'zoom'
          | 'teams'
          | 'slack'
          | 'resource'
          | null,
        actionLabel: detected?.actionLabel ?? null,
        providerLabel: detected?.providerLabel ?? null,
        meetingAt: pin.meetingAt ? pin.meetingAt.toISOString() : null,
        taskId: pin.taskId,
        taskTitle: pin.taskId ? (taskTitleById.get(pin.taskId) ?? null) : null,
        sourceUpdateId: pin.sourceUpdateId,
        expiryMode: pin.expiryMode,
        expiresAt: pin.expiresAt ? pin.expiresAt.toISOString() : null,
        createdAt: pin.createdAt.toISOString(),
        updatedAt: pin.updatedAt.toISOString(),
        acknowledgedBy: acks
          .filter((a) => Boolean(a.acknowledgedAt))
          .map((a) => ({
            userId: a.userId,
            name: userNameById.get(a.userId) ?? 'Teammate',
            acknowledgedAt: a.acknowledgedAt!.toISOString(),
          })),
        isAcknowledgedByMe: Boolean(myAck?.acknowledgedAt),
        isDismissedByMe: Boolean(myAck?.dismissedAt),
      };
    });
  }

  app.get('/api/pins', { preHandler: authenticateRequest }, async (request) => {
    const pins = await hydratePins(request.authUser!.userId);
    return { pins };
  });

  app.post('/api/pins', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreatePinnedAnnouncementSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const authorId = request.authUser!.userId;
    const detected = detectMeetingLink(parsed.data.linkUrl ?? parsed.data.body);
    const expiresAtIso = computePinExpiryIso(parsed.data.expiryMode, parsed.data.expiresAt);

    const [created] = await db
      .insert(pinnedAnnouncements)
      .values({
        authorId,
        title: parsed.data.title,
        body: parsed.data.body,
        linkUrl: parsed.data.linkUrl ?? detected?.url ?? null,
        meetingType: detected?.meetingType ?? null,
        meetingAt: parsed.data.meetingAt ? new Date(parsed.data.meetingAt) : null,
        taskId: parsed.data.taskId ?? null,
        sourceUpdateId: parsed.data.sourceUpdateId ?? null,
        expiryMode: parsed.data.expiryMode,
        expiresAt: expiresAtIso ? new Date(expiresAtIso) : null,
      })
      .returning();

    if (parsed.data.sourceUpdateId) {
      await db
        .update(teamUpdates)
        .set({ isPinned: true })
        .where(eq(teamUpdates.id, parsed.data.sourceUpdateId));
    }

    const peerRows = await db.select({ id: users.id }).from(users);
    const peerIds = peerRows.map((u) => u.id).filter((id) => id !== authorId);
    if (peerIds.length > 0) {
      await notificationService.dispatchToMany(peerIds, {
        type: 'announcement_pinned',
        title: `Pinned: ${created.title}`,
        body: parsed.data.body || `${request.authUser!.name} pinned a shared announcement.`,
        actorId: authorId,
        taskId: parsed.data.taskId ?? undefined,
      });
    }

    hub.emitWorkspace('pins:created', { pinId: created.id });
    const pins = await hydratePins(authorId);
    const pin = pins.find((p) => p.id === created.id) ?? null;
    return reply.code(201).send({ pin });
  });

  app.patch('/api/pins/:id', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = EditPinnedAnnouncementSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [existing] = await db
      .select()
      .from(pinnedAnnouncements)
      .where(eq(pinnedAnnouncements.id, id))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'PIN_NOT_FOUND' });

    const nextLink =
      parsed.data.linkUrl !== undefined ? parsed.data.linkUrl : existing.linkUrl;
    const nextBody = parsed.data.body !== undefined ? parsed.data.body : existing.body;
    const detected = detectMeetingLink(nextLink ?? nextBody);
    const nextExpiryMode = (parsed.data.expiryMode ?? existing.expiryMode) as
      | 'end_of_day'
      | 'tomorrow'
      | 'one_week'
      | 'custom'
      | 'manual';
    const nextExpiresIso =
      parsed.data.expiryMode !== undefined || parsed.data.expiresAt !== undefined
        ? computePinExpiryIso(
            nextExpiryMode,
            parsed.data.expiresAt ?? (existing.expiresAt?.toISOString() ?? null)
          )
        : (existing.expiresAt?.toISOString() ?? null);

    await db
      .update(pinnedAnnouncements)
      .set({
        title: parsed.data.title ?? existing.title,
        body: nextBody,
        linkUrl: nextLink ?? detected?.url ?? null,
        meetingType: detected?.meetingType ?? null,
        meetingAt:
          parsed.data.meetingAt !== undefined
            ? parsed.data.meetingAt
              ? new Date(parsed.data.meetingAt)
              : null
            : existing.meetingAt,
        expiryMode: nextExpiryMode,
        expiresAt: nextExpiresIso ? new Date(nextExpiresIso) : null,
        updatedAt: new Date(),
      })
      .where(eq(pinnedAnnouncements.id, id));

    hub.emitWorkspace('pins:updated', { pinId: id });
    const pins = await hydratePins(request.authUser!.userId);
    return { pin: pins.find((p) => p.id === id) ?? null };
  });

  app.post('/api/pins/:id/acknowledge', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select()
      .from(pinnedAnnouncements)
      .where(eq(pinnedAnnouncements.id, id))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'PIN_NOT_FOUND' });

    const userId = request.authUser!.userId;
    const now = new Date();
    const [ack] = await db
      .select()
      .from(pinnedAcknowledgements)
      .where(and(eq(pinnedAcknowledgements.pinId, id), eq(pinnedAcknowledgements.userId, userId)))
      .limit(1);

    if (ack) {
      await db
        .update(pinnedAcknowledgements)
        .set({ acknowledgedAt: now })
        .where(eq(pinnedAcknowledgements.id, ack.id));
    } else {
      await db.insert(pinnedAcknowledgements).values({
        pinId: id,
        userId,
        acknowledgedAt: now,
      });
    }

    // Acknowledging NEVER removes the pin globally for other teammates.
    hub.emitWorkspace('pins:updated', { pinId: id });
    const pins = await hydratePins(userId);
    return { pin: pins.find((p) => p.id === id) ?? null };
  });

  app.post('/api/pins/:id/dismiss', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select()
      .from(pinnedAnnouncements)
      .where(eq(pinnedAnnouncements.id, id))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'PIN_NOT_FOUND' });

    const userId = request.authUser!.userId;
    const now = new Date();
    const [ack] = await db
      .select()
      .from(pinnedAcknowledgements)
      .where(and(eq(pinnedAcknowledgements.pinId, id), eq(pinnedAcknowledgements.userId, userId)))
      .limit(1);

    if (ack) {
      await db
        .update(pinnedAcknowledgements)
        .set({ dismissedAt: now })
        .where(eq(pinnedAcknowledgements.id, ack.id));
    } else {
      await db.insert(pinnedAcknowledgements).values({
        pinId: id,
        userId,
        dismissedAt: now,
      });
    }

    // Personal dismissal only affects the current user.
    const pins = await hydratePins(userId);
    return { pin: pins.find((p) => p.id === id) ?? null };
  });

  app.post('/api/pins/:id/unpin', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select()
      .from(pinnedAnnouncements)
      .where(eq(pinnedAnnouncements.id, id))
      .limit(1);
    if (!existing) return reply.code(404).send({ error: 'PIN_NOT_FOUND' });

    await db
      .update(pinnedAnnouncements)
      .set({
        unpinnedAt: new Date(),
        unpinnedBy: request.authUser!.userId,
        updatedAt: new Date(),
      })
      .where(eq(pinnedAnnouncements.id, id));

    if (existing.sourceUpdateId) {
      await db
        .update(teamUpdates)
        .set({ isPinned: false })
        .where(eq(teamUpdates.id, existing.sourceUpdateId));
    }

    hub.emitWorkspace('pins:unpinned', { pinId: id });
    return { unpinned: true, pinId: id };
  });
}
