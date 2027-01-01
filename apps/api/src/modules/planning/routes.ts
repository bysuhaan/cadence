import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import {
  CapacityAdjustmentSchema,
  CapacityDecisionSchema,
  CapacitySettingsSchema,
  analyzeEstimationHistory,
  calculateDailyCapacity,
  calculateTimeDebt,
  type TaskCategory,
} from '@tracker/shared';
import type { Database } from '../../db/index.js';
import {
  capacityAdjustments,
  capacityDecisions,
  tasks,
  teamMilestones,
  userCapacities,
  users,
} from '../../db/schema.js';
import { getLocalClock } from '../../lib/localTime.js';
import type { RealtimeHub } from '../../plugins/socket.js';

export function registerPlanningRoutes(
  app: FastifyInstance,
  db: Database,
  hub: RealtimeHub,
  authenticateRequest: (req: any, reply: any) => Promise<any>
) {
  async function getOrCreateCapacity(userId: string) {
    const [existing] = await db
      .select()
      .from(userCapacities)
      .where(eq(userCapacities.userId, userId))
      .limit(1);
    if (existing) return existing;
    const [created] = await db
      .insert(userCapacities)
      .values({ userId })
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const [refetched] = await db
      .select()
      .from(userCapacities)
      .where(eq(userCapacities.userId, userId))
      .limit(1);
    return refetched;
  }

  async function buildUserCategoryMultipliers(userId: string): Promise<Partial<Record<TaskCategory, number>>> {
    const completed = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.assigneeId, userId), eq(tasks.status, 'done')));
    const samples = completed.map((t) => ({
      category: (t.category as TaskCategory) || 'general',
      originalExpectedMinutes: t.originalExpectedMinutes || t.expectedMinutes,
      actualMinutes: Math.round(t.actualSeconds / 60),
      blockedMinutes: Math.round(t.blockedSeconds / 60),
      hourOfDay: (t.completedAt ?? t.updatedAt).getUTCHours(),
    }));
    const cats: TaskCategory[] = ['development', 'design', 'research', 'operations', 'communication', 'general'];
    const mults: Partial<Record<TaskCategory, number>> = {};
    for (const c of cats) {
      const ins = analyzeEstimationHistory(samples, c);
      if (ins.reliable) mults[c] = ins.multiplier;
    }
    return mults;
  }

  app.get('/api/capacity', { preHandler: authenticateRequest }, async (request) => {
    const userId = request.authUser!.userId;
    const [user] = await db.select({ timezone: users.timezone }).from(users).where(eq(users.id, userId));
    const local = getLocalClock(new Date(), user?.timezone ?? 'UTC');
    const todayStr = local.date;
    const [settings, adjustment, adjustments, myTasks, mults] = await Promise.all([
      getOrCreateCapacity(userId),
      db
        .select()
        .from(capacityAdjustments)
        .where(and(eq(capacityAdjustments.userId, userId), eq(capacityAdjustments.date, todayStr)))
        .limit(1),
      db
        .select()
        .from(capacityAdjustments)
        .where(eq(capacityAdjustments.userId, userId))
        .orderBy(desc(capacityAdjustments.date))
        .limit(20),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.assigneeId, userId), isNull(tasks.deletedAt))),
      buildUserCategoryMultipliers(userId),
    ]);

    const adj = adjustment[0] ?? null;
    const workingDays = Array.isArray(settings.workingDays) ? settings.workingDays : [1, 2, 3, 4, 5];
    const activeCommitted = myTasks.filter(
      (t) => t.status === 'committed_today' || t.status === 'in_progress'
    );

    const report = calculateDailyCapacity(
      {
        workStartHour: settings.workStartHour,
        workStartMinute: settings.workStartMinute,
        workEndHour: settings.workEndHour,
        workEndMinute: settings.workEndMinute,
        breakMinutes: settings.breakMinutes,
        workingDays,
        isWorkingDayToday: workingDays.includes(local.day),
        localMinutes: local.minutes,
        isApprovedLeaveToday: adj?.kind === 'leave',
        overrideAvailableMinutes: adj?.kind === 'custom_hours' ? adj.availableMinutes : null,
      },
      activeCommitted.map((t) => ({
        id: t.id,
        title: t.title,
        expectedMinutes: t.expectedMinutes,
        actualSeconds: t.actualSeconds,
        category: (t.category as TaskCategory) || 'general',
        status: t.status,
      })),
      mults
    );

    return { settings, adjustment: adj, adjustments, report };
  });

  app.put('/api/capacity', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CapacitySettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Check working hours, breaks, and time formats.',
        issues: parsed.error.issues,
      });
    }
    const startTotal = parsed.data.workStartHour * 60 + parsed.data.workStartMinute;
    const endTotal = parsed.data.workEndHour * 60 + parsed.data.workEndMinute;
    if (endTotal <= startTotal) {
      return reply.code(400).send({
        error: 'INVALID_SCHEDULE',
        message: 'End hour must be later than start hour.',
      });
    }
    if (parsed.data.breakMinutes >= endTotal - startTotal) {
      return reply.code(400).send({
        error: 'INVALID_BREAKS',
        message: 'Break duration must be shorter than total working hours.',
      });
    }
    const { quietHoursStart, quietHoursEnd } = parsed.data;
    if (Boolean(quietHoursStart) !== Boolean(quietHoursEnd) || (quietHoursStart && quietHoursStart === quietHoursEnd)) {
      return reply.code(400).send({ error: 'INVALID_QUIET_HOURS', message: 'Enter two different quiet hours, or clear both.' });
    }
    const userId = request.authUser!.userId;
    const [updated] = await db
      .insert(userCapacities)
      .values({ userId, ...parsed.data, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: userCapacities.userId,
        set: { ...parsed.data, updatedAt: new Date() },
      })
      .returning();
    return { settings: updated };
  });

  app.post('/api/capacity/adjustments', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CapacityAdjustmentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const date = new Date(parsed.data.date + 'T00:00:00Z');
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== parsed.data.date) {
      return reply.code(400).send({ error: 'INVALID_DATE', message: 'Choose a valid approved leave date.' });
    }
    const userId = request.authUser!.userId;
    const [row] = await db
      .insert(capacityAdjustments)
      .values({
        userId,
        date: parsed.data.date,
        kind: parsed.data.kind,
        availableMinutes: parsed.data.kind === 'leave' ? 0 : (parsed.data.availableMinutes ?? null),
        note: parsed.data.note ?? null,
      })
      .onConflictDoUpdate({
        target: [capacityAdjustments.userId, capacityAdjustments.date],
        set: {
          kind: parsed.data.kind,
          availableMinutes: parsed.data.kind === 'leave' ? 0 : (parsed.data.availableMinutes ?? null),
          note: parsed.data.note ?? null,
        },
      })
      .returning();
    return reply.code(201).send({ adjustment: row });
  });

  app.delete('/api/capacity/adjustments/:date', { preHandler: authenticateRequest }, async (request, reply) => {
    const { date } = request.params as { date: string };
    const [deleted] = await db
      .delete(capacityAdjustments)
      .where(and(eq(capacityAdjustments.userId, request.authUser!.userId), eq(capacityAdjustments.date, date)))
      .returning();
    if (!deleted) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Leave adjustment not found.' });
    }
    return { ok: true, deletedDate: date };
  });

  app.post('/api/capacity/decisions', { preHandler: authenticateRequest }, async (request, reply) => {
    const parsed = CapacityDecisionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
    }
    const [row] = await db
      .insert(capacityDecisions)
      .values({ userId: request.authUser!.userId, ...parsed.data })
      .returning();
    return reply.code(201).send({ decision: row });
  });

  app.get('/api/debt', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { userId?: string };
    const targetUserId = q.userId ?? request.authUser!.userId;
    const todayStr = new Date().toISOString().slice(0, 10);
    const userTasks = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.assigneeId, targetUserId), isNull(tasks.deletedAt)));

    const debt = calculateTimeDebt(
      userTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        dueAt: t.dueAt,
        originalDueAt: t.originalDueAt,
        expectedMinutes: t.expectedMinutes,
        originalExpectedMinutes: t.originalExpectedMinutes,
        actualSeconds: t.actualSeconds,
        committedDate: t.committedDate,
        createdAt: t.createdAt,
        completedAt: t.completedAt,
      })),
      todayStr
    );
    return { userId: targetUserId, debt };
  });

  app.get('/api/estimation/insight', { preHandler: authenticateRequest }, async (request) => {
    const q = request.query as { category?: string; expectedMinutes?: string };
    const category = (q.category as TaskCategory) || 'general';
    const proposed = q.expectedMinutes ? Number(q.expectedMinutes) : undefined;
    const completed = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.assigneeId, request.authUser!.userId), eq(tasks.status, 'done')));

    const insight = analyzeEstimationHistory(
      completed.map((t) => ({
        category: (t.category as TaskCategory) || 'general',
        originalExpectedMinutes: t.originalExpectedMinutes || t.expectedMinutes,
        actualMinutes: Math.round(t.actualSeconds / 60),
        blockedMinutes: Math.round(t.blockedSeconds / 60),
        hourOfDay: (t.completedAt ?? t.updatedAt).getUTCHours(),
      })),
      category,
      proposed
    );
    return { insight };
  });

  app.get('/api/team-momentum', { preHandler: authenticateRequest }, async () => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const startOfToday = new Date(`${todayStr}T00:00:00.000Z`);

    const [allUsers, allTasks, milestones] = await Promise.all([
      db.select().from(users).orderBy(asc(users.createdAt)),
      db.select().from(tasks).where(isNull(tasks.deletedAt)),
      db.select().from(teamMilestones).orderBy(desc(teamMilestones.achievedAt)).limit(12),
    ]);

    const segments = allUsers.map((u) => {
      const myToday = allTasks.filter(
        (t) =>
          t.assigneeId === u.id &&
          (t.status === 'committed_today' ||
            t.status === 'in_progress' ||
            t.status === 'pending_signoff' ||
            (t.status === 'done' && t.completedAt && t.completedAt >= startOfToday))
      );
      const doneCount = myToday.filter((t) => t.status === 'done').length;
      const totalCount = myToday.length;
      const overdueCount = myToday.filter((t) => t.status !== 'done' && t.dueAt < now).length;
      const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
      return {
        userId: u.id,
        name: u.name,
        doneCount,
        totalCount,
        overdueCount,
        completionPct: pct,
        allCompletedToday: totalCount > 0 && doneCount === totalCount,
      };
    });

    const totalCommitments = segments.reduce((s, x) => s + x.totalCount, 0);
    const totalDone = segments.reduce((s, x) => s + x.doneCount, 0);
    const combinedPct = totalCommitments > 0 ? Math.round((totalDone / totalCommitments) * 100) : 0;
    const allThreeDelivered =
      segments.length === 3 && segments.every((s) => s.allCompletedToday);
    const zeroOverdue = allTasks.every((t) => t.status === 'done' || t.dueAt >= now);
    const pendingVerifications = allTasks.filter((t) => t.status === 'pending_signoff').length;

    if (allThreeDelivered) {
      const inserted = await db
        .insert(teamMilestones)
        .values({
          milestoneKey: 'everyone_delivered',
          date: todayStr,
          title: 'Everyone delivered today',
          description: 'All three teammates completed every daily commitment.',
        })
        .onConflictDoNothing()
        .returning();
      if (inserted.length > 0) {
        hub.emitWorkspace('team:milestone', { milestone: inserted[0] });
      }
    }

    return {
      date: todayStr,
      combinedCommitments: totalCommitments,
      combinedDone: totalDone,
      combinedCompletionPct: combinedPct,
      allThreeDelivered,
      zeroOverdue,
      pendingVerifications,
      segments,
      milestones,
    };
  });
}
