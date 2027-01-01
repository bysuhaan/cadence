import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import {
  AddDependencySchema,
  DeclareBlockerSchema,
  RespondBlockerSchema,
  wouldCreateCycle,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  blockerEvents,
  taskBlockers,
  taskDependencies,
  tasks,
} from '../../db/schema.js';
import type { RealtimeHub } from '../../plugins/socket.js';
import type { NotificationService } from '../notifications/service.js';

function mergeIntervalsSeconds(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let totalMs = 0;
  let [curStart, curEnd] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMs += Math.max(0, curEnd - curStart);
      curStart = s;
      curEnd = e;
    }
  }
  totalMs += Math.max(0, curEnd - curStart);
  return Math.floor(totalMs / 1000);
}

export function registerBlockerRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  notificationService: NotificationService,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  app.get('/api/blockers', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { taskId?: string; status?: string };
    const rows = await db
      .select()
      .from(taskBlockers)
      .where(q.taskId ? eq(taskBlockers.taskId, q.taskId) : undefined)
      .orderBy(desc(taskBlockers.createdAt));

    const blockerIds = rows.map((r) => r.id);
    const events =
      blockerIds.length > 0
        ? await db.select().from(blockerEvents).orderBy(asc(blockerEvents.createdAt))
        : [];
    const eventsByBlocker = new Map<string, typeof events>();
    for (const ev of events) {
      const list = eventsByBlocker.get(ev.blockerId) ?? [];
      list.push(ev);
      eventsByBlocker.set(ev.blockerId, list);
    }

    return {
      blockers: rows
        .filter((r) => !q.status || r.status === q.status)
        .map((r) => ({ ...r, timeline: eventsByBlocker.get(r.id) ?? [] })),
    };
  });

  app.post('/api/blockers', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = DeclareBlockerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const userId = request.authUser!.userId;
    const [task] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, parsed.data.taskId))
      .limit(1);
    if (!task) return reply.code(404).send({ error: 'TASK_NOT_FOUND' });

    const now = new Date();
    const [blocker] = await db
      .insert(taskBlockers)
      .values({
        taskId: task.id,
        declaredBy: userId,
        responsibleUserId: parsed.data.responsibleUserId ?? null,
        category: parsed.data.category,
        reason: parsed.data.reason,
        requiredAction: parsed.data.requiredAction,
        expectedResolutionAt: parsed.data.expectedResolutionAt
          ? new Date(parsed.data.expectedResolutionAt)
          : null,
        attachmentFileIds: parsed.data.attachmentFileIds ?? [],
        evidenceUrl: parsed.data.evidenceUrl ?? null,
        canPartiallyContinue: parsed.data.canPartiallyContinue,
        status: 'open',
      })
      .returning();

    await db.insert(blockerEvents).values({
      blockerId: blocker.id,
      actorId: userId,
      eventType: 'blocker_declared',
      note: `${parsed.data.category}: ${parsed.data.reason}`,
    });

    if (blocker.responsibleUserId && blocker.responsibleUserId !== userId) {
      await notificationService.dispatch({
        userId: blocker.responsibleUserId,
        type: 'blocker_declared',
        title: `${request.authUser!.name} declared a blocker`,
        body: `"${task.title}" needs: ${blocker.requiredAction}`,
        taskId: task.id,
        actorId: userId,
        actionRequired: true,
      });
    }

    hub.emitWorkspace('blocker:declared', { blocker, taskId: task.id });
    return reply.code(201).send({ blocker });
  });

  app.post('/api/blockers/:id/respond', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = RespondBlockerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const actorId = request.authUser!.userId;
    const [blocker] = await db
      .select()
      .from(taskBlockers)
      .where(eq(taskBlockers.id, id))
      .limit(1);
    if (!blocker) return reply.code(404).send({ error: 'NOT_FOUND' });

    const now = new Date();
    const actionToStatus = {
      acknowledge: 'acknowledged',
      provide_info: 'info_provided',
      resolve: 'resolved',
      dispute: 'disputed',
      request_clarification: 'open',
    } as const;

    const nextStatus = actionToStatus[parsed.data.action];
    const blockedSeconds =
      nextStatus === 'resolved'
        ? Math.max(0, Math.floor((now.getTime() - blocker.createdAt.getTime()) / 1000))
        : blocker.blockedSeconds;

    const [updated] = await db
      .update(taskBlockers)
      .set({
        status: nextStatus,
        acknowledgedAt:
          parsed.data.action === 'acknowledge' && !blocker.acknowledgedAt
            ? now
            : blocker.acknowledgedAt,
        resolvedAt: nextStatus === 'resolved' ? now : blocker.resolvedAt,
        blockedSeconds,
      })
      .where(eq(taskBlockers.id, id))
      .returning();

    await db.insert(blockerEvents).values({
      blockerId: id,
      actorId,
      eventType: `blocker_${parsed.data.action}`,
      note: parsed.data.note ?? null,
    });

    // Recompute non-overlapping union of resolved blockers on task (no double counting!)
    if (nextStatus === 'resolved') {
      const taskBlockersList = await db
        .select()
        .from(taskBlockers)
        .where(and(eq(taskBlockers.taskId, blocker.taskId), eq(taskBlockers.status, 'resolved')));
      const unionSec = mergeIntervalsSeconds(
        taskBlockersList.map((b) => [
          b.createdAt.getTime(),
          (b.resolvedAt ?? now).getTime(),
        ])
      );
      await db
        .update(tasks)
        .set({ blockedSeconds: unionSec, updatedAt: now })
        .where(eq(tasks.id, blocker.taskId));
    }

    const notifyTarget =
      actorId === blocker.declaredBy ? blocker.responsibleUserId : blocker.declaredBy;
    if (notifyTarget) {
      await notificationService.dispatch({
        userId: notifyTarget,
        type: nextStatus === 'resolved' ? 'blocker_resolved' : 'blocker_updated',
        title: `${request.authUser!.name} updated blocker (${parsed.data.action.replace('_', ' ')})`,
        body: parsed.data.note || blocker.reason,
        taskId: blocker.taskId,
        actorId,
      });
    }

    if (nextStatus === 'resolved') {
      await notificationService.resolveActionNotifications({
        taskId: blocker.taskId,
        types: ['blocker_declared'],
      });
    }

    hub.emitWorkspace('blocker:updated', { blocker: updated });
    return { blocker: updated };
  });

  app.post('/api/tasks/:id/dependencies', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = AddDependencySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const allEdges = await db.select().from(taskDependencies);
    if (wouldCreateCycle(allEdges, id, parsed.data.dependsOnTaskId)) {
      return reply.code(409).send({
        error: 'CIRCULAR_DEPENDENCY',
        message: 'Adding this dependency would create a circular chain.',
      });
    }
    const [dep] = await db
      .insert(taskDependencies)
      .values({
        taskId: id,
        dependsOnTaskId: parsed.data.dependsOnTaskId,
        createdBy: request.authUser!.userId,
      })
      .onConflictDoNothing()
      .returning();
    hub.emitWorkspace('task:dependency_added', { taskId: id, dependency: dep });
    return reply.code(201).send({ dependency: dep });
  });

  app.delete('/api/tasks/:id/dependencies/:depId', { preHandler: authenticateRequest }, async (request, reply) => {
    const { id, depId } = request.params as { id: string; depId: string };
    const [deleted] = await db
      .delete(taskDependencies)
      .where(and(eq(taskDependencies.id, depId), eq(taskDependencies.taskId, id)))
      .returning();
    if (!deleted) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { ok: true };
  });
}
