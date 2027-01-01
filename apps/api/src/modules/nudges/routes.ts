import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt } from 'drizzle-orm';
import { CreateNudgeSchema, ReplyNudgeSchema } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { nudges, tasks } from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

const NUDGE_COOLDOWN_MS = 15 * 60 * 1000;

export function registerNudgeRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/nudges/task/:taskId', { preHandler: authenticateRequest }, async (request) => {
    const { taskId } = request.params as { taskId: string };
    const items = await db
      .select()
      .from(nudges)
      .where(eq(nudges.taskId, taskId))
      .orderBy(desc(nudges.createdAt))
      .limit(20);
    return { nudges: items };
  });

  app.post('/api/nudges', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CreateNudgeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const senderId = request.authUser!.userId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, parsed.data.taskId)).limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });
    if (task.assigneeId === senderId) {
      return reply.code(400).send({ error: 'CANNOT_NUDGE_SELF' });
    }

    const cutoff = new Date(Date.now() - NUDGE_COOLDOWN_MS);
    const recent = await db
      .select({ id: nudges.id })
      .from(nudges)
      .where(
        and(
          eq(nudges.senderId, senderId),
          eq(nudges.taskId, task.id),
          gt(nudges.createdAt, cutoff)
        )
      )
      .orderBy(desc(nudges.createdAt))
      .limit(1);

    if (recent.length > 0) {
      return reply.code(429).send({
        error: 'NUDGE_COOLDOWN',
        message: 'You already nudged on this task recently. Try again in a few minutes.',
      });
    }

    const [nudge] = await db
      .insert(nudges)
      .values({
        senderId,
        targetUserId: task.assigneeId,
        taskId: task.id,
        templateKey: parsed.data.templateKey ?? 'standard',
        message: parsed.data.message ?? null,
      })
      .returning();

    const notification = await notificationService.dispatch({
      userId: task.assigneeId,
      type: 'peer_nudge',
      title: `${request.authUser!.name} nudged you`,
      body: parsed.data.message ? `"${task.title}" — ${parsed.data.message}` : `Check on "${task.title}"`,
      taskId: task.id,
      actorId: senderId,
    });

    hub.emitWorkspace('nudge:received', {
      nudge,
      targetUserId: task.assigneeId,
      senderName: request.authUser!.name,
      taskTitle: task.title,
      quietSuppressedEmail: Boolean(notification.quiet),
    });

    return reply.code(201).send({ nudge });
  });

  app.post('/api/nudges/:id/reply', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = ReplyNudgeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const userId = request.authUser!.userId;
    const [existing] = await db.select().from(nudges).where(eq(nudges.id, id)).limit(1);
    if (!existing) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (existing.targetUserId !== userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }

    const now = new Date();
    const [updated] = await db
      .update(nudges)
      .set({
        replyText: parsed.data.replyText,
        repliedAt: now,
        readAt: existing.readAt ?? now,
        acknowledgedAt: existing.acknowledgedAt ?? now,
      })
      .where(eq(nudges.id, id))
      .returning();

    const [task] = await db.select().from(tasks).where(eq(tasks.id, existing.taskId)).limit(1);
    await notificationService.dispatch({
      userId: existing.senderId,
      type: 'nudge_reply',
      title: `${request.authUser!.name} replied: ${parsed.data.replyText}`,
      body: task ? `On "${task.title}"` : 'Nudge reply',
      taskId: existing.taskId,
      actorId: userId,
    });

    hub.emitWorkspace('nudge:replied', { nudge: updated });
    return { nudge: updated };
  });

  app.post('/api/nudges/:id/ack', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const [updated] = await db
      .update(nudges)
      .set({ readAt: new Date(), acknowledgedAt: new Date() })
      .where(and(eq(nudges.id, id), eq(nudges.targetUserId, request.authUser!.userId)))
      .returning();
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { nudge: updated };
  });
}
