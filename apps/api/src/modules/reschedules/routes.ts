import type { FastifyInstance } from 'fastify';
import { and, eq, ne } from 'drizzle-orm';
import { RescheduleRequestSchema, RescheduleReviewSchema } from '@tracker/shared';
import type { Database } from '../../db/index.js';
import { taskReschedules, tasks, users } from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

export function registerRescheduleRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.post('/api/tasks/:id/reschedule', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = RescheduleRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }

    const userId = request.authUser!.userId;
    const newDueAt = new Date(parsed.data.newDueAt);
    if (newDueAt.getTime() <= Date.now()) {
      return reply.code(400).send({ error: 'NEW_DUE_MUST_BE_FUTURE' });
    }

    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (task.assigneeId !== userId && task.creatorId !== userId) {
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
    if (task.status === 'done') {
      return reply.code(409).send({ error: 'TASK_ALREADY_DONE' });
    }

    // Reject duplicate concurrent pending requests on the same task
    const existingPending = await db
      .select({ id: taskReschedules.id })
      .from(taskReschedules)
      .where(and(eq(taskReschedules.taskId, id), eq(taskReschedules.approvalStatus, 'pending_peer')))
      .limit(1);
    if (existingPending.length > 0) {
      return reply.code(409).send({ error: 'RESCHEDULE_ALREADY_PENDING' });
    }

    const isFirstSlip = task.slipCount === 0;
    const nextSlipNumber = task.slipCount + 1;
    const approvalStatus = isFirstSlip ? 'auto_approved' : 'pending_peer';

    const [reschedule] = await db
      .insert(taskReschedules)
      .values({
        taskId: id,
        requestedBy: userId,
        oldDueAt: task.dueAt,
        newDueAt,
        reason: parsed.data.reason,
        slipNumber: nextSlipNumber,
        approvalStatus,
      })
      .returning();

    let updatedTask = task;
    if (isFirstSlip) {
      const [saved] = await db
        .update(tasks)
        .set({
          dueAt: newDueAt,
          slipCount: nextSlipNumber,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, id))
        .returning();
      updatedTask = saved;
      await notificationService.clearTaskAlertDedupe(id);
    }

    const peers = await db.select({ id: users.id }).from(users).where(ne(users.id, userId));
    const peerIds = peers.map((p) => p.id);

    if (isFirstSlip) {
      await notificationService.dispatchToMany(peerIds, {
        type: 'task_rescheduled',
        title: `${request.authUser!.name} pushed a deadline (Slip #1)`,
        body: `"${task.title}" moved to ${newDueAt.toISOString()} — Reason: ${parsed.data.reason}`,
        taskId: id,
        rescheduleId: reschedule.id,
        actorId: userId,
      });
      hub.emitWorkspace('task:updated', { task: updatedTask, reschedule });
    } else {
      await notificationService.dispatchToMany(peerIds, {
        type: 'reschedule_approval_needed',
        title: `${request.authUser!.name} requested Slip #${nextSlipNumber} approval`,
        body: `"${task.title}" → ${newDueAt.toISOString()} — Reason: ${parsed.data.reason}`,
        taskId: id,
        rescheduleId: reschedule.id,
        actorId: userId,
        actionRequired: true,
      });
      hub.emitWorkspace('reschedule:requested', { task: updatedTask, reschedule });
    }

    return reply.code(201).send({ task: updatedTask, reschedule });
  });

  app.post('/api/reschedules/:id/review', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = RescheduleReviewSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }

    const reviewerId = request.authUser!.userId;
    const [reqRow] = await db
      .select()
      .from(taskReschedules)
      .where(eq(taskReschedules.id, id))
      .limit(1);
    if (!reqRow) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (reqRow.requestedBy === reviewerId) {
      return reply.code(403).send({ error: 'CANNOT_SELF_APPROVE_RESCHEDULE' });
    }
    if (reqRow.approvalStatus !== 'pending_peer') {
      return reply.code(409).send({ error: 'ALREADY_REVIEWED' });
    }

    const approved = parsed.data.decision === 'approve';
    const now = new Date();
    const [reviewed] = await db
      .update(taskReschedules)
      .set({
        approvalStatus: approved ? 'approved' : 'rejected',
        reviewedBy: reviewerId,
        reviewComment: parsed.data.comment ?? null,
        reviewedAt: now,
      })
      .where(eq(taskReschedules.id, id))
      .returning();

    let [task] = await db.select().from(tasks).where(eq(tasks.id, reqRow.taskId)).limit(1);
    if (approved && task) {
      const [updated] = await db
        .update(tasks)
        .set({
          dueAt: reqRow.newDueAt,
          slipCount: reqRow.slipNumber,
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id))
        .returning();
      task = updated;
      await notificationService.clearTaskAlertDedupe(task.id);
    }

    await notificationService.resolveActionNotifications({
      rescheduleId: id,
      types: ['reschedule_approval_needed'],
    });

    await notificationService.dispatch({
      userId: reqRow.requestedBy,
      type: approved ? 'reschedule_approved' : 'reschedule_rejected',
      title: approved
        ? `${request.authUser!.name} approved your deadline extension`
        : `${request.authUser!.name} rejected your deadline extension`,
      body: task ? `"${task.title}"` : 'Reschedule request updated',
      taskId: reqRow.taskId,
      rescheduleId: id,
      actorId: reviewerId,
    });

    hub.emitWorkspace('reschedule:resolved', { task, reschedule: reviewed });
    return { task, reschedule: reviewed };
  });
}
